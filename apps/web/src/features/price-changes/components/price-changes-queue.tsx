/**
 * PriceChangesQueue (#3147, redesigned in #3152, ADR-072)
 *
 * The page where an operator decides which shop price changes go out. A product
 * is named once and its channels stand beside it, one row per channel with one
 * visible action; everything else is in the row's menu.
 *
 * **A plain table, not the shared `DataTable`** (which #3237 had moved this
 * onto): the product cell spans its channels' rows, and `DataTable` renders one
 * independent `<tr>` per row. The phone layout is the same rows laid out as
 * grids in `76-price-screens.css`, so there is no second card markup to drift.
 *
 * Accept and edit only ENQUEUE a publish. Until the worker is done the row
 * carries `publishing` and offers nothing to decide; a price that comes back
 * undecided was refused by the channel, and that is said out loud
 * (`useReportFailedPublishes`), because the row alone would look untouched.
 *
 * @module apps/web/src/features/price-changes/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ActiveFilterChips,
  BulkActionBar,
  Button,
  EmptyState,
  ErrorState,
  PageLayout,
  useMediaQuery,
  type ActiveFilterChip,
} from '@openlinker/ui';
import { ListFilters, RadioFilterSection } from '../../../shared/ui/list-filters-panel';
import { DataTableSkeleton } from '../../../shared/ui/data-table-skeleton';
import { MoreMenu, PRICE_SCREEN_PHONE } from '../../../shared/ui/price-screen';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { useIsAdmin, useWriteAccess, type WriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { currencyFractionDigits } from '../../../shared/format/currency-parts';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useConnectionsQuery } from '../../connections';
import { useDemoMode } from '../../system';
import { useAcceptPriceChangeMutation } from '../hooks/use-accept-price-change-mutation';
import { useBulkAcceptPriceChangesMutation } from '../hooks/use-bulk-accept-price-changes-mutation';
import { useEditPriceChangeMutation } from '../hooks/use-edit-price-change-mutation';
import {
  useIgnorePriceChangeMutation,
  useIgnorePriceChangesMutation,
} from '../hooks/use-ignore-price-change-mutation';
import { usePriceChangeCountsQuery } from '../hooks/use-price-change-counts-query';
import { usePriceChangesQuery } from '../hooks/use-price-changes-query';
import { useRefreshPriceChangeMutation } from '../hooks/use-refresh-price-change-mutation';
import { useSetSourceSyncModeMutation } from '../hooks/use-set-source-sync-mode-mutation';
import { useUnresolvePriceChangeMutation } from '../hooks/use-unresolve-price-change-mutation';
import type { PriceChangeItem } from '../api/price-changes.types';
import { describePriceChangeActionError } from '../lib/describe-price-change-error';
import { groupPriceChanges, rowStateFor, type PriceChangeGroup } from '../lib/group-price-changes';
import { formatDeltaLabel } from '../lib/price-rule-labels';
import { AcceptPriceChangeDialog } from './accept-price-change-dialog';
import { AutoAppliedNote } from './auto-applied-note';
import { BulkAcceptPriceChangesDialog } from './bulk-accept-price-changes-dialog';
import { EditPriceChangeDialog } from './edit-price-change-dialog';
import { PricingRulesPickerDialog } from './pricing-rules-picker-dialog';

/** A marketplace (`OfferManager`) or a shop write-back (`ProductPublisher`): both can carry a price change. */
const DESTINATION_CAPABILITIES = ['OfferManager', 'ProductPublisher'];

/**
 * How long "publish without asking" can be undone from the toast. Many times
 * the 4 s default: after it the setting stays on the connection silently.
 */
const AUTOMATIC_OPT_IN_UNDO_MS = 30_000;

/** The server's default page and its maximum (`GET /listings/price-changes`). */
const FIRST_PAGE = 50;
const MAX_PAGE = 200;

type DirectionFilter = 'all' | 'up' | 'down';
type OpenDialog =
  | { kind: 'accept' | 'edit'; item: PriceChangeItem }
  | { kind: 'bulk'; items: PriceChangeItem[] }
  | { kind: 'rules' };

