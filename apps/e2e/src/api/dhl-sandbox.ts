/**
 * DHL24 WebAPI v2 sandbox client for the e2e suite (#4512).
 *
 * The DHL suite talks to the sandbox directly for what OpenLinker does not
 * expose: reading back what a shipment was booked with (`getLabelsData` -
 * service point, COD, insurance, reference), listing the account's shipments
 * for a day (`getMyShipments`, to prove a cancel removed one and a reconcile
 * created none), and planting a shipment under an OpenLinker-style reference
 * (`createShipments`) so the reconciler has an orphan to adopt.
 *
 * SOAP over plain `fetch` with string envelopes and regex extraction: the
 * responses are compact and flat enough, and the e2e package carries no XML
 * parser. The namespace IS the endpoint URL on DHL's side.
 *
 * Configured from env; the suite skips when any of these is absent:
 * `DHL_SANDBOX_USERNAME`, `DHL_SANDBOX_PASSWORD`, `DHL_SANDBOX_ACCOUNT_NUMBER`.
 *
 * @module api
 */

const SANDBOX_NS = 'https://sandbox.dhl24.com.pl/webapi2/provider/service.html?ws=1';

export interface DhlSandboxEnv {
  readonly username: string;
  readonly password: string;
  /** 7-digit customer number (SAP) billed for every shipment. */
  readonly accountNumber: string;
}

export interface DhlSandboxShipment {
  readonly shipmentId: string;
  readonly created: string | null;
}

/** The `getLabelsData` fields the suite asserts on. */
export interface DhlSandboxLabelData {
  readonly shipmentId: string;
  readonly reference: string | null;
  readonly shipmentDate: string | null;
  readonly product: string | null;
  /** Label header DHL prints: `DHL PUNKT ODBIORU` for a POP point, `DHL AUTOMAT` for a DHL BOX locker. */
  readonly labelHeader: string | null;
  readonly servicePointAccountNumber: string | null;
  readonly collectOnDelivery: boolean;
  readonly collectOnDeliveryValue: string | null;
  readonly insurance: boolean;
  readonly insuranceValue: string | null;
}

/** Sender block for a planted shipment (same shape as the connection's `senderAddress`). */
export interface DhlSandboxSender {
  readonly company?: string;
  readonly name?: string;
  readonly street: string;
  readonly houseNumber: string;
  readonly city: string;
  readonly postalCode: string;
  readonly phone: string;
  readonly email?: string;
}

export function readDhlSandboxEnv(): DhlSandboxEnv | null {
  const username = process.env.DHL_SANDBOX_USERNAME?.trim();
  const password = process.env.DHL_SANDBOX_PASSWORD;
  const accountNumber = process.env.DHL_SANDBOX_ACCOUNT_NUMBER?.trim();
  if (!username || !password || !accountNumber) {
    return null;
  }
  return { username, password, accountNumber };
}

/** `YYYY-MM-DD` in Europe/Warsaw, the calendar DHL dates shipments in. */
export function warsawToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(now);
}

/** Today on a weekday, else the next Monday (DHL accepts today plus two business days). */
export function dhlShipmentDate(now: Date = new Date()): string {
  const today = warsawToday(now);
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const skip = day === 6 ? 2 : day === 0 ? 1 : 0;
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + skip);
  return date.toISOString().slice(0, 10);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function el(name: string, value: string | number | boolean | undefined): string {
  return value === undefined || value === ''
    ? ''
    : `<${name}>${escapeXml(String(value))}</${name}>`;
}

/** Inner text of the first `<name>`, or null when absent, empty or `xsi:nil`. */
function tag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return match && match[1] !== '' ? match[1] : null;
}

/** The first `<name>...</name>` block, or '' when absent. */
function block(xml: string, name: string): string {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? match[1] : '';
}

/**
 * Top-level result items. A label-data item nests its own `<item>`s under
 * `pieceList`, so items are split on `<item><shipmentId>`, which only a
 * shipment-level item starts with.
 */
function shipmentItems(xml: string): string[] {
  return xml.split(/<item>\s*(?=<shipmentId>)/).slice(1);
}

export class DhlSandbox {
  constructor(private readonly env: DhlSandboxEnv) {}

  get accountNumber(): string {
    return this.env.accountNumber;
  }

  /** Shipments the account created between two dates (inclusive), every page. */
  async getMyShipments(from: string, to: string): Promise<DhlSandboxShipment[]> {
    const seen = new Map<string, DhlSandboxShipment>();
    let offset = 0;
    for (let page = 0; page < 20; page++) {
      const xml = await this.call(
        'getMyShipments',
        el('createdFrom', from) + el('createdTo', to) + el('offset', offset)
      );
      const items = shipmentItems(xml);
      const before = seen.size;
      for (const item of items) {
        const shipmentId = tag(item, 'shipmentId');
        if (shipmentId) {
          seen.set(shipmentId, { shipmentId, created: tag(item, 'created') });
        }
      }
      // An empty page ends the list; a page of known ids means DHL ignored the offset.
      if (seen.size === before) {
        break;
      }
      offset += items.length;
    }
    return [...seen.values()];
  }

  async getMyShipmentsCount(from: string, to: string): Promise<number> {
    const xml = await this.call(
      'getMyShipmentsCount',
      el('createdFrom', from) + el('createdTo', to)
    );
    return Number(tag(xml, 'getMyShipmentsCountResult') ?? Number.NaN);
  }

