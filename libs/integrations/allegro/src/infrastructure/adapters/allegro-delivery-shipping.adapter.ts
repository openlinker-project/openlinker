/**
 * Allegro Delivery Shipping Adapter (#833)
 *
 * Adapter implementing the core `ShippingProviderManagerPort` + `ShipmentCanceller`
 * for Allegro Delivery / Allegro One ("Wysyłam z Allegro") over Allegro's
 * `/shipment-management/*` API. Hosted on the Allegro **source** connection —
 * the `source_brokered` processor of the #832 fulfillment-routing model, so
 * `ShipmentDispatchService` (#835) drives it through `generateLabel` with no
 * dispatch-side changes.
 *
 * Agnostic by design: it consumes the resolved `deliveryMethodId` supplied on
 * the command (resolved upstream behind the dispatch seam, #833 ADR-012) and
 * never reaches for the order's source method. Create + cancel are async
 * commands (POST → poll); the bounded inline poll surfaces a still-pending
 * create as a retriable failure (the durable `pending` lifecycle + carrier
 * tracking are #838). The label PDF is returned as an opaque ref — byte
 * retrieval via `POST /shipment-management/label` is a deferred cross-provider
 * follow-up.
 *
 * Courier pickup (#831): proposes windows and books one courier visit per
 * batch through the same async-command pattern. Allegro has no pickup cancel
 * endpoint, so the adapter is not a `PickupCanceller`.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
 * @implements {ShippingProviderManagerPort}
 */
import { Logger } from '@openlinker/shared/logging';
import {
  DispatchProtocolNotSupportedException,
  ShippingProviderRejectionException,
  type BookPickupInput,
  type DispatchProtocolReader,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type LabelDocumentReader,
  type ListPickupWindowsInput,
  type ParcelRequirements,
  type ParcelRequirementsReader,
  type PickupBookingSnapshot,
  type PickupProviderRef,
  type PickupScheduler,
  type PickupWindow,
  type PickupWindowProposer,
  type ShipmentCanceller,
  type ShippingMethod,
  type ShippingProviderManagerPort,
  type TrackingSnapshot,
  type PickupAddress,
} from '@openlinker/core/shipping';
import type { AllegroSenderContact } from '../../domain/types/allegro-config.types';
import type { Connection } from '@openlinker/core/identifier-mapping';

import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import { AllegroShipmentPendingException } from '../../domain/exceptions/allegro-shipment-pending.exception';
import type {
  AllegroCancelShipmentCommandRequest,
  AllegroCreatePickupCommandRequest,
  AllegroCreateShipmentCommandRequest,
  AllegroPickupCommandResult,
  AllegroPickupProposalsRequest,
  AllegroPickupProposalsResponseItem,
  AllegroShipmentCommandError,
  AllegroShipmentCommandResult,
  AllegroShipmentCommandStatus,
  AllegroShipmentPollConfig,
  AllegroShipmentResource,
} from '../../domain/types/allegro-shipment.types';
import { DEFAULT_ALLEGRO_SHIPMENT_POLL_CONFIG } from '../../domain/types/allegro-shipment.types';
import type { IAllegroHttpClient } from '../http/allegro-http-client.interface';
import {
  buildCreateShipmentInput,
  listMissingAllegroSenderFields,
  readAllegroSender,
  deriveCommandId,
  describeShipmentState,
  extractCarrierId,
  extractCarrierWaybill,
  formatCommandErrors,
  mapShipmentStateToStatus,
  toAllegroSenderParty,
  toGenerateLabelResult,
} from '../mappers/allegro-shipment.mapper';

const SUPPORTED_METHODS: readonly ShippingMethod[] = ['paczkomat', 'kurier'];

const CREATE_COMMANDS_PATH = '/shipment-management/shipments/create-commands';
const CANCEL_COMMANDS_PATH = '/shipment-management/shipments/cancel-commands';
const SHIPMENTS_PATH = '/shipment-management/shipments';
const LABEL_PATH = '/shipment-management/label';
const PROTOCOL_PATH = '/shipment-management/protocol';
const PICKUP_PROPOSALS_PATH = '/shipment-management/pickup-proposals';
const PICKUP_CREATE_COMMANDS_PATH = '/shipment-management/pickups/create-commands';
/** `pickup-proposals` takes at most 100 shipment ids per call. */
const PICKUP_PROPOSALS_BATCH = 100;

