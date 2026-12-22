/**
 * Receive plan (#4624 E3)
 *
 * Turns what the operator decided at the bench, unit by unit, into the writes
 * closing the parcel makes - in the order the server needs them: extra units
 * announced before they are received, everything received before any unit is
 * put back to stock, scrapped or set aside. Pure, so the same plan feeds the
 * summary screen and the close, and the two cannot disagree.
 *
 * @module apps/web/src/features/returns/lib
 */
import type { ReturnItemCondition, ReturnSetAsideReason } from '../api/return-receive.api';

export const RECEIVE_FATE_VALUES = ['stock', 'repair', 'hold', 'dispose'] as const;
export type ReceiveFate = (typeof RECEIVE_FATE_VALUES)[number];

export const RECEIVE_SURPLUS_VALUES = ['add', 'back', 'hold'] as const;
export type ReceiveSurplus = (typeof RECEIVE_SURPLUS_VALUES)[number];

/** The fate a condition suggests; the operator can change it. */
export const SUGGESTED_FATE: Readonly<Record<ReturnItemCondition, ReceiveFate>> = {
  new: 'stock',
  opened: 'stock',
  used: 'hold',
  damaged: 'repair',
};

export interface ReceiveVerdict {
  condition?: ReturnItemCondition;
  fate?: ReceiveFate;
  missing?: boolean;
  /** A complaint's answer; it sets the condition and the fate it is written with. */
  defect?: ReceiveDefect;
}

export const RECEIVE_DEFECT_VALUES = ['yes', 'no', 'service'] as const;
export type ReceiveDefect = (typeof RECEIVE_DEFECT_VALUES)[number];

/**
 * A complaint unit waits for the decision off stock (#4624 E7): a visible defect
 * is recorded damaged and held, no visible defect opened and held, and a unit
 * that needs a service check goes to repair.
 */
export const DEFECT_VERDICT: Readonly<
  Record<ReceiveDefect, Required<Pick<ReceiveVerdict, 'condition' | 'fate'>>>
> = {
  yes: { condition: 'damaged', fate: 'hold' },
  no: { condition: 'opened', fate: 'hold' },
  service: { condition: 'damaged', fate: 'repair' },
};

export interface ReceiveUnitDecision {
  /** The unit being checked: a return line, or one component of a bundle line. */
  lineId: string;
  /** Set when the unit is a component of a bundle line: the writes go to that line. */
  bundle?: { lineId: string; variantId: string; sets: number };
  /** Units still expected on the line. */
  expected: number;
  /** Units the operator counted in the parcel. */
  count: number;
  /** One verdict for all the units, or one per unit when they differ. */
  verdict: ReceiveVerdict;
  pieces?: ReceiveVerdict[];
  /** What happens to the units beyond `expected`. */
  surplus?: ReceiveSurplus;
}

/** Where a received unit ends up; the summary groups by it. */
export type ReceiveShelf = ReceiveFate | 'back';

export type ReceiveWrite =
  | { kind: 'advise-extra'; lineId: string; quantity: number }
  | { kind: 'receive'; lineId: string; quantity: number; condition: ReturnItemCondition }
  | {
      kind: 'dispose';
      lineId: string;
      quantity: number;
      disposition: 'restock' | 'scrap';
      /** Bundle lines: the components that go back, when not the whole set. */
      returnedVariantIds?: string[];
    }
  | { kind: 'set-aside'; lineId: string; quantity: number; reason: ReturnSetAsideReason };

export interface ReceivedUnits {
  lineId: string;
  condition: ReturnItemCondition;
  shelf: ReceiveShelf;
  quantity: number;
  /** Units of this group beyond what was announced. */
  surplus: number;
}

/** A unit is decided when it is missing, or has both a condition and a fate. */
export function isVerdictComplete(v: ReceiveVerdict | undefined): boolean {
  return !!v && (v.missing === true || (v.condition !== undefined && v.fate !== undefined));
}

/** The units the parcel holds, grouped by condition and shelf. */
export function groupReceivedUnits(decisions: readonly ReceiveUnitDecision[]): ReceivedUnits[] {
  const out: ReceivedUnits[] = [];
  for (const d of decisions) {
    if (d.verdict.missing === true || d.count <= 0) continue;
    const verdicts = d.pieces ?? Array.from({ length: d.count }, () => d.verdict);
    const extra = Math.max(0, d.count - d.expected);
    verdicts.slice(0, d.count).forEach((v, index) => {
      if (v.condition === undefined || v.fate === undefined) return;
      const isSurplus = index >= d.count - extra;
      const shelf: ReceiveShelf =
        isSurplus && d.surplus === 'back'
          ? 'back'
          : isSurplus && d.surplus === 'hold'
            ? 'hold'
            : v.fate;
      const group = out.find(
        (g) => g.lineId === d.lineId && g.condition === v.condition && g.shelf === shelf
      );
      if (group) {
        group.quantity += 1;
        group.surplus += isSurplus ? 1 : 0;
      } else {
        out.push({
          lineId: d.lineId,
          condition: v.condition,
          shelf,
          quantity: 1,
          surplus: isSurplus ? 1 : 0,
        });
      }
    });
  }
  return out;
}

