/**
 * Return Label Service (#4624 E5)
 *
 * Buys the label a buyer uses to send goods back: a shipment with direction
 * `return`, the buyer as sender and the merchant's pickup point as the
 * destination. It skips the outbound routing on purpose - there is no source
 * delivery method to route by, the operator names the carrier connection.
 *
 * It shares `ShipmentDispatchService`'s per-order lock and failure split: a
 * carrier rejection is `failed` and may be retried with a fresh label, any
 * other error may have bought one, so the row stays `draft` (in doubt) and a
 * retry asks the carrier by reference before it would buy again.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IReturnLabelService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { type SyncLockPort, SYNC_LOCK_TOKEN } from '@openlinker/core/sync';
import type { Shipment } from '../../domain/entities/shipment.entity';
import type { ReconciledShipment } from '../../domain/types/reconciled-shipment.types';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import { ShipmentDispatchContendedException } from '../../domain/exceptions/shipment-dispatch-contended.exception';
import { isShipmentReferenceReconciler } from '../../domain/ports/capabilities/shipment-reference-reconciler.capability';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import { isReturnLabelIssuer } from '../../domain/ports/capabilities/return-label-issuer.capability';
import { ReturnLabelUnsupportedException } from '../../domain/exceptions/return-label-unsupported.exception';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import { SHIPMENT_REPOSITORY_TOKEN } from '../../shipping.tokens';
import type { IReturnLabelService, IssueReturnLabelInput } from '../interfaces/return-label.service.interface';
import { shipmentDispatchLockKey, SHIPMENT_DISPATCH_LOCK_TTL_MS } from './shipment-dispatch-lock';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

@Injectable()
export class ReturnLabelService implements IReturnLabelService {
  private readonly logger = new Logger(ReturnLabelService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly dispatchLock: SyncLockPort,
  ) {}

  async issue(input: IssueReturnLabelInput): Promise<Shipment> {
    // Same per-order key as outbound dispatch (#1917): two clicks otherwise
    // both pass the read below and buy two paid labels.
    const lockKey = shipmentDispatchLockKey(input.orderId);
    const token = await this.dispatchLock.acquire(lockKey, SHIPMENT_DISPATCH_LOCK_TTL_MS);
    if (!token) {
      const finished = await this.findFinished(input);
      if (finished) return finished;
      throw new ShipmentDispatchContendedException(input.orderId);
    }
    try {
      return await this.issueLocked(input);
    } finally {
      try {
        await this.dispatchLock.release(lockKey, token);
      } catch (releaseError) {
        this.logger.warn(
          `Failed to release shipment-dispatch lock ${lockKey}: ` +
            `${releaseError instanceof Error ? releaseError.message : String(releaseError)}`,
        );
      }
    }
  }

  private async findFinished(input: IssueReturnLabelInput): Promise<Shipment | null> {
    const active = await this.shipments.findActiveByOrderId(input.orderId, 'return');
    return active && active.connectionId === input.connectionId && active.providerShipmentId !== null
      ? active
      : null;
  }

  private async issueLocked(input: IssueReturnLabelInput): Promise<Shipment> {
    const finished = await this.findFinished(input);
    if (finished) return finished;
    const adapter = await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
      input.connectionId,
      SHIPPING_PROVIDER_MANAGER_CAPABILITY,
    );
    if (!isReturnLabelIssuer(adapter)) {
      throw new ReturnLabelUnsupportedException(input.connectionId);
    }
    // A failed earlier attempt left a waybill-less return row; the branch-one
    // index allows one per (order, connection, direction), so reuse it.
    const prior = await this.shipments.findBranchOneByOrderAndConnection(input.orderId, input.connectionId, 'return');
    if (prior) {
      const adopted = await this.adoptByReference(prior, adapter);
      if (adopted) return adopted;
    }
    const shipment = prior
      ? await this.shipments.update(prior.id, {
          status: SHIPMENT_STATUS.Draft,
          paczkomatId: input.receivingPointId,
          parcel: input.parcel,
          errorMessage: null,
          failedAt: null,
        })
      : await this.shipments.create({
          orderId: input.orderId,
          connectionId: input.connectionId,
          direction: 'return',
          shippingMethod: 'paczkomat',
          deliveryIntent: 'pickup_point',
          paczkomatId: input.receivingPointId,
          parcel: input.parcel,
        });
    try {
      const result = await adapter.generateLabel({
        shipmentId: shipment.id,
        connectionId: input.connectionId,
        orderId: input.orderId,
        direction: 'return',
        shippingMethod: 'paczkomat',
        paczkomatId: input.receivingPointId,
        recipient: input.buyer,
        parcel: input.parcel,
      });
      return await this.shipments.update(shipment.id, {
        status: SHIPMENT_STATUS.Generated,
        providerShipmentId: result.providerShipmentId,
        trackingNumber: result.trackingNumber ?? undefined,
        labelPdfRef: result.labelPdfRef,
        serviceCode: result.serviceCode ?? null,
        ...(shipment.carrier === null && result.carrier ? { carrier: result.carrier } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Return label failed for order ${input.orderId} (shipment ${shipment.id}): ${message}`);
      if (error instanceof ShippingProviderRejectionException) {
        await this.shipments.update(shipment.id, {
          status: SHIPMENT_STATUS.Failed,
          failedAt: new Date(),
          errorMessage: message,
          providerCode: error.providerCode,
        });
      } else {
        // A timeout or 5xx may have committed at the carrier: keep the row a
        // `draft` so the retry reconciles instead of buying a second label.
        await this.shipments.update(shipment.id, { errorMessage: message });
      }
      throw error;
    }
  }

  /**
   * Ask the carrier for a label already minted under this row's reference
   * (#1917). Returns the adopted shipment, or `null` when a fresh label is
   * safe. An in-doubt row the carrier cannot be asked about is refused, not
   * bought again: this attempt charges nothing and the caller may retry.
   */
  private async adoptByReference(
    prior: Shipment,
    adapter: ShippingProviderManagerPort,
  ): Promise<Shipment | null> {
    // Under the lock a waybill-less `draft` is an in-doubt attempt, not one in
    // flight: the carrier may hold a label we never heard back about.
    const inDoubt = prior.status === SHIPMENT_STATUS.Draft;
    let existing: ReconciledShipment | null;
    try {
      if (!isShipmentReferenceReconciler(adapter)) throw new Error('the carrier offers no reference lookup');
      existing = await adapter.findShipmentByReference({ reference: prior.id });
    } catch (error) {
      if (!inDoubt) return null;
      this.logger.warn(
        `Return label ${prior.id} (order ${prior.orderId}) is in doubt and the carrier could not ` +
          `be asked about it; not buying a second label: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ShipmentDispatchContendedException(prior.orderId);
    }
    if (!existing) return null;
    this.logger.log(`Adopting carrier shipment ${existing.providerShipmentId} for return label ${prior.id}`);
    return this.shipments.update(prior.id, {
      status: SHIPMENT_STATUS.Generated,
      providerShipmentId: existing.providerShipmentId,
      trackingNumber: existing.trackingNumber ?? undefined,
      errorMessage: null,
    });
  }
}
