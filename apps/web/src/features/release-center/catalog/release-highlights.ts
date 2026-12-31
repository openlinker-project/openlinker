/**
 * Curated release highlights (#4145, ADR-086)
 *
 * Which changelog entries the update dialog features, per minor. Picked by
 * hand: an automatic "first of Features" always lands on scope `api` because
 * entries are alphabetical by scope. Entries are referenced by commit hash (at
 * least 7 hex characters) so the text stays in CHANGELOG.md; the catalog check
 * fails the build when a minor lacks a list or a hash is not a commit in the
 * repository's history (the changelog section is written later, by the
 * release-please PR, so it cannot be the proof).
 *
 * @module features/release-center
 */

/** Key is `major.minor`. */
export const RELEASE_HIGHLIGHTS: Readonly<Record<string, readonly string[]>> = {
  // A minor's list is written on main as soon as its changes are merged: the hashes only have to exist in git
  // history, not yet in CHANGELOG.md (the catalog check fails the release PR if the list is missing).
  // Most important to an operator first; the dialog features the first four that the changelog lists.
  '0.21': [
    '75bc68c', // release center: what's new, guides, notifications, update settings (#4155)
    '115c728', // saved views for list tables (#4251)
    'ff596ed', // hide old orders and erase buyer data by retention rules (#4290)
    'aefa5a1', // choose where order sync starts for Shopify, Shoper and Subiekt (#4287)
    '60cfbbb', // choose where order sync starts, and change it later (#4252)
    'd7f4661', // Subiekt GT sets and multipacks (#4267)
    'ebee8ca', // text size switch in the user menu (#4264)
    'a0f7164', // order detail page tabs (#4288)
  ],
  '0.22': [
    '9d24630', // pack bench and automations redesigned (#4425)
    '0d3dfd3', // order page shipping and documents tab (#4424)
    'd80925e', // packing rules page and the bench pack policy (#4426)
    'aeeaf86', // shared label and sales document cards (#4423)
    '863ce5f', // subtle brand glow and a floating shell (#4306)
    'd6ee111', // one shared copy button (#4318)
  ],
  '0.23': [
    'b2d3cd8', // sales documents per channel, with an order check (#4521)
    'b53b55d', // Furgonetka.pl shipping broker (#4504)
    '2224e5e', // DHL Parcel Polska (#4515)
    'd4bd88d', // the real carrier and tracking number in every sales channel (#4519)
    '5386e87', // filter the order list by payment status (#4443)
    '8e6c38b', // replace the Shoper API token from the connection page (#4503)
    '6d40c25', // Furgonetka cash on delivery, default insurance, handover protocol from the connection (#4513)
    'c12ae04', // clearer connection page (#4514)
  ],
  '0.24': [
    '52a646b', // new sidebar with groups and submenus, and a new Start page (#4567)
    '91e147f', // fetch one order from its source, with a preview (#4541)
    'fa021db', // a second parcel or a replacement label for an order (#4538)
    'cb7dbaf', // match an unmatched order line to a product, or process it without one (#4544)
    'be4f1fb', // sign in to Allegro or Shopify again in one click (#4572)
    '568dfed', // connection test names every missing permission (#4539)
    '282804a', // each sales channel chooses when it gets the tracking number (#4546)
    'bc0390c', // send an already-ingested order to packing (#4540)
  ],
  // The returns page (#4625) goes first once it is on main: its squash hash does not exist before the merge.
  '0.25': [
    '2656917', // buyer messages from every channel in one inbox (#4584)
    '10b6811', // courier pickup: book the courier, hand parcels over, keep the protocol (#4603)
    'c833ce2', // a mailbox per shop, picked per connection by automation rules (#4596)
    '3cd866b', // component and bundle stock stays right for bundles sold under their own SKU (#4573)
  ],
  // The squash commit of the sales spaces (branch 4667-packing-and-firm-filter) joins once it is on main.
  '0.26': [
    '2b1ea37', // one clear status for every order and parcel (#4698)
    '8f61b54', // one page for all connections (#4699)
    '9436542', // buyer blocklist page, fraud review card and hold filter (#4719)
    '96da7b3', // simpler price screens, with price changes in the menu (#4720)
    '9a9cce1', // invoices and corrections in Fakturownia, with KSeF status (#4717)
    '2bf1852', // PrestaShop 1.7.6 and later in the module (#4648)
    'd268026', // the order page works on a phone (#4716)
  ],
};

/** Minors before this predate the release center and need no highlights. */
export const HIGHLIGHTS_REQUIRED_FROM = '0.21';

export function highlightsForMinor(majorMinor: string): readonly string[] {
  return RELEASE_HIGHLIGHTS[majorMinor] ?? [];
}