/**
 * Page geometry for the label request. NOT a format selector — the returned
 * document format (PDF / ZPL / EPL) is governed by the seller's "Ship with
 * Allegro" account setting, so the adapter reads the actual format from the
 * response `Content-Type` rather than assuming it here. `A6` is the
 * thermal-label default.
 */
const LABEL_PAGE_SIZE = 'A6';

/** How many fresh command ids one label attempt may mint after earlier ones failed. */
const MAX_COMMAND_GENERATIONS = 10;

/** Allegro refuses a command id it has already seen, whatever became of that command. */
function isCommandExists(error: unknown): boolean {
  return (
    error instanceof AllegroApiException &&
    error.statusCode === 400 &&
    (error.allegroErrors?.some((e) => e.code === 'COMMAND_EXISTS') === true ||
      error.responseBody?.includes('COMMAND_EXISTS') === true)
  );
}

const GENERIC_BINARY_CONTENT_TYPE = 'application/octet-stream';
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/**
 * The label resource is asked for (and answers with) a generic octet stream, so
 * the reported type says nothing about the document. Name a PDF by its
 * signature, so the caller does not save a printable label as `.bin`; any other
 * format keeps whatever the response reported, and an absent header still
 * defaults to PDF.
 */
function resolveLabelContentType(reported: string, body: Uint8Array): string {
  if (!reported) {
    return 'application/pdf';
  }
  const isGeneric = reported.toLowerCase().split(';', 1)[0]?.trim() === GENERIC_BINARY_CONTENT_TYPE;
  const isPdf = PDF_MAGIC.every((byte, index) => body[index] === byte);
  return isGeneric && isPdf ? 'application/pdf' : reported;
}

