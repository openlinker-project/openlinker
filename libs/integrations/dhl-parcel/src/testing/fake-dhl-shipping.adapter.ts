/**
 * Fake DHL Parcel Polska Shipping Adapter
 *
 * In-memory DHL shipping adapter for consumer unit tests that need
 * deterministic shipping behaviour without DHL24. Runs the real adapter's
 * pre-flight validation (the same pure function), so the fake refuses exactly
 * what the real adapter refuses before calling DHL, and adds `seed*` / `clear`
 * helpers for arranging state.
 *
 * Consumed only from `*.spec.ts` via `@openlinker/integrations-dhl-parcel/testing`.
 *
 * @module libs/integrations/dhl-parcel/src/testing
 */
import type {
  DispatchProtocolReader,
  FindPickupPointsQuery,
  GenerateLabelCommand,
  GenerateLabelResult,
  LabelDocument,
  LabelDocumentReader,
  ParcelRequirements,
  ParcelRequirementsReader,
  PickupPoint,
  PickupPointFinder,
  ReconciledShipment,
  ShipmentCanceller,
  ShipmentReferenceReconciler,
  ShippingMethod,
  ShippingProviderManagerPort,
  TrackingSnapshot,
} from '@openlinker/core/shipping';
import {
  DHL_SUPPORTED_METHODS,
  toGenerateLabelResult,
  validateGenerateLabelCommand,
} from '../infrastructure/mappers/dhl-shipment.mapper';

const PDF_MAGIC = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF

export class FakeDhlShippingAdapter
  implements
    ShippingProviderManagerPort,
    LabelDocumentReader,
    PickupPointFinder,
    ShipmentCanceller,
    DispatchProtocolReader,
    ShipmentReferenceReconciler,
    ParcelRequirementsReader
{
  private counter = 0;
  private seededFailure: Error | null = null;
  private seededPoints: PickupPoint[] = [];
  private seededTracking: TrackingSnapshot = { status: 'generated', carrier: 'dhl' };
  /** reference -> shipment id, for `findShipmentByReference`. */
  private readonly byReference = new Map<string, string>();
  private readonly cancelled = new Set<string>();

  getSupportedMethods(): readonly ShippingMethod[] {
    return DHL_SUPPORTED_METHODS;
  }

  getParcelRequirements(method: ShippingMethod): ParcelRequirements {
    return { requiresDimensions: DHL_SUPPORTED_METHODS.includes(method) };
  }

  generateLabel(cmd: GenerateLabelCommand): Promise<GenerateLabelResult> {
    return this.run(() => {
      validateGenerateLabelCommand(cmd);
      const shipmentId = String(90_000_000_000 + (this.counter += 1));
      this.byReference.set(cmd.shipmentId, shipmentId);
      return toGenerateLabelResult(shipmentId, cmd.shippingMethod);
    });
  }

  fetchLabel(_input: { providerShipmentId: string }): Promise<LabelDocument> {
    return this.run(() => ({ contentType: 'application/pdf', body: PDF_MAGIC }));
  }

  getTracking(_input: { providerShipmentId: string }): Promise<TrackingSnapshot> {
    return this.run(() => this.seededTracking);
  }

  findPickupPoints(_query: FindPickupPointsQuery): Promise<PickupPoint[]> {
    return Promise.resolve([...this.seededPoints]);
  }

  cancelShipment(input: { providerShipmentId: string }): Promise<void> {
    return this.run(() => {
      this.cancelled.add(input.providerShipmentId);
    });
  }

  generateProtocol(_input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    return this.run(() => ({ contentType: 'application/pdf', body: PDF_MAGIC }));
  }

  findShipmentByReference(input: { reference: string }): Promise<ReconciledShipment | null> {
    const shipmentId = this.byReference.get(input.reference);
    return Promise.resolve(
      shipmentId && !this.cancelled.has(shipmentId)
        ? { providerShipmentId: shipmentId, trackingNumber: shipmentId }
        : null,
    );
  }

  // --- test helpers ----------------------------------------------------------

  /** Make every following call (except point search and reference lookup) throw `error`. */
  seedFailure(error: Error): void {
    this.seededFailure = error;
  }

  seedPickupPoints(points: readonly PickupPoint[]): void {
    this.seededPoints = [...points];
  }

  seedTracking(snapshot: TrackingSnapshot): void {
    this.seededTracking = snapshot;
  }

  /** Shipment ids `cancelShipment` has been called with. */
  cancelledShipmentIds(): string[] {
    return [...this.cancelled];
  }

  clear(): void {
    this.counter = 0;
    this.seededFailure = null;
    this.seededPoints = [];
    this.seededTracking = { status: 'generated', carrier: 'dhl' };
    this.byReference.clear();
    this.cancelled.clear();
  }

  /** Run `work` unless a failure is seeded; a throw becomes a rejected promise, as from the real adapter. */
  private run<T>(work: () => T): Promise<T> {
    if (this.seededFailure) {
      return Promise.reject(this.seededFailure);
    }
    try {
      return Promise.resolve(work());
    } catch (error) {
      return Promise.reject(error);
    }
  }
}
