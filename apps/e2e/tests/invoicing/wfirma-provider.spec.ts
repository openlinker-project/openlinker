/**
 * Invoicing: wFirma provider run (#4744)
 *
 * The operator's path against a real wFirma account: connect in the setup
 * form, issue an invoice for an order, ask for it again, and issue a correction
 * from the order page. Not run yet: it waits for an application key (#4744).
 *
 * wFirma has no sandbox and sends to production KSeF. Run this ONLY against a
 * separate test company with KSeF switched off: every run leaves one invoice and
 * one correction in it.
 *
 * Self-configuring, skips without:
 *   - `OL_WFIRMA_ACCESS_KEY`, `OL_WFIRMA_SECRET_KEY`, `OL_WFIRMA_APP_KEY` and
 *     `OL_WFIRMA_COMPANY_ID`;
 *   - `OL_WFIRMA_KSEF_OFF=yes`: the operator checked that KSeF is off there;
 *   - `E2E_ORDER_ID`: an order with a buyer address and VAT rates and no sales
 *     document yet.
 *
 * @module tests/invoicing
 */
import { test, expect } from '../../src/fixtures/test';

const KEYS = {
  'Access key (accessKey)': process.env.OL_WFIRMA_ACCESS_KEY?.trim() ?? '',
  'Secret key (secretKey)': process.env.OL_WFIRMA_SECRET_KEY?.trim() ?? '',
  'Application key (appKey)': process.env.OL_WFIRMA_APP_KEY?.trim() ?? '',
};
const COMPANY_ID = process.env.OL_WFIRMA_COMPANY_ID?.trim();
const KSEF_OFF = process.env.OL_WFIRMA_KSEF_OFF === 'yes';

test.describe('invoicing: wFirma provider run', () => {
  test('connects, issues once, and corrects from the order', async ({ api, env, page }, testInfo) => {
    test.skip(!COMPANY_ID || Object.values(KEYS).includes(''), 'the OL_WFIRMA_* keys are not set');
    test.skip(!KSEF_OFF, 'OL_WFIRMA_KSEF_OFF is not "yes": wFirma would send to production KSeF');
    test.skip(!env.orderId, 'E2E_ORDER_ID is not set');
    test.setTimeout(180_000);
    const orderId = env.orderId!;
    const name = `wFirma e2e ${Date.now()}`;
    const shot = async (label: string): Promise<void> => {
      await testInfo.attach(label, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    };

    await page.goto('/connections/new/wfirma');
    await page.getByLabel('Connection name').fill(name);
    for (const [label, key] of Object.entries(KEYS)) await page.getByLabel(label).fill(key);
    await page.getByLabel('Company ID in wFirma').fill(COMPANY_ID!);
    await page.getByRole('button', { name: 'Connect wFirma' }).click();
    await expect(page.getByText('Connection works')).toBeVisible();
    const accounts = page.getByLabel('Bank account for transfer invoices');
    await accounts.selectOption({ index: 1 });
    await shot('setup');

    const connection = (await api.connections.list({ platformType: 'wfirma' })).find(
      (candidate) => candidate.name === name,
    );
    expect(connection, 'the created connection').toBeTruthy();
    // The keys are write-only: no read of the connection may carry them.
    for (const key of Object.values(KEYS)) expect(JSON.stringify(connection)).not.toContain(key);
    await expect
      .poll(async () => (await api.connections.getById(connection!.id)).config)
      .toMatchObject({ companyId: COMPANY_ID, bankAccount: { accountNumber: expect.any(String) } });

    try {
      await page.getByRole('button', { name: 'Go to connection' }).click();
      await expect(page).toHaveURL(new RegExp(`/connections/${connection!.id}`));

      const issued = await api.invoices.issue({ connectionId: connection!.id, orderId });
      expect(issued.status).toBe('issued');
      expect(issued.providerInvoiceNumber).toBeTruthy();
      // OpenLinker refuses the second request itself, so the order keeps one document.
      await expect(
        api.invoices.issue({ connectionId: connection!.id, orderId }),
      ).rejects.toThrow(/HTTP 409/);
      expect((await api.invoices.getForOrder(orderId, connection!.id)).providerInvoiceId).toBe(
        issued.providerInvoiceId,
      );

      await page.goto(`/invoices/${issued.id}`);
      await expect(page.getByTestId('wfirma-ksef')).toBeVisible();
      // KSeF is off, so there is nothing to show yet, and nothing may look accepted.
      expect(issued.regulatoryStatus).toBe('submitted');
      await expect(page.getByText('Waiting for KSeF')).toBeVisible();
      await shot('invoice');

      await page.goto(`/orders/${orderId}`);
      await page.getByRole('tab', { name: 'Shipping and documents' }).click();
      await expect(
        page.getByText(issued.providerInvoiceNumber!).filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(page.getByText('Accepted in KSeF')).toHaveCount(0);
      await shot('order');
      await page.getByRole('button', { name: 'More actions' }).first().click();
      await page.getByRole('menuitem', { name: /correction/i }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(/Reason/).fill('Zwrot jednej sztuki');
      await dialog.getByRole('spinbutton').first().fill('1');
      await shot('correction');
      await dialog.getByRole('button', { name: 'Issue correction' }).click();
      await expect(dialog).toBeHidden();

      await expect
        .poll(async () => (await api.invoices.getForOrder(orderId, connection!.id)).documentType)
        .toBe('corrected');
      const correction = await api.invoices.getForOrder(orderId, connection!.id);
      expect(correction.providerInvoiceId).not.toBe(issued.providerInvoiceId);
      const content = await api.invoices.getContent(correction.id);
      expect(content.lines[0]?.quantity).toBe(1);
      await shot('order-corrected');
    } finally {
      await api.connections.disable(connection!.id);
    }
  });
});
