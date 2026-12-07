/**
 * SalesDocumentsBatchesScreen (#4437)
 *
 * One connection's batches: what the next batch will issue (with the orders the last run refused,
 * so none silently drops out), the schedule per document kind, and the run history. Batching
 * changes WHEN a document is created, never which kind: the rules still decide that per order.
 *
 * A connection that does not issue in batches says so first and offers to switch; one that needs
 * reconnecting cannot run, and the backend refuses the run too - the screen only says it first.
 *
 * @module features/sales-documents/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import { useDemoMode } from '../../system';
import { salesDocumentBatchQueryKeys } from '../api/sales-document-batch.query-keys';
import type { BatchOverview, BatchRun } from '../api/sales-document-batch.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { useBatchCopy } from '../hooks/use-batch-copy';
import {
  BATCH_RUNNING_POLL_MS,
  useSalesDocumentBatchOverviewQuery,
} from '../hooks/use-sales-document-batch-overview-query';
import { useSalesDocumentBatchQueueQuery } from '../hooks/use-sales-document-batch-queue-query';
import { useSalesDocumentBatchRunQuery } from '../hooks/use-sales-document-batch-run-query';
import { useSalesDocumentBatchRunsQuery } from '../hooks/use-sales-document-batch-runs-query';
import { useStartSalesDocumentBatchRunMutation } from '../hooks/use-start-sales-document-batch-run-mutation';
import { useUpdateSalesDocumentMutation } from '../hooks/use-update-sales-document-mutation';
import {
  buildBatchQueueRows,
  countBatchQueueRows,
  describeRunNowError,
  filterBatchQueueRows,
  type BatchQueueFilter,
} from '../lib/batch-queue-rows';
import {
  batchKindKey,
  describeItemDetail,
  describeRunResult,
  failureReasonCopy,
  formatRunDuration,
  formatTimeUntil,
  isNotSentToIssue,
} from '../lib/describe-batch-run';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import {
  useSalesDocumentConnections,
  type SalesDocumentConnections,
  type SalesDocumentProvider,
} from '../lib/use-sales-document-connections';
import {
  batchScheduleSchema,
  toBatchScheduleConfig,
  toBatchScheduleFormValues,
  type BatchScheduleFormSubmission,
  type BatchScheduleFormValues,
} from './batch-schedule.schema';
import { ConnectionLogo } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { ClockGlyph, InfoGlyph, LockGlyph, WarningGlyph } from './sales-document-glyphs';
import { Reveal } from './reveal';
import { SalesDocumentTag } from './sales-document-tag';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';
import { Seg } from './seg';
import { SalesDocumentsLoadError } from './sales-documents-load-error';

/** How long the screen waits for a requested run to appear before giving the button back. */
const AWAIT_RUN_TIMEOUT_MS = 2 * 60 * 1000;
const NEXT_RUNS_SHOWN = 3;
const TAB_VALUES = ['next', 'schedule', 'history'] as const;
type Tab = (typeof TAB_VALUES)[number];

const kindWord = (kind: ConcreteDocumentKind): 'invoice' | 'receipt' =>
  kind === 'invoice' ? 'invoice' : 'receipt';

function nextSlotOf(overview: BatchOverview | undefined, kind?: ConcreteDocumentKind): string[] {
  return (overview?.schedules ?? [])
    .filter((s) => s.batched && (kind === undefined || s.documentKind === kind))
    .flatMap((s) => s.nextSlots.map((slot) => slot.slotAt))
    .sort();
}

export interface SalesDocumentsBatchesScreenProps {
  connectionId: string;
}

