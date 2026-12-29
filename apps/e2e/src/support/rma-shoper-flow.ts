/**
 * Shoper + inFakt helpers for the RMA e2e (#4624): a Shoper order through the
 * shop's REST API, an operator return written off so it proposes a correction,
 * and the correction lines a proposal implies.
 *
 * @module apps/e2e/src/support
 */
import { expect } from '@playwright/test';
import type { RmaOl } from './rma-ol';

export interface CorrectionPreview {
  outcome: string;
  proposal: {
    invoiceRecordId: string;
    lines: Array<{ selectedOriginalLineNumber: number | null; newQuantity: number | null }>;
    delivery?: {
      status: string;
      candidates: Array<{ originalLineNumber: number; quantity: number; unitPriceGross: number }>;
    };
  };
}

export function toCorrectionLines(
  preview: CorrectionPreview
): Array<{ originalLineNumber: number; newQuantity: number }> {
  return preview.proposal.lines.flatMap((line) =>
    line.selectedOriginalLineNumber === null || line.newQuantity === null
      ? []
      : [{ originalLineNumber: line.selectedOriginalLineNumber, newQuantity: line.newQuantity }]
  );
}

export async function correctionsOf(
  ol: RmaOl,
  internalOrderId: string
): Promise<Array<{ id: string; status: string }>> {
  const page = await ol.get<{
    items: Array<{ id: string; status: string; documentType: string; orderId: string }>;
  }>(`/invoices?limit=100`);
  return page.items.filter(
    (record) => record.orderId === internalOrderId && record.documentType === 'corrected'
  );
}

/** An operator return of one unit, received and written off, so it proposes a correction. */
export async function scrappedShoperReturn(
  ol: RmaOl,
  internalOrderId: string,
  sourceConnectionId: string
): Promise<string> {
  const recorded = await ol.post<{ returnId: string }>('/returns/record', {
    internalOrderId,
    sourceConnectionId,
    lines: [
      { sku: process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO', reason: 'other', quantityAdvised: 1 },
    ],
  });
  expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);
  const detail = await ol.get<{ lines: Array<{ id: string }> }>(
    `/returns/${recorded.body.returnId}`
  );
  const lineId = detail.lines[0]?.id ?? '';
  await ol.post(`/returns/${recorded.body.returnId}/lines/${lineId}/receive`, { quantity: 1 });
  await ol.post(`/returns/${recorded.body.returnId}/lines/${lineId}/dispose`, {
    quantity: 1,
    disposition: 'scrap',
  });
  return recorded.body.returnId;
}

/** A Shoper order through the shop's REST API, for the product the matrix uses. Returns its number. */
export async function createShoperOrder(quantity: number, shippingCost = 0): Promise<string> {
  const base = process.env.E2E_SHOPER_URL;
  const token = process.env.E2E_SHOPER_TOKEN;
  if (!base || !token) {
    throw new Error('E2E_SHOPER_URL / E2E_SHOPER_TOKEN are not set');
  }
  const address = {
    firstname: 'Jan',
    lastname: 'Testowy',
    street1: 'ul. Długa 1',
    city: 'Kraków',
    postcode: '31-147',
    country_code: 'PL',
    phone: '500600700',
  };
  const response = await fetch(`${base}/webapi/rest/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: 6,
      email: 'jan.testowy@example.com',
      status_id: 2,
      currency_id: 1,
      shipping_id: 1,
      payment_id: 1,
      lang_id: 1,
      shipping_tax_id: 1,
      shipping_cost: shippingCost,
      notes: 'RMA e2e #4624',
      billing_address: address,
      delivery_address: address,
      products: [
        {
          stock_id: Number(process.env.E2E_RMA_SHOPER_STOCK_ID ?? 219),
          quantity,
          price: 42,
          name: 'Sylveco krem pod oczy łagodzący',
          code: process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO',
          tax_value: 23,
          unit: 'szt.',
        },
      ],
    }),
  });
  const body = (await response.json()) as unknown;
  if (!response.ok || typeof body !== 'number') {
    throw new Error(`Shoper order create failed: HTTP ${response.status} ${JSON.stringify(body)}`);
  }
  return String(body);
}