export function planReceiveWrites(decisions: readonly ReceiveUnitDecision[]): ReceiveWrite[] {
  const plain = decisions.filter((d) => d.bundle === undefined);
  const bundles = new Map<string, ReceiveUnitDecision[]>();
  for (const d of decisions) {
    if (d.bundle) bundles.set(d.bundle.lineId, [...(bundles.get(d.bundle.lineId) ?? []), d]);
  }
  const writes = planPlainWrites(plain);
  for (const [lineId, components] of bundles) writes.push(...planBundleWrites(lineId, components));
  // Receipts before dispositions, across plain and bundle lines alike.
  const order: Record<ReceiveWrite['kind'], number> = {
    'advise-extra': 0,
    receive: 1,
    dispose: 2,
    'set-aside': 2,
  };
  return writes
    .map((w, i) => ({ w, i }))
    .sort((a, b) => order[a.w.kind] - order[b.w.kind] || a.i - b.i)
    .map(({ w }) => w);
}

const CONDITION_RANK: Readonly<Record<ReturnItemCondition, number>> = {
  new: 0,
  opened: 1,
  used: 2,
  damaged: 3,
};

/**
 * A bundle line is one return line however many components it has, so its
 * components' decisions fold into one receipt (the worst condition seen) and one
 * disposition: the components marked for stock go back by variant, else the set
 * is scrapped when every present component is, else it is set aside.
 *
 * shortcut: a bundle with components headed to different shelves (one to stock, one to repair) restocks
 * the stock ones and leaves the rest undisposed on the line; per-component set-aside needs a component axis
 * on set-aside, add it when operators report the case.
 */
function planBundleWrites(
  lineId: string,
  components: readonly ReceiveUnitDecision[]
): ReceiveWrite[] {
  const present = components.filter(
    (d) =>
      d.verdict.missing !== true &&
      d.count > 0 &&
      d.verdict.condition !== undefined &&
      d.verdict.fate !== undefined
  );
  const sets = components[0]?.bundle?.sets ?? 1;
  if (present.length === 0) return [];
  const condition = present
    .map((d) => d.verdict.condition as ReturnItemCondition)
    .reduce((worst, c) => (CONDITION_RANK[c] > CONDITION_RANK[worst] ? c : worst));
  const writes: ReceiveWrite[] = [{ kind: 'receive', lineId, quantity: sets, condition }];
  const stock = present.filter((d) => d.verdict.fate === 'stock');
  const all = present.length === components.length;
  if (stock.length > 0) {
    writes.push({
      kind: 'dispose',
      lineId,
      quantity: sets,
      disposition: 'restock',
      ...(stock.length === components.length
        ? {}
        : { returnedVariantIds: stock.map((d) => d.bundle?.variantId ?? '') }),
    });
  } else if (present.every((d) => d.verdict.fate === 'dispose')) {
    writes.push({
      kind: 'dispose',
      lineId,
      quantity: sets,
      disposition: 'scrap',
      ...(all ? {} : { returnedVariantIds: present.map((d) => d.bundle?.variantId ?? '') }),
    });
  } else {
    const fate = present.find((d) => d.verdict.fate === 'repair' || d.verdict.fate === 'hold')
      ?.verdict.fate;
    writes.push({
      kind: 'set-aside',
      lineId,
      quantity: sets,
      reason: fate === 'repair' ? 'repair' : 'hold',
    });
  }
  return writes;
}

function planPlainWrites(decisions: readonly ReceiveUnitDecision[]): ReceiveWrite[] {
  const groups = groupReceivedUnits(decisions);
  const writes: ReceiveWrite[] = [];

  for (const d of decisions) {
    const extra = Math.max(0, d.count - d.expected);
    if (d.verdict.missing !== true && extra > 0)
      writes.push({ kind: 'advise-extra', lineId: d.lineId, quantity: extra });
  }

  const byCondition = new Map<string, ReceiveWrite & { kind: 'receive' }>();
  for (const g of groups) {
    const key = `${g.lineId}|${g.condition}`;
    const existing = byCondition.get(key);
    if (existing) existing.quantity += g.quantity;
    else
      byCondition.set(key, {
        kind: 'receive',
        lineId: g.lineId,
        quantity: g.quantity,
        condition: g.condition,
      });
  }
  writes.push(...byCondition.values());

  const byShelf = new Map<string, ReceiveWrite>();
  for (const g of groups) {
    const key = `${g.lineId}|${g.shelf}`;
    const existing = byShelf.get(key);
    if (existing) {
      existing.quantity += g.quantity;
      continue;
    }
    byShelf.set(key, shelfWrite(g.lineId, g.shelf, g.quantity));
  }
  writes.push(...byShelf.values());
  return writes;
}

function shelfWrite(lineId: string, shelf: ReceiveShelf, quantity: number): ReceiveWrite {
  switch (shelf) {
    case 'stock':
      return { kind: 'dispose', lineId, quantity, disposition: 'restock' };
    case 'dispose':
      return { kind: 'dispose', lineId, quantity, disposition: 'scrap' };
    case 'repair':
      return { kind: 'set-aside', lineId, quantity, reason: 'repair' };
    case 'hold':
      return { kind: 'set-aside', lineId, quantity, reason: 'hold' };
    case 'back':
      return { kind: 'set-aside', lineId, quantity, reason: 'send_back' };
  }
}
