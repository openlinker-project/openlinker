# Base - setup guide

OpenLinker reads the products of a Base (formerly BaseLinker) catalogue, and their stock when you turn it on. It does
not read orders, and it changes nothing in Base.

## 1. Get the API token

1. Log in to the Base panel.
2. Open **Account & other** > **My account** > **API** (Polish panel: **Konto i inne** > **Moje konto** > **API**).
3. Copy the API token, or create one.

The token gives access to the whole Base account. Keep it secret.

## 2. Create the connection

1. In OpenLinker open **Connections** > **Add connection** and pick **Base**.
2. Enter a name and paste the token. OpenLinker reads the catalogues of the account. If the token is wrong, it
   says so here and saves nothing.
3. Pick the catalogue, the price group and the language.
4. In **Stock from**, pick the warehouse OpenLinker reads stock from, or keep **All warehouses, added up**.
5. To send the stock of Base to your channels, tick **Follow stock from Base**. See [Stock](#4-stock).
6. If your variants have no parameters in Base, fill in **Choices in the variant name**. See the next section.
7. Check the summary and create the connection.

OpenLinker tests the connection and starts the first read of the catalogue in the background. The products
appear on the **Products** page as they are read.

## 3. Colour and size of the variants

A shop shows a product with variants as one product with choices, such as colour and size.

**If your variants have parameters in Base**, there is nothing to set. OpenLinker uses them. The parameters must
be filled in on every variant of a product, and no two variants can have the same values.

**If the colour and the size are only in the variant name**, tell OpenLinker how to read the name:

1. In **Choices in the variant name** write what the name lists, in the same order, with commas between. For
   example: `Colour, Size`.
2. In **Separator in the variant name** write the characters between the parts. The default is a comma. If your
   names look like `T-shirt Fjord - black - M`, write ` - ` with the spaces.

| Product | Variant | Result |
|---|---|---|
| T-shirt Fjord | T-shirt Fjord, black, M | Colour: black, Size: M |
| T-shirt Fjord | T-shirt Fjord, white, M | Colour: white, Size: M |
| Hoodie Aurora | Hoodie Aurora, S | Variant: S |

The hoodie has one part and not two, so OpenLinker does not guess which one it is. It keeps the rest of the name as
one choice called **Variant**. The product still publishes, and every variant stays separate.

You can change both fields later on the edit page of the connection. Do this before you publish the products. A
Shopify product that is already published keeps its old choices and refuses the new ones.

## 4. Stock

Base keeps the stock. OpenLinker reads it and never changes it in Base. The units Base has reserved for orders are
taken off.

**Which warehouse.** **Stock from** decides it, for both uses below. **All warehouses, added up** adds up every
warehouse of the catalogue. You can change it on the edit page of the connection.

**Without following stock**, OpenLinker reads the stock only once: when it adds a product to a shop (see
[Send the catalogue to a shop](#send-the-catalogue-to-a-shop)).

**With following stock**, OpenLinker reads the stock in the background and sends it to the channels where stock
updates are turned on. By default it re-checks 100 products every 15 minutes. Base gives the stock of 1000 products in
one request, so for a large catalogue raise **Stock: products per run** under **Settings** > **Sync pacing**.

To turn following stock on later, open the connection and, under **Connection roles**, turn on **Stock levels**. A
connection created before this option keeps working as before until you do.

**Only Base takes units off.** OpenLinker never changes the stock in Base, so a channel that sells must stay
connected in Base with order download on, or Base keeps units that were sold. A sale, a stock correction or a return
in OpenLinker that would change the stock in Base is refused: change the stock in Base. Keep the OMS off while Base
keeps the stock.

## What you get

- Names, descriptions, SKU and EAN codes, prices, VAT rates, weights, categories, features and photos.
- A product with variants becomes one product with its variants. Shops show it as one product with choices.
- Features reach a shop through your attribute rules. To send all of them, open the connection of the shop, choose
  **Edit connection** and turn on **Send attributes without a mapping too** under **Product attributes**.
- The price is the gross price from the price group you picked. A product with the price `0` in Base has no price
  in OpenLinker.
- A bundle is read as an ordinary product.
- A product you delete in Base is marked as deleted in OpenLinker, and its offers are paused. OpenLinker checks
  about 100 products per hour for this, so on a large catalogue it takes time.

## Send the catalogue to a shop

OpenLinker can add every product of Base to a WooCommerce or Shopify shop, and update it when it changes in Base.

1. Open the connection of the shop and choose **Edit connection**.
2. Set **Product catalog connection** to the Base connection.
3. Under **Automatic publishing**, turn on **Send the products of the catalog to this shop**.
4. Choose whether new products are **Published** or a **Draft**, and save.

A new product gets the stock it has in Base at that moment, from the warehouse in **Stock from**. After that the shop
keeps its own stock: OpenLinker brings later changes from Base only if stock is followed and stock updates are turned
on for the shop connection. It never reports sales in the shop to Base. If you sell the same units in both places,
correct the stock yourself.

The **Health** tab of the connection shows how many products are in the shop and why some did not go through.

## Common questions

**How do I read a second catalogue?** Add a second connection. Do not change the catalogue of an existing one:
its products would count as deleted. Base counts requests per account, so with two connections set the request
limit of each to 50 per minute or less.

**The connection asks for a new token.** Base no longer accepts the saved one, for example because it was
replaced in the panel. Open the connection, choose **Enter a new token** and paste a token of the same account.

**OpenLinker says that Base has blocked the account.** Sign in to the Base panel and unblock the account there. A
new token does not help. The connection stays on, so the next sync reads the catalogue again by itself.

**The test says that the price group is not enabled.** The price group was turned off for this catalogue in Base.
Turn it on there, or pick another price group on the edit page of the connection.

**The test says that the catalogue has no such warehouse.** The warehouse in **Stock from** was removed from the
catalogue in Base. Pick another one on the edit page of the connection. Until then OpenLinker reads no stock, rather
than showing 0.
