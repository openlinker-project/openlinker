/**
 * RMA e2e: PrestaShop helpers (#4624) - a merchandise return created in the
 * local shop, waited for in OpenLinker, and the shop's stock read back.
 *
 * @module apps/e2e/src/support
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ReturnListPage, RmaOl } from './rma-ol';

const run = promisify(execFile);
const PS_CONTAINER = process.env.E2E_PS_CONTAINER ?? 'olrma-prestashop';

export type Jobs = {
  trigger(input: { connectionId: string; jobType: string; payload?: unknown }): Promise<string>;
};

export async function waitForPsReturn(
  ol: RmaOl,
  jobs: Jobs,
  connectionId: string,
  psReturnId: number
): Promise<string> {
  const found = await ol.waitFor(`PrestaShop return ${psReturnId} in OpenLinker`, async () => {
    await jobs.trigger({
      connectionId,
      jobType: 'marketplace.returns.poll',
      payload: { schemaVersion: 1, cursorKey: 'prestashop.returns.cursor', limit: 50 },
    });
    const list = await ol.get<ReturnListPage>(
      `/returns?sourceConnectionId=${connectionId}&limit=100`
    );
    const match = list.items.find((item) => item.externalReturnId === String(psReturnId));
    return match !== undefined && match.internalOrderId !== null ? match : undefined;
  });
  return found.id;
}

/** A merchandise return of `quantity` units on the first line of PrestaShop order `orderId`. */
export async function createPsReturn(
  orderId: number,
  quantity: number
): Promise<{ id: number; productId: number; attributeId: number }> {
  const out = await psPhp(`
    $d = Db::getInstance()->getRow('SELECT o.id_order, o.id_customer, od.id_order_detail, od.product_id, od.product_attribute_id FROM '._DB_PREFIX_.'orders o JOIN '._DB_PREFIX_.'order_detail od USING(id_order) WHERE o.id_order = ${orderId}');
    Configuration::updateValue('PS_ORDER_RETURN', 1);
    $r = new OrderReturn(); $r->id_customer = (int)$d['id_customer']; $r->id_order = (int)$d['id_order'];
    $r->state = 2; $r->question = 'RMA e2e E3';
    $r->add(); $r->addReturnDetail([(int)$d['id_order_detail']], [${quantity}], [], []);
    echo json_encode(['id' => $r->id, 'productId' => (int)$d['product_id'], 'attributeId' => (int)$d['product_attribute_id']]);
  `);
  return JSON.parse(out) as { id: number; productId: number; attributeId: number };
}

export async function psStock(productId: number, attributeId: number): Promise<number> {
  return Number(
    await psPhp(
      `echo (int) StockAvailable::getQuantityAvailableByProduct(${productId}, ${attributeId});`
    )
  );
}

/** Runs PHP inside the PrestaShop container with the shop's config loaded. */
export async function psPhp(code: string): Promise<string> {
  const script =
    'define("_PS_ADMIN_DIR_", "/var/www/html/admin"); require "/var/www/html/config/config.inc.php"; ' +
    code;
  const { stdout } = await run('docker', [
    'exec',
    PS_CONTAINER,
    'php',
    '-d',
    'error_reporting=0',
    '-r',
    script,
  ]);
  return stdout.trim();
}
