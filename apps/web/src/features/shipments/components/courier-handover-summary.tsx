/**
 * Courier Handover Summary (#831)
 *
 * How the day stands, above the cards: how many parcels wait for a courier,
 * when the next one comes, what needs the operator now, and what goes to a
 * locker. Counted by the same rules as the cards (`courier-handover-day`), so a
 * number here always matches the cards below. A figure whose data is still
 * loading or failed reads "not known", never 0.
 *
 * @module features/shipments/components
 */
import type { ReactElement } from 'react';
import { EmptyValue, KpiCard, KpiGrid } from '@openlinker/ui';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { HandoverDaySummary } from '../lib/courier-handover-day';
import { useDayWord } from './courier-pickup';

export interface CourierHandoverSummaryProps {
  summary: HandoverDaySummary;
  /** Whether every card's pickups and capabilities answered. */
  known: boolean;
  /** Carrier label of the card the next courier comes for. */
  nextCarrier: string | null;
  /** Anchor of the first card needing the operator. */
  problemAnchor: string | null;
}

export function CourierHandoverSummary(props: CourierHandoverSummaryProps): ReactElement {
  const t = useMessages('shipments').courierHandover.daySummary;
  const format = useFormat();
  const plural = usePlural();
  const dayWord = useDayWord();
  const s = props.summary;
  const unknown = <EmptyValue label={t.unknown} />;
  const kg = `${format.number(s.waitingGrams / 1000, { maximumFractionDigits: 1 })} kg`;
  const next = s.nextPickup;

  return (
    <KpiGrid className="handover-summary">
      <KpiCard
        density="compact"
        label={t.waiting}
        value={s.waiting}
        tone={props.known && s.notBooked > 0 ? 'warning' : 'neutral'}
        description={
          !props.known
            ? kg
            : s.notBooked > 0
              ? interpolate(t.waitingNotBooked, { kg, n: String(s.notBooked) })
              : interpolate(t.waitingAllBooked, { kg })
        }
      />
      <KpiCard
        density="compact"
        label={t.next}
        value={!props.known ? unknown : next?.window ? `${next.window.from}-${next.window.to}` : t.nextNone}
        tone={props.known && !next && s.waiting > 0 ? 'warning' : 'neutral'}
        description={
          next && props.nextCarrier
            ? interpolate(t.nextWhen, {
                carrier: props.nextCarrier,
                day: next.window ? dayWord(next.window.date, new Date()) : t.nextNoWindow,
              })
            : s.waiting > 0
              ? t.nextNoneHint
              : undefined
        }
      />
      {props.known && s.problems + s.stale > 0 ? (
        props.problemAnchor ? (
          <KpiCard
            density="compact"
            label={t.attention}
            value={s.problems + s.stale}
            tone="error"
            href={`#${props.problemAnchor}`}
            description={attentionText(t, plural, s)}
          />
        ) : (
          <KpiCard
            density="compact"
            label={t.attention}
            value={s.problems + s.stale}
            tone="error"
            description={attentionText(t, plural, s)}
          />
        )
      ) : null}
      {s.dropOff > 0 ? (
        <KpiCard density="compact" label={t.dropOff} value={s.dropOff} description={t.dropOffHint} />
      ) : null}
    </KpiGrid>
  );
}

type SummaryCopy = ReturnType<typeof useMessages<'shipments'>>['courierHandover']['daySummary'];

function attentionText(
  t: SummaryCopy,
  plural: ReturnType<typeof usePlural>,
  s: HandoverDaySummary
): string {
  const parts: string[] = [];
  if (s.problems > 0) parts.push(plural(s.problems, t.attentionPickups));
  if (s.stale > 0) parts.push(plural(s.stale, t.attentionStale));
  return parts.join(', ');
}
