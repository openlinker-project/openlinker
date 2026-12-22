# Bundles

A bundle is several products sold together in one listing, for example a
shower gel and a body lotion sold as a gift set. The buyer orders one item;
every component leaves your stock.

In OpenLinker a bundle is a plain product with its own code (SKU) in your
stock system or shop. You set its composition in OpenLinker, and OpenLinker
does the stock work:

- **The bundle's stock is computed from its components.** It is the smallest
  of "component stock ÷ pieces in the bundle", rounded down. OpenLinker sends
  that number to your shop and to every channel the bundle is listed on.
- **A sale lowers the components**, in the shop or stock system that holds
  them, whether the order came from that shop or from a marketplace such as
  Allegro or Erli.
- **A changed composition takes effect at once.** The new bundle stock reaches
  your shop and channels without waiting for a component's stock to change.

![A gift set: one shower gel and one body lotion, 100 sets available](./images/03a-bundle-components.png)

---

## Before you start

- Connect the shop or stock system that holds the components, and let its
  catalogue and stock sync. See [Connecting a platform](./02-connecting-a-platform.md).
- Every component must be a product OpenLinker already knows. Search finds it
  by name, SKU or EAN.

---

## Create a bundle

Open **Products** in the sidebar and click **New bundle**. The wizard has four
steps and saves nothing before the last one.

![The New bundle wizard, step 1](./images/03a-bundle-wizard-start.png)

### 1. Add the components

Type a component's name, SKU or EAN and click it in the list. Set how many
pieces of it go into one bundle. A multipack is one product with a quantity
above 1.

The panel on the right shows at once how many bundles you can sell and which
component runs out first.

### 2. Make the bundle a product

The bundle needs a product of its own so it can be listed and sold.

- **Bundle as a new product**: OpenLinker creates a plain item in your stock
  system or shop with the name, SKU and price you enter. Pick the place under
  **Where to create the bundle**. Choose the one that holds the components.
- **Attach an existing product**: pick an item that already exists there. Its
  name, SKU and price stay as they are; OpenLinker only adds the composition.

The price is suggested as the sum of the components. Enter a lower price to
give a discount.

![Step 2: the bundle as a new product in Subiekt GT](./images/03a-bundle-product.png)

### 3. Choose how the bundle shows on documents

On an invoice or receipt the bundle can be one line or a list of its
components. By default the components' VAT rates decide.

![Step 3: gifts and documents](./images/03a-bundle-documents.png)

### 4. Review and save

The summary says in one sentence what will be created. Click **Save bundle**.
Saving does not list the bundle anywhere: the button to list it appears right
after saving.

![Step 4: review before saving](./images/03a-bundle-review.png)

---

## Bundles your shop already has

Subiekt GT (komplet), Shoper (zestaw) and PrestaShop (pack) have bundles of
their own. Open such a product in OpenLinker and click **Sync composition
from …** to read its composition.

A native bundle stays under the shop's control: when it sells in that shop,
the shop lowers the components itself, and OpenLinker does not lower them a
second time. Its stock in the shop is left to the shop.

![A Subiekt GT kit read into OpenLinker: perfume and lipstick, 502 kits available](./images/03a-bundle-native-kit.png)

---

## What happens when a bundle sells

The order shows the bundle as one line. Underneath, OpenLinker lists the
components the packer takes from stock, marked **Taken from stock**.

![An order with a bundle and its components](./images/03a-bundle-order.png)

- **Sold on a marketplace** (Allegro, Erli): the components are lowered in the
  shop or stock system that holds them.
- **Sold in your own shop**: the shop lowers the bundle product; OpenLinker
  lowers the components.
- **Order routing on or off**: the components are lowered either way, and
  switching routing on while an order is being processed does not lower them
  twice.
- **Cancelled order**: components already lowered are given back. An order
  that reaches OpenLinker already cancelled lowers nothing.

Every change shows in **Stock movements**. A bundle's own stock written to
the shop shows as **Bundle stock from components**.

---

## Questions

**Do I have to change the bundle's stock in my shop by hand?**
No. OpenLinker computes it from the components and sends it.

**A component's stock changed. When does the bundle follow?**
With the same stock sync that brings the component's new stock in.

**Can a bundle contain another bundle?**
No. Add the inner bundle's components instead.
