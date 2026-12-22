/**
 * Return Label Service (#4624 E5)
 *
 * Buys the label a buyer uses to send goods back: a shipment with direction
 * `return`, the buyer as sender and the merchant's pickup point as the
 * destination. It skips the outbound routing on purpose - there is no source
 * delivery method to route by, the operator names the carrier connection.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IReturnLabelService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import { isReturnLabelIssuer } from '../../domain/ports/capabilities/return-label-issuer.capability';
import { ReturnLabelUnsupportedException } from '../../domain/exceptions/return-label-unsupported.exception';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import { SHIPMENT_REPOSITORY_TOKEN } from '../../shipping.tokens';
import type { IReturnLabelService, IssueReturnLabelInput } from '../interfaces/return-label.service.interface';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

@Injectable()
export class ReturnLabelService implements IReturnLabelService {
  private readonly logger = new Logger(ReturnLabelService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
  ) {}

  async issue(input: IssueReturnLabelInput): Promise<Shipment> {
    const active = await this.shipments.findActiveByOrderId(input.orderId, 'return');
    if (active && active.connectionId === input.connectionId && active.providerShipmentId !== null) {
      return active;
    }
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
      await this.shipments.update(shipment.id, {
        status: SHIPMENT_STATUS.Failed,
        failedAt: new Date(),
        errorMessage: message,
        providerCode: error instanceof ShippingProviderRejectionException ? error.providerCode : null,
      });
      throw error;
    }
  }
}
