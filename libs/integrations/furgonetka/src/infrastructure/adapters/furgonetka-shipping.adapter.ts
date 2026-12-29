/**
 * Furgonetka Shipping Adapter
 *
 * `ShippingProviderManagerPort` for Furgonetka.pl, a broker: one account, many
 * carriers. The carrier is chosen per label by a Furgonetka service id
 * (`GenerateLabelCommand.providerServiceId`, else the connection's default for
 * the method), so `getSupportedMethods()` names only `kurier` and `pickup` -
 * offering `paczkomat` too would give `resolveCarrierMethod` two point methods
 * to choose from (ADR-020), and here the service already decides the network.
 *
 * Buying a label takes three steps, each safe to repeat:
 *   1. `POST /packages` puts the package in the cart (`waiting`, unpaid);
 *   2. `PUT /order-commands/{uuid}` orders it and charges the balance. The uuid
 *      is derived from the shipment id, so a retry after a lost answer meets
 *      `commandExists`, reads the first command and adopts the package IT
 *      ordered (the fresh cart package from the retry is deleted). A command
 *      that failed earlier (an empty balance) cannot be re-run under the same
 *      uuid, so the retry orders its own package under a second uuid derived
 *      from the shipment and that package;
 *   3. `GET /packages/{id}` reads the carrier waybill, which appears a few
 *      seconds after the order (DPD ~2 s, InPost 5-8 s); a short wait is spent
 *      on it, and a later status poll backfills it when the wait runs out.
 * The whole call stays well under a minute; core holds its dispatch lock for
 * longer than that.
 *
 * A courier pickup (#831) is the same kind of command: `PUT /pickup-commands/
 * {uuid}` with a uuid derived from the OpenLinker pickup id, polled inline and
 * left `requested` when the inline poll runs out (core re-reads it later). The
 * pickup endpoints follow the official OpenAPI; none of them has been run
 * against api.sandbox.furgonetka.pl yet.
 *
 * A package created on a lost-response retry is never ADOPTED here when the
 * order command is unknown: adoption of an already-ordered package is core's
 * job through `findShipmentByReference` (#1917), which core skips when the
 * retry asks for different label parameters. Adopting here as well would
 * override that decision.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import { Logger } from '@openlinker/shared/logging';
import {
  LabelNotReadyException,
  ShippingProviderRejectionException,
  type DispatchProtocolReader,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type LabelDocumentReader,
  type ParcelRequirements,
  type ParcelRequirementsReader,
  type BookPickupInput,
  type ListPickupWindowsInput,
  type PickupBookingSnapshot,
  type PickupCanceller,
  type PickupProviderRef,
  type PickupScheduler,
  type PickupWindow,
  type PickupWindowProposer,
  type PickupPoint,
  type PickupPointFinder,
  type ReconciledShipment,
  type ShipmentCanceller,
  type ShipmentReferenceReconciler,
  type ShippingMethod,
  type ShippingProviderManagerPort,
  type ShippingServiceCatalogReader,
  type ShippingServiceOption,
  type TrackingSnapshot,
  type PickupAddress,
} from '@openlinker/core/shipping';

import { FURGONETKA_PLATFORM_TYPE } from '../../furgonetka.constants';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import type { FurgonetkaConnectionConfig } from '../../domain/types/furgonetka-config.types';
import type {
  FurgonetkaAccountService,
  FurgonetkaAccountServicesResponse,
  FurgonetkaCommand,
  FurgonetkaPackage,
  FurgonetkaPackagesListResponse,
  FurgonetkaPickupCommand,
  FurgonetkaPickupDate,
  FurgonetkaPickupDateProposalsResponse,
  FurgonetkaPointsMapResponse,
  FurgonetkaTrackingResponse,
} from '../../domain/types/furgonetka-shipping.types';
import type { FurgonetkaBinaryResponse, IFurgonetkaHttpClient } from '../http/furgonetka-http-client.interface';
import {
  buildCreatePackageRequest,
  buildPointsMapRequest,
  deriveFurgonetkaCommandUuid,
  findAccountService,
  furgonetkaServiceMethods,
  isShippingService,
  mapFurgonetkaTrackingState,
  packageWaybill,
  pickupWindowKey,
  toPickupBookingSnapshot,
  toPickupProposalHashes,
  toPickupWindows,
  toCommandRejection,
  toFurgonetkaRejection,
  toGenerateLabelResult,
  toPickupPoint,
  toShipmentReference,
  toShippingServiceOption,
  toTrackingSnapshot,
} from '../mappers/furgonetka-shipping.mapper';

const SUPPORTED_METHODS: readonly ShippingMethod[] = ['kurier', 'pickup'];
const TERMINAL_COMMAND_STATUSES: ReadonlySet<string> = new Set(['successful', 'partial_success', 'error', 'cancelled']);
const LABEL_RETRY_AFTER_MS = 3_000;
const REFERENCE_LOOKUP_LIMIT = 20;
const PICKUP_PROPOSALS_PATH = '/packages/pickup-date-proposals';
const PICKUP_COMMANDS_PATH = '/pickup-commands';

export interface FurgonetkaShippingAdapterOptions {
  readonly pollIntervalMs?: number;
  /** How long an order or cancel command may stay in progress before the call gives up (retryably). */
  readonly commandBudgetMs?: number;
  /** How long to wait for the carrier waybill after a successful order. */
  readonly waybillBudgetMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

