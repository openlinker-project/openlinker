# @openlinker/integrations-dhl-parcel

DHL Parcel Polska adapter for OpenLinker - domestic courier and service-point labels through the DHL24 WebAPI v2 (SOAP).

## Adapter

| Property | Value |
|---|---|
| **Adapter key** | `dhl.parcel.webapi2.v1` |
| **Platform type** | `dhl` |
| **Package** | `@openlinker/integrations-dhl-parcel` |

## Capabilities

| Capability | DHL calls |
|---|---|
| `ShippingProviderManager.generateLabel` | `createShipments` (the `shipmentId` is the waybill) |
| `getTracking` | `getTrackAndTraceInfo` (polled; DHL has no tracking webhook) |
| `getSupportedMethods` | `kurier` (product `AH`), `pickup` (product `SP`) |
| `LabelDocumentReader` | `getLabels` in the connection's `labelType` (default `BLP`) |
| `PickupPointFinder` | `getNearestServicepoints` (id = the point's `sap`) |
| `ShipmentCanceller` | `deleteShipments` |
| `DispatchProtocolReader` | `getLabelsData` (to find the day), then `getPnp` for that day |
| `ShipmentReferenceReconciler` | `getMyShipments` (last 3 days) then `getLabelsData`, reference compared client-side |
| `ParcelRequirementsReader` | both methods require explicit dimensions |
| `PickupWindowProposer` | `getPostalCodeServices` at the sender postcode: one window (`drPickupFrom`-`drPickupTo`) per date |
| `PickupScheduler` | `bookCourier` with `shipmentIdList`; the order id is the pickup reference. No read-back call exists, so status is the stored booking |
| `PickupCanceller` | `cancelCourierBooking` |

See [`docs/capabilities.md`](../../../docs/capabilities.md) for the sub-capability catalog and [`docs/setup-guide.md`](./docs/setup-guide.md) to set up a connection.

## Credentials & config

**Credentials** (the DHL24 WebAPI v2 key, not the panel login):
```json
{ "username": "<API key name, case-sensitive>", "password": "<API key password>" }
```

**Config**:
```json
{
  "environment": "production",
  "accountNumber": "1234567",
  "senderAddress": {
    "company": "Acme Sp. z o.o.",
    "name": "Jan Kowalski",
    "street": "Testowa",
    "houseNumber": "1",
    "city": "Warszawa",
    "postalCode": "00-001",
    "phone": "500600700",
    "email": "wysylki@acme.pl"
  },
  "labelType": "BLP"
}
```

`environment` selects both the endpoint and the SOAP namespace (they are the same URL on DHL's side), so the two can never disagree. `accountNumber` is the 7-digit customer number (SAP) every shipment is billed to.

## Behaviour worth knowing

- **No duplicate protection at DHL.** The same payload sent twice creates two shipments. `createShipments` is therefore never retried on a transport error; a dispatch retry first looks the shipment up by its OpenLinker reference (`findShipmentByReference`).
- **Labels are rendered on demand.** `generateLabel` returns the shipment id; a failed label download is retried without creating another shipment.
- **OpenLinker validates before calling DHL.** The sandbox accepts a bad postcode, a missing phone and a 40 kg parcel. Postcodes must be Polish (`NN-NNN`, sent digits-only because DHL rejects the dash), the recipient phone needs 9+ digits, weight is capped at 31.5 kg, and dimensions are required.
- **COD needs insurance.** DHL refuses cash on delivery without insurance, or with insurance below the COD amount, so the adapter insures at least the COD amount.
- **Shipment date.** Today on a weekday, otherwise the next Monday. If DHL refuses it (a public holiday), the adapter retries once with the first date DHL lists as allowed.
- **Handover protocol is per day.** `getPnp` covers every parcel booked for that date, not only the ones selected. An empty day is reported as `DhlNothingToReportException` (fault 121).
- **Cancelling after a courier was booked** fails at DHL ("zamówiony już kurier"). The adapter reports the case with the remedy: cancel the courier booking first (in OpenLinker or the DHL24 panel).
- **Courier pickup is not deduplicated.** `bookCourier` has no idempotency key, so a booking whose answer was lost is recorded as failed and is not retried automatically; the OpenLinker pickup id is sent in `additionalInfo` (the courier sees it) to find it in the DHL24 panel. Not yet run against the sandbox.
- **Tracking codes.** DHL documents the event shape but not the status-code list; unknown codes map to `in-transit` and are logged. The sandbox never returns events.

## Faults

| DHL fault | Exception |
|---|---|
| 100 bad credentials | `DhlUnauthorizedException` (connection goes to `needs_reauth`) |
| 101 missing parameter | `DhlMissingParameterException` |
| 106 shipment validation | `DhlShipmentValidationException` |
| 107 not found | `DhlNotFoundException` |
| 111 courier order validation | `DhlCourierOrderValidationException` |
| 121 nothing to report | `DhlNothingToReportException` |
| any other code | `DhlSoapFaultException` |

All fault exceptions extend `ShippingProviderRejectionException` (`providerCode: dhl.fault.<code>`) and carry DHL's own message.

## Scheduler

| Env var | Default | Meaning |
|---|---|---|
| `OL_DHL_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED` | `true` | Tracking poll on/off |
| `OL_DHL_SHIPMENT_STATUS_SYNC_INTERVAL_CRON` | `0 */30 * * * *` | Poll cadence |
| `OL_DHL_SHIPMENT_STATUS_SYNC_PAGE_LIMIT` | `50` | Shipments per tick |

## Out of scope

Return labels (`createShipmentReturn`), the servicepoint (PS) API, and international shipments.
