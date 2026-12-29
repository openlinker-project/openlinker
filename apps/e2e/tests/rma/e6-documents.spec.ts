/**
 * RMA E6 documents (#4624): the invoice correction a return proposes, with the
 * delivery charge when the operator credits it (#3290), issued in inFakt and
 * sent to the buyer by e-mail.
 *
 * Mutating and live: a Shoper sandbox order with paid delivery, an inFakt
 * sandbox invoice and correction, and the stack's Mailpit. Gated on
 * `E2E_RMA=1`; each proven cell lands in the evidence matrix.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { findOrderByNumber } from '../../src/support/rma-shopify-flow';
import {
  correctionsOf,
  createShoperOrder,
  scrappedShoperReturn,
  toCorrectionLines,
  type CorrectionPreview,
} from '../../src/support/rma-shoper-flow';

const RMA = process.env.E2E_RMA === '1';
const MAILPIT = process.env.E2E_RMA_MAILPIT_URL ?? 'http://127.0.0.1:38025';
const SHIPPING = 14.99;

interface MailpitSearch {
  messages: Array<{
    ID: string;
    Subject: string;
    To: Array<{ Address: string }>;
    Attachments: number;
  }>;
}

test.describe('RMA E6 documents (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 900_000 });

  test('E6 inFakt: the correction credits the returned unit and the delivery, then goes to the buyer by e-mail', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shoperId = await ol.connectionId('shoper');
    const infaktId = await ol.connectionId('infakt');

    const shoperOrder = await createShoperOrder(1, SHIPPING);
    const order = await ol.waitFor(`Shoper order ${shoperOrder} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId: shoperId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, shoperId, shoperOrder);
    });
    const invoice = await ol.post<{ id: string; status: string }>('/invoices', {
      connectionId: infaktId,
      orderId: order.internalOrderId,
      idempotencyKey: `rma-e2e-e6-${shoperOrder}`,
    });
    expect(invoice.body.status, JSON.stringify(invoice.body)).toBe('issued');

    const returnId = await scrappedShoperReturn(ol, order.internalOrderId, shoperId);
    const preview = await ol.get<CorrectionPreview>(`/returns/${returnId}/correction-proposal`);
    expect(preview.proposal.invoiceRecordId).toBe(invoice.body.id);
    const delivery = preview.proposal.delivery;
    expect(delivery?.status, JSON.stringify(delivery)).toBe('creditable');
    const deliveryTotal = (delivery?.candidates ?? []).reduce(
      (sum, c) => sum + c.quantity * c.unitPriceGross,
      0
    );
    expect(deliveryTotal).toBeCloseTo(SHIPPING, 2);

    // The operator ticked "Zwróć też dostawę": every delivery line goes to zero.
    const lines = [
      ...toCorrectionLines(preview),
      ...(delivery?.candidates ?? []).map((c) => ({
        originalLineNumber: c.originalLineNumber,
        newQuantity: 0,
      })),
    ];
    const corrected = await ol.post<{ id?: string; status?: string; code?: string }>(
      `/invoices/${invoice.body.id}/correct`,
      { lines, reason: 'Zwrot towaru', idempotencyKey: `rma-e2e-e6-corr-${shoperOrder}` }
    );
    let correctionId = corrected.body.id;
    if (corrected.status === 504) {
      const resolved = await ol.waitFor(
        'the in-doubt correction resolved from the inFakt task',
        async () => {
          await jobs.trigger({
            connectionId: infaktId,
            jobType: 'invoicing.pendingRecovery.sweep',
          });
          const list = await correctionsOf(ol, order.internalOrderId);
          return list.find((record) => record.status === 'issued');
        }
      );
      correctionId = resolved.id;
    } else {
      expect(corrected.status, JSON.stringify(corrected.body)).toBeLessThan(300);
    }
    expect(correctionId).toBeTruthy();

    // After the correction the delivery is no longer creditable: a second return cannot credit it twice.
    const after = await ol.get<CorrectionPreview>(`/returns/${returnId}/correction-proposal`);
    expect(after.proposal.delivery?.status).toBe('already-credited');

    const sent = await ol.post<{
      delivered?: boolean;
      recipient?: string;
      sentVia?: string;
      message?: string;
    }>(`/invoices/${correctionId}/send-email`, { locale: 'pl' });
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
    const mail = await ol.waitFor('the correction e-mail in Mailpit', async () => {
      if (sent.body.sentVia !== 'openlinker') return { provider: true };
      const response = await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent('to:jan.testowy@example.com')}`
      );
      const found = (await response.json()) as MailpitSearch;
      return found.messages.find((m) => m.Attachments > 0);
    });

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'E6-documents',
      platform: 'shoper',
      status: 'ok',
      note:
        `Shoper order ${shoperOrder} (1 unit + ${SHIPPING} delivery), inFakt invoice ${invoice.body.id}; ` +
        `correction ${correctionId} credits the unit and the delivery line(s) ` +
        `${(delivery?.candidates ?? []).map((c) => c.originalLineNumber).join(', ')}; delivery then reads ` +
        `already-credited; e-mail sent via ${sent.body.sentVia ?? '?'} to ${sent.body.recipient ?? '?'}`,
      channelResponse: { lines, sent: sent.body, mail },
    });
  });
});
