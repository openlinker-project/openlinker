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

The order processor finds the shop product of each order line with the core rule `resolveDestinationLineIds`, which
every order destination uses (#4795). The sequence is:

1. The `Product` and `ProductVariant` mappings that the catalogue sync of this shop wrote. A product that the shop had
   before OpenLinker uses them.
2. The `ShopProduct` mapping that a publish to this shop wrote for the variant: `{productId}:{combinationId}` for a
   combination, or a product id for a variant that is a product of its own. Two variants of one product can be two shop
   products, so each line gets its own product.

A line that neither mapping knows is refused (`Product not found in PrestaShop`). A line without a variant cannot use the
publish mapping, because the base product of a product with a choice is not the item that the buyer ordered. The adapter
finds the lines before it creates a guest customer, so a refused order leaves no customer in the shop.

### What a publish writes

`ProductPublisher` writes a product without variants as one simple product. It writes a product with variants as one
PrestaShop product with a combination for each variant, see [Products with variants](#products-with-variants). The table
is for a simple product.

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

### Products with variants

The first variant creates the product, and each variant gets its own combination (#4728). The variants of one product are
published one after another.

| Record | Fields |
| --- | --- |
| Product | Name, description, categories, features, photos, tax rule and visibility, on every publish. `price` and `weight` only when it is created. `reference` stays empty. `supplier_reference` holds the OpenLinker product id |
| Combination | `reference`, `ean13`, option values, stock and photos of the variant. `price` and `weight` as a difference to the product. `supplier_reference` holds the OpenLinker variant id |

- **A price is a difference.** PrestaShop adds the `price` and the `weight` of a combination to the values of its product.
  OpenLinker writes the price of the product once and then counts each difference from the price the product has at that
  moment. So a new price of one variant does not change the others. If you change the price of the product in PrestaShop,
  all its variants follow until the next publish of each one.
- **One id, two numbers.** PrestaShop numbers products and combinations separately, so product 25 and combination 25 can
  both exist. The external id of a variant is `{productId}:{combinationId}`. The link of the product holds the plain
  product id, and the link that orders use holds the plain combination id.
- **Attribute groups and values are found by name**, in the language of the connection. The match is exact. OpenLinker
  creates a group (a drop-down list) or a value that is missing.
- **A new product is hidden until its first combination exists.** A key that may not create combinations therefore never
  leaves a product without variants in the storefront.
- **One tax rule for all variants.** PrestaShop keeps the tax rule on the product. A variant with another rate is refused
  (`VARIANT_TAX_RATE_CONFLICT`). When the rate of the whole product changes, change the tax rule of the product in
  PrestaShop first.
- **Two variants cannot have the same choices.** The second one is refused (`VARIANT_CHOICE_ALREADY_USED`), and the message
  names the first one.
- **Photos.** A combination gets the photos that belong to the variant itself. A variant without its own photo shows all
  photos of the product. OpenLinker remembers for 30 days which photo it uploaded, so variants that share one do not
  upload it again.
- **A barcode of a combination has at most 13 digits**, also in PrestaShop 9. A longer one is left out with a warning.
- **A variant that is already a separate product stays one.** OpenLinker updates it there and returns a warning. Only
  variants that are new in the shop go into the product with a choice. To group the old ones, delete them in PrestaShop
  and publish them again. Their addresses and sales history do not move.
- **A variant without attributes is published as a separate product**, with a warning, because a buyer could not choose it.
- **One variant cannot be hidden.** When a variant is deleted in the catalogue, OpenLinker reports `not_possible`.

### Automatic publishing of the catalogue

With **Automatic publishing** turned on, the shop follows its main catalogue without an action by an operator (#4730,
[ADR-094](../../../docs/architecture/adrs/094-catalogue-stream-to-shops.md)). It is off by default. Such a publish carries
`keepShopState`:

| Record | Stock | Visibility |
| --- | --- | --- |
| A product or a combination that this publish creates | Written | Written |
| A new combination of a product that is in the shop | Written on the combination | The product keeps its own |
| A record that is in the shop | Not written | Not written |

- A record that an earlier attempt created without saving its link counts as created.
- The returned status is the visibility that the shop has after the call.
- An update writes the other fields as always. An update sends photos only when the product has none.
- A publish from the wizard writes the stock and the visibility every time.

When the stock of a record cannot be set, the publish succeeds with a warning that names the quantity.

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
