/**
 * useRuleCopy (#4437)
 *
 * How the per-channel screens say a rule: a condition as a phrase, a rule's "when" as a clause, the
 * whole rule as one line, an amount the way an operator writes it ("450 zł"), and a list of names
 * that stays one line long however many connections it names.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { useMemo } from 'react';
import {
  getBcp47Locale,
  interpolate,
  useActiveLocale,
  useMessages,
  usePlural,
} from '../../../shared/i18n';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { toConditionViews, type RuleConditionView } from './rule-conditions';

export type ListMode = 'or' | 'and' | 'comma';

export interface RuleCopy {
  money: (amount: string | number, currency?: string) => string;
  list: (names: readonly string[], mode?: ListMode, cap?: number) => string;
  condText: (c: RuleConditionView) => string;
  /** Every condition except the channel, joined; empty for a rule with none. */
  ruleWhen: (rule: Pick<SalesDocumentChannelRule, 'conditions'>) => string;
  /** "Allegro, klient podał numer podatkowy: fakturę wystawia Kasa sklep". */
  ruleText: (
    rule: Pick<SalesDocumentChannelRule, 'conditions' | 'documentKind' | 'connectionId'>
  ) => string;
}

export function useRuleCopy(
  channelName: (id: string) => string,
  providerName: (id: string) => string
): RuleCopy {
  const copy = useMessages('sales-documents').perChannel.common;
  const locale = useActiveLocale();
  const plural = usePlural();

  return useMemo(() => {
    const tag = getBcp47Locale(locale);
    const signs = copy.currencySign as Readonly<Record<string, string>>;
    const money = (amount: string | number, currency = 'PLN'): string => {
      const n = Number(amount);
      const text = new Intl.NumberFormat(tag, {
        minimumFractionDigits: n % 1 ? 2 : 0,
        maximumFractionDigits: 2,
      }).format(n);
      return `${text} ${signs[currency] ?? currency}`;
    };
    const list = (names: readonly string[], mode: ListMode = 'or', cap = 3): string => {
      const join = (head: string, last: string): string =>
        mode === 'comma'
          ? `${head}, ${last}`
          : interpolate(mode === 'or' ? copy.listOr : copy.listAnd, { head, last });
      if (names.length <= cap)
        return names.length < 2
          ? names.join('')
          : join(names.slice(0, -1).join(', '), names[names.length - 1]);
      const others = plural(names.length - cap + 1, copy.others);
      const head = names.slice(0, cap - 1).join(', ');
      return interpolate(mode === 'or' ? copy.listOrOthers : copy.listAndOthers, { head, others });
    };
    const k = copy.condition;
    const condText = (c: RuleConditionView): string => {
      switch (c.f) {
        case 'channel':
          return c.not
            ? interpolate(k.channelExcept, { names: list(c.v.map(channelName), 'and') })
            : list(c.v.map(channelName));
        case 'tax':
          return c.v ? k.taxYes : k.taxNo;
        case 'wants':
          return c.v ? k.wantsYes : k.wantsNo;
        case 'currency':
          return interpolate(k.currency, { currency: c.v });
        case 'pay': {
          const words = copy.paymentInSentence as Readonly<Record<string, string>>;
          return interpolate(k.payment, { methods: list(c.v.map((p) => words[p] ?? p)) });
        }
        case 'total':
          if (c.lo !== null && c.hi !== null)
            return interpolate(k.amountBetween, {
              from: money(c.lo, c.cur),
              below: money(c.hi, c.cur),
            });
          if (c.lo !== null) return interpolate(k.amountFrom, { from: money(c.lo, c.cur) });
          if (c.hi !== null) return interpolate(k.amountBelow, { below: money(c.hi, c.cur) });
          return k.amountAny;
      }
    };
    const ruleWhen = (rule: Pick<SalesDocumentChannelRule, 'conditions'>): string =>
      toConditionViews(rule.conditions)
        .filter((c) => c.f !== 'channel')
        .map(condText)
        .join(', ');
    const ruleText = (
      rule: Pick<SalesDocumentChannelRule, 'conditions' | 'documentKind' | 'connectionId'>
    ): string => {
      const ch = toConditionViews(rule.conditions).find((c) => c.f === 'channel');
      const when = ruleWhen(rule);
      const params = {
        channels: ch ? condText(ch) : copy.everyChannel,
        kind:
          rule.documentKind === 'invoice'
            ? copy.kindAccusative.invoice
            : copy.kindAccusative.receipt,
        connection: providerName(rule.connectionId),
      };
      return when
        ? interpolate(k.ruleText, { ...params, when })
        : interpolate(k.ruleTextNoWhen, params);
    };
    return { money, list, condText, ruleWhen, ruleText };
  }, [copy, locale, plural, channelName, providerName]);
}

/** First letter up, the way a clause opens a table line. */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
