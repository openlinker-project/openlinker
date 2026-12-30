/**
 * InPost Von Halsky Fulfillment Reader
 *
 * What InPost says about the parcels of one order. InPost links a parcel to its
 * order by itself, and has no call for a tracking number, so
 * `delivery.parcels[].trackingNumber` is the only proof that a parcel linked.
 *
 * The `status` of a parcel is not read: InPost deprecated it, and it can be
 * `UNKNOWN`. A parcel is on the order as soon as its label exists, so
 * `dispatched` means "InPost shows a parcel", not "the courier has it".
 *
 * An order whose parcels cannot be read in full reports `waybills: null`. An
 * empty list would say that InPost shows no parcel.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  unavailableSourceFulfillmentReadback,
  type SourceFulfillmentReadback,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';

export class VonHalskyFulfillmentReader {
  private readonly logger = new Logger(VonHalskyFulfillmentReader.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
  ) {}

  /** Never throws: core reads a failure as "no answer" and keeps the last known one. */
  async read(externalOrderId: string): Promise<SourceFulfillmentReadback> {
    try {
      return toReadback(
        await this.client.get(
          vonHalskyOrganizationPath(
            this.organizationId,
            `/orders/${encodeURIComponent(externalOrderId)}`,
          ),
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Could not read the parcels of the InPost Von Halsky order ${externalOrderId} ` +
          `[connectionId=${this.connectionId}]: ${error instanceof Error ? error.message : String(error)}`,
      );
      return unavailableSourceFulfillmentReadback('InPost did not answer for this order.');
    }
  }
}

function toReadback(answer: unknown): SourceFulfillmentReadback {
  const order = readJsonObject(answer);
  const numbers = readTrackingNumbers(readJsonObject(order?.delivery)?.parcels);
  return {
    outcome: 'read',
    rawStatus: readJsonText(order?.status),
    dispatched: numbers === null ? null : numbers.length > 0,
    waybills: numbers === null ? null : numbers.map((waybill) => ({ waybill })),
  };
}

function readTrackingNumbers(parcels: unknown): string[] | null {
  if (!Array.isArray(parcels)) {
    return null;
  }
  const numbers = parcels.flatMap(
    (parcel: unknown) => readJsonText(readJsonObject(parcel)?.trackingNumber) ?? [],
  );
  return numbers.length === parcels.length ? numbers : null;
}
