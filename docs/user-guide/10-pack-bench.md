# Pack bench

The pack bench is the screen a packer works at. It shows the parcels waiting
to be packed, checks every product you put in the box with a scan, and
closes the box by itself when the last product is in. The label and the
receipt or invoice for the parcel are on the same screen.

This page walks through a normal shift at the bench, what to do when
something goes wrong, and the two pages a supervisor uses to steer the work:
the **Fulfilment** board and **Packing rules**.

![The pack bench with the queue on the left and a parcel open](./images/10-bench-parcel.png)

---

## Before you start

- Packing in OpenLinker must be turned on. An admin does it once, in the
  [OpenLinker OMS setup](./02-connecting-a-platform.md#openlinker-oms-packing-in-openlinker).
  Without it the bench still opens, but no parcels ever reach it, and it tells
  you so.
- Orders packed here are not created in your shop; only its stock goes down.
  See [Orders packed in OpenLinker](./06-orders.md#orders-packed-in-openlinker).
- You need an OpenLinker account with the `packer`, `operator` or `admin`
  role. A packer account sees only the bench.
- A barcode scanner that types like a keyboard. No setup is needed: plug it
  in and scan. Without a scanner you can type the code by hand.
- A shop that is both your product catalogue and a sales channel asks
  **Where do you pack orders from this shop?** on its connection page, under
  the **Order source** role. *I pack in OpenLinker* (the default) sends its
  orders to the bench. *I pack in the shop's panel* keeps them off it, and the
  order page then says you pack the order in that shop. The answer applies to
  orders that arrive after you change it.

---

## Sign in at the bench

Open **`/bench`** on the computer at the packing station. The bench is a full
screen of its own, without the app's sidebar, so it can stay open all day on
a shared computer.

<img src="./images/10-bench-sign-in.png" alt="Signing in at the bench" width="520">

Sign in with your own username and password. Each packer uses their own
account, at any bench in the warehouse, so OpenLinker knows who packed which
parcel.

---

## The queue

After signing in you see the **Queue** on the left. On the right it says
**You have no open parcel** until you open one.

![The queue at the bench](./images/10-bench-queue.png)

The queue is sorted so the most urgent parcel is at the top: parcels a
supervisor moved to the front come first, then the nearest ship-by deadline.
Each row shows the product, the order, and how much time is left ("in 12 h
47 min") or how late it is ("late by 2 days").

The queue has three tabs:

| Tab | What is in it |
|---|---|
| **Mine** | Parcels assigned to you. |
| **Unassigned** | Parcels nobody has yet. Anyone can pick them up. |
| **On hold** | Parcels that must not be packed right now, with the reason. |

To start, open a parcel from **Mine**, or press **Take the next parcel** at
the bottom of the queue. It gives you the most urgent unassigned parcel and
puts it under **Mine**.

<img src="./images/10-bench-take-next.png" alt="Taking the next parcel" width="345">

To find a parcel, type part of the order number or the buyer's name in the
search field at the top of the queue. You can also scan or type an order
number in the field on the right.

Press **L** to hide or show the queue when you need more room.

---

## Pack a parcel

Open a parcel. At the top you see the order, the buyer, the carrier and the
ship-by time. In the middle is the product to scan, with its EAN and SKU and
a big counter. On the right, **The box** lists everything that goes in this
parcel.

![A parcel open at the bench, partly scanned](./images/10-bench-parcel.png)

1. Take a product and scan its barcode. The counter goes up and a short
   answer appears under it, for example "1 of 2 - One unit left. Scanning it
   closes the box."
2. Repeat for every unit.
3. When you scan the last unit, the box closes by itself. There is no
   "Close" button on purpose: a box with every product checked is finished.

If a barcode will not scan (damaged, missing, a free item without a
barcode), press **Confirm by hand** or the **C** key. Scanned and confirmed
units count the same.

The bench stops mistakes before they reach the buyer:

- **A product from another order** is refused. Nothing is recorded, and the
  answer names the product the box is still waiting for.
- **One unit too many** is refused. Put the extra unit aside.
- **A kit** ships only complete, so scan every part of it.

Scanned something by mistake? Press **Undo** (or **U**) and take that unit
out of the box.

### Packing steps

Some products need extra care, for example "wrap in bubble foil" or "put the
manual on top". These steps are set on the product card, in **Packing
steps**. When a parcel has a product with steps, the bench shows them first
and asks you to tick each one before you scan that product.

<img src="./images/10-bench-packing-steps.png" alt="Packing steps from the product card" width="460">

### Label and document

Next to the box you see **Label and document**: the carrier label that goes
on the parcel, and the receipt or invoice for the order.

<img src="./images/10-bench-documents.png" alt="Label and document for the parcel" width="408">

The label is never generated at the bench itself. It is made earlier, so a
carrier that is down never stops packing. If it has not arrived yet, the
card says so - keep packing, it shows up here.

If the box turned out bigger or heavier than planned, use **Change size** on
the label. The old label is cancelled and a new one is generated. Do not
stick the old label on the parcel.

### Finish the parcel

After the last scan the bench shows **Box closed** and a **To do** list: the
goods in the box, the label, and the receipt or invoice.

<img src="./images/10-bench-closed.png" alt="A closed box with the To do list" width="672">

Print what is still missing (**P** prints the label), seal the box, and press
**Mark as done** (or **G**). The parcel leaves your queue. If something was
not printed yet, the bench reminds you first (an admin can turn the reminder
off, but only for benches in kiosk mode).

Marked it by mistake? **Undo mark as done** stays on screen until you finish
the next parcel. If the box closed by mistake, **Reopen** clears its scans
and you scan it again from the start.

What opens next is set by your supervisor: the next parcel assigned to you,
the next unassigned one, or nothing until you pick one.

---

## When something goes wrong

### A product cannot be found

Under the product there is a **Cannot find the product?** link. Depending on
your warehouse's rules it does one of two things:

- **Hold the parcel** - the parcel moves to **On hold** with the reason
  "Missing stock". Put the box with the held parcels.
- **Report it missing** - a note is added to the parcel and you keep packing
  the other products. The box closes only once someone decides what happens
  with the missing unit.

Units you already scanned stay recorded either way.

### A parcel is put on hold or cancelled

The order can change while it waits or while it is in your hands: the shop
cancels it, or the office holds it. Held parcels sit in the **On hold** tab
with the reason, and cannot be opened for packing.

<img src="./images/10-bench-on-hold.png" alt="Parcels on hold in the queue" width="339">

If it happens while you pack, the bench stops you straight away and says what
to do: put the products back on the shelf (cancelled) or put the box with the
held parcels (on hold). Then go back to the queue.

If the shop only lowered a quantity, the bench tells you how many units to
take out and where to put them back. Press **Confirm taken out** and carry
on.

### The carrier refused the label

The box is packed and correct, but there is no label. The bench shows
**Packed, but there is no label** with the carrier's own reason. The parcel
stays on the list of parcels waiting for a label. Somebody in the office
needs to fix the address, pick another pickup point or carrier, and generate
the label again.

### No network

If the bench loses its connection, a banner says so and new scans are turned
down until it is back. Everything already counted is saved. Stop scanning,
put further units next to the box, and scan them when the banner disappears.

---

## Bench settings

Open your account menu (your name in the top bar) and choose **Bench
settings**.

<img src="./images/10-bench-settings.png" alt="Bench settings" width="480">

| Setting | Options |
|---|---|
| **Printing method** | Print dialog (you confirm each print with Enter) or kiosk mode (prints at once; needs Chrome started with `--kiosk-printing`). **PrintNode** is shown greyed out with a "v2" tag: it is not available yet and cannot be selected. |
| **Print automatically when the box closes** | Label, receipt or invoice, packing slip without prices. |
| **Sound** | Every scan, errors only, or off. Errors are always shown on screen too. |

Use **Print a test page** to check the printer. These settings are saved in
this browser only, so every bench has its own.

---

## Leaving and the idle lock

To leave, press **Leave the bench** in the top bar. An open parcel stays open
with everything scanned so far, and you can come back to it from the queue.

If nobody touches the bench for 5 minutes, it locks. This protects a shared
computer. Half a minute before, a warning appears at the top - tap anywhere
or press **Stay signed in** to keep working.

![The warning before the bench locks](./images/10-bench-lock-warning.png)

Once locked, the bench shows the same sign-in card as at the start. Sign in
again to continue. Nothing is lost: the parcel is exactly as it was.

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| **C** | Confirm the current product by hand |
| **U** | Undo the last scan |
| **P** | Print the label (closed box) |
| **G** | Mark as done (closed box) |
| **N** | Take the next parcel |
| **L** | Hide or show the queue |
| **/** | Jump to the scan field |

---

## For supervisors: the Fulfilment board

Open **Fulfilment** under **Operations** in the sidebar (or `/fulfillment`).
Here you decide who packs which parcel before anyone picks it up. A
`viewer` can open the board read-only; assigning, holding and moving parcels
needs the `admin` or `operator` role.

![The Fulfilment board](./images/10-assign-packing-work-board.png)

At the top you see how many parcels are unassigned right now, how many
packers are at their benches, and how long the oldest unassigned parcel has
waited. Below, the board has one lane for **Unassigned** parcels and one lane
per packer, showing whether the packer is online.

- **Drag** a parcel onto a packer's lane, or use **Assign to…** (on an
  unassigned parcel) or **Move to…** (on an assigned one). The change applies
  at once and shows up in that packer's **Mine** tab. **Pull back to
  Unassigned** undoes it.
- **Anyone can pick this up** is on by default: other packers can still claim
  the parcel. Turn it off to keep it for the assigned packer only.
- In **More actions** you can **Put on hold** - the parcel moves to **On
  hold** at every bench - or **Move to the front** of the queue, for example
  for a buyer waiting at the door.
- **Group by** switches the lanes between packers and storage locations.

---

## For admins: Packing rules

Open **Settings** and click **Packing rules**. The rules apply to every bench
of the OMS connection, each rule says when it takes effect, and changes save
immediately.

![The Packing rules page](./images/10-packing-rules.png)

| Rule | Choices |
|---|---|
| **Carrier label** | Generate by hand on the order, or as soon as the order is accepted (with the default locker size, weight and box size). |
| **Before "Mark as done"** | Remind about printouts, or no reminder. "No reminder" applies only to benches in kiosk mode; benches that print through the browser dialog always show the reminder. |
| **After "Mark as done"** | Open the next assigned parcel, take the next unassigned one, or stay on the packed parcel. |
| **When a product cannot be found** | Hold the parcel, or report the missing item and keep packing. |

The **How a packer works** panel on the right shows how these rules play out
at the bench, step by step. Packing steps for a single product are set on
the product card, not here.

---

## See also

- [Orders](./06-orders.md) - the order page shows each parcel's label and documents.
- [Settings and admin](./09-settings-and-admin.md) - users and roles, including the `packer` role.