/** Says so when a price that was being published is back in the queue undecided. */
function useReportFailedPublishes(items: readonly PriceChangeItem[]): void {
  const copy = useMessages('price-changes').priceChangesQueue;
  const plural = usePlural();
  const { showToast } = useToast();
  const publishing = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const failed = items.filter(
      (item) => publishing.current.has(item.id) && !item.publishing && !item.resolvedAt
    );
    publishing.current = new Set(items.filter((item) => item.publishing).map((item) => item.id));
    if (failed.length === 0) return;
    showToast({
      tone: 'error',
      description:
        failed.length === 1
          ? interpolate(copy.publishFailed, {
              product: failed[0].productName,
              channel: failed[0].destinationLabel,
            })
          : plural(failed.length, copy.publishFailedMany),
    });
    // Only a new read can reveal a failure; copy and toast helpers are not triggers.
  }, [items]);
}

const NO_ITEMS: PriceChangeItem[] = [];

export function PriceChangesQueue(): ReactElement {
  const copy = useMessages('price-changes').priceChangesQueue;
  const plural = usePlural();
  const format = useFormat();
  const { showToast } = useToast();
  const isPhone = useMediaQuery(PRICE_SCREEN_PHONE);
  const isAdmin = useIsAdmin();
  // `visible` hides writes from a role that may not make them; `demoReadOnly`
  // shows them disabled with the reason (#1615).
  const write = useWriteAccess('listings:write', useDemoMode());

  const [searchParams, setSearchParams] = useSearchParams();
  const connectionFilter = searchParams.get('queueConn') ?? 'all';
  const dir = searchParams.get('dir');
  const directionFilter: DirectionFilter = dir === 'up' || dir === 'down' ? dir : 'all';
  const bigOnly = searchParams.get('big') === '1';

  const [limit, setLimit] = useState(FIRST_PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false); // phone: checkboxes only when asked for
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // shortcut: the server stores a typed price only once it is published, so
  // after a reload the row shows the rule's price until then; store it with the
  // claim when that matters.
  const [typedPrices, setTypedPrices] = useState<Readonly<Record<string, number>>>({});

  const connectionsQuery = useConnectionsQuery();
  const destinations = (connectionsQuery.data ?? []).filter((c) =>
    DESTINATION_CAPABILITIES.some((cap) => c.enabledCapabilities.includes(cap))
  );
  const query = usePriceChangesQuery(
    {
      connectionId: connectionFilter === 'all' ? undefined : connectionFilter,
      direction: directionFilter === 'all' ? undefined : directionFilter,
      magnitudeLarge: bigOnly || undefined,
      limit,
    },
    { fastWhilePublishing: true }
  );
  // Exact counts per channel, unfiltered: the filtered page above cannot answer
  // "how many in every other channel" (#3325).
  const countsQuery = usePriceChangeCountsQuery();
  const counts = countsQuery.isError ? undefined : countsQuery.data;

  const acceptMutation = useAcceptPriceChangeMutation();
  const editMutation = useEditPriceChangeMutation();
  const ignoreMutation = useIgnorePriceChangeMutation();
  const keepManyMutation = useIgnorePriceChangesMutation();
  const unresolveMutation = useUnresolvePriceChangeMutation();
  const refreshMutation = useRefreshPriceChangeMutation();
  const bulkAcceptMutation = useBulkAcceptPriceChangesMutation();
  const setSourceSyncModeMutation = useSetSourceSyncModeMutation();

  const items = query.data?.items ?? NO_ITEMS;
  useReportFailedPublishes(items);
  const groups = useMemo(() => groupPriceChanges(items), [items]);
  // Two shops: "in the shop" no longer says which one, so the source is named.
  const nameSource = new Set(items.map((item) => item.sourceConnectionId)).size > 1;
  const selectable = items.filter((item) => rowStateFor(item) === 'row-pending');
  const selection = selectable.filter((item) => selected.has(item.id));
  const showBoxes = write.visible && (!isPhone || picking);

  function setFilter(key: 'queueConn' | 'dir' | 'big', value: string | null): void {
    setSelected(new Set());
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  function clearFilters(): void {
    setSelected(new Set());
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of ['queueConn', 'dir', 'big']) next.delete(key);
      return next;
    });
  }

  function stopPicking(): void {
    setSelected(new Set());
    setPicking(false);
  }

  function reportError(error: unknown): void {
    showToast({ tone: 'error', description: describePriceChangeActionError(error) });
  }

  /** One toast for all pairs: a stack of them hid every Undo but the last (#3148). */
  function offerAutomaticUndo(changed: readonly PriceChangeItem[]): void {
    const pairs = new Map(
      changed.map((item) => [`${item.sourceConnectionId}:${item.destinationConnectionId}`, item])
    );
    showToast({
      tone: 'success',
      title: copy.automatic.title,
      description: interpolate(copy.automatic.description, {
        channels: format.list([...new Set([...pairs.values()].map((item) => item.destinationLabel))]),
      }),
      durationMs: AUTOMATIC_OPT_IN_UNDO_MS,
      action: {
        label: copy.automatic.undo,
        onClick: () => {
          for (const item of pairs.values()) {
            setSourceSyncModeMutation.mutate(
              {
                destinationConnectionId: item.destinationConnectionId,
                sourceConnectionId: item.sourceConnectionId,
                mode: 'manual',
              },
              {
                onSuccess: () => {
                  showToast({
                    tone: 'success',
                    description: interpolate(copy.automatic.reverted, { channel: item.destinationLabel }),
                  });
                },
                onError: () => {
                  showToast({
                    tone: 'error',
                    description: interpolate(copy.automatic.undoFailed, { channel: item.destinationLabel }),
                  });
                },
              }
            );
          }
        },
      },
    });
  }

  function announcePublishing(published: readonly PriceChangeItem[], automatic: readonly PriceChangeItem[]): void {
    if (automatic.length > 0) offerAutomaticUndo(automatic);
    else showToast({ tone: 'success', description: plural(published.length, copy.publishStarted) });
  }

  async function acceptOne(item: PriceChangeItem, optInAutomatic: boolean): Promise<void> {
    try {
      const result = await acceptMutation.mutateAsync({
        id: item.id,
        input: { expectedVersion: item.version, optInAutomatic },
      });
      announcePublishing([item], optInAutomatic && result?.optInApplied !== false ? [item] : []);
      if (optInAutomatic && result?.optInApplied === false) {
        showToast({ tone: 'error', description: copy.automatic.notApplied });
      }
    } catch (error) {
      reportError(error);
    } finally {
      setDialog(null);
    }
  }

  async function publishOwnPrice(item: PriceChangeItem, amount: number): Promise<void> {
    try {
      await editMutation.mutateAsync({
        id: item.id,
        input: { manualPriceOverride: amount, expectedVersion: item.version },
      });
      setTypedPrices((prev) => ({ ...prev, [item.id]: amount }));
      setDialog(null);
      announcePublishing([item], []);
    } catch (error) {
      reportError(error);
    }
  }

  /**
   * `picked` is the snapshot the dialog was opened with, so every `version`
   * sent is the one the operator saw, not what a poll has fetched since.
   */
  async function acceptMany(picked: readonly PriceChangeItem[], optInAutomatic: boolean): Promise<void> {
    try {
      const result = await bulkAcceptMutation.mutateAsync(
        picked.map((item) => ({ id: item.id, expectedVersion: item.version, optInAutomatic }))
      );
      setDialog(null);
      stopPicking();
      const refused = new Set(
        (result.optInResults ?? [])
          .filter((r) => !r.applied)
          .map((r) => `${r.sourceConnectionId}:${r.destinationConnectionId}`)
      );
      announcePublishing(
        picked,
        optInAutomatic
          ? picked.filter((i) => !refused.has(`${i.sourceConnectionId}:${i.destinationConnectionId}`))
          : []
      );
      if (refused.size > 0) showToast({ tone: 'error', description: copy.automatic.notApplied });
    } catch (error) {
      reportError(error);
    }
  }

  /** Rows that failed stay selected for a retry. */
  async function keepMany(): Promise<void> {
    const failed = await keepManyMutation.mutateAsync(selection.map((item) => item.id));
    setSelected(new Set(failed));
    if (failed.length > 0) {
      showToast({ tone: 'error', description: plural(failed.length, copy.keepFailed) });
    } else {
      setPicking(false);
    }
  }

  async function run(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      reportError(error);
    }
  }

  const chips: ActiveFilterChip[] = [];
  function addChip(key: 'queueConn' | 'dir' | 'big', label: string, text: string): void {
    chips.push({ key, label, value: text, valueText: text, onRemove: () => setFilter(key, null) });
  }
  if (connectionFilter !== 'all') {
    addChip(
      'queueConn',
      copy.filters.channel,
      destinations.find((c) => c.id === connectionFilter)?.name ?? connectionFilter
    );
  }
  if (directionFilter !== 'all') {
    addChip('dir', copy.filters.direction, directionFilter === 'up' ? copy.filters.up : copy.filters.down);
  }
  if (bigOnly) addChip('big', copy.filters.size, copy.filters.big);

  const filters = (
    <ListFilters
      activeCount={chips.length}
      onClearAll={clearFilters}
      {...(isPhone ? { open: filtersOpen, onOpenChange: setFiltersOpen } : {})}
    >
      <RadioFilterSection
        title={copy.filters.channel}
        anyLabel={copy.filters.anyChannel}
        value={connectionFilter === 'all' ? null : connectionFilter}
        options={destinations.map((c) => ({
          value: c.id,
          label: c.name,
          // Absent from a known answer means none; an unknown answer claims nothing.
          count: counts
            ? (counts.byConnection.find((entry) => entry.connectionId === c.id)?.count ?? 0)
            : undefined,
        }))}
        onChange={(next) => setFilter('queueConn', next)}
        defaultOpen
      />
      <RadioFilterSection<'up' | 'down'>
        title={copy.filters.direction}
        anyLabel={copy.filters.anyDirection}
        value={directionFilter === 'all' ? null : directionFilter}
        options={[
          { value: 'up', label: copy.filters.up },
          { value: 'down', label: copy.filters.down },
        ]}
        onChange={(next) => setFilter('dir', next)}
        defaultOpen
      />
      <RadioFilterSection<'1'>
        title={copy.filters.size}
        anyLabel={copy.filters.anySize}
        value={bigOnly ? '1' : null}
        options={[{ value: '1', label: copy.filters.big }]}
        onChange={(next) => setFilter('big', next)}
        defaultOpen
      />
    </ListFilters>
  );

  const openRules = (): void => setDialog({ kind: 'rules' });
  const actions = picking ? (
    <Button tone="ghost" className="button--sm" onClick={stopPicking}>
      {copy.cancel}
    </Button>
  ) : isPhone ? (
    <>
      <MoreMenu
        label={copy.more}
        data-testid="queue-more"
        items={[
          ...(write.canWrite && selectable.length > 0
            ? [{ label: copy.pickSeveral, onSelect: () => setPicking(true) }]
            : []),
          { label: copy.filtersLabel, onSelect: () => setFiltersOpen(true) },
          { label: copy.priceRules, onSelect: openRules },
        ]}
      />
      {filters}
    </>
  ) : (
    <>
      {filters}
      <Button tone="ghost" className="button--sm" id="btn-pricing-rules" onClick={openRules}>
        {copy.priceRules}
      </Button>
    </>
  );

  const allSelected = selectable.length > 0 && selection.length === selectable.length;
  const total = query.data?.total ?? 0;

  return (
    <PageLayout
      title={copy.title}
      description={counts && counts.total > 0 ? plural(counts.total, copy.waiting) : undefined}
      actions={<div className="prices-top">{actions}</div>}
    >
      <div className="prices" data-tour="price-changes" data-picking={picking || undefined}>
        <ActiveFilterChips chips={chips} onClearAll={clearFilters} clearAllLabel={copy.filters.clear} />

        {query.isPending ? (
          <div data-state="queue-loading">
            <DataTableSkeleton columns={6} label={copy.loading} />
          </div>
        ) : query.error ? (
          <div data-state="queue-error">
            <ErrorState
              title={copy.error.title}
              message={describeApiError(query.error, 'price-changes')}
              action={
                <Button tone="secondary" onClick={() => void query.refetch()}>
                  {copy.error.retry}
                </Button>
              }
            />
          </div>
        ) : items.length === 0 ? (
          <div data-state="queue-empty">
            {chips.length > 0 ? (
              <EmptyState
                title={copy.noMatch.title}
                message={copy.noMatch.message}
                action={
                  <Button tone="secondary" onClick={clearFilters}>
                    {copy.filters.clear}
                  </Button>
                }
              />
            ) : (
              <EmptyState title={copy.empty.title} message={copy.empty.message} />
            )}
          </div>
        ) : (
          <div className="prices-card" data-state="queue-live">
            <table className="prices-table prices-queue">
              <caption className="sr-only">{copy.caption}</caption>
              <thead>
                <tr>
                  <th>{copy.columns.product}</th>
                  <th>
                    {showBoxes ? (
                      <label className="prices-pick">
                        <input
                          type="checkbox"
                          aria-label={copy.selectAll}
                          checked={allSelected}
                          disabled={selectable.length === 0}
                          onChange={() =>
                            setSelected(allSelected ? new Set() : new Set(selectable.map((i) => i.id)))
                          }
                        />
                        {copy.columns.channel}
                      </label>
                    ) : (
                      copy.columns.channel
                    )}
                  </th>
                  <th className="prices-num">{copy.columns.now}</th>
                  <th className="prices-num">{copy.columns.next}</th>
                  <th className="prices-num">{copy.columns.change}</th>
                  <th>
                    <span className="sr-only">{copy.columns.action}</span>
                  </th>
                </tr>
              </thead>
              {groups.map((group) => (
                <tbody key={group.key}>
                  {group.items.map((item, index) => (
                    <PriceChangeRow
                      key={item.id}
                      item={item}
                      typedPrice={item.publishing ? typedPrices[item.id] : undefined}
                      group={index === 0 ? group : null}
                      nameSource={nameSource}
                      write={write}
                      canSetCurrency={isAdmin}
                      picking={picking}
                      showBox={showBoxes}
                      checked={selected.has(item.id)}
                      onToggle={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (!next.delete(item.id)) next.add(item.id);
                          return next;
                        })
                      }
                      onAccept={() => setDialog({ kind: 'accept', item })}
                      onEdit={() => setDialog({ kind: 'edit', item })}
                      onKeep={() => void run(() => ignoreMutation.mutateAsync(item.id))}
                      onUndo={() => void run(() => unresolveMutation.mutateAsync(item.id))}
                      onRefresh={() => void run(() => refreshMutation.mutateAsync(item.id))}
                    />
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}

        {query.data?.hasMore && limit < MAX_PAGE ? (
          <Button tone="secondary" className="button--sm prices-load" onClick={() => setLimit(MAX_PAGE)}>
            {interpolate(copy.showMore, { shown: format.number(items.length), total: format.number(total) })}
          </Button>
        ) : query.data?.hasMore ? (
          <p className="prices-foot-note">
            {interpolate(copy.capped, { shown: format.number(items.length), total: format.number(total) })}
          </p>
        ) : null}
        {query.data && query.data.hiddenStaleCount > 0 ? (
          <p className="prices-foot-note">{plural(query.data.hiddenStaleCount, copy.hiddenStale)}</p>
        ) : null}
        <AutoAppliedNote destinationConnections={destinations} />

        <BulkActionBar
          count={selection.length}
          selectedLabel={copy.selected}
          actions={
            <>
              <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
                <Button
                  tone="secondary"
                  disabled={write.demoReadOnly || keepManyMutation.isPending}
                  onClick={() => void keepMany()}
                >
                  {copy.keepSelected}
                </Button>
              </ReadOnlyLock>
              <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
                <Button
                  disabled={write.demoReadOnly}
                  onClick={() => setDialog({ kind: 'bulk', items: selection })}
                >
                  {copy.publish}
                </Button>
              </ReadOnlyLock>
            </>
          }
        />
      </div>

      <AcceptPriceChangeDialog
        item={dialog?.kind === 'accept' ? dialog.item : null}
        isConfirming={acceptMutation.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(item, optIn) => void acceptOne(item, optIn)}
      />
      <EditPriceChangeDialog
        item={dialog?.kind === 'edit' ? dialog.item : null}
        isConfirming={editMutation.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(item, amount) => void publishOwnPrice(item, amount)}
      />
      <BulkAcceptPriceChangesDialog
        items={dialog?.kind === 'bulk' ? dialog.items : null}
        isConfirming={bulkAcceptMutation.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(picked, optIn) => void acceptMany(picked, optIn)}
      />
      <PricingRulesPickerDialog
        open={dialog?.kind === 'rules'}
        onOpenChange={(open) => setDialog(open ? { kind: 'rules' } : null)}
        destinationConnections={destinations}
      />
    </PageLayout>
  );
}

function PriceChangeRow({
  item,
  typedPrice,
  group,
  nameSource,
  write,
  canSetCurrency,
  picking,
  showBox,
  checked,
  onToggle,
  onAccept,
  onEdit,
  onKeep,
  onUndo,
  onRefresh,
}: {
  item: PriceChangeItem;
  /** Typed by hand in this visit and still being published. */
  typedPrice: number | undefined;
  /** Set on the first row only, which carries the product cell. */
  group: PriceChangeGroup | null;
  nameSource: boolean;
  write: WriteAccess;
  canSetCurrency: boolean;
  picking: boolean;
  showBox: boolean;
  checked: boolean;
  onToggle: () => void;
  onAccept: () => void;
  onEdit: () => void;
  onKeep: () => void;
  onUndo: () => void;
  onRefresh: () => void;
}): ReactElement {
  const copy = useMessages('price-changes').priceChangesQueue;
  const format = useFormat();
  const state = rowStateFor(item);
  const names = { product: item.productName, channel: item.destinationLabel };

  function sourceLine(): string {
    const digits = currencyFractionDigits(item.sourceCurrency);
    const change =
      item.sourceOldAmount === null
        ? format.money(item.sourceNewAmount, item.sourceCurrency)
        : interpolate(copy.sourceChange, {
            from: format.number(item.sourceOldAmount, {
              minimumFractionDigits: digits,
              maximumFractionDigits: digits,
            }),
            to: format.money(item.sourceNewAmount, item.sourceCurrency),
          });
    const today = new Date(item.detectedAt).toDateString() === new Date().toDateString();
    return interpolate(nameSource ? copy.sourceNamed : copy.source, {
      source: item.sourceLabel,
      change,
      when: today ? format.time(item.detectedAt) : format.dateTime(item.detectedAt),
    });
  }

  const newPrice = typedPrice ?? item.manualPriceOverride ?? item.computedNewAmount;
  // From the price in the row: `deltaPct` knows nothing of a price typed by
  // hand, and it is already rounded once (11.46 came out as 12).
  const delta = item.computedOldAmount
    ? ((newPrice - item.computedOldAmount) / item.computedOldAmount) * 100
    : item.deltaPct;
  const money = (amount: number): string => format.money(amount, item.destinationCurrency ?? undefined);
  const note =
    state === 'row-ignored' ? (
      copy.kept
    ) : state === 'row-needs-refresh' ? (
      copy.changedAgain
    ) : item.blockReason === 'currency-mismatch' ? (
      interpolate(copy.blocked.mismatch, {
        source: item.sourceCurrency,
        channelCurrency: item.destinationCurrency ?? '',
        channel: item.destinationLabel,
      })
    ) : item.blockReason ? (
      <>
        {copy.blocked.unknown}{' '}
        {canSetCurrency ? (
          <Link to={`/connections/${item.destinationConnectionId}/edit#channel-currency`}>
            {copy.blocked.setCurrency}
          </Link>
        ) : (
          copy.blocked.askAdmin
        )}
      </>
    ) : null;

  function locked(button: ReactElement): ReactElement {
    return (
      <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
        {button}
      </ReadOnlyLock>
    );
  }

  function action(): ReactElement | null {
    if (picking) return null;
    if (state === 'row-publishing') {
      return (
        <span className="prices-sending" role="status" data-testid="row-publishing">
          {copy.publishing}
        </span>
      );
    }
    if (!write.visible) return null;
    if (state === 'row-ignored') {
      return locked(
        <Button
          tone="ghost"
          className="button--sm"
          data-testid="row-undo"
          disabled={write.demoReadOnly}
          onClick={onUndo}
        >
          {copy.undo}
        </Button>
      );
    }
    const menu = [
      ...(state === 'row-pending'
        ? [{ label: copy.ownPrice, onSelect: onEdit, 'data-testid': 'row-edit' }]
        : []),
      { label: copy.keep, onSelect: onKeep, 'data-testid': 'row-ignore' },
    ];
    return (
      <div className="prices-acts">
        {state === 'row-pending'
          ? locked(
              <Button
                tone="secondary"
                className="button--sm"
                aria-label={interpolate(copy.publishOne, names)}
                data-testid="row-accept"
                disabled={write.demoReadOnly}
                onClick={onAccept}
              >
                {copy.publish}
              </Button>
            )
          : state === 'row-needs-refresh'
            ? locked(
                <Button
                  tone="secondary"
                  className="button--sm"
                  data-testid="row-refresh"
                  disabled={write.demoReadOnly}
                  onClick={onRefresh}
                >
                  {copy.showNew}
                </Button>
              )
            : null}
        <MoreMenu
          label={interpolate(copy.moreFor, names)}
          items={menu}
          disabled={write.demoReadOnly}
          data-testid="row-more"
        />
      </div>
    );
  }

  return (
    <tr
      id={`price-change-row-${item.id}`}
      data-testid="price-change-row"
      data-row-id={item.id}
      data-state={state}
    >
      {group ? (
        <th scope="rowgroup" rowSpan={group.items.length} className="prices-prod">
          <strong>
            {item.productName}
            {item.variantLabel ? `, ${item.variantLabel}` : ''}
          </strong>
          <span data-testid="row-source">{sourceLine()}</span>
          {item.cause === 'tax-basis-correction' ? (
            <span data-testid="row-cause-tax-basis">{copy.vatCorrection}</span>
          ) : null}
        </th>
      ) : null}
      <td className="prices-chan" data-testid="row-channel">
        {showBox ? (
          <label className="prices-pick">
            <input
              type="checkbox"
              data-testid="row-select"
              aria-label={interpolate(copy.selectRow, names)}
              checked={checked && state === 'row-pending'}
              disabled={state !== 'row-pending'}
              onChange={onToggle}
            />
            {item.destinationLabel}
          </label>
        ) : (
          item.destinationLabel
        )}
      </td>
      {note ? (
        <td colSpan={3} className="prices-note" data-testid="row-note">
          {note}
        </td>
      ) : (
        <>
          <td className="prices-num prices-old">
            {item.computedOldAmount === null ? '' : money(item.computedOldAmount)}
          </td>
          <td className="prices-num prices-new">
            {money(newPrice)}
          </td>
          <td className="prices-num prices-delta">{formatDeltaLabel(delta)}</td>
        </>
      )}
      <td className="prices-act">{action()}</td>
    </tr>
  );
}
