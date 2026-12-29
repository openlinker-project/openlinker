/**
 * Purchase costs (#3588, redesigned in #3152)
 *
 * Every row has its cost field open: type, press Enter, land on the next row.
 * A cost is saved when the field is left. The list is sorted by net sales, so
 * the first rows matter most to margin. A missing cost blocks nothing, so this
 * page never looks like an error.
 *
 * A cost counts from the NEXT order (D27), and one cost for several variants
 * fills only empty ones; the API enforces both.
 *
 * Tab, search and offset live in the URL, server data in TanStack Query, drafts
 * and the selection in component state.
 *
 * @module apps/web/src/pages/products
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BulkActionBar, Button, EmptyState, ErrorState, Input, ListPagination, LoadingState, PageLayout, Select, Tabs, TabsList, TabsTrigger, useMediaQuery } from '@openlinker/ui';
import { MoreMenu, PRICE_SCREEN_PHONE, PriceSheet, UnitField } from '../../shared/ui/price-screen';
import { useToast } from '../../shared/ui/toast-provider';
import { useDebouncedValue } from '../../shared/hooks/use-debounced-value';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { useTrackMargin } from '../../features/analytics';
import {
  useCostCoverageQuery,
  useCostSummaryQuery,
} from '../../features/products/hooks/use-cost-coverage-query';
import {
  useCostWorklistRowsQuery,
  useCostWorklistTotal,
} from '../../features/products/hooks/use-cost-worklist-query';
import {
  useBulkFillCostMutation,
  useSetWorklistCostMutation,
} from '../../features/products/hooks/use-set-worklist-cost-mutations';
import {
  COST_WORKLIST_TAB_VALUES,
  type CostWorklistRow,
  type CostWorklistTab,
} from '../../features/products/api/products.types';
import { formatCostAmount } from './variant-cost';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { describeApiError } from '../../shared/api/describe-api-error';

const PAGE_SIZE = 20;
const FALLBACK_CURRENCIES = ['PLN', 'EUR', 'CZK'] as const;

function isTab(value: string | null): value is CostWorklistTab {
  return (COST_WORKLIST_TAB_VALUES as readonly string[]).includes(value ?? '');
}

function rowSlug(row: CostWorklistRow): string {
  return (row.sku ?? row.variantId).toLowerCase();
}

function rowLabel(row: CostWorklistRow): string {
  const attrs = row.attributes ? Object.values(row.attributes).filter(Boolean).join(', ') : '';
  return attrs ? `${row.productName}, ${attrs}` : row.productName;
}

/** `"11,4"` -> `"11.4"`; `null` when it is not a valid net cost. */
export function parseCostInput(raw: string): string | null {
  const value = raw.trim().replace(',', '.');
  return /^\d{1,8}(\.\d{1,2})?$/.test(value) ? value : null;
}

function currencyOptions(reporting: string | undefined): string[] {
  return Array.from(
    new Set([reporting, ...FALLBACK_CURRENCIES].filter((code): code is string => Boolean(code)))
  );
}

interface SavedCost {
  amount: string;
  currency: string;
}

