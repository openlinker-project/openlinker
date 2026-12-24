/**
 * RMA e2e: PrestaShop helpers (#4624) - a merchandise return created in the
 * local shop, waited for in OpenLinker, and the shop's stock read back.
 *
 * @module apps/e2e/src/support
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ReturnListPage, RmaOl } from './rma-ol';
import { findOrderByNumber } from './rma-shopify-flow';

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

/**
 * A new paid order in the local shop, one unit of the first line of order
 * `likeOrderId` (or of `product`), for the same customer and address. Each run gets its own order,
 * so refunds recorded by earlier runs never eat into this one's total.
 */
export async function createPsOrder(
  likeOrderId: number,
  product?: { productId: number; attributeId: number }
): Promise<{ id: number; reference: string }> {
  const line = product
    ? `$d = ['product_id' => ${product.productId}, 'product_attribute_id' => ${product.attributeId}];`
    : `$d = Db::getInstance()->getRow('SELECT product_id, product_attribute_id FROM '._DB_PREFIX_.'order_detail WHERE id_order = ${likeOrderId}');`;
  const out = await psPhp(`
    require_once _PS_ROOT_DIR_.'/app/AdminKernel.php';
    // validateOrder reads services from the Symfony container, which a CLI run must boot itself.
    global $kernel; $kernel = new AdminKernel('prod', false); $kernel->boot();
    $ctx = Context::getContext(); $ctx->container = $kernel->getContainer();
    $src = new Order(${likeOrderId});
    ${line}
    $c = new Customer((int)$src->id_customer);
    $ctx->customer = $c; $ctx->currency = new Currency((int)$src->id_currency);
    $ctx->language = new Language((int)$src->id_lang); $ctx->shop = new Shop((int)$src->id_shop);
    $cart = new Cart(); $cart->id_customer = $c->id; $cart->id_shop = $src->id_shop;
    $cart->id_address_delivery = $src->id_address_delivery; $cart->id_address_invoice = $src->id_address_invoice;
    $cart->id_lang = $src->id_lang; $cart->id_currency = $src->id_currency; $cart->id_carrier = $src->id_carrier;
    $cart->secure_key = $c->secure_key; $cart->add(); $ctx->cart = $cart;
    $cart->updateQty(1, (int)$d['product_id'], (int)$d['product_attribute_id']);
    $m = Module::getInstanceByName($src->module ?: 'ps_wirepayment');
    $m->validateOrder($cart->id, (int)Configuration::get('PS_OS_PAYMENT'), $cart->getOrderTotal(true, Cart::BOTH), $m->displayName, null, [], null, false, $c->secure_key);
    $o = new Order((int)$m->currentOrder);
    echo json_encode(['id' => (int)$o->id, 'reference' => $o->reference]);
  `);
  return JSON.parse(out.slice(out.indexOf('{'))) as { id: number; reference: string };
}

/** The OpenLinker order id once the PrestaShop order poll picked order `reference` up. */
export async function psOrderInOl(
  ol: RmaOl,
  jobs: Jobs,
  connectionId: string,
  reference: string
): Promise<string> {
  const found = await ol.waitFor(`PrestaShop order ${reference} in OpenLinker`, async () => {
    await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
    return findOrderByNumber(ol, connectionId, reference);
  });
  return found.internalOrderId;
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
