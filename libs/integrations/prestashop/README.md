# @openlinker/integrations-prestashop

PrestaShop WebService v1 adapter for OpenLinker.

## This is the OpenLinker reference adapter

If you're here to **build a new integration** (Shopify, WooCommerce,
BigCommerce, …), start by copying this package's layout — it implements
the broadest set of capabilities (`ProductMaster`, `InventoryMaster`,
`OrderSource`, `OrderProcessorManager`, `ProductPublisher`,
`CategoryProvisioner`) and registers the full side-service set (connection
tester, webhook provisioner, two shape validators). The walkthrough lives at
[`docs/plugin-author-guide.md`](../../../docs/plugin-author-guide.md) —
read it alongside this code, not before.

Two pointers for special cases this package doesn't demonstrate:

- **OAuth + token refresh** — see
  [`libs/integrations/allegro/`](../allegro/). Adds token-state
  sharing across HTTP clients, refresh-on-401 retry, and a
  plugin-owned migration.
- **Stateless port-router** (single dynamic-module shape, no
  per-connection adapter) — see
  [`libs/integrations/ai/`](../ai/). Reference only if your platform
  is provider-switched rather than per-connection.

## What this package contains

| Capability                | Adapter file                                                                                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ProductMaster`           | [`infrastructure/adapters/prestashop-product-master.adapter.ts`](./src/infrastructure/adapters/prestashop-product-master.adapter.ts)                                                       |
| `InventoryMaster`         | [`infrastructure/adapters/prestashop-inventory-master.adapter.ts`](./src/infrastructure/adapters/prestashop-inventory-master.adapter.ts)                                                   |
| `OrderSource`             | [`infrastructure/adapters/prestashop-order-source.adapter.ts`](./src/infrastructure/adapters/prestashop-order-source.adapter.ts)                                                           |
| `OrderProcessorManager`   | [`infrastructure/adapters/prestashop-order-processor-manager.adapter.ts`](./src/infrastructure/adapters/prestashop-order-processor-manager.adapter.ts)                                     |
| `ProductPublisher`        | [`infrastructure/adapters/product-publisher/prestashop-product-publisher.adapter.ts`](./src/infrastructure/adapters/product-publisher/prestashop-product-publisher.adapter.ts)             |
| `CategoryProvisioner`     | [`infrastructure/adapters/product-publisher/prestashop-product-publisher.adapter.ts`](./src/infrastructure/adapters/product-publisher/prestashop-product-publisher.adapter.ts)             |

The order processor also declares `OrderCreateStockEffect`. PrestaShop lowers stock as `validateOrder`
creates an order, for every state except `PS_OS_CANCELED` and `PS_OS_ERROR` (`OrderDetail::updateProductQuantityInStock`);
`PS_STOCK_MANAGEMENT` does not gate that decrement, so there is no shop setting to read. The answer is therefore
about the order the adapter just created: it reads the order's first `order_histories` row (the state
`validateOrder` actually used, which is `PS_OS_ERROR` when the amount paid did not match a logable state) and
compares it with those two configuration keys. A pack line or a legacy `depends_on_stock = 1` row answers `false`,
as does any read failure, and an adapter that created no order (core also asks after a skipped create) answers
`false` too - the order's holds then stay until dispatch, an under-sell and never an oversell.

### What a publish writes

`ProductPublisher` writes one PrestaShop product for each OpenLinker variant.

| PrestaShop field | Value |
| --- | --- |
| `reference` | The SKU of the variant. Empty when the variant has none |
| `ean13` | The GTIN or EAN of the variant |
| `weight` | The weight of the variant, in the unit of the shop. OpenLinker does not convert it |
| `supplier_reference` | The OpenLinker variant id, only on a product that the publish creates |
| `state`, `available_for_order`, `show_price`, `minimal_quantity` | `1` on a new product, unless `platformParams` sets another value |
| `price`, `id_tax_rules_group`, `active`, `name`, `link_rewrite`, description, categories, features | From the publish command, on every publish |

- **The retry key is in `supplier_reference`.** A publish can stop after it creates the product and before OpenLinker
  saves the link. The next attempt finds the product by this field and does not create a second one. PrestaShop allows
  64 characters there, and the id has 43. `mpn` allows only 40. The back office clears the field when somebody changes
  the suppliers of the product. After the link is saved, OpenLinker does not need the field.
- **An update keeps what it does not send.** A webservice PUT stores every field left out as empty or 0. So an update
  reads the product first and sends its own values back, for example the manufacturer, the dimensions and the short
  description. This costs one more request for each update.
- **A SKU must be free in the shop.** PrestaShop accepts two products with one reference, so OpenLinker looks for the SKU
  in `products` and `combinations`. A new product with a SKU that is in use is refused (`SKU_ALREADY_USED`), and the
  message names the product that has it. A product that is already linked is updated with a warning, and its reference
  does not change. OpenLinker cannot check a SKU with `|`, `[` or `]`, or a SKU of two numbers with a comma, because the
  webservice reads them as filter syntax. It publishes the product with a warning.
- **A SKU must fit.** A SKU longer than 64 characters (`SKU_TOO_LONG`) or with one of `< > ; = { }`
  (`SKU_INVALID_CHARACTERS`) is refused.
- **A barcode never stops a publish.** PrestaShop 9 stores 14 digits, and older versions store 13. OpenLinker leaves out
  a barcode the shop cannot store and returns a warning.
- **An update uploads photos only when the product has none in the shop.** The webservice adds a photo on every upload
  and cannot say where one came from (#4710). To replace photos, delete them in the shop and publish the product again.
- **A product deleted in the shop is created again.** The update reports a missing target, and core removes the old link.

**Products published by an older version** have the OpenLinker id in Reference, and nobody can buy them. The next publish
gives each of them its SKU, puts it on sale and adds it to the default category when it has none. OpenLinker recognizes
them by `state` `0`. A product with `state` `1` keeps the sale settings that the seller chose.

Plus the registered side services:

- Connection tester — [`prestashop-connection-tester.adapter.ts`](./src/infrastructure/adapters/prestashop-connection-tester.adapter.ts)
- Webhook provisioner — [`prestashop-webhook-provisioning.adapter.ts`](./src/infrastructure/adapters/prestashop-webhook-provisioning.adapter.ts)
- Connection-config shape validator — [`prestashop-connection-config-shape-validator.adapter.ts`](./src/infrastructure/adapters/prestashop-connection-config-shape-validator.adapter.ts)
- Credentials shape validator — [`prestashop-connection-credentials-shape-validator.adapter.ts`](./src/infrastructure/adapters/prestashop-connection-credentials-shape-validator.adapter.ts)

The plugin descriptor and NestJS module are at
[`src/prestashop-plugin.ts`](./src/prestashop-plugin.ts) and
[`src/prestashop-integration.module.ts`](./src/prestashop-integration.module.ts)
respectively. Both are referenced in the
[plugin author guide](../../../docs/plugin-author-guide.md) as the
canonical examples.

## Operator / runtime docs

For setting up a PrestaShop connection in production (PHP module
install, WebService API key creation, webhook configuration), see the
operator-facing docs:

- [`docs/prestashop-module-testing-guide.md`](../../../docs/prestashop-module-testing-guide.md)
  — testing the OpenLinker PHP module against a live PrestaShop.
- [`docs/connections-and-adapter-resolution.md`](../../../docs/connections-and-adapter-resolution.md)
  — how a connection resolves to this adapter at request time.
- [docs/paczkomat.md](./docs/paczkomat.md) — InPost Paczkomat carrier-aware checkout reader