export function SalesDocumentsBatchesScreen({
  connectionId,
}: SalesDocumentsBatchesScreenProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const bc = copy.batches;
  const { say, toast } = useSalesDocumentsToast();
  const canWrite = useWriteAccess('connections:write', useDemoMode()).canWrite;
  const connections = useSalesDocumentConnections();
  const { updateField } = useUpdateSalesDocumentMutation();
  // A run accepted but not yet claimed: poll so it shows up, and keep "Run now" disabled meanwhile.
  const [awaitingSince, setAwaitingSince] = useState<number | null>(null);
  const overview = useSalesDocumentBatchOverviewQuery(connectionId, {
    pollWhileWaiting: awaitingSince !== null,
  });
  const running = overview.data?.runningRun ?? null;
  const poll = running === null && awaitingSince === null ? false : BATCH_RUNNING_POLL_MS;
  const queue = useSalesDocumentBatchQueueQuery(connectionId, { refetchInterval: poll });
  const runs = useSalesDocumentBatchRunsQuery(connectionId, { refetchInterval: poll });
  const lastFinished = (runs.data?.runs ?? []).find((r) => r.status !== 'running') ?? null;
  const lastDetail = useSalesDocumentBatchRunQuery(connectionId, lastFinished?.id ?? null);
  const [tab, setTab] = useState<Tab>('next');

  const latestStartedAt = runs.data?.runs[0]?.startedAt ?? null;
  useEffect(() => {
    if (awaitingSince === null) return undefined;
    if (
      running !== null ||
      (latestStartedAt !== null && Date.parse(latestStartedAt) >= awaitingSince)
    ) {
      setAwaitingSince(null);
      return undefined;
    }
    // A run that never appears (the worker is down) must not lock the button for good.
    const id = window.setTimeout(() => setAwaitingSince(null), AWAIT_RUN_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [awaitingSince, running, latestStartedAt]);

  const provider = connections.providerOf(connectionId);
  const raw = connections.query.data?.find((c) => c.id === connectionId);
  const name = provider.connection.name;
  const loading = connections.query.isLoading || overview.isLoading;
  const failed = connections.query.isError || overview.isError;
  const kinds = provider.kinds;
  const off = !kinds.some((k) => provider.modeFor(k) === 'batch');
  const howNow = copy.common.issueModeShort[provider.modeFor(kinds[0] ?? 'invoice')].toLowerCase();
  const reauth = raw?.status === 'needs_reauth';
  const inactive = raw !== undefined && raw.status !== 'active' && !reauth;
  const rows = buildBatchQueueRows(
    queue.data ?? [],
    running === null ? lastDetail.data?.items ?? [] : []
  );

  const setBatched = async (): Promise<void> => {
    try {
      for (const kind of kinds) {
        if (provider.modeFor(kind) === 'batch') continue;
        await updateField({ connectionId, patch: { triggerModel: { kind, value: 'batched' } } });
      }
      await overview.refetch();
      say(
        interpolate(copy.connections.howSaved, {
          name,
          how: copy.common.issueModeShort.batch.toLowerCase(),
        })
      );
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    }
  };

  const tabs: [Tab, string, number | null][] = [
    ['next', bc.tab.next, rows.length],
    ['schedule', bc.tab.schedule, null],
    ['history', bc.tab.history, null],
  ];

  return (
    <SalesDocumentsFrame
      back={{ to: salesDocumentsPaths.connections(), label: copy.subNav.connections }}
      titleClassName="sd-h1-ch"
      title={
        <>
          <ConnectionLogo connection={provider.connection} size={34} prov />
          {interpolate(bc.title, { name })}
        </>
      }
      lead={bc.lead}
      toast={toast}
    >
      {loading ? (
        <LoadingState
          title={copy.market.state.loadingTitle}
          message={copy.market.state.loadingBody}
        />
      ) : failed ? (
        <SalesDocumentsLoadError />
      ) : (
        <>
          {reauth || inactive ? (
            <UnavailableCallout connectionId={connectionId} name={name} reauth={reauth} />
          ) : null}
          {off ? (
            <div className="sd-callout" role="note">
              <InfoGlyph size={18} />
              <div>
                <b>{interpolate(bc.offTitle, { name, how: howNow })}</b>
                <p>{bc.offBody}</p>
              </div>
              {canWrite ? (
                <Button tone="secondary" className="sd-btn-sm" onClick={() => void setBatched()}>
                  {bc.setBatch}
                </Button>
              ) : null}
            </div>
          ) : null}
          <div className="sd-tabs" role="tablist" aria-label={bc.tabsAria}>
            {tabs.map(([v, label, n]) => (
              <button
                key={v}
                type="button"
                role="tab"
                id={`sd-batch-tab-${v}`}
                aria-controls={`sd-batch-panel-${v}`}
                aria-selected={tab === v}
                onClick={() => setTab(v)}
              >
                {label}
                {n !== null ? <em>{n}</em> : null}
              </button>
            ))}
          </div>
          {tab === 'next' ? (
            <NextBatchPanel
              connectionId={connectionId}
              provider={provider}
              connections={connections}
              overview={overview.data}
              rows={rows}
              queueState={queue}
              off={off}
              blockedRun={reauth || inactive}
              running={running !== null}
              awaiting={awaitingSince !== null}
              canWrite={canWrite}
              onRunRequested={() => setAwaitingSince(Date.now())}
              onRunFailed={(message) => say(message, true)}
            />
          ) : tab === 'schedule' ? (
            <SchedulePanel
              connectionId={connectionId}
              kinds={kinds}
              overview={overview.data}
              canWrite={canWrite}
              onSaved={(message) => say(message)}
              onFailed={(message) => say(message, true)}
            />
          ) : (
            <HistoryPanel connectionId={connectionId} providerName={name} runs={runs} />
          )}
        </>
      )}
    </SalesDocumentsFrame>
  );
}

function UnavailableCallout({
  connectionId,
  name,
  reauth,
}: {
  connectionId: string;
  name: string;
  reauth: boolean;
}): ReactElement {
  const { copy } = useBatchCopy();
  const u = copy.unavailable;
  return (
    <div className="sd-callout" role="alert">
      <WarningGlyph size={18} />
      <div>
        <b>{interpolate(reauth ? u.titleNeedsReauth : u.titleNotActive, { name })}</b>
        <p>
          {reauth
            ? `${u.runsFailUntilReconnected} ${u.queueUnchanged}`
            : `${u.runsFailUntilActive} ${u.queueUnchanged}`}
        </p>
      </div>
      <Link className="button button--secondary sd-btn-sm" to={`/connections/${connectionId}`}>
        {u.goToConnection}
      </Link>
    </div>
  );
}

function NextBatchPanel({
  connectionId,
  provider,
  connections,
  overview,
  rows,
  queueState,
  off,
  blockedRun,
  running,
  awaiting,
  canWrite,
  onRunRequested,
  onRunFailed,
}: {
  connectionId: string;
  provider: SalesDocumentProvider;
  connections: SalesDocumentConnections;
  overview: BatchOverview | undefined;
  rows: ReturnType<typeof buildBatchQueueRows>;
  queueState: { isLoading: boolean; isError: boolean };
  off: boolean;
  blockedRun: boolean;
  running: boolean;
  awaiting: boolean;
  canWrite: boolean;
  onRunRequested: () => void;
  onRunFailed: (message: string) => void;
}): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const bc = copy.batches;
  const batch = useBatchCopy();
  const plural = usePlural();
  const format = useFormat();
  const [filter, setFilter] = useState<BatchQueueFilter>('all');
  const startRun = useStartSalesDocumentBatchRunMutation(connectionId);
  const counts = countBatchQueueRows(rows);
  const ready = rows.length - counts.blocked;
  const shown = filterBatchQueueRows(rows, filter);
  const next = nextSlotOf(overview)[0];
  const busy = running || awaiting || startRun.isPending;

  if (queueState.isLoading) {
    return (
      <section
        className="sd-card"
        role="tabpanel"
        id="sd-batch-panel-next"
        aria-labelledby="sd-batch-tab-next"
      >
        <LoadingState
          title={batch.copy.screen.queueLoadingTitle}
          message={batch.copy.screen.queueLoadingMessage}
        />
      </section>
    );
  }
  if (queueState.isError) {
    return (
      <section
        className="sd-card"
        role="tabpanel"
        id="sd-batch-panel-next"
        aria-labelledby="sd-batch-tab-next"
      >
        <ErrorState
          title={batch.copy.screen.queueErrorTitle}
          message={batch.copy.screen.errorFallback}
        />
      </section>
    );
  }

  const chips: [BatchQueueFilter, string, number][] = [
    ['all', bc.filterAll, counts.all],
    ...provider.kinds.map((k): [BatchQueueFilter, string, number] => [
      k,
      k === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt,
      counts[k],
    ]),
    ['blocked', bc.filterBlocked, counts.blocked],
  ];
  const sub = [
    off
      ? bc.offNote
      : next
        ? interpolate(bc.runsAt, {
            when: format.dateTime(next),
            in: formatTimeUntil(next, new Date(), batch),
          })
        : '',
    counts.blocked ? plural(counts.blocked, bc.blockedWaiting) : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      className="sd-card"
      role="tabpanel"
      id="sd-batch-panel-next"
      aria-labelledby="sd-batch-tab-next"
    >
      {!rows.length ? (
        <div className="sd-empty">
          <b>{bc.emptyTitle}</b>
          <p>{interpolate(bc.emptyBody, { name: provider.connection.name })}</p>
        </div>
      ) : (
        <>
          <div className="sd-batchbar">
            <b className="sd-batchbar__n">{ready}</b>
            <span>
              <b>{plural(ready, bc.documents)}</b>
              <small>{sub}</small>
            </span>
            {canWrite ? (
              <Button
                tone="primary"
                disabled={busy || off || blockedRun || !ready}
                onClick={() =>
                  startRun.mutate(undefined, {
                    onSuccess: onRunRequested,
                    onError: (error) => onRunFailed(describeRunNowError(error, batch.copy)),
                  })
                }
              >
                {busy ? (
                  <>
                    <span className="sd-spin" aria-hidden="true" />
                    {bc.running}
                  </>
                ) : (
                  bc.runNow
                )}
              </Button>
            ) : null}
          </div>
          <div className="sd-filter" role="group" aria-label={bc.filterAria}>
            {chips.map(([v, label, n]) => (
              <button
                key={v}
                type="button"
                aria-pressed={filter === v}
                className={v === 'blocked' && n > 0 ? 'is-warn' : undefined}
                onClick={() => setFilter(v)}
              >
                {label}
                <em>{n}</em>
              </button>
            ))}
          </div>
          <div className="sd-qtable" role="table" aria-label={bc.tableAria}>
            <div className="sd-qrow sd-qrow--head" role="row">
              <span role="columnheader">{bc.col.order}</span>
              <span role="columnheader">{bc.col.channel}</span>
              <span role="columnheader">{bc.col.buyer}</span>
              <span role="columnheader" className="sd-num">
                {bc.col.amount}
              </span>
              <span role="columnheader">{bc.col.document}</span>
            </div>
            {shown.map((row) => {
              const entry = row.entry;
              const item = row.kind === 'blocked' ? row.item : null;
              const channel = entry ? connections.channelOf(entry.sourceConnectionId) : null;
              const kind = entry ? batchKindKey(entry.documentKind) : null;
              return (
                <div
                  key={row.orderId}
                  className={['sd-qrow', item ? 'is-blocked' : ''].filter(Boolean).join(' ')}
                  role="row"
                >
                  <span role="cell">
                    <b className="sd-mono">
                      {entry?.orderNumber ?? item?.orderNumber ?? row.orderId}
                    </b>
                    {entry?.placedAt ? <small>{format.dateTime(entry.placedAt)}</small> : null}
                  </span>
                  <span role="cell" className="sd-qrow__ch">
                    {channel ? (
                      <>
                        <ConnectionLogo connection={channel.connection} size={18} />
                        {channel.connection.name}
                      </>
                    ) : (
                      copy.common.unknownSource
                    )}
                  </span>
                  <span role="cell" className="sd-qrow__buyer">
                    {entry?.buyerName ?? item?.buyerName ?? '-'}
                  </span>
                  <span role="cell" className="sd-num">
                    {entry?.totalAmount != null
                      ? format.money(entry.totalAmount, entry.currency ?? undefined)
                      : '-'}
                  </span>
                  <span role="cell">
                    {item ? (
                      <span className="sd-qrow__block">
                        <SalesDocumentTag tone="err">{bc.blockedTag}</SalesDocumentTag>
                        <small>{describeItemDetail(item, provider.connection.name, batch)}</small>
                      </span>
                    ) : kind ? (
                      <DocumentKindChip
                        kind={kind === 'invoice' ? 'invoice' : 'fiscal-receipt'}
                        size="sm"
                      />
                    ) : (
                      entry?.documentKind
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="sd-foot-note">{bc.footNote}</p>
        </>
      )}
    </section>
  );
}

function SchedulePanel({
  connectionId,
  kinds,
  overview,
  canWrite,
  onSaved,
  onFailed,
}: {
  connectionId: string;
  kinds: readonly ConcreteDocumentKind[];
  overview: BatchOverview | undefined;
  canWrite: boolean;
  onSaved: (message: string) => void;
  onFailed: (message: string) => void;
}): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const [kind, setKind] = useState<ConcreteDocumentKind>(
    kinds.includes('invoice') ? 'invoice' : 'fiscal-receipt'
  );
  return (
    <section
      className="sd-card"
      role="tabpanel"
      id="sd-batch-panel-schedule"
      aria-labelledby="sd-batch-tab-schedule"
    >
      {kinds.length > 1 ? (
        <div className="sd-sched__kind">
          <Seg
            label={copy.batches.schedule.for}
            value={kind}
            onChange={setKind}
            options={kinds.map((k) => [k, copy.common.kindPlural[kindWord(k)]] as const)}
          />
        </div>
      ) : null}
      <ScheduleForm
        key={kind}
        connectionId={connectionId}
        kind={kind}
        overview={overview}
        canWrite={canWrite}
        onSaved={onSaved}
        onFailed={onFailed}
      />
    </section>
  );
}

function ScheduleForm({
  connectionId,
  kind,
  overview,
  canWrite,
  onSaved,
  onFailed,
}: {
  connectionId: string;
  kind: ConcreteDocumentKind;
  overview: BatchOverview | undefined;
  canWrite: boolean;
  onSaved: (message: string) => void;
  onFailed: (message: string) => void;
}): ReactElement {
  const sc = useMessages('sales-documents').perChannel.batches.schedule;
  const format = useFormat();
  const queryClient = useQueryClient();
  const { updateField, isPending } = useUpdateSalesDocumentMutation();
  const schedule = overview?.schedules.find((s) => s.documentKind === kind);
  const form = useForm<BatchScheduleFormValues, undefined, BatchScheduleFormSubmission>({
    defaultValues: toBatchScheduleFormValues(schedule),
    resolver: zodResolver(batchScheduleSchema),
  });
  const frequency = form.watch('frequency');
  const errors = form.formState.errors;
  const nextRuns = nextSlotOf(overview, kind).slice(0, NEXT_RUNS_SHOWN).map(format.dateTime);
  const word = kindWord(kind);
  const options: [BatchScheduleFormValues['frequency'], string, string][] = [
    ['daily', sc.daily, sc.dailyDesc],
    ['every-n-hours', sc.hours, sc.hoursDesc],
    ['month-end', sc.monthEnd, sc.monthEndDesc],
  ];

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await updateField({
        connectionId,
        patch: { batchSchedule: { kind, value: toBatchScheduleConfig(values, new Date()) } },
      });
      // The next runs shown are computed from the stored schedule.
      await queryClient.invalidateQueries({
        queryKey: salesDocumentBatchQueryKeys.overview(connectionId),
      });
      form.reset(values);
      onSaved(sc.saved[word]);
    } catch (error) {
      onFailed(describeApiError(error, 'sales-documents'));
    }
  });
  const fieldError = errors.time?.message ?? errors.everyHours?.message ?? errors.timeZone?.message;

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate>
      <fieldset className="sd-freq" disabled={!canWrite}>
        <legend>{sc.legend[word]}</legend>
        {options.map(([v, label, desc]) => (
          <label
            key={v}
            className={['sd-freq__opt', frequency === v ? 'is-on' : ''].filter(Boolean).join(' ')}
          >
            <input type="radio" value={v} {...form.register('frequency')} />
            <span className="sd-freq__txt">
              <b>{label}</b>
              <small>{desc}</small>
            </span>
            {v === 'daily' && frequency === 'daily' ? (
              <span className="sd-input sd-freq__in">
                <input type="time" aria-label={sc.time} {...form.register('time')} />
              </span>
            ) : null}
            {v === 'every-n-hours' && frequency === 'every-n-hours' ? (
              <span className="sd-input sd-freq__in">
                <span>{sc.every}</span>
                <input
                  inputMode="numeric"
                  aria-label={sc.everyAria}
                  {...form.register('everyHours')}
                />
                <span>{sc.hoursUnit}</span>
              </span>
            ) : null}
          </label>
        ))}
      </fieldset>
      {fieldError ? (
        <p className="sd-help" role="alert">
          {fieldError}
        </p>
      ) : null}
      {nextRuns.length ? (
        <p className="sd-sched__next">
          <ClockGlyph size={15} />
          {interpolate(sc.next, { runs: nextRuns.join(', ') })}
        </p>
      ) : null}
      {canWrite ? (
        <div className="sd-sched__save">
          <Button type="submit" tone="primary" disabled={isPending}>
            {sc.save}
          </Button>
        </div>
      ) : (
        <p className="sd-locked">
          <LockGlyph size={14} />
          {sc.locked}
        </p>
      )}
    </form>
  );
}

function HistoryPanel({
  connectionId,
  providerName,
  runs,
}: {
  connectionId: string;
  providerName: string;
  runs: { data?: { runs: BatchRun[] }; isLoading: boolean; isError: boolean };
}): ReactElement {
  const hc = useMessages('sales-documents').perChannel.batches.history;
  const batch = useBatchCopy();
  const plural = usePlural();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(null);
  const list = runs.data?.runs ?? [];
  const panel = (body: ReactElement): ReactElement => (
    <section
      className="sd-card sd-card--flush"
      role="tabpanel"
      id="sd-batch-panel-history"
      aria-labelledby="sd-batch-tab-history"
    >
      {body}
    </section>
  );
  if (runs.isLoading) {
    return panel(
      <LoadingState
        title={batch.copy.screen.historyLoadingTitle}
        message={batch.copy.screen.historyLoadingMessage}
      />
    );
  }
  if (runs.isError) {
    return panel(
      <ErrorState
        title={batch.copy.screen.historyErrorTitle}
        message={batch.copy.screen.errorFallback}
      />
    );
  }
  if (!list.length) {
    return panel(
      <div className="sd-empty">
        <b>{hc.emptyTitle}</b>
        <p>{hc.emptyBody}</p>
      </div>
    );
  }
  return panel(
    <ul className="sd-runs" aria-label={hc.listAria}>
      {list.map((run) => {
        const state =
          run.status === 'failed-to-start'
            ? 'notStarted'
            : run.status === 'completed' && run.blockedCount === 0
              ? 'done'
              : run.status === 'completed'
                ? 'partial'
                : run.status;
        const isOpen = open === run.id;
        return (
          <li key={run.id} className={`sd-run is-${state}`}>
            <div className="sd-run__row">
              <span className="sd-run__start">
                <b>{format.dateTime(run.startedAt)}</b>
                <small>{formatRunDuration(run) ?? '-'}</small>
              </span>
              <span>
                {state === 'done' ? (
                  <SalesDocumentTag tone="ok">{hc.done}</SalesDocumentTag>
                ) : state === 'partial' ? (
                  <SalesDocumentTag tone="manual">{hc.partial}</SalesDocumentTag>
                ) : state === 'notStarted' ? (
                  <SalesDocumentTag tone="off">{hc.notStarted}</SalesDocumentTag>
                ) : (
                  <SalesDocumentTag tone="quiet">
                    {run.status === 'running'
                      ? batch.copy.runStatus.running
                      : run.status === 'empty'
                        ? batch.copy.runStatus.empty
                        : batch.copy.runStatus.interrupted}
                  </SalesDocumentTag>
                )}
              </span>
              <span className="sd-run__res">
                {state === 'notStarted'
                  ? interpolate(hc.reason, {
                      why:
                        failureReasonCopy(batch.copy, run.failureReason) ??
                        batch.copy.runResult.couldNotStart,
                    })
                  : state === 'done' || state === 'partial'
                    ? `${plural(run.eligibleCount, hc.result, { ok: run.enqueuedCount })}${
                        run.blockedCount ? `, ${plural(run.blockedCount, hc.errors)}` : ''
                      }`
                    : describeRunResult(run, batch)}
              </span>
              {run.blockedCount > 0 ? (
                <Button
                  tone="secondary"
                  className="sd-btn-sm"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : run.id)}
                >
                  {isOpen ? hc.collapse : hc.showErrors}
                </Button>
              ) : (
                <span />
              )}
            </div>
            {run.blockedCount > 0 ? (
              <Reveal open={isOpen}>
                {isOpen ? (
                  <RunFailures
                    connectionId={connectionId}
                    runId={run.id}
                    providerName={providerName}
                  />
                ) : null}
              </Reveal>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function RunFailures({
  connectionId,
  runId,
  providerName,
}: {
  connectionId: string;
  runId: string;
  providerName: string;
}): ReactElement | null {
  const common = useMessages('sales-documents').perChannel.common;
  const batch = useBatchCopy();
  const detail = useSalesDocumentBatchRunQuery(connectionId, runId);
  const failed = (detail.data?.items ?? []).filter(isNotSentToIssue);
  if (!failed.length) return null;
  return (
    <ul className="sd-run__fails">
      {failed.map((item) => (
        <li key={item.orderId}>
          <b className="sd-mono">{item.orderNumber ?? item.orderId}</b>
          <span>{describeItemDetail(item, providerName, batch)}</span>
          <Link className="sd-link" to={`/orders/${encodeURIComponent(item.orderId)}`}>
            {common.openOrder}
          </Link>
        </li>
      ))}
    </ul>
  );
}
