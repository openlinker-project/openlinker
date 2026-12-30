/**
 * A2 — Dispatch Shipment Executor (#4472)
 *
 * "Buy the shipping label". Composes the pieces the label-on-accept job
 * (`FulfillmentWorkAutoDispatchHandler`, #3340) already ships, so an
 * automation buys a label the same way that job does:
 *
 * - the order is rebuilt from its snapshot (`orderFromReadySnapshot`, buyer
 *   not required - a label needs an address, not a buyer profile);
 * - the recipient and locker come from `resolveOrderDispatchTarget`;
 * - the parcel weight is the sum of the PHYSICAL lines' variant weights (a
 *   bundle as its components, ADR-083; `resolveAutoDispatchParcel`) with the
 *   routing rule's parcel profile; an
 *   item with no weight REFUSES rather than guessing what the carrier charges;
 * - a carrier that declares it needs an explicit box, with no box on the rule,
 *   REFUSES before the carrier is called (#3651's `no-dimensions` preflight),
 *   so the step says what to fix instead of passing on the carrier's words;
 * - `IShipmentDispatchService.dispatch` resolves the carrier from routing and
 *   reuses an active shipment, so the step never buys a second label.
 *
 * **The step's carrier must be the one routing picks.** The rule names a
 * carrier; the seam ships through routing. When they disagree the step buys
 * nothing and says so, rather than charging a carrier the operator did not pick.
 *
 * @module libs/core/src/automation/application/services/executors
 * @implements {AutomationActionExecutorPort}
 */
import { Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';

import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import type { IOrderRecordService, orderFromReadySnapshot } from '@openlinker/core/orders';
import type { IProductsService } from '@openlinker/core/products';
import type {
  DeliveryIntent,
  IShipmentDispatchService,
  ShipmentDispatchInput,
  ShippingProviderManagerPort,
  findMissingParcelRequirement,
  isParcelRequirementsReader,
  mergeAutoDispatchParcelOptions,
  resolveAutoDispatchParcel,
  resolveCarrierMethod,
  resolveOrderDispatchTarget,
} from '@openlinker/core/shipping';

import type {
  AutomationActionExecutionInput,
  AutomationActionExecutorPort,
} from '../../../domain/ports/automation-action-executor.port';
import {
  ATTRIBUTION_OPENLINKER,
  type AutomationStepReasonCode,
  type AutomationStepResult,
} from '../../../domain/types/automation-step-result.types';
import { AutomationDelegateResolverService } from '../automation-delegate-resolver.service';

type Step = { stepIndex: number; action: 'dispatch-shipment' };

@Injectable()
export class DispatchShipmentExecutorService implements AutomationActionExecutorPort {
  private readonly logger = new Logger(DispatchShipmentExecutorService.name);

  constructor(private readonly delegates: AutomationDelegateResolverService) {}

  async execute(input: AutomationActionExecutionInput): Promise<AutomationStepResult> {
    const action = input.action;
    if (action.action !== 'dispatch-shipment') throw new Error(`DispatchShipmentExecutorService cannot run "${action.action}"`);
    const step: Step = { stepIndex: input.stepIndex, action: 'dispatch-shipment' };
    if (input.facts.subjectKind !== 'order') {
      return nothing(step, 'shipment-not-for-return', `Nothing to ship: this automation fired about a ${input.facts.subjectKind}.`);
    }

    const records = this.delegates.resolve<IOrderRecordService>({ barrel: '@openlinker/core/orders', tokenName: 'ORDER_RECORD_SERVICE_TOKEN' });
    const routing = this.delegates.resolve<IFulfillmentRoutingService>({ barrel: '@openlinker/core/mappings', tokenName: 'FULFILLMENT_ROUTING_SERVICE_TOKEN' });
    const products = this.delegates.resolve<IProductsService>({ barrel: '@openlinker/core/products', tokenName: 'PRODUCTS_SERVICE_TOKEN' });
    const shipping = this.delegates.resolve<IShipmentDispatchService>({ barrel: '@openlinker/core/shipping', tokenName: 'SHIPMENT_DISPATCH_SERVICE_TOKEN' });
    const fromSnapshot = this.delegates.resolveExport<typeof orderFromReadySnapshot>('@openlinker/core/orders', 'orderFromReadySnapshot');
    const target = this.delegates.resolveExport<typeof resolveOrderDispatchTarget>('@openlinker/core/shipping', 'resolveOrderDispatchTarget');
    const weigh = this.delegates.resolveExport<typeof resolveAutoDispatchParcel>('@openlinker/core/shipping', 'resolveAutoDispatchParcel');
    const parcelOptions = this.delegates.resolveExport<typeof mergeAutoDispatchParcelOptions>('@openlinker/core/shipping', 'mergeAutoDispatchParcelOptions');
    if (!records || !routing || !products || !shipping || !fromSnapshot || !target || !weigh || !parcelOptions) {
      return failed(step, 'shipment-unavailable', 'Shipping is not available in this process, so no label was bought.');
    }

    const orderId = input.facts.subjectId;
    try {
      const record = await records.getOrderRecord(orderId);
      if (record === null) return failed(step, 'shipment-order-missing', 'The order could not be found, so no label was bought.');
      const resolution = await routing.resolve({
        sourceConnectionId: record.sourceConnectionId,
        sourceDeliveryMethodId: record.sourceDeliveryMethodId,
        deliveryKind: record.deliveryKind,
      });
      if (resolution.processorKind === 'omp_fulfilled') {
        return nothing(step, 'shipment-marketplace-ships', 'The marketplace ships this order itself, so no label was bought.');
      }
      if (resolution.processorConnectionId !== action.carrierId) {
        return failed(
          step,
          'shipment-other-carrier',
          'Shipping rules send this order with a different carrier than the step names, so no label was bought. Change the step or the shipping rules.',
        );
      }

      const order = fromSnapshot(record, { requireBuyer: false });
      // Physical lines (ADR-083): a bundle weighs as its components, never as the listing.
      const lines = record.physicalItems.map((item) => ({
        productVariantId: item.variantId ?? '',
        totalQuantity: item.quantity,
        cancelledQuantity: 0,
      }));
      const variantIds = Array.from(new Set(lines.map((l) => l.productVariantId).filter((id) => id !== '')));
      const variants = variantIds.length === 0 ? [] : await products.getVariantsByIds(variantIds);
      const parcel = weigh(
        lines,
        new Map(variants.map((v) => [v.id, v.weightGrams])),
        parcelOptions(resolution.parcelProfile, {}),
      );
      if (parcel === null) {
        return failed(step, 'shipment-no-weight', 'An item in the order has no weight, so no label was bought. Add the weight on the product.');
      }
      const { deliveryIntent, recipient, paczkomatId } = target(order);
      if (recipient === null) {
        return failed(step, 'shipment-no-address', 'The order has no address a parcel can go to, so no label was bought.');
      }
      const missing = await this.findMissingRequirement(action.carrierId, deliveryIntent, parcel);
      if (missing === 'template') {
        return failed(
          step,
          'shipment-no-template',
          'The carrier needs a parcel size (for example a locker size) and the shipping rule gives none, so no label was bought. Set the size on the shipping rule.'
        );
      }
      if (missing === 'dimensions') {
        return failed(
          step,
          'shipment-no-dimensions',
          'The carrier needs the parcel size and the shipping rule gives none, so no label was bought. Set a box on the shipping rule.',
        );
      }

      const result = await shipping.dispatch({
        sourceConnectionId: record.sourceConnectionId,
        sourceDeliveryMethodId: record.sourceDeliveryMethodId,
        deliveryIntent,
        paczkomatId,
        orderId,
        recipient,
        parcel,
        ...(action.cashOnDelivery
          ? { cod: { amount: order.totals.total.toFixed(2), currency: order.totals.currency } }
          : {}),
        ...(action.serviceId ? { providerServiceId: action.serviceId } : {}),
      });
      if (result.kind === 'omp_fulfilled') {
        return nothing(step, 'shipment-marketplace-ships', 'The marketplace ships this order itself, so no label was bought.');
      }
      return { ...step, status: 'done', reasonCode: 'shipment-label-bought', detail: 'Bought the shipping label.' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Automation "${input.rule.name}" (${input.rule.id}) dispatch-shipment failed for order ${orderId}: ${message}`);
      return {
        ...step,
        status: 'failed',
        reasonCode: 'shipment-failed',
        detail: `Buying the label failed: ${message}`,
        report: { attributedTo: ATTRIBUTION_OPENLINKER, message },
      };
    }
  }

  /** #3651's label-on-accept preflight; when it cannot be asked, the carrier decides as before. */
  private async findMissingRequirement(
    carrierId: string,
    deliveryIntent: DeliveryIntent,
    parcel: NonNullable<ShipmentDispatchInput['parcel']>,
  ): Promise<ReturnType<typeof findMissingParcelRequirement>> {
    const integrations = this.delegates.resolve<IIntegrationsService>({ barrel: '@openlinker/core/integrations', tokenName: 'INTEGRATIONS_SERVICE_TOKEN' });
    const isReader = this.delegates.resolveExport<typeof isParcelRequirementsReader>('@openlinker/core/shipping', 'isParcelRequirementsReader');
    const methodFor = this.delegates.resolveExport<typeof resolveCarrierMethod>('@openlinker/core/shipping', 'resolveCarrierMethod');
    const missing = this.delegates.resolveExport<typeof findMissingParcelRequirement>('@openlinker/core/shipping', 'findMissingParcelRequirement');
    if (!integrations || !isReader || !methodFor || !missing) return null;
    try {
      const adapter = await integrations.getCapabilityAdapter<ShippingProviderManagerPort>(carrierId, 'ShippingProviderManager');
      if (!isReader(adapter)) return null;
      const method = methodFor(deliveryIntent, adapter.getSupportedMethods());
      return method === null ? null : missing(parcel, adapter.getParcelRequirements(method));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Parcel requirements of carrier ${carrierId} could not be read, so the carrier decides: ${message}`);
      return null;
    }
  }
}

function nothing(step: Step, reasonCode: AutomationStepReasonCode, detail: string): AutomationStepResult {
  return { ...step, status: 'nothing-to-do', reasonCode, detail };
}

function failed(step: Step, reasonCode: AutomationStepReasonCode, message: string): AutomationStepResult {
  return { ...step, status: 'failed', reasonCode, detail: message, report: { attributedTo: ATTRIBUTION_OPENLINKER, message } };
}
