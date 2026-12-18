/**
 * How a sentence names a parcel (pack bench)
 *
 * A marketplace order has no short number: Allegro's reference is the checkout
 * form's UUID, which a packer cannot read or say aloud. The order number stays
 * in the header and the queue as an identifier; every SENTENCE ("Parcel X stays
 * open", "Hold parcel X?") uses this instead - the number when it is short
 * enough to read, otherwise the buyer ("the parcel for Test Test").
 *
 * @module apps/web/src/features/bench/lib
 */

/** Longest reference still comfortable to read in a sentence. */
export const BENCH_READABLE_REFERENCE_MAX = 16;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isReadableBenchReference(reference: string): boolean {
  const trimmed = reference.trim();
  return (
    trimmed.length > 0 && trimmed.length <= BENCH_READABLE_REFERENCE_MAX && !UUID_SHAPE.test(trimmed)
  );
}

/** The four phrases, from the `bench.parcelRef` locale block. */
export interface BenchParcelLabelCopy {
  readonly numbered: string;
  readonly forBuyer: string;
  /** The same two in the accusative (Polish needs it after a verb; English repeats them). */
  readonly numberedObject: string;
  readonly forBuyerObject: string;
}

export interface BenchParcelLabelOptions {
  /** The parcel is the object of a verb ("Hold the parcel"), not the subject. */
  readonly object?: boolean;
  /** The phrase opens a sentence. */
  readonly capitalise?: boolean;
}

function fill(template: string, name: string, value: string): string {
  return template.replace(`{${name}}`, value);
}

/**
 * The reference, shortened for the one case with nothing better to say (an
 * unreadable reference and no buyer).
 */
function shortened(reference: string): string {
  const trimmed = reference.trim();
  return trimmed.length <= 8 ? trimmed : `${trimmed.slice(0, 8)}…`;
}

export function describeBenchParcel(
  copy: BenchParcelLabelCopy,
  reference: string,
  buyerName: string | null | undefined,
  options: BenchParcelLabelOptions = {}
): string {
  const buyer = buyerName?.trim() ?? '';
  const object = options.object === true;
  let phrase: string;
  if (isReadableBenchReference(reference)) {
    phrase = fill(object ? copy.numberedObject : copy.numbered, 'ref', reference.trim());
  } else if (buyer.length > 0) {
    phrase = fill(object ? copy.forBuyerObject : copy.forBuyer, 'buyer', buyer);
  } else {
    phrase = fill(object ? copy.numberedObject : copy.numbered, 'ref', shortened(reference));
  }
  return options.capitalise === true && phrase.length > 0
    ? phrase.charAt(0).toLocaleUpperCase() + phrase.slice(1)
    : phrase;
}
