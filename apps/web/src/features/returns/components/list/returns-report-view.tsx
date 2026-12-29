/**
 * Returns Reasons Report View (#4624 E7)
 *
 * Why goods come back, over the last 30 or 90 days: units per reason, the most
 * returned products with their own return rate, and how long receiving and
 * refunding take. Every figure is the server's; nothing is estimated here.
 *
 * @module apps/web/src/features/returns/components/list
 */
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, SegmentedControl } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { interpolate, useFormat, useMessages, usePlural } from '../../../../shared/i18n';
import { describeRefundReason } from '../../../orders';
import { returnsQueryKeys } from '../../api/returns.query-keys';
import { Thumb } from '../receive/receive-shared';

export function ReturnsReportView(): ReactElement {
  const copy = useMessages('returns').rmaReport;
  const plural = usePlural();
  const fmt = useFormat();
  const navigate = useNavigate();
  const api = useApiClient();
  const [range, setRange] = useState<'30' | '90'>('30');
  const days = range === '90' ? 90 : 30;
  const report = useQuery({ queryKey: returnsQueryKeys.report(days), queryFn: () => api.returns.report(days) });
  const data = report.data;
  const maxShare = Math.max(1, ...(data?.byReason.map((r) => r.share) ?? [1]));
  const pct = (n: number): string => `${fmt.number(n, { maximumFractionDigits: 1 })}%`;
  const daysText = (hours: number | null): string =>
    hours === null ? copy.noData : interpolate(copy.daysValue, { n: fmt.number(hours / 24, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });

  const sub = data
    ? [plural(data.returnCount, copy.returns, { n: data.returnCount }), data.returnRate === null ? null : interpolate(copy.soldShare, { pct: pct(data.returnRate) })]
        .filter(Boolean)
        .join(', ')
    : null;

  return (
    <div className="rv">
      <header className="rv-head">
        <div className="rv-head__text">
          <button type="button" className="rv-back" onClick={() => void navigate('/returns')}>{copy.back}</button>
          <h1>{copy.title}</h1>
          {sub ? <p>{sub}</p> : null}
        </div>
        <div className="rv-head__actions">
          <SegmentedControl aria-label={copy.range} value={range} onChange={setRange}
            options={[{ value: '30', label: copy.days30 }, { value: '90', label: copy.days90 }]} />
        </div>
      </header>
      {report.isError ? (
        <div className="rv-card rv-state rv-state--error">
          <h2>{copy.error}</h2>
          <Button tone="secondary" onClick={() => void report.refetch()}>{copy.retry}</Button>
        </div>
      ) : (
        <div className="rv-page">
          <section className="rv-card rv-page__main" aria-labelledby="rv-rep-reasons" aria-busy={report.isPending || undefined}>
            <h2 id="rv-rep-reasons">{copy.reasons}</h2>
            {data && data.byReason.length === 0 ? <p className="rv-muted">{copy.empty}</p> : null}
            <ul className="rv-bars">
              {(data?.byReason ?? []).map((r) => (
                <li key={r.reason}>
                  <span className="rv-bars__label">{describeRefundReason(r.reason)}</span>
                  <span className="rv-bars__track" aria-hidden="true"><i style={{ transform: `scaleX(${r.share / maxShare})` }} /></span>
                  <span className="rv-bars__n">{pct(r.share)}</span>
                </li>
              ))}
            </ul>
          </section>
          <aside className="rv-page__aside">
            <section className="rv-card rv-side">
              <h2>{copy.top}</h2>
              <ul className="rv-top">
                {(data?.topProducts ?? []).map((t) => (
                  <li key={t.productId}>
                    <Thumb src={t.imageUrl} size={36} />
                    <span className="rv-lines__text"><b>{t.name ?? t.productId}</b><small>{t.reason ? describeRefundReason(t.reason) : ''}</small></span>
                    <span className="rv-top__n"><b>{t.units}</b><small>{t.returnRate === null ? '' : pct(t.returnRate)}</small></span>
                  </li>
                ))}
              </ul>
              {data && data.topProducts.length === 0 ? <p className="rv-muted">{copy.empty}</p> : null}
            </section>
            <section className="rv-card rv-side">
              <h2>{copy.time}</h2>
              <dl className="rv-facts">
                <div><dt>{copy.openToReceive}</dt><dd>{daysText(data?.openToReceiveHours ?? null)}</dd></div>
                <div><dt>{copy.receiveToRefund}</dt><dd>{daysText(data?.receiveToRefundHours ?? null)}</dd></div>
              </dl>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
