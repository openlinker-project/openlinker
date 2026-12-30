/**
 * Buyer Blocklist Types (#3597)
 *
 * The five things an operator can block a buyer by, and the pure rules that turn
 * each one into the key two values are compared by. The same rule runs when an
 * entry is added and when an incoming order is checked, so they cannot drift.
 *
 * A key is deliberately loose: a hit only holds the order for a person to look
 * at, so a rare false match costs a click while a missed one ships the parcel.
 *
 * @module libs/core/src/customers/domain/types
 */

export const BuyerBlocklistEntryTypeValues = [
  'email',
  'phone',
  'address',
  'tax-id',
  'buyer-account',
] as const;
export type BuyerBlocklistEntryType = (typeof BuyerBlocklistEntryTypeValues)[number];

export interface BuyerBlocklistAddress {
  address1: string;
  address2?: string | null;
  city?: string | null;
  postcode: string;
  countryIso2: string;
}

/** What an operator adds. Emails are normalised by the service (per-channel rules). */
export type AddBuyerBlocklistEntryInput =
  | { type: 'email' | 'phone' | 'tax-id'; value: string }
  | { type: 'address'; address: BuyerBlocklistAddress }
  /** The buyer of an order OpenLinker knows: that customer, in that channel. */
  | { type: 'buyer-account'; internalCustomerId: string; connectionId: string };

export interface BuyerBlocklistActor {
  userId: string;
  username: string;
}

/** Everything about an incoming order the check looks at. Absent = not checked. */
export interface BuyerBlocklistCandidate {
  email?: string | null;
  phones?: readonly (string | null | undefined)[];
  taxIds?: readonly (string | null | undefined)[];
  /** Leave out for pickup-point orders: the address is the locker's, not the buyer's. */
  deliveryAddress?: BuyerBlocklistAddress | null;
  internalCustomerId?: string | null;
  connectionId: string;
  /** Only entries that existed at this moment count. */
  entriesAddedBefore?: Date;
}

/**
 * One entry an order matched, frozen on the hold, so what matched and who listed
 * it stay known after the entry is removed. Carries neither the value nor the
 * operator's reason: a buyer-data erase does not touch `order_holds`, so both are
 * read from the live entry instead.
 */
export interface BuyerBlocklistHit {
  entryId: string;
  type: BuyerBlocklistEntryType;
  valueHash: string;
  /** Set for `buyer-account`: the channel the account belongs to. */
  connectionId: string | null;
  addedByUsername: string;
  /** ISO 8601. */
  addedAt: string;
}

export function isBuyerBlocklistEntryType(value: unknown): value is BuyerBlocklistEntryType {
  return (BuyerBlocklistEntryTypeValues as readonly unknown[]).includes(value);
}

/** Coerce persisted jsonb into hits; an unreadable item is dropped, never guessed. */
export function readBuyerBlocklistHits(value: unknown): BuyerBlocklistHit[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): BuyerBlocklistHit[] => {
    if (item === null || typeof item !== 'object') return [];
    const raw = item as Record<string, unknown>;
    if (
      !isBuyerBlocklistEntryType(raw.type) ||
      typeof raw.entryId !== 'string' ||
      typeof raw.valueHash !== 'string' ||
      typeof raw.addedByUsername !== 'string' ||
      typeof raw.addedAt !== 'string'
    ) {
      return [];
    }
    return [
      {
        entryId: raw.entryId,
        type: raw.type,
        valueHash: raw.valueHash,
        connectionId: typeof raw.connectionId === 'string' ? raw.connectionId : null,
        addedByUsername: raw.addedByUsername,
        addedAt: raw.addedAt,
      },
    ];
  });
}

const MIN_PHONE_DIGITS = 7;
/** Long enough to identify a subscriber, short enough to leave out a country prefix. */
const PHONE_KEY_DIGITS = 9;

/**
 * Compared by its last nine digits, so `600 100 222`, `+48 600 100 222` and
 * `0048600100222` are one number without core knowing any country's prefix.
 * shortcut: a national number under nine digits only matches when both sides
 * carry (or both omit) the prefix, and two countries with nine-digit numbers
 * (Poland and Czechia) share a key when the digits are the same; switch to a phone
 * library if either matters.
 */
export function phoneBlocklistKey(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  return digits.length < MIN_PHONE_DIGITS ? null : digits.slice(-PHONE_KEY_DIGITS);
}

/** Uppercase letters and digits only, without a two-letter country prefix. */
export function taxIdBlocklistKey(raw: string | null | undefined): string | null {
  const compact = (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = compact.replace(/^[A-Z]{2}(?=\d)/, '');
  return key.length < 5 ? null : key;
}

/** Words that name the kind of street, which buyers write or leave out at will. */
const STREET_WORDS: ReadonlySet<string> = new Set(['ul', 'ulica']);

/** Letters NFD does not split into a base letter and a mark. */
const FOLDED_LETTERS: Readonly<Record<string, string>> = { ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe' };

function foldWords(value: string | null | undefined): string[] {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[łøđßæœ]/g, (letter) => FOLDED_LETTERS[letter])
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/**
 * Street, postcode and country, ignoring case, accents, punctuation and spacing.
 * The city is left out: the postcode already fixes it, and its spelling varies.
 * Words stay separated, or `Polna 4/12` and `Polna 41/2` would be one address.
 * Not `hashAddress` of the address projections: that one is case- and
 * punctuation-sensitive, so the same buyer would slip past by typing differently.
 */
export function addressBlocklistKey(
  address: BuyerBlocklistAddress | null | undefined
): string | null {
  if (!address) return null;
  const street = [...foldWords(address.address1), ...foldWords(address.address2)]
    .filter((word) => !STREET_WORDS.has(word))
    .join(' ');
  const postcode = foldWords(address.postcode).join('');
  const country = (address.countryIso2 ?? '').trim().toUpperCase();
  return street && postcode && country ? [street, postcode, country].join('|') : null;
}

export function formatBlocklistAddress(address: BuyerBlocklistAddress): string {
  const street = [address.address1, address.address2].map((part) => part?.trim()).filter(Boolean).join(' ');
  const town = [address.postcode, address.city].map((part) => part?.trim()).filter(Boolean).join(' ');
  return [street, town, address.countryIso2.trim().toUpperCase()].join(', ');
}
