# @openlinker/integrations-baselinker

OpenLinker adapter for the product catalogue of [Base](https://base.com) (formerly BaseLinker). It reads
products. It reads no orders, it does not follow stock, and it writes nothing to Base.

The code name is `baselinker` because `base` is too generic to search for. Operators always see **Base**.

| | |
|---|---|
| Adapter key | `baselinker.api.v1` |
| Platform type | `baselinker` |
| Capability | `ProductMaster` |
| Guard-only rungs | `BulkProductReader`, `ProductTaxRateReader`, `OpeningStockReader`, `BundleReader` |
| Auth | API token in the `X-BLToken` header |

To connect an account, see the [setup guide](./docs/setup-guide.md).

## Connection config and credentials

```json
{
  "inventoryId": 307,
  "priceGroupId": 105,
  "language": "pl",
  "variantAxes": ["Kolor", "Rozmiar"],
  "variantSeparator": ","
}
```

```json
{ "token": "<API token>" }
```

| Key | Meaning |
|---|---|
| `inventoryId` | The Base catalogue. One connection reads one catalogue. |
| `priceGroupId` | The price group the gross price is read from. It must be enabled in the catalogue. |
| `language` | Optional two-letter code. Names, descriptions and features are read in it, and fall back to the catalogue's default language when a product has no text in it. |
| `variantAxes` | Optional list of names. Says what the parts of a variant name are, in order. See [Variant attributes](#variant-attributes). |
| `variantSeparator` | Optional. The text between the parts of a variant name, spaces included. Default `,`. |

The setup wizard and the edit page show the catalogues, price groups and languages by name. They read them
through `POST /integrations/baselinker/catalogues` (with the pasted token) and
`GET /integrations/baselinker/connections/:connectionId/catalogues`.

**Do not change `inventoryId` on a connection that has products.** The products of the old catalogue are
then missing, so `master.product.reconcile` marks them as deleted and their offers are paused. Add a second
connection for a second catalogue.

## What is read

| OpenLinker | Base | Note |
|---|---|---|
| Product and its variants | main product and its `variants` | A product with no variants gets one synthetic variant, `product:<id>`. |
| Name, description | `text_fields` | In the configured language, else the default one. |
| SKU, EAN | `sku`, `ean` | |
| Price | `prices[priceGroupId]` | Gross. `0` is read as "no price", see below. |
| VAT rate | `tax_rate` | `-1` is `zw`, `-0.02` is `np`, `-0.03` is `oo`. |
| Weight, size | `weight` (kg), `length` / `width` / `height` (cm) | |
| Categories | `category_id` and `getInventoryCategories` | The full path from the root. |
| Features | `text_fields.features` | The manufacturer is added as a feature (`Producent` when the language is `pl`, else `Manufacturer`) unless the features already name one. |
| Photos | `images` | Photos uploaded to Base and external links, in gallery order. |
| Bundle composition | `is_bundle`, `bundle_products` | After each product sync, see [Bundles](#bundles). |

### Variant attributes

A shop shows one product with choices, such as colour and size. It needs the same choices from every variant.
The adapter decides them for the whole product, in this order:

1. **The parameters the variants have in Base.** They are used when every variant has them and no two variants
   have the same values. A variant without a value of its own takes the value of the main product. A parameter
   that only some variants have is left out.
2. **The variant names**, when `variantAxes` is set. `T-shirt Fjord, black, M` under `T-shirt Fjord` with
   `["Colour", "Size"]` gives `Colour = black` and `Size = M`. Every name of the product must start with the name
   of the product and have one part per axis.
3. **One attribute with the rest of the name.** It is called `Wariant` when the language is `pl`, else `Variant`.
   Names that repeat get the Base id of the variant, so that a shop does not join two variants.

The adapter does not guess: one name that does not fit moves the whole product to the third way.

### Bundles

A bundle in Base is synced as an ordinary product. The adapter also reads its composition (`BundleReader`, ADR-083):
the components and the units of each. After each product sync, OpenLinker writes it into the bundle definition by
itself (#4770). It does not overwrite a definition whose components or quantities were changed in OpenLinker, and it
does not create again a definition deleted in OpenLinker. A composition it cannot use changes nothing; the bundles
page lists it with the reason. **Sync now from Base** on the bundle writes the composition at once, also over a
definition changed in OpenLinker. The components of a bundle that are not in the same page are read in one call.

Base keeps the composition on the bundle as `bundle_products`: units by the Base id of the component. A component
is a product without variants or one variant. A product without variants is named by its synthetic variant
`product:<id>`, a variant by its own id, the same keys the product sync uses.

The adapter does not guess. The whole bundle is refused, with every such component named, when a component:

- is not in the catalogue (Base did not return it),
- is a product with variants, so Base names no variant,
- is a bundle itself,
- has an id or a quantity that is not a positive whole number.

The operator then sees these components by their Base ids. A component that Base has but OpenLinker has not synced
yet is reported the same way, by core.

### Opening stock

A product that OpenLinker publishes to a shop by itself (#4710) opens there with the stock Base has at that moment:
the sum of all warehouses minus the reservations, never below 0. It is read from the same product call and stored
nowhere. Later stock changes in Base do not reach OpenLinker, and a sale in the shop does not reach Base.

### Not read

- Changes of stock, and warehouse locations. The adapter offers no `InventoryMaster`.
- Orders, customers and documents.
- The texts and photos Base keeps per sales channel (`include_channels_media`).

## Facts about the Base API

Base publishes little about these, so they were measured on a live catalogue of 1006 products and
1003 variants on 2026-12-29.

- **A variant has its own photos and features.** `getInventoryProductsData` called with a variant's id returns
  the `images` and `features` of that variant when it has any. When it has none, Base returns those of the main
  product. Only what differs from the main product counts as the variant's own. Such photos become
  `ProductVariant.images`. For the features, see [Variant attributes](#variant-attributes). In the measured
  catalogue the parameters told the variants apart in 250 of 251 products.
- **Weight and size are not inherited.** A variant reads `0` there even when the main product states a value, so
  the adapter takes the value of the main product.
- **A price of `0` means nobody entered one, or the product is free.** Base does not tell the two apart. The
  adapter reports no price, because a price group with no prices would otherwise send a whole catalogue to the
  shops for nothing.
- **A deleted product is absent from the answer.** Base answers `SUCCESS` without the row. The adapter reports
  it as `MasterProductNotFoundError`, which marks the product and its variants as stale. An unknown catalogue
  (`ERROR_STORAGE_ID`) is a configuration error and never counts as a deletion.
- **Errors come with HTTP 200** and `status: "ERROR"`. See [Errors](#errors).
- **There is no "changed since" filter**, so changes are found by the full sweep and there is no delta pass.

## Requests and the limit

Base allows 100 requests per minute. The adapter sends at most 60 per minute, 4 at a time.

A read of 1000 products with 1752 variants took **28 requests**: 3 for the product list, 22 for the product data
(100 ids per call), and 3 for the price groups, categories and manufacturers. Those last three tables are cached
for 10 minutes.

The limit belongs to the account, and a connection does not say which account its token belongs to. Two
connections to one account are therefore paced separately. If you have more than one, lower the request limit on
each connection so that their sum stays below 100.

The answer Base sends above the limit was **not verified**. Any other error whose code or text looks like a limit
or a block (`BaselinkerApiError.isThrottled`) counts as the limit. A blocked account is not the limit.

## Errors

| Base answers | Meaning | What OpenLinker does |
|---|---|---|
| `ERROR_BAD_TOKEN` | The token is wrong or was replaced. | The job fails without a retry. The connection moves to `needs_reauth` and asks for a new token. |
| `ERROR_USER_ACCOUNT_BLOCKED` | Base blocked the whole account. | The job fails without a retry, and its error says to unblock the account in the Base panel. The connection stays active. |
| `ERROR_STORAGE_ID` | The catalogue does not exist on the account. | The job fails without a retry. No product counts as deleted. |
| `ERROR_UNKNOWN_METHOD`, `ERROR_EMPTY_PRODUCTS` | Base does not accept this call. | The job fails without a retry. |
| HTTP 429, or a code or text of a limit | The request limit is exceeded. | The job waits 60 seconds. This does not use up a retry attempt. |
| HTTP 503 | Base is unavailable. | The job waits 300 seconds. This does not use up a retry attempt. |
| Any other error | Unknown. | The job retries in the usual way. |

The setup wizard and the connection test name the first two in the language of the operator
(`BASE_TOKEN_REJECTED` and `BASE_ACCOUNT_BLOCKED`, `unauthorized` and `account-blocked`).

A blocked account does not move the connection to `needs_reauth`. Only a new token takes a connection out of that
state, and a new token does not unblock an account. An active connection reads the catalogue again at the next
sync after the account is unblocked.

## Tests

```bash
pnpm --filter @openlinker/integrations-baselinker test
```
