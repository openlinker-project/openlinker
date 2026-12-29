/**
 * Matrix rows - "Co dostanie zamówienie" grouped (#4437)
 *
 * Channels the same active rules apply to share one row of the market page's table; each rule is a
 * line, and a channel whose rules do not cover every order gets an "other orders" line for the
 * default. Two rules of a row that the server reports as overlapping (`overlapsWith`) draw as held.
 *
 * Structure only: no order is evaluated here. An unknown source (an order added by hand) never
 * satisfies a channel condition, so only channel-free rules reach its row.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import {
  channelCondition,
  ruleAmountFrom,
  toConditionViews,
  touchesChannel,
} from './rule-conditions';

export interface MatrixRow {
  key: string;
  /** Connection ids; `null` is the unknown source. */
  members: (string | null)[];
  /** The active rules that can apply to these channels, in display order. */
  rules: SalesDocumentChannelRule[];
  /** Rule id to the rule it collides with inside this row. */
  clash: Map<string, SalesDocumentChannelRule>;
  /** A rule covers every order of these channels, so no "other orders" line. */
  catchAll: boolean;
}

/** Everything but the channel and the amount, so a channel's lines sort by what differs. */
function restKey(rule: SalesDocumentChannelRule): string {
  return JSON.stringify(
    toConditionViews(rule.conditions).filter((c) => c.f !== 'channel' && c.f !== 'total')
  );
}

export function buildMatrixRows(
  rules: readonly SalesDocumentChannelRule[],
  channelIds: readonly string[],
  options: { showUnknown: boolean; isDeleted: (id: string) => boolean }
): MatrixRow[] {
  const active = rules.filter((r) => r.status === 'active');
  const applies = (ch: string | null): SalesDocumentChannelRule[] =>
    active
      .filter((r) => (ch ? touchesChannel(r, ch) : !channelCondition(r)))
      .sort(
        (a, b) =>
          Number(!channelCondition(a)) - Number(!channelCondition(b)) ||
          restKey(a).localeCompare(restKey(b)) ||
          ruleAmountFrom(a) - ruleAmountFrom(b)
      );
  const grouped = new Map<string, (string | null)[]>();
  for (const ch of [...channelIds, ...(options.showUnknown ? [null] : [])]) {
    const key =
      applies(ch)
        .map((r) => r.id)
        .join() + (ch && options.isDeleted(ch) ? '#dead' : '');
    grouped.set(key, [...(grouped.get(key) ?? []), ch]);
  }
  return [...grouped.entries()]
    .map(([key, members]): MatrixRow => {
      const rs = applies(members[0]);
      const clash = new Map<string, SalesDocumentChannelRule>();
      for (const x of rs) {
        for (const y of rs) {
          if (
            x.id !== y.id &&
            (x.overlapsWith.includes(y.id) || y.overlapsWith.includes(x.id)) &&
            !clash.has(x.id)
          )
            clash.set(x.id, y);
        }
      }
      const catchAll = rs.some((r) =>
        toConditionViews(r.conditions).every((c) => c.f === 'channel')
      );
      return { key, members, rules: rs, clash, catchAll };
    })
    .sort(
      (a, b) =>
        b.clash.size - a.clash.size ||
        Number(a.members.includes(null)) - Number(b.members.includes(null))
    );
}
