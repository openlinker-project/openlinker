/**
 * Invoicing: Fakturownia provider run (#4702)
 *
 * The operator's path against a real Fakturownia account: connect in the setup
 * form, issue an invoice for an order, ask for it again, and issue a correction
 * from the order page. KSeF is asserted only as "never shown as sent when it was
 * not", because the test account has no KSeF connection.
 *
 * Self-configuring, skips without:
 *   - `OL_FAKTUROWNIA_SUBDOMAIN` and `OL_FAKTUROWNIA_TOKEN`: a TEST account, since
 *     every run leaves one invoice and one correction in it;
 *   - `E2E_ORDER_ID`: an order with a buyer address and VAT rates and no sales
 *     document yet.
 *
 * @module tests/invoicing
 */
import { test, expect } from '../../src/fixtures/test';

const SUBDOMAIN = process.env.OL_FAKTUROWNIA_SUBDOMAIN?.trim();
const TOKEN = process.env.OL_FAKTUROWNIA_TOKEN?.trim();

test.describe('invoicing: Fakturownia provider run', () => {
  test('connects, issues once, and corrects from the order', async ({ api, env, page }, testInfo) => {
    test.skip(!SUBDOMAIN || !TOKEN, 'OL_FAKTUROWNIA_SUBDOMAIN and OL_FAKTUROWNIA_TOKEN are not set');
    test.skip(!env.orderId, 'E2E_ORDER_ID is not set');
    test.setTimeout(180_000);
    const orderId = env.orderId!;
    const name = `Fakturownia e2e ${Date.now()}`;
    const shot = async (label: string): Promise<void> => {
      await testInfo.attach(label, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    };

    await page.goto('/connections/new/fakturownia');
    await page.getByLabel('Connection name').fill(name);
    await page.getByLabel('Account name in Fakturownia').fill(`https://${SUBDOMAIN}.fakturownia.pl/`);
    await page.getByLabel('API token').fill(TOKEN!);
    await page.getByRole('button', { name: 'Connect Fakturownia' }).click();
    await expect(page.getByText('Connection works')).toBeVisible();
    const accounts = page.getByLabel('Bank account for transfer invoices');
    await accounts.selectOption({ index: 1 });
    await shot('setup');

    const connection = (await api.connections.list({ platformType: 'fakturownia' })).find(
      (candidate) => candidate.name === name,
    );
    expect(connection, 'the created connection').toBeTruthy();
    // The token is write-only: no read of the connection may carry it.
    expect(JSON.stringify(connection)).not.toContain(TOKEN);
    await expect
      .poll(async () => (await api.connections.getById(connection!.id)).config)
      .toMatchObject({ subdomain: SUBDOMAIN, bankAccount: { accountNumber: expect.any(String) } });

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
      await expect(page.getByTestId('fakturownia-ksef')).toBeVisible();
      if (issued.regulatoryStatus === 'not-applicable') {
        await expect(page.getByText('Not sent to KSeF')).toBeVisible();
      }
      await shot('invoice');

      await page.goto(`/orders/${orderId}`);
      await page.getByRole('tab', { name: 'Shipping and documents' }).click();
      await expect(
        page.getByText(issued.providerInvoiceNumber!).filter({ visible: true }).first(),
      ).toBeVisible();
      if (issued.regulatoryStatus === 'not-applicable') {
        await expect(page.getByText('Accepted in KSeF')).toHaveCount(0);
      }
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