export function CostPricesPage(): ReactElement {
  const copy = useMessages('products').costPricesPage;
  const format = useFormat();
  const plural = usePlural();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const demoMode = useDemoMode();
  const write = useWriteAccess('products:write', demoMode);
  const canEdit = write.canWrite;
  const isPhone = useMediaQuery(PRICE_SCREEN_PHONE);
  const trackMargin = useTrackMargin();

  // ── URL state ────────────────────────────────────────────────────────────
  const rawTab = searchParams.get('tab');
  const tab: CostWorklistTab = isTab(rawTab) ? rawTab : 'sold';
  const urlQuery = searchParams.get('q') ?? '';
  const offset = Math.max(0, Number(searchParams.get('offset') ?? '0') || 0);

  const [searchInput, setSearchInput] = useState(urlQuery);
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  useEffect(() => {
    if (debouncedSearch.trim() === urlQuery) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (debouncedSearch.trim()) next.set('q', debouncedSearch.trim());
        else next.delete('q');
        next.delete('offset');
        return next;
      },
      { replace: true }
    );
    // `urlQuery` is read, not a trigger: only a settled input should write the URL.
  }, [debouncedSearch]);

  function setParam(key: string, value: string): void {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== 'offset') next.delete('offset');
      return next;
    });
  }

  const filters = useMemo(
    () => ({
      tab,
      ...(urlQuery ? { q: urlQuery } : {}),
    }),
    [tab, urlQuery]
  );

  // ── Server state ─────────────────────────────────────────────────────────
  const coverageQuery = useCostCoverageQuery();
  const summaryQuery = useCostSummaryQuery();
  const rowsQuery = useCostWorklistRowsQuery(filters, { limit: PAGE_SIZE, offset });
  const totalStage = useCostWorklistTotal(filters, rowsQuery.data);
  const setCost = useSetWorklistCostMutation();
  const bulkFill = useBulkFillCostMutation();

  const coverage = coverageQuery.data;
  const summary = summaryQuery.data;
  const rows = useMemo(() => rowsQuery.data?.items ?? [], [rowsQuery.data]);
  const reportingCurrency = rowsQuery.data?.currency ?? coverage?.currency;
  const currencies = currencyOptions(reportingCurrency);
  const defaultCurrency = reportingCurrency ?? currencies[0] ?? 'PLN';
  /** "zł" for PLN: the unit drawn inside the field. */
  const currencySymbol = (code: string): string =>
    format.money(0, code).replace(/[\d\s.,]/g, '');
  const decimalMark = format.number(1.5).includes(',') ? ',' : '.';

  // ── Local state ──────────────────────────────────────────────────────────
  // Saved in this visit. The row stays on the no-cost tab until the tab
  // changes, so the list never jumps under the cursor.
  const [saved, setSaved] = useState<Record<string, SavedCost>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false); // phone: checkboxes only when asked for
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDraft, setBulkDraft] = useState('');
  const [bulkCurrency, setBulkCurrency] = useState('');
  const tableRef = useRef<HTMLTableElement | null>(null);

  // A different page of results is a different selection and different edits.
  useEffect(() => {
    setSelected(new Set());
    setPicking(false);
    setDrafts({});
  }, [tab, urlQuery, offset]);

  const storedCost = (row: CostWorklistRow): SavedCost | null =>
    saved[row.variantId] ??
    (row.netUnitCost === null
      ? null
      : { amount: row.netUnitCost, currency: row.costCurrency ?? reportingCurrency ?? '' });
  const inputValue = (amount: string): string => formatCostAmount(amount).replace('.', decimalMark);
  const selectable = rows.filter((row) => storedCost(row) === null);

  /** Saves a changed, valid amount; an emptied field goes back to what is stored. */
  function commit(row: CostWorklistRow): void {
    const draft = drafts[row.variantId];
    if (draft === undefined) return;
    const stored = storedCost(row);
    const amount = parseCostInput(draft);
    if (draft.trim() === '' || (amount !== null && stored && Number(amount) === Number(stored.amount))) {
      dropDraft(row.variantId);
      return;
    }
    if (amount === null) return;
    const currency = stored?.currency || defaultCurrency;
    setCost.mutate(
      { variantId: row.variantId, input: { netUnitCost: amount, currency } },
      {
        onSuccess: () => {
          setSaved((prev) => ({ ...prev, [row.variantId]: { amount, currency } }));
          setSelected((prev) => new Set([...prev].filter((id) => id !== row.variantId)));
          dropDraft(row.variantId, draft);
        },
        onError: (error) => {
          showToast({ tone: 'error', description: describeApiError(error, 'products') });
        },
      }
    );
  }

  /** With `sent`, only when the operator has not typed something newer since. */
  function dropDraft(variantId: string, sent?: string): void {
    setDrafts((prev) => {
      if (sent !== undefined && prev[variantId] !== sent) return prev;
      return Object.fromEntries(Object.entries(prev).filter(([id]) => id !== variantId));
    });
  }

  function handleCostKey(event: KeyboardEvent<HTMLInputElement>, row: CostWorklistRow): void {
    if (event.key === 'Escape') dropDraft(row.variantId);
    if (event.key !== 'Enter') return;
    const inputs = [
      ...(tableRef.current?.querySelectorAll<HTMLInputElement>('.prices-cost__in input') ?? []),
    ];
    const next = inputs[inputs.indexOf(event.currentTarget) + 1];
    // Leaving the field is what saves it.
    if (next) next.focus();
    else event.currentTarget.blur();
  }

  function toggleRow(variantId: string): void {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(variantId)) next.add(variantId);
      return next;
    });
  }

  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.variantId));
  const selectedRows = selectable.filter((r) => selected.has(r.variantId));

  function stopPicking(): void {
    setSelected(new Set());
    setPicking(false);
  }

  function openBulk(): void {
    setBulkDraft('');
    setBulkCurrency(defaultCurrency);
    setBulkOpen(true);
  }

  const bulkAmount = parseCostInput(bulkDraft);
  const bulkInvalid = bulkDraft.trim() !== '' && bulkAmount === null;

  function saveBulk(): void {
    if (bulkAmount === null) return;
    const amount = bulkAmount;
    bulkFill.mutate(
      {
        variantIds: selectedRows.map((r) => r.variantId),
        netUnitCost: amount,
        currency: bulkCurrency,
      },
      {
        onSuccess: (result) => {
          setSaved((prev) => ({
            ...prev,
            ...Object.fromEntries(
              result.filled.map((id) => [id, { amount, currency: bulkCurrency }] as const)
            ),
          }));
          const filled = result.filled.length;
          const skipped = result.skippedAlreadySet.length;
          showToast({
            tone: 'success',
            title: plural(filled, copy.toasts.bulkSaved, { n: format.number(filled) }),
            description:
              skipped > 0
                ? plural(skipped, copy.toasts.bulkSkipped, { n: format.number(skipped) })
                : copy.toasts.bulkCountsFromNext,
          });
          setBulkOpen(false);
          stopPicking();
        },
        onError: (error) => {
          showToast({ tone: 'error', description: describeApiError(error, 'products') });
        },
      }
    );
  }

  // ── Derived display ──────────────────────────────────────────────────────
  const tabCount = (value: CostWorklistTab): number | null => {
    if (value === 'sold') return coverage?.soldVariantsWithoutCost ?? null;
    if (value === 'all') return summary?.variantsWithoutCost ?? null;
    return summary?.variantsWithCost ?? null;
  };
  const coveragePct = coverage?.coveragePct ?? null;
  const soldDone =
    tab === 'sold' &&
    urlQuery === '' &&
    rowsQuery.isSuccess &&
    rows.length === 0 &&
    coverage !== undefined &&
    coverage.soldVariantsWithoutCost === 0;
  const unsoldMissing =
    coverage && summary ? Math.max(0, summary.variantsWithoutCost - coverage.soldVariantsWithoutCost) : null;
  const showBoxes = canEdit && tab !== 'has-cost' && (!isPhone || picking);
  const missing = coverage?.soldVariantsWithoutCost;
  const description =
    coveragePct === null || missing === undefined
      ? undefined
      : missing === 0
        ? copy.header.complete
        : plural(missing, copy.header.partial, {
            n: format.number(missing),
            share: format.percent(coveragePct / 100, { maximumFractionDigits: 0 }),
          });

  function renderCost(row: CostWorklistRow): ReactElement {
    const slug = rowSlug(row);
    const stored = storedCost(row);
    if (!write.visible) {
      return (
        <span className="prices-num" data-testid={`cost-worklist-cost-${slug}`}>
          {stored ? format.money(Number(stored.amount), stored.currency) : copy.cost.notRecorded}
        </span>
      );
    }
    const draft = drafts[row.variantId];
    const invalid = draft !== undefined && draft.trim() !== '' && parseCostInput(draft) === null;
    return (
      <>
        <span
          className={invalid ? 'prices-saved prices-hint--bad' : 'prices-saved'}
          role={invalid ? 'alert' : 'status'}
          id={`cost-note-${row.variantId}`}
          data-testid={`cost-worklist-saved-${slug}`}
        >
          {invalid
            ? copy.amountError
            : saved[row.variantId] !== undefined && draft === undefined
              ? copy.cost.saved
              : ''}
        </span>
        <UnitField unit={currencySymbol(stored?.currency || defaultCurrency)}>
          <Input
            inputMode="decimal"
            enterKeyHint="next"
            autoComplete="off"
            placeholder={inputValue('0')}
            value={draft ?? (stored ? inputValue(stored.amount) : '')}
            disabled={!canEdit}
            invalid={invalid}
            aria-invalid={invalid}
            aria-describedby={`cost-note-${row.variantId}`}
            aria-label={interpolate(copy.cost.inputLabel, { variant: row.sku ?? rowLabel(row) })}
            data-testid={`cost-worklist-input-${slug}`}
            onChange={(event) => {
              const { value } = event.target;
              setDrafts((prev) => ({ ...prev, [row.variantId]: value }));
            }}
            onBlur={() => commit(row)}
            onKeyDown={(event) => handleCostKey(event, row)}
          />
        </UnitField>
      </>
    );
  }

  function renderBody(): ReactElement {
    if (rowsQuery.isLoading) {
      return <LoadingState title={copy.loading.title} message={copy.loading.message} />;
    }
    if (rowsQuery.isError) {
      return (
        <ErrorState
          title={copy.loadError}
          message={describeApiError(rowsQuery.error, 'products')}
          action={<Button onClick={() => void rowsQuery.refetch()}>{copy.retry}</Button>}
        />
      );
    }
    if (soldDone) {
      return (
        <div data-testid="cost-worklist-done-empty">
            <EmptyState
              title={copy.doneEmpty.title}
              message={
                unsoldMissing !== null && unsoldMissing > 0
                  ? plural(unsoldMissing, copy.doneEmpty.messageWithUnsold, {
                      n: format.number(unsoldMissing),
                    })
                  : copy.doneEmpty.message
              }
              action={
                <>
                  <Link className="button button--secondary" to="/analytics">
                    {copy.doneEmpty.openMargin}
                  </Link>{' '}
                  {unsoldMissing !== null && unsoldMissing > 0 ? (
                    <Link className="button button--ghost" to="/products/cost-prices?tab=all">
                      {plural(unsoldMissing, copy.doneEmpty.showUnsold, {
                        n: format.number(unsoldMissing),
                      })}
                    </Link>
                  ) : null}
                </>
              }
            />
        </div>
      );
    }
    if (rows.length === 0) {
      return (
        <EmptyState
          title={copy.noMatch.title}
          message={urlQuery === '' ? copy.noMatch.emptyList : copy.noMatch.filtered}
        />
      );
    }
    return (
      <>
        <div className="prices-card">
          <table className="prices-table prices-cost" data-testid="cost-worklist-table" ref={tableRef}>
            <caption className="sr-only">{copy.table.caption}</caption>
            <thead>
              <tr>
                <th>
                  {showBoxes ? (
                    <label className="prices-pick">
                      <input
                        type="checkbox"
                        aria-label={copy.table.selectAll}
                        checked={allSelected}
                        disabled={selectable.length === 0}
                        onChange={() =>
                          setSelected(
                            allSelected ? new Set() : new Set(selectable.map((r) => r.variantId))
                          )
                        }
                      />
                      {copy.table.columns.variant}
                    </label>
                  ) : (
                    copy.table.columns.variant
                  )}
                </th>
                <th className="prices-num">{copy.table.columns.units}</th>
                <th className="prices-num">{copy.table.columns.netSales}</th>
                <th className="prices-num">{copy.table.columns.cost}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const slug = rowSlug(row);
                const units = format.number(row.units30d);
                const sales = format.money(row.netSales30d, rowsQuery.data?.currency);
                return (
                  <tr key={row.variantId} data-testid={`cost-worklist-row-${slug}`}>
                    <td className="prices-chan">
                      <div className={showBoxes ? 'prices-pick' : undefined}>
                        {showBoxes ? (
                          <input
                            type="checkbox"
                            aria-label={interpolate(copy.table.selectRow, {
                              variant: row.sku ?? rowLabel(row),
                            })}
                            checked={selected.has(row.variantId)}
                            disabled={storedCost(row) !== null}
                            onChange={() => toggleRow(row.variantId)}
                            data-testid={`cost-worklist-select-${slug}`}
                          />
                        ) : null}
                        <span>
                          <Link to={`/products/${row.productId}`}>{rowLabel(row)}</Link>
                          <small>
                            {isPhone ? interpolate(copy.table.phoneSales, { units, sales }) : row.sku}
                          </small>
                        </span>
                      </div>
                    </td>
                    {isPhone ? null : (
                      <>
                        <td className="prices-num">{units}</td>
                        <td className="prices-num">{sales}</td>
                      </>
                    )}
                    <td className="prices-cost__in">{renderCost(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {offset > 0 || (totalStage.total ?? Infinity) > PAGE_SIZE ? (
          <ListPagination
            offset={offset}
            limit={PAGE_SIZE}
            rowCount={rows.length}
            total={totalStage.total}
            totalState={totalStage.state}
            showTotalLoader={totalStage.showLoader}
            onOffsetChange={(next) => setParam('offset', next > 0 ? String(next) : '')}
          />
        ) : null}
      </>
    );
  }

  const search = (
    <Input
      type="search"
      placeholder={copy.toolbar.searchPlaceholder}
      aria-label={copy.toolbar.searchLabel}
      value={searchInput}
      onChange={(event) => setSearchInput(event.target.value)}
      data-testid="cost-worklist-search"
    />
  );
  const note = write.demoReadOnly
    ? copy.demoReadOnlyMessage
    : canEdit
      ? null
      : copy.readOnlyNote;

  return (
    <PageLayout
      title={copy.header.title}
      description={description}
      backTo={{ to: '/products', label: copy.header.back }}
    >
      <div className="prices" data-testid="cost-worklist-state" data-picking={picking || undefined}>
        {note ? (
          <p className="prices-ro" role="status" data-testid="cost-worklist-readonly">
            {note}
          </p>
        ) : null}
        {!trackMargin ? (
          <p className="prices-ro" role="status" data-testid="cost-tracking-off-note">
            {copy.trackingOff}
          </p>
        ) : null}

        <div className="prices-bar">
          <Tabs
            value={tab}
            onValueChange={(value) => {
              if (isTab(value)) setParam('tab', value === 'sold' ? '' : value);
            }}
          >
            <TabsList aria-label={copy.tabs.label}>
              {(
                [
                  ['sold', copy.tabs.sold],
                  ['all', copy.tabs.all],
                  ['has-cost', copy.tabs.hasCost],
                ] as const
              ).map(([value, label]) => {
                const count = tabCount(value);
                return (
                  <TabsTrigger key={value} value={value} data-testid={`cost-worklist-tab-${value}`}>
                    {label}
                    {count !== null ? (
                      <span className="tabs__count">{format.number(count)}</span>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
          <div className="prices-bar__end">
            {!isPhone ? (
              search
            ) : picking ? (
              <Button tone="ghost" className="button--sm" onClick={stopPicking}>
                {copy.bulk.cancel}
              </Button>
            ) : canEdit && selectable.length > 0 ? (
              <MoreMenu
                label={copy.toolbar.more}
                items={[{ label: copy.toolbar.pickSeveral, onSelect: () => setPicking(true) }]}
              />
            ) : null}
          </div>
        </div>
        {isPhone ? search : null}

        {renderBody()}

        <BulkActionBar
          count={selectedRows.length}
          selectedLabel={copy.bulk.selectedLabel}
          data-testid="cost-worklist-bulk-bar"
          actions={
            <Button type="button" onClick={openBulk} data-testid="cost-worklist-bulk-open">
              {copy.bulk.open}
            </Button>
          }
        />
      </div>

      <PriceSheet
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        data-testid="cost-bulk-dialog"
        title={plural(selectedRows.length, copy.bulk.title, { n: format.number(selectedRows.length) })}
        description={copy.bulk.description}
        footer={
          <>
            <Button
              type="button"
              tone="secondary"
              onClick={() => setBulkOpen(false)}
              data-testid="cost-bulk-cancel"
            >
              {copy.bulk.cancel}
            </Button>
            <Button
              type="submit"
              form="cost-bulk-form"
              disabled={bulkFill.isPending || bulkAmount === null}
              data-testid="cost-bulk-save"
            >
              {copy.bulk.save}
            </Button>
          </>
        }
      >
        <form
          id="cost-bulk-form"
          className="prices-field"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!bulkFill.isPending) saveBulk();
          }}
        >
          <label htmlFor="cost-bulk-input">{copy.bulk.inputLabel}</label>
          <div className="prices-pair">
            <Input
              id="cost-bulk-input"
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              placeholder={inputValue('0')}
              value={bulkDraft}
              invalid={bulkInvalid}
              aria-invalid={bulkInvalid}
              data-testid="cost-bulk-input"
              onChange={(event) => setBulkDraft(event.target.value)}
            />
            <Select
              aria-label={copy.bulk.currencyLabel}
              value={bulkCurrency}
              data-testid="cost-bulk-currency"
              onChange={(event) => setBulkCurrency(event.target.value)}
            >
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </div>
          {bulkInvalid ? (
            <p className="prices-hint prices-hint--bad" role="alert" data-testid="cost-bulk-error">
              {copy.amountError}
            </p>
          ) : null}
        </form>
      </PriceSheet>
    </PageLayout>
  );
}