interface PollResult<T> {
  readonly command: T;
  readonly terminal: boolean;
}

interface CommandOutcome {
  readonly command: FurgonetkaCommand;
  /** The uuid was already used by an earlier attempt; this call only read its result. */
  readonly existed: boolean;
}

export class FurgonetkaShippingAdapter
  implements
    ShippingProviderManagerPort,
    ShipmentCanceller,
    LabelDocumentReader,
    DispatchProtocolReader,
    PickupPointFinder,
    ShipmentReferenceReconciler,
    ParcelRequirementsReader,
    ShippingServiceCatalogReader,
    PickupWindowProposer,
    PickupScheduler,
    PickupCanceller
{
  private readonly logger = new Logger(FurgonetkaShippingAdapter.name);
  private readonly pollIntervalMs: number;
  private readonly commandBudgetMs: number;
  private readonly waybillBudgetMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private services?: Promise<FurgonetkaAccountService[]>;

  constructor(
    private readonly http: IFurgonetkaHttpClient,
    private readonly config: FurgonetkaConnectionConfig,
    options: FurgonetkaShippingAdapterOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.commandBudgetMs = options.commandBudgetMs ?? 30_000;
    this.waybillBudgetMs = options.waybillBudgetMs ?? 10_000;
    this.sleep = options.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  getSupportedMethods(): readonly ShippingMethod[] {
    return SUPPORTED_METHODS;
  }

  getParcelRequirements(): ParcelRequirements {
    return { requiresDimensions: true };
  }

  async listShippingServices(): Promise<ShippingServiceOption[]> {
    return (await this.loadServices()).filter(isShippingService).map(toShippingServiceOption);
  }

  async generateLabel(cmd: GenerateLabelCommand): Promise<GenerateLabelResult> {
    if (!SUPPORTED_METHODS.includes(cmd.shippingMethod)) {
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'preflight.unsupported-method',
        `Furgonetka ships '${SUPPORTED_METHODS.join("' or '")}', not '${cmd.shippingMethod}'`,
      );
    }
    const body = buildCreatePackageRequest(cmd, this.config, await this.resolveService(cmd));
    const created = await this.rejecting(() => this.http.post<FurgonetkaPackage>('/packages', body));
    const packageId = await this.orderPackage(cmd.shipmentId, String(created.package_id));
    return toGenerateLabelResult(await this.readWithWaybill(packageId));
  }

  async getTracking(input: { providerShipmentId: string }): Promise<TrackingSnapshot> {
    const id = input.providerShipmentId;
    const [pkg, tracking] = await Promise.all([
      this.http.get<FurgonetkaPackage>(`/packages/${id}`),
      this.http.get<FurgonetkaTrackingResponse>(`/packages/${id}/tracking`),
    ]);
    const events = tracking?.tracking ?? [];
    const newest = events[0]?.state;
    if (newest !== undefined && mapFurgonetkaTrackingState(newest) === null) {
      this.logger.warn(`Unknown Furgonetka tracking state '${newest}' for package ${id}; treating it as in transit`);
    }
    return toTrackingSnapshot(pkg, events);
  }

  async fetchLabel(input: { providerShipmentId: string }): Promise<LabelDocument> {
    const document = await this.http.getBinary(`/packages/${input.providerShipmentId}/label`);
    if (document.status === 204) {
      throw new LabelNotReadyException(input.providerShipmentId, LABEL_RETRY_AFTER_MS);
    }
    return toLabelDocument(document);
  }

  async generateProtocol(input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    // Mixed carriers in one call answer one PDF (sandbox). A read with no side
    // effect, so safe to repeat.
    const document = await this.http.postBinary(
      '/packages/protocol',
      { packages: input.providerShipmentIds.map((id) => ({ id })) },
      { idempotent: true },
    );
    return toLabelDocument(document);
  }

  async findPickupPoints(query: FindPickupPointsQuery): Promise<PickupPoint[]> {
    const request = buildPointsMapRequest(query, await this.defaultPickupNetwork());
    if (!request) {
      return [];
    }
    const reply = await this.http.post<FurgonetkaPointsMapResponse>('/points/map', request, { idempotent: true });
    return (reply?.points ?? []).map(toPickupPoint);
  }

  async cancelShipment(input: { providerShipmentId: string }): Promise<void> {
    const id = input.providerShipmentId;
    const pkg = await this.http.get<FurgonetkaPackage>(`/packages/${id}`);
    if (pkg.state === 'cancelled') {
      return;
    }
    if (pkg.state === 'waiting') {
      await this.rejecting(() => this.http.delete(`/packages/${id}`));
      return;
    }
    const { command } = await this.runCommand('/cancel-command', `furgonetka-cancel:${id}`, {
      packages: [{ id: Number(id) }],
    });
    // "Already cancelled" comes back as an error with Polish prose and no code;
    // the package state is the language-independent answer.
    if (command.status !== 'successful' && (await this.readState(id)) !== 'cancelled') {
      const refusal = toCommandRejection(command, `cancel package ${id}`);
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'command.cancel-refused',
        refusal.message,
        refusal.providerDetails,
      );
    }
    await this.deleteWaitingCopies(pkg.user_reference_number ?? null);
  }

  /**
   * Core passes the full `ol_shipment_*` id; Furgonetka holds its 32-hex tail.
   * The search is a case-insensitive substring match that may also hit a
   * waybill, so only an exact reference counts. Cart (`waiting`) and
   * cancelled packages are not labels anyone paid for and are never adopted.
   */
  async findShipmentByReference(input: { reference: string }): Promise<ReconciledShipment | null> {
    const reference = toShipmentReference(input.reference);
    const matches = (await this.listByReference('all', reference)).filter(
      (pkg) => pkg.state !== 'waiting' && pkg.state !== 'cancelled',
    );
    if (matches.length !== 1) {
      if (matches.length > 1) {
        this.logger.warn(
          `Furgonetka holds ${matches.length} ordered packages under reference ${reference} ` +
            `(${matches.map((pkg) => pkg.package_id).join(', ')}); refusing to adopt an ambiguous match`,
        );
      }
      return null;
    }
    return { providerShipmentId: String(matches[0].package_id), trackingNumber: packageWaybill(matches[0]) };
  }

  /** Furgonetka's `PickupDate` requires only `date`, so a day with no proposal can be booked alone. */
  acceptsDayOnlyPickup(): boolean {
    return true;
  }

  async listPickupWindows(input: ListPickupWindowsInput): Promise<readonly PickupWindow[]> {
    return toPickupWindows(await this.loadPickupProposals(input.providerShipmentIds, input.readyDate));
  }

  /** The courier comes to the connection's sender address (#831). */
  pickupAddress(): PickupAddress | null {
    const a = this.config.senderAddress;
    if (!a?.street || !a.city || !a.postcode) return null;
    return {
      name: a.company || a.name || null,
      street: a.street,
      postalCode: a.postcode,
      city: a.city,
      countryCode: (a.countryCode || 'PL').toUpperCase(),
    };
  }

  /** The command UUID below is derived from the reference, so a resend replays the same command (#831). */
  bookingIsIdempotent(): boolean {
    return true;
  }

  async bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot> {
    const uuid = deriveFurgonetkaCommandUuid(`furgonetka-pickup:${input.reference}`);
    const path = `${PICKUP_COMMANDS_PATH}/${uuid}`;
    const { window } = input;
    let pickupDate: FurgonetkaPickupDate;
    if (window) {
      // The booking input carries only date/from/to, but Furgonetka wants the
      // slot's hash back, so the proposals are asked again and the window matched.
      const hash = (await this.loadPickupProposals(input.providerShipmentIds, window.date)).get(
        pickupWindowKey(window.date, window.from, window.to),
      );
      if (hash === undefined) {
        return this.followOrRefuse(uuid, path, window);
      }
      pickupDate = { date: window.date, min_time: window.from, max_time: window.to, ...(hash ? { hash } : {}) };
    } else if (input.readyDate) {
      // `pickup_date` requires only `date`; carriers with no proposals (InPost Kurier) take the day alone.
      pickupDate = { date: input.readyDate };
    } else {
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'preflight.pickup-window-required',
        'Furgonetka books a courier for a proposed window or a chosen day; choose one first',
      );
    }
    await this.putCommand(path, {
      packages: input.providerShipmentIds.map((id) => ({ id })),
      pickup_date: pickupDate,
    });
    return this.toPickupSnapshot(uuid, await this.pollUntil<FurgonetkaPickupCommand>(path), window);
  }

  async getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot> {
    const uuid = requirePickupCommandId(input.ref);
    const command = await this.rejecting(() =>
      this.http.get<FurgonetkaPickupCommand>(`${PICKUP_COMMANDS_PATH}/${uuid}`),
    );
    return this.toPickupSnapshot(uuid, { command, terminal: TERMINAL_COMMAND_STATUSES.has(command.status) }, null);
  }

  /**
   * `DELETE /pickup-commands/{uuid}` removes an order command still waiting in
   * Furgonetka's queue (OpenAPI: "Usunięcie zlecenia zamówienia podjazdu
   * kuriera"). The API has no call that cancels a pickup already ordered at
   * the carrier: on the sandbox (2026-12-15) it answered `wrongState`,
   * "Operacja nie istnieje". Such a courier is called off in the Furgonetka panel.
   */
  cancelsConfirmedPickup(): boolean {
    return false;
  }

  /** A pickup too late to call off answers a 4xx, raised as a rejection with Furgonetka's message. */
  async cancelPickup(input: { ref: PickupProviderRef }): Promise<void> {
    const uuid = requirePickupCommandId(input.ref);
    await this.rejecting(() => this.http.delete(`${PICKUP_COMMANDS_PATH}/${uuid}`));
  }

  /** Available windows offered for every package, with the hash each booking sends back. */
  private async loadPickupProposals(packageIds: readonly string[], readyDate: string | null): Promise<Map<string, string>> {
    const reply = await this.rejecting(() =>
      this.http.post<FurgonetkaPickupDateProposalsResponse>(
        PICKUP_PROPOSALS_PATH,
        { packages: packageIds.map((id) => ({ id })), ...(readyDate ? { ready_date: readyDate } : {}) },
        { idempotent: true },
      ),
    );
    return toPickupProposalHashes(reply);
  }

  /**
   * The chosen window is no longer offered. On a retry whose first attempt
   * already booked it that is expected, so an existing command is followed;
   * only when there is none is the booking refused.
   */
  private async followOrRefuse(uuid: string, path: string, window: PickupWindow): Promise<PickupBookingSnapshot> {
    try {
      return this.toPickupSnapshot(uuid, await this.pollUntil<FurgonetkaPickupCommand>(path), window);
    } catch (error) {
      if (!(error instanceof FurgonetkaApiException && error.statusCode < 500)) {
        throw error;
      }
    }
    throw new ShippingProviderRejectionException(
      FURGONETKA_PLATFORM_TYPE,
      'pickup.refused',
      `Furgonetka no longer offers the pickup window ${window.date} ${window.from}-${window.to}; choose another`,
    );
  }

  private toPickupSnapshot(
    uuid: string,
    { command, terminal }: PollResult<FurgonetkaPickupCommand>,
    window: PickupWindow | null,
  ): PickupBookingSnapshot {
    if (!terminal && command.status !== 'queueing' && command.status !== 'running') {
      this.logger.warn(`Unknown Furgonetka pickup command status '${command.status}' for ${uuid}; treating it as requested`);
    }
    if (command.status === 'partial_success') {
      this.logger.warn(
        `Furgonetka pickup command ${uuid} booked only some packages: ${toCommandRejection(command, 'book them all').message}`,
      );
    }
    return toPickupBookingSnapshot(uuid, command, window);
  }

  /** The Furgonetka `service_id` to buy this label with. */
  private async resolveService(cmd: GenerateLabelCommand): Promise<number> {
    const method = cmd.shippingMethod === 'pickup' ? 'pickup' : 'kurier';
    const wanted = cmd.providerServiceId ?? this.config.defaultServices?.[method] ?? null;
    if (!wanted) {
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'preflight.missing-service',
        `Choose a Furgonetka carrier service for ${method} shipments on the routing rule or as the connection default`,
      );
    }
    const service = findAccountService(await this.loadServices(), wanted);
    if (!service || !isShippingService(service)) {
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'preflight.unknown-service',
        `Furgonetka service '${wanted}' is not a carrier service on this account`,
      );
    }
    if (!furgonetkaServiceMethods(service.service).includes(cmd.shippingMethod)) {
      throw new ShippingProviderRejectionException(
        FURGONETKA_PLATFORM_TYPE,
        'preflight.service-method-mismatch',
        `Furgonetka service '${service.name ?? service.service}' does not ship '${cmd.shippingMethod}'`,
      );
    }
    return service.id;
  }

  /** Orders the package and returns the id of the package that is actually ordered. */
  private async orderPackage(shipmentId: string, packageId: string): Promise<string> {
    const body = { packages: [{ id: Number(packageId) }], label: { file_format: 'pdf', page_format: 'a6' } };
    const seeds = [`furgonetka-order:${shipmentId}`, `furgonetka-order:${shipmentId}:${packageId}`];
    for (const [index, seed] of seeds.entries()) {
      const { command, existed } = await this.runCommand('/order-commands', seed, body);
      const ordered = (command.successfully_ordered_packages ?? []).map(String);
      if (ordered.length > 0) {
        if (ordered[0] !== packageId) {
          // An earlier attempt of this shipment ordered its own package; ours is a spare in the cart.
          await this.discardWaiting(packageId);
        }
        return ordered[0];
      }
      const retryUnderSecondUuid = existed && index === 0;
      if (!retryUnderSecondUuid) {
        await this.discardWaiting(packageId);
        throw toCommandRejection(command, 'order the label');
      }
    }
    // Unreachable: the second seed never retries.
    throw new Error(`Furgonetka order for ${shipmentId} ended without a result`);
  }

  private async runCommand(base: string, seed: string, body: unknown): Promise<CommandOutcome> {
    const path = `${base}/${deriveFurgonetkaCommandUuid(seed)}`;
    const existed = await this.putCommand(path, body);
    return { command: await this.pollCommand(path), existed };
  }

  /** PUTs a command; true when an earlier attempt already used this uuid (`commandExists`). */
  private async putCommand(path: string, body: unknown): Promise<boolean> {
    try {
      // The uuid is the idempotency key: a repeat answers `commandExists`.
      await this.http.put(path, body, { idempotent: true });
      return false;
    } catch (error) {
      if (!(error instanceof FurgonetkaApiException && error.findError('commandExists'))) {
        throw toFurgonetkaRejection(error);
      }
      return true;
    }
  }

  private async pollCommand(path: string): Promise<FurgonetkaCommand> {
    const { command, terminal } = await this.pollUntil<FurgonetkaCommand>(path);
    if (!terminal) {
      // Plain error, so the job retries: the same uuid resumes this command.
      throw new Error(
        `Furgonetka command ${path} is still '${command.status}' after ${this.commandBudgetMs} ms; a retry resumes it`,
      );
    }
    return command;
  }

  /** Reads a command until it ends or the budget runs out; returns the last read. */
  private async pollUntil<T extends FurgonetkaCommand>(path: string): Promise<PollResult<T>> {
    const deadline = this.now() + this.commandBudgetMs;
    for (;;) {
      const command = await this.http.get<T>(path);
      const terminal = TERMINAL_COMMAND_STATUSES.has(command.status);
      if (terminal || this.now() >= deadline) {
        return { command, terminal };
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async readWithWaybill(packageId: string): Promise<FurgonetkaPackage> {
    const deadline = this.now() + this.waybillBudgetMs;
    let pkg = await this.http.get<FurgonetkaPackage>(`/packages/${packageId}`);
    while (packageWaybill(pkg) === null && this.now() < deadline) {
      await this.sleep(this.pollIntervalMs);
      pkg = await this.http.get<FurgonetkaPackage>(`/packages/${packageId}`);
    }
    return pkg;
  }

  private async readState(id: string): Promise<string | undefined> {
    return (await this.http.get<FurgonetkaPackage>(`/packages/${id}`)).state;
  }

  /**
   * A cancel after ordering leaves an automatic `waiting` copy with the same
   * reference in the cart; delete it so the cart does not fill with packages
   * nobody will order. Best effort: the cancellation itself already succeeded.
   */
  private async deleteWaitingCopies(reference: string | null): Promise<void> {
    if (!reference) {
      return;
    }
    try {
      for (const copy of await this.listByReference('waiting', reference)) {
        await this.discardWaiting(String(copy.package_id));
      }
    } catch (error) {
      this.logger.warn(`Could not list Furgonetka cart copies for reference ${reference}: ${describe(error)}`);
    }
  }

  private async discardWaiting(packageId: string): Promise<void> {
    try {
      await this.http.delete(`/packages/${packageId}`);
    } catch (error) {
      this.logger.warn(`Could not delete Furgonetka cart package ${packageId}: ${describe(error)}`);
    }
  }

  private async listByReference(listType: 'all' | 'waiting', reference: string): Promise<FurgonetkaPackage[]> {
    const query = `list_type=${listType}&query=${encodeURIComponent(reference)}&limit=${REFERENCE_LOOKUP_LIMIT}`;
    const reply = await this.http.get<FurgonetkaPackagesListResponse>(`/packages?${query}`);
    return (reply?.packages ?? []).filter(
      (pkg) => pkg.user_reference_number === reference && (listType === 'all' || pkg.state === 'waiting'),
    );
  }

  private loadServices(): Promise<FurgonetkaAccountService[]> {
    this.services ??= this.http
      .get<FurgonetkaAccountServicesResponse>('/account/services')
      .then((reply) => [...(reply?.services ?? [])])
      .catch((error: unknown) => {
        this.services = undefined;
        throw error;
      });
    return this.services;
  }

  /** The point network of the connection's default pickup service; null searches every network. */
  private async defaultPickupNetwork(): Promise<string | null> {
    const wanted = this.config.defaultServices?.pickup;
    if (!wanted) {
      return null;
    }
    return findAccountService(await this.loadServices(), wanted)?.service ?? null;
  }

  private async rejecting<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw toFurgonetkaRejection(error);
    }
  }
}

function toLabelDocument(document: FurgonetkaBinaryResponse): LabelDocument {
  // Furgonetka answers `application/pdf; charset=utf-8`; the charset means nothing for a PDF.
  const contentType = document.contentType.split(';')[0].trim();
  return { contentType: contentType || 'application/pdf', body: document.bytes };
}

function requirePickupCommandId(ref: PickupProviderRef): string {
  if (!ref.commandId) {
    throw new ShippingProviderRejectionException(
      FURGONETKA_PLATFORM_TYPE,
      'command.missing-command-id',
      'This Furgonetka pickup has no command id to read or cancel it by',
    );
  }
  return ref.commandId;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