  async getLabelsData(shipmentIds: readonly string[]): Promise<DhlSandboxLabelData[]> {
    const xml = await this.call(
      'getLabelsData',
      `<itemsToLabelData>${shipmentIds.map((id) => `<item>${el('shipmentId', id)}</item>`).join('')}</itemsToLabelData>`
    );
    return shipmentItems(xml).map((item) => {
      const service = block(item, 'service');
      const servicepoint = block(item, 'servicepoint');
      return {
        shipmentId: tag(item, 'shipmentId') ?? '',
        reference: tag(item, 'reference'),
        shipmentDate: tag(block(item, 'shipmentTime'), 'shipmentDate'),
        product: tag(service, 'product'),
        labelHeader: tag(item, 'labelHeader'),
        servicePointAccountNumber: tag(servicepoint, 'servicePointAccountNumber'),
        collectOnDelivery: tag(service, 'collectOnDelivery') === 'true',
        collectOnDeliveryValue: tag(service, 'collectOnDeliveryValue'),
        insurance: tag(service, 'insurance') === 'true',
        insuranceValue: tag(service, 'insuranceValue'),
      };
    });
  }

  /**
   * Book one courier (AH) shipment directly at DHL, as if OpenLinker had sent
   * it and lost the response. Returns the DHL shipment id.
   */
  async createShipments(input: { reference: string; sender: DhlSandboxSender }): Promise<string> {
    const { sender } = input;
    const digits = (postcode: string): string => postcode.replace(/\D/g, '');
    const shipper =
      el('name', sender.company || sender.name) +
      el('postalCode', digits(sender.postalCode)) +
      el('city', sender.city) +
      el('street', sender.street) +
      el('houseNumber', sender.houseNumber) +
      el('contactPerson', sender.name) +
      el('contactPhone', sender.phone) +
      el('contactEmail', sender.email);
    const receiver =
      el('country', 'PL') +
      el('addressType', 'C') +
      el('name', 'Anna Odbiorca') +
      el('postalCode', '30001') +
      el('city', 'Kraków') +
      el('street', 'Rynek Główny') +
      el('houseNumber', '1') +
      el('contactPerson', 'Anna Odbiorca') +
      el('contactPhone', '600700800') +
      el('contactEmail', 'anna@example.com');
    const piece =
      el('type', 'PACKAGE') +
      el('width', 15) +
      el('height', 10) +
      el('length', 20) +
      el('weight', 1) +
      el('quantity', 1) +
      el('nonStandard', false);
    const item = (shipmentDate: string): string =>
      `<shipper>${shipper}</shipper>` +
      `<receiver>${receiver}</receiver>` +
      `<pieceList><item>${piece}</item></pieceList>` +
      `<payment>${el('paymentMethod', 'BANK_TRANSFER') + el('payerType', 'SHIPPER') + el('accountNumber', this.env.accountNumber)}</payment>` +
      `<service>${el('product', 'AH')}</service>` +
      el('shipmentDate', shipmentDate) +
      el('content', 'Towar') +
      el('reference', input.reference) +
      el('skipRestrictionCheck', false);
    const create = (date: string): Promise<string> =>
      this.call('createShipments', `<shipments><item>${item(date)}</item></shipments>`);
    let xml: string;
    try {
      xml = await create(dhlShipmentDate());
    } catch (error) {
      // After DHL's daily cutoff today is no longer bookable; fault 106 lists
      // the dates that are, so retry once with the first of them, exactly as
      // the adapter does.
      const allowed = /dostępne terminy to: (\d{4}-\d{2}-\d{2})/.exec(String(error))?.[1];
      if (!allowed) throw error;
      xml = await create(allowed);
    }
    const shipmentId = tag(xml, 'shipmentId');
    if (!shipmentId) {
      throw new Error(`DHL sandbox createShipments returned no shipmentId: ${xml.slice(0, 500)}`);
    }
    return shipmentId;
  }

  /** Delete shipments; returns the ids DHL confirmed. Never throws on a per-item refusal. */
  async deleteShipments(shipmentIds: readonly string[]): Promise<string[]> {
    if (shipmentIds.length === 0) {
      return [];
    }
    const xml = await this.call(
      'deleteShipments',
      `<shipments>${shipmentIds.map((id) => el('item', id)).join('')}</shipments>`
    );
    return xml
      .split(/<item>\s*(?=<id>)/)
      .slice(1)
      .filter((item) => tag(item, 'result') === 'true')
      .map((item) => tag(item, 'id') ?? '');
  }

  private async call(method: string, inner: string): Promise<string> {
    const auth = `<authData>${el('username', this.env.username)}${el('password', this.env.password)}</authData>`;
    const envelope =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="${SANDBOX_NS}">` +
      `<soapenv:Body><ns:${method}>${auth}${inner}</ns:${method}></soapenv:Body></soapenv:Envelope>`;
    const response = await fetch(SANDBOX_NS, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: `"${SANDBOX_NS}#${method}"`,
      },
      body: envelope,
    });
    const xml = await response.text();
    const faultCode = tag(xml, 'faultcode');
    if (faultCode !== null) {
      throw new Error(`DHL sandbox ${method}: fault ${faultCode} ${tag(xml, 'faultstring') ?? ''}`);
    }
    if (!response.ok) {
      throw new Error(`DHL sandbox ${method}: HTTP ${response.status} ${xml.slice(0, 500)}`);
    }
    return xml;
  }
}
