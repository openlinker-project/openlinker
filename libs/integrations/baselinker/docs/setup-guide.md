# Base - setup guide

OpenLinker reads the products of a Base (formerly BaseLinker) catalogue. It does not read stock or orders, and it
changes nothing in Base.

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
4. Check the summary and create the connection.

OpenLinker tests the connection and starts the first read of the catalogue in the background. The products
appear on the **Products** page as they are read.

## What you get

- Names, descriptions, SKU and EAN codes, prices, VAT rates, weights, categories, features and photos.
- A product with variants becomes one product with its variants.
- The price is the gross price from the price group you picked. A product with the price `0` in Base has no price
  in OpenLinker.
- A bundle is read as an ordinary product.
- A product you delete in Base is marked as deleted in OpenLinker, and its offers are paused. OpenLinker checks
  about 100 products per hour for this, so on a large catalogue it takes time.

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
