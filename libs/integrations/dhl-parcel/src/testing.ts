/**
 * @openlinker/integrations-dhl-parcel/testing - test-only sub-barrel
 *
 * Exposes `FakeDhlShippingAdapter` for consumer unit tests that need an
 * in-memory DHL shipping adapter. Consumed only from `*.spec.ts`.
 *
 * @module libs/integrations/dhl-parcel/src
 */
export { FakeDhlShippingAdapter } from './testing/fake-dhl-shipping.adapter';
