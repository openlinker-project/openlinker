# DHL Parcel Polska - setup guide

## 1. Get the API key and customer number

1. Log in to the DHL24 panel (`https://dhl24.com.pl`, or `https://sandbox.dhl24.com.pl` for the sandbox).
2. Open the WebAPI v2 settings and create or reset an API key. The **key name** is the username (case-sensitive, e.g. `ACME_prod`); the password is set when you reset the key. It is not your panel login.
3. Note your **customer number** ("Nr klienta (krajowy)", 7 digits). Shipments are billed to it; without it DHL refuses every shipment.

## 2. Create the connection

Create a connection with platform **DHL Parcel Polska** and fill in:

| Field | Value |
|---|---|
| Environment | `sandbox` for testing, `production` for real parcels |
| Customer number | the 7-digit SAP number |
| Sender address | street, house number, city, postcode (`NN-NNN`), phone; company or name |
| Label type | `BLP` (PDF, default), `LBLP` (A4 PDF), `LP`, `ZBLP` / `ZBLP300` (ZPL for thermal printers) |
| Credentials | API key name + password |

Run **Test connection**. It calls `getVersion` (is DHL reachable), then an authenticated read, then a read-only price quote (`getPrice`) billed to your customer number. "DHL rejected the credentials" means the key name or password is wrong. A missing "Numer klienta" permission (DHL fault 128) means the customer number is not assigned to this API key: check the number, or ask DHL to attach it to the key. The test cannot see which services (cash on delivery, Saturday delivery...) your contract includes; those show up only when a label is created.

## 3. Ship

- **Courier** (`kurier`, product AH): needs the recipient's Polish address, phone, parcel weight and dimensions.
- **Service point** (`pickup`, product SP): pick a DHL point in the point search; the point's number is sent instead of the recipient's street address.
- Cash on delivery is paid out by bank transfer and is always insured for at least its amount.
- Download the handover protocol for the day before the courier arrives.

## Sandbox notes

The sandbox creates real shipments, labels and protocols, but it never returns tracking events and barely validates addresses, so a shipment that passes there can still be refused in production.
