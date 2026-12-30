/**
 * useSalesSpaceRows
 *
 * The sales spaces as rows of the connections page: what each one needs, how its
 * orders go, and in which order they stand.
 *
 * @module features/sales-spaces/hooks
 */
import { useMemo } from 'react';
import { interpolate } from '../../../shared/i18n';
import {
  accountsOf,
  activityOf,
  fold,
  isSharedWith,
  missingPlaces,
  troublesOf,
  undecidedAccounts,
  waitingItems,
  type Account,
  type SalesSpaceView,
} from '../lib/sales-space-view';
import { useSalesSpaceCopy, type SalesSpaceCopy } from './use-sales-space-copy';

export interface SalesSpaceRowView {
  salesSpace: SalesSpaceView;
  /** What the sales space needs, in a few words. No text when it simply works. */
  need: { text: string; bad: boolean };
  activity: ReturnType<typeof activityOf>;
  /** The accounts the search found. */
  hits: Account[];
}

function needs(
  { copy, format, plural, platformName }: SalesSpaceCopy,
  salesSpace: SalesSpaceView,
  accounts: readonly Account[]
): SalesSpaceRowView['need'] {
  const own = troublesOf(accountsOf(accounts, salesSpace.id));
  const trouble = own.find(({ account }) => !isSharedWith(account, salesSpace.id)) ?? own[0];
  if (trouble) {
    const { account, kind } = trouble;
    const words = isSharedWith(account, salesSpace.id)
      ? copy.page.needsRepair
      : kind === 'login'
        ? copy.page.needsLogin
        : copy.page.needsData;
    const text = interpolate(words, {
      name: account.name,
      platform: platformName(account.platformType),
    });
    return {
      text: own.length > 1 ? interpolate(copy.page.withMore, { text, n: own.length - 1 }) : text,
      bad: true,
    };
  }
  if (salesSpace.draft) return { text: '', bad: false };
  const missing = missingPlaces(salesSpace, accounts);
  if (missing.length > 0) {
    const left = format.list(missing.map((place) => copy.places[place].left));
    return { text: interpolate(copy.page.missing, { list: left }), bad: false };
  }
  const waiting = waitingItems(salesSpace).length;
  if (waiting > 0) return { text: interpolate(copy.page.toConnect, { n: waiting }), bad: false };
  const open = undecidedAccounts(salesSpace, accounts).length;
  return { text: open > 0 ? plural(open, copy.page.toChoose) : '', bad: false };
}

export function useSalesSpaceRows(
  salesSpaces: readonly SalesSpaceView[],
  accounts: readonly Account[],
  query: string,
  /** The open sales space stays in the list whatever is searched for. */
  openId: string | undefined
): SalesSpaceRowView[] {
  const texts = useSalesSpaceCopy();
  // Decided when a sales space comes or goes, never while somebody works in the list:
  // the key is the set of sales spaces, so what they need and sell may change under it.
  const known = salesSpaces
    .map((f) => f.id)
    .sort()
    .join();
  const order = useMemo(() => {
    const rank = (f: SalesSpaceView): number => {
      const need = needs(texts, f, accounts);
      return f.draft ? -2 : f.plan.guide ? -1 : need.bad ? 0 : need.text ? 1 : 2;
    };
    const today = (f: SalesSpaceView): number => activityOf(accountsOf(accounts, f.id)).today;
    return [...salesSpaces]
      .sort((a, b) => rank(a) - rank(b) || today(b) - today(a))
      .map((f) => f.id);
  }, [known]);

  const wanted = fold(query.trim());
  return order
    .map((id) => salesSpaces.find((f) => f.id === id))
    .filter((f): f is SalesSpaceView => f !== undefined)
    .map((salesSpace) => {
      const list = accountsOf(accounts, salesSpace.id);
      return {
        salesSpace,
        need: needs(texts, salesSpace, accounts),
        activity: activityOf(list),
        hits: wanted ? list.filter((a) => fold(a.name).includes(wanted)) : [],
      };
    })
    .filter(
      ({ salesSpace, hits }) =>
        !wanted ||
        salesSpace.id === openId ||
        hits.length > 0 ||
        fold(texts.salesSpaceName(salesSpace)).includes(wanted)
    );
}