export class AllegroDeliveryShippingAdapter
  implements
    ShippingProviderManagerPort,
    ShipmentCanceller,
    LabelDocumentReader,
    ParcelRequirementsReader,
    DispatchProtocolReader,
    PickupWindowProposer,
    PickupScheduler
{
  private readonly logger = new Logger(AllegroDeliveryShippingAdapter.name);
  private readonly pollConfig: AllegroShipmentPollConfig;
  private readonly sender: AllegroSenderContact | null;
  private readonly missingSenderFields: string[];

  constructor(
    private readonly connectionId: string,
    private readonly httpClient: IAllegroHttpClient,
    connection: Connection,
    pollConfig?: Partial<AllegroShipmentPollConfig>,
  ) {
    this.sender = readAllegroSender(connection.config);
    this.missingSenderFields = listMissingAllegroSenderFields(connection.config);
    this.pollConfig = { ...DEFAULT_ALLEGRO_SHIPMENT_POLL_CONFIG, ...pollConfig };
  }

  getSupportedMethods(): readonly ShippingMethod[] {
    return SUPPORTED_METHODS;
  }

  /**
   * Allegro has no size-template concept, so `buildCreateShipmentInput` requires
   * explicit dimensions for every method it supports (#3651); declaring it lets
   * auto-dispatch refuse before the call.
   */
  getParcelRequirements(_method: ShippingMethod): ParcelRequirements {
    return { requiresDimensions: true };
  }

  async generateLabel(cmd: GenerateLabelCommand): Promise<GenerateLabelResult> {
    if (!SUPPORTED_METHODS.includes(cmd.shippingMethod)) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'preflight.unsupported-method',
        `Allegro Delivery does not support shipping method '${cmd.shippingMethod}'`,
      );
    }

    // Throws a readable validation error if the resolved deliveryMethodId or
    // parcel dimensions/weight are missing.
    const input = buildCreateShipmentInput(cmd, this.sender, this.missingSenderFields);
    // One command id per ATTEMPT, derived from the shipment id: a retry of the
    // same attempt (timeout, restart) reuses the id so Allegro de-duplicates it
    // and never buys a second label. But Allegro also remembers ids of commands
    // that FAILED, so a later attempt on the same shipment must mint a new one -
    // otherwise it is refused with COMMAND_EXISTS for ever.
    let result: AllegroShipmentCommandResult | null = null;
    let lastCommandId = '';
    for (let generation = 0; generation <= MAX_COMMAND_GENERATIONS && !result; generation++) {
      const commandId = deriveCommandId(
        generation === 0 ? cmd.shipmentId : `${cmd.shipmentId}:retry:${generation}`,
      );
      lastCommandId = commandId;
      const body: AllegroCreateShipmentCommandRequest = { commandId, input };

      this.logger.debug(
        `Creating Allegro Delivery shipment for ${cmd.shipmentId} (connection ${this.connectionId}, command ${commandId})`,
      );

      try {
        await this.httpClient.post<unknown>(
          CREATE_COMMANDS_PATH,
          body as unknown as Record<string, unknown>,
        );
      } catch (error) {
        if (!isCommandExists(error)) {
          throw this.toRejected(error, `create shipment for ${cmd.shipmentId}`);
        }
        // Allegro already knows this id: ask what became of it instead of
        // submitting again. SUCCESS resumes it, IN_PROGRESS keeps waiting, and
        // only a command that FAILED moves on to a fresh id.
        const known = await this.readCommand(CREATE_COMMANDS_PATH, commandId);
        if (known.status === 'ERROR') {
          this.logger.warn(
            `Allegro create command ${commandId} for ${cmd.shipmentId} had failed; retrying under a new command id`,
          );
          continue;
        }
      }

      result = await this.pollUntilTerminal(CREATE_COMMANDS_PATH, commandId);
    }
    if (!result) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'command.retries-exhausted',
        `Allegro refused every create attempt for shipment ${cmd.shipmentId}`,
      );
    }
    if (!result.shipmentId) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'command.success-without-shipment-id',
        `Allegro create-command ${lastCommandId} succeeded without a shipmentId`,
      );
    }
    return toGenerateLabelResult(result.shipmentId);
  }

  async getTracking(input: { providerShipmentId: string }): Promise<TrackingSnapshot> {
    // Intentional asymmetry vs generateLabel/cancelShipment: a read failure
    // propagates the raw Allegro error (API / auth / rate-limit) unchanged, so
    // the worker retry classifier can act on its retryability. Do NOT wrap it
    // into AllegroShipmentRejectedException — that would mask the error type.
    const response = await this.httpClient.get<AllegroShipmentResource>(
      `${SHIPMENTS_PATH}/${input.providerShipmentId}`,
    );
    const resource = response.data;
    // Carrier waybill + carrier-id arrive asynchronously after `generateLabel`
    // returns (#838 / #769); both undefined here is normal until the first
    // poll surfaces them in `transportingInfo[].{carrierWaybill,carrierId}`.
    // They typically appear together — Allegro brokers the carrier first,
    // then the carrier issues the waybill — but the snapshot doesn't promise
    // joint atomicity, so either may show up alone on intermediate polls.
    return {
      status: mapShipmentStateToStatus(resource),
      // The resource has no carrier scan: its `dispatched` means a waybill
      // exists, not that a courier has the parcel (#831).
      scanned: false,
      providerStatus: describeShipmentState(resource),
      trackingNumber: extractCarrierWaybill(resource),
      carrier: extractCarrierId(resource),
    };
  }

  async cancelShipment(input: { providerShipmentId: string }): Promise<void> {
    const commandId = deriveCommandId(`cancel:${input.providerShipmentId}`);
    const body: AllegroCancelShipmentCommandRequest = {
      commandId,
      input: { shipmentId: input.providerShipmentId },
    };

    try {
      await this.httpClient.post<unknown>(
        CANCEL_COMMANDS_PATH,
        body as unknown as Record<string, unknown>,
      );
    } catch (error) {
      throw this.toRejected(error, `cancel shipment ${input.providerShipmentId}`);
    }

    await this.pollUntilTerminal(CANCEL_COMMANDS_PATH, commandId);
  }

  async fetchLabel(input: { providerShipmentId: string }): Promise<LabelDocument> {
    // `POST /shipment-management/label` returns the label document bytes
    // directly. `pageSize` is page geometry, not a format selector — the
    // format (PDF/ZPL/EPL) follows the seller's account setting, so we forward
    // whatever `Content-Type` Allegro reports and default to PDF only when the
    // header is absent (never overwrite a real one).
    try {
      // The label resource answers 406 to the client's default
      // `application/vnd.allegro.public.v1+json` Accept (live sandbox probe);
      // it serves the document as an octet stream.
      const response = await this.httpClient.postExpectingBinary(
        LABEL_PATH,
        {
          shipmentIds: [input.providerShipmentId],
          pageSize: LABEL_PAGE_SIZE,
        },
        { headers: { Accept: 'application/octet-stream' } },
      );
      return {
        contentType: resolveLabelContentType(response.contentType, response.data),
        body: response.data,
      };
    } catch (error) {
      throw this.toRejected(error, `fetch label for ${input.providerShipmentId}`);
    }
  }

  /** Allegro issues a protocol only for DPD and DHL parcels (see `generateProtocol`). */
  issuesProtocolFor(carrier: string | null): boolean | null {
    if (carrier === null) return null;
    return carrier === 'dpd' || carrier === 'dhl';
  }

  async generateProtocol(input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    if (input.providerShipmentIds.length === 0) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'protocol.empty-batch',
        'Cannot generate a handover protocol for an empty batch',
      );
    }
    let response;
    try {
      response = await this.httpClient.postExpectingBinary(
        PROTOCOL_PATH,
        { shipmentIds: input.providerShipmentIds },
        { headers: { Accept: 'application/octet-stream' } },
      );
    } catch (error) {
      throw this.toRejected(error, `generate protocol for ${input.providerShipmentIds.length} shipment(s)`);
    }
    // Allegro issues a protocol only for DPD and DHL on Allegro Standard
    // methods; every other carrier answers 204 with no body. That is a fact
    // about the carrier, not a failed request.
    if (response.status === 204 || response.data.length === 0) {
      throw new DispatchProtocolNotSupportedException(this.connectionId);
    }
    return {
      contentType: resolveLabelContentType(response.contentType, response.data),
      body: response.data,
    };
  }

  /**
   * Windows Allegro offers for EVERY given shipment: one courier visit covers
   * the whole batch, so a window missing for one shipment is no use.
   */
  /**
   * Allegro returns no windows for InPost and books it for the day alone,
   * assigning the nearest visit ("wyznaczony zostanie najbliższy możliwy
   * termin"). For other carriers no window means no pickup that day.
   */
  acceptsDayOnlyPickup(carrier: string | null): boolean {
    return carrier === 'inpost';
  }

  async listPickupWindows(input: ListPickupWindowsInput): Promise<readonly PickupWindow[]> {
    const address = this.requirePickupAddress();
    const ids = input.providerShipmentIds;
    const perShipment = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
    for (let i = 0; i < ids.length; i += PICKUP_PROPOSALS_BATCH) {
      const body: AllegroPickupProposalsRequest = {
        shipmentIds: ids.slice(i, i + PICKUP_PROPOSALS_BATCH),
        ...(input.readyDate ? { readyDate: input.readyDate } : {}),
        address,
      };
      let items: readonly AllegroPickupProposalsResponseItem[];
      try {
        items = (
          await this.httpClient.post<AllegroPickupProposalsResponseItem[]>(
            PICKUP_PROPOSALS_PATH,
            body as unknown as Record<string, unknown>,
          )
        ).data;
      } catch (error) {
        throw this.toRejected(error, `list pickup windows for ${body.shipmentIds.length} shipment(s)`);
      }
      for (const proposal of (items ?? []).flatMap((item) => item.proposals ?? [])) {
        const keys = proposal.shipmentId ? perShipment.get(proposal.shipmentId) : undefined;
        for (const time of proposal.pickupTimes ?? []) {
          // shortcut: a date-only proposal (no minTime/maxTime) is dropped, since PickupWindow needs both; revisit if a carrier on Allegro offers only dates.
          if (keys && time.minTime && time.maxTime) keys.add(windowKey(time.date, time.minTime, time.maxTime));
        }
      }
    }
    const [first, ...rest] = [...perShipment.values()];
    if (!first) return [];
    return [...first]
      .filter((key) => rest.every((keys) => keys.has(key)))
      .map(parseWindowKey)
      .sort((a, b) => windowKey(a.date, a.from, a.to).localeCompare(windowKey(b.date, b.from, b.to)));
  }

  /** The command id below is derived from the reference, so Allegro reads a resend back (#831). */
  bookingIsIdempotent(): boolean {
    return true;
  }

  /**
   * Book a courier visit. The command id is derived from the OpenLinker pickup
   * id, so a retry reads the same command back instead of booking twice.
   * Allegro answers asynchronously; a command still running when the inline
   * poll ends comes back `requested` and the worker re-reads it.
   */
  async bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot> {
    // Allegro proposes no windows for some carriers (InPost) and then takes the
    // date alone, assigning the nearest visit itself. A booking needs a window
    // or a day; without either there is nothing to ask for.
    const date = input.window?.date ?? input.readyDate;
    if (!date) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'preflight.pickup-window-required',
        'Allegro books a courier for a proposed window or a chosen day; choose one first',
      );
    }
    const address = this.requirePickupAddress();
    const window = input.window;
    const commandId = deriveCommandId(`pickup:${input.reference}`);
    const body: AllegroCreatePickupCommandRequest = {
      commandId,
      input: {
        shipmentIds: input.providerShipmentIds,
        pickupTime: window ? { date: window.date, minTime: window.from, maxTime: window.to } : { date },
        address,
      },
    };
    try {
      await this.httpClient.post<unknown>(
        PICKUP_CREATE_COMMANDS_PATH,
        body as unknown as Record<string, unknown>,
      );
    } catch (error) {
      // COMMAND_EXISTS: this booking was already sent, so follow it instead.
      if (!isCommandExists(error)) {
        throw this.toRejected(error, `book a courier pickup for ${input.reference}`);
      }
    }
    let result: AllegroPickupCommandResult | null;
    try {
      result = await this.pollCommand<AllegroPickupCommandResult>(PICKUP_CREATE_COMMANDS_PATH, commandId);
    } catch (error) {
      throw this.toRejected(error, `read pickup command ${commandId}`);
    }
    return toPickupSnapshot(commandId, result, window);
  }

  async getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot> {
    const commandId = input.ref.commandId;
    if (!commandId) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'command.missing-command-id',
        'This Allegro pickup has no command id to read its status from',
      );
    }
    const result = await this.readCommand<AllegroPickupCommandResult>(
      PICKUP_CREATE_COMMANDS_PATH,
      commandId,
    );
    return toPickupSnapshot(commandId, result, null);
  }

  /** The courier comes to the connection's sender address (#831). */
  pickupAddress(): PickupAddress | null {
    const a = this.sender?.address;
    if (!this.sender || !a?.street || !a.city || !a.postCode) return null;
    return {
      name: this.sender.company || this.sender.name || null,
      street: [a.street, a.buildingNumber].filter(Boolean).join(' '),
      postalCode: a.postCode,
      city: a.city,
      countryCode: (a.countryCode || 'PL').toUpperCase(),
    };
  }

  /** The courier comes to the connection's sender address. */
  private requirePickupAddress(): AllegroPickupProposalsRequest['address'] {
    if (!this.sender) {
      throw new ShippingProviderRejectionException(
        'allegro',
        'preflight.missing-sender-address',
        (this.missingSenderFields.length > 0
          ? `The Allegro connection sender address (config.senderAddress) is incomplete, missing: ${this.missingSenderFields.join(', ')}; `
          : `The Allegro connection has no sender address (config.senderAddress); `) +
          'the courier pickup is booked at that address',
      );
    }
    return toAllegroSenderParty(this.sender);
  }

  private async readCommand<T = AllegroShipmentCommandResult>(
    basePath: string,
    commandId: string,
  ): Promise<T> {
    try {
      return (await this.httpClient.get<T>(`${basePath}/${commandId}`)).data;
    } catch (error) {
      throw this.toRejected(error, `read command ${commandId}`);
    }
  }

  /**
   * Poll a create/cancel command to a terminal state. `SUCCESS` returns the
   * command result; `ERROR` throws a readable `AllegroShipmentRejectedException`;
   * exhausting the bounded budget while still `IN_PROGRESS` throws
   * `AllegroShipmentPendingException` (retriable; #838 reconciles).
   */
  private async pollUntilTerminal(
    basePath: string,
    commandId: string,
  ): Promise<AllegroShipmentCommandResult> {
    const result = await this.pollCommand<AllegroShipmentCommandResult>(basePath, commandId);
    if (result?.status === 'SUCCESS') {
      return result;
    }
    if (result?.status === 'ERROR') {
      throw new ShippingProviderRejectionException(
        'allegro',
        firstAllegroErrorCode(result.errors),
        `Allegro command ${commandId} failed: ${formatCommandErrors(result.errors)}`,
        result.errors ? { errors: result.errors } : undefined,
      );
    }
    throw new AllegroShipmentPendingException(commandId);
  }

  /**
   * Read a command until it leaves IN_PROGRESS or the bounded budget ends.
   * Returns the last read (still IN_PROGRESS on exhaustion), or null when the
   * budget allows no read at all.
   */
  private async pollCommand<T extends { status: AllegroShipmentCommandStatus }>(
    basePath: string,
    commandId: string,
  ): Promise<T | null> {
    let delayMs = this.pollConfig.initialDelayMs;
    let last: T | null = null;
    for (let attempt = 0; attempt < this.pollConfig.maxAttempts; attempt++) {
      const response = await this.httpClient.get<T>(`${basePath}/${commandId}`);
      last = response.data;
      if (last.status !== 'IN_PROGRESS') {
        return last;
      }
      // IN_PROGRESS — wait, honouring a Retry-After header when present.
      const retryAfterMs = this.parseRetryAfterMs(response.headers) ?? delayMs;
      await this.sleep(Math.min(retryAfterMs, this.pollConfig.maxDelayMs));
      delayMs = Math.min(delayMs * this.pollConfig.backoffFactor, this.pollConfig.maxDelayMs);
    }
    return last;
  }

  /**
   * Wrap an Allegro HTTP failure into the typed rejection seam (#885).
   * `AllegroApiException.message` already carries the parsed Allegro error
   * summary (built by the HTTP client); non-API errors (auth, network, rate
   * limit) propagate unchanged so the worker's retry classifier can act on them.
   *
   * `providerCode` carries the HTTP status (`api.http-400`, `api.http-500`,
   * `api.http-unknown`) so structured logs / operator UI can distinguish
   * carrier-rejected payloads (4xx) from upstream availability issues (5xx)
   * at the discriminator level — the full message stays operator-readable.
   */
  private toRejected(error: unknown, context: string): Error {
    if (error instanceof AllegroApiException) {
      // Allegro's own words (`userMessage`, Polish) are what the operator can act
      // on; without them the label form only said "Allegro API error (400)".
      const errors = error.allegroErrors;
      return new ShippingProviderRejectionException(
        'allegro',
        firstAllegroErrorCode(errors) ?? `api.http-${error.statusCode ?? 'unknown'}`,
        errors?.length ? `Failed to ${context}: ${formatCommandErrors(errors)}` : `Failed to ${context}: ${error.message}`,
        errors?.length ? { errors } : undefined,
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  private parseRetryAfterMs(headers: Record<string, string>): number | null {
    const raw = headers['retry-after'];
    if (!raw) {
      return null;
    }
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Pick the first Allegro command error code to use as the rejection's
 * `providerCode`. Allegro's structured `errors[]` carries actionable codes
 * like `DELIVERY_METHOD_NOT_AVAILABLE` or `INVALID_PARCEL_DIMENSIONS`;
 * returns `null` when no errors are surfaced.
 *
 * **Multi-error semantics**: when Allegro returns more than one error, only
 * the first surfaces as the discriminator. The full array is preserved on
 * `providerDetails.errors` so operators / structured logs see every error
 * the carrier reported. The first-error discriminator is sufficient for
 * status-histogram aggregation; consumers that need to act on the full set
 * read `providerDetails.errors`.
 */
function firstAllegroErrorCode(
  errors: readonly AllegroShipmentCommandError[] | undefined,
): string | null {
  if (!errors || errors.length === 0) return null;
  const code = errors[0]?.code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}

function windowKey(date: string, from: string, to: string): string {
  return `${date}|${from}|${to}`;
}

function parseWindowKey(key: string): PickupWindow {
  const [date = '', from = '', to = ''] = key.split('|');
  return { date, from, to };
}

/** Map a pickup create-command read to the neutral booking snapshot. */
function toPickupSnapshot(
  commandId: string,
  result: AllegroPickupCommandResult | null,
  requested: PickupWindow | null,
): PickupBookingSnapshot {
  if (result?.status === 'SUCCESS') {
    return {
      status: 'confirmed',
      ref: { commandId, pickupId: result.pickupId ?? null },
      carrierPickupReference: result.carrierPickupId ?? null,
      window: requested,
      refusalReason: null,
    };
  }
  if (result?.status === 'ERROR') {
    return {
      status: 'refused',
      ref: { commandId, pickupId: null },
      carrierPickupReference: null,
      window: null,
      refusalReason: formatCommandErrors(result.errors),
    };
  }
  return {
    status: 'requested',
    ref: { commandId, pickupId: null },
    carrierPickupReference: null,
    window: null,
    refusalReason: null,
  };
}
