/**
 * Bulk batch progress table (#741 / #806 / #1741)
 *
 * A per-product rollup (#1741) sits above the flat per-variant records table.
 * The rollup groups records by product and shows "n of m live" progress with a
 * bar; a group with a failed variant reads "n/m live · {variant} failed -
 * listing incomplete" so the operator sees which listing is partial.
 *
 * The flat table renders one row per `BulkBatchRecordSummary` (variant label
 * preferred over the raw variant id). Status pill + offer link / failure reason
 * + timestamp complete the row. Failed rows show the first error message inline
 * (truncated) and a "Details" button that opens the per-record failure dialog
 * (#806) - the structured errors ride along on the polled batch-summary payload,
 * so no extra fetch.
 *
 * The Smart classification badge is intentionally not rendered here - see
 * implementation-plan §2 (parent AC-7 deferral).
 *
 * @module apps/web/src/features/listings/components/bulk
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, renderRich, useFormat, useMessages, usePlural } from '../../../../shared/i18n';
import { Button, DataTable, StatusBadge, TimeDisplay } from '../../../../shared/ui';
import type { DataTableColumn } from '../../../../shared/ui';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../../shared/ui/dialog';
import type { BulkBatchRecordSummary } from '../../api/bulk-listings.types';
import type { OfferCreationStatus } from '../../api/listings.types';
import type { BundleOfferPreviewOk } from '../../hooks/use-bundle-offer-preview';
import { packSizeOf } from './bundle-kind';

interface BulkBatchProgressTableProps {
  records: BulkBatchRecordSummary[];
  /** Marketplace URL builder (e.g. for Allegro: allegro.pl/oferta/...). */
  buildExternalOfferUrl?: (externalOfferId: string) => string;
  /**
   * Per-record bulk-wizard URL for the data-fix path (#2234). Returns null
   * when this record carries no product link, so a mixed batch can still
   * offer the action on the rows that do. Omitted entirely when the viewer
   * cannot write.
   */
  buildFixUrl?: (record: BulkBatchRecordSummary) => string | null;
  /** Variants of this batch that are sets or multipacks, with their composition (#3520). */
  bundles?: ReadonlyMap<string, BundleOfferPreviewOk>;
  /**
   * Failed records the marketplace refused because of the seller account
   * (#4004). Their cell points at the batch notice instead of repeating the
   * same refusal on every row, and they get no "Fix this one": nothing in the
   * offer can change the answer. The full error stays in Details.
   */
  accountLevelRecordIds?: ReadonlySet<string>;
  /** Short pointer shown in place of the error on such a row. */
  accountLevelRowLabel?: string;
}

/** Statuses that count as a live offer for the per-product rollup (#1741). */
const LIVE_STATUSES: readonly OfferCreationStatus[] = ['active', 'draft', 'reused'];

/**
 * Above this many flat records, the per-variant DataTable virtualizes (#1741 AC
 * J). The DataTable primitive already wraps `@tanstack/react-virtual`; a bulk
 * batch rarely exceeds a few hundred records so a modest threshold keeps small
 * batches on the plain (fully-rendered, no fixed-height container) path.
 */
const VIRTUALIZE_THRESHOLD = 200;

export function BulkBatchProgressTable({
  records,
  buildExternalOfferUrl,
  buildFixUrl,
  bundles,
  accountLevelRecordIds,
  accountLevelRowLabel,
}: BulkBatchProgressTableProps): ReactElement {
  const copy = useMessages('listings').bulkBatchProgressTable;
  const bundleCopy = useMessages('listings').bundleOffer;
  const [detailRecord, setDetailRecord] = useState<BulkBatchRecordSummary | null>(null);

  const groups = useMemo(
    () => groupByProduct(records, copy.productFallback),
    [records, copy.productFallback],
  );
  const hasFailedGroup = groups.some((g) => g.failedLabel !== null);
  // The hint explains "Fix and resubmit", which the page withholds when every
  // failure is account-level, so it must not point at a button that is absent.
  const hasOfferLevelFailure = records.some(
    (r) => r.status === 'failed' && accountLevelRecordIds?.has(r.id) !== true,
  );

  const columns: DataTableColumn<BulkBatchRecordSummary>[] = useMemo(
    () => [
      {
        id: 'variant',
        header: copy.columns.variant,
        cell: (record) => {
          const bundle = bundles?.get(record.internalVariantId);
          return (
            <span className="bulk-batch__variant">
              {record.variantLabel ? (
                <span title={record.internalVariantId}>{record.variantLabel}</span>
              ) : (
                <span className="mono-text" title={record.internalVariantId}>
                  {record.internalVariantId}
                </span>
              )}
              {bundle ? <BundleRecordInfo bundle={bundle} /> : null}
            </span>
          );
        },
      },
      {
        id: 'status',
        header: copy.columns.status,
        cell: (record) => <RecordStatusBadge status={record.status} />,
      },
      {
        id: 'offerOrError',
        header: copy.columns.offerOrFailure,
        cell: (record) => {
          if (
            record.status === 'active' ||
            record.status === 'draft' ||
            record.status === 'reused'
          ) {
            if (!record.externalOfferId) {
              return <span className="dim">-</span>;
            }
            const url = buildExternalOfferUrl?.(record.externalOfferId);
            const offer = url ? (
              <a className="bulk-batch__ext-link" href={url} target="_blank" rel="noreferrer">
                {record.externalOfferId} ↗
              </a>
            ) : (
              <span className="mono-text">{record.externalOfferId}</span>
            );
            // A created offer can still carry notes, e.g. a parameter the
            // destination could not take (#4456). Shown, not dropped: the offer
            // looks finished otherwise.
            const notes = record.errors ?? [];
            if (notes.length === 0) return offer;
            const all = notes.map((n) => n.message).join('\n');
            return (
              <span>
                {offer}
                <span className="bulk-batch__note" title={all}>
                  {notes[0]?.message}
                </span>
              </span>
            );
          }
          if (record.status === 'failed') {
            const bundle = bundles?.get(record.internalVariantId);
            const emptyComponent =
              bundle && bundle.availableSets === 0
                ? bundle.components.find(
                    (component) => component.variantId === bundle.limitingComponentVariantId,
                  )
                : undefined;
            const firstMessage = emptyComponent
              ? interpolate(bundleCopy.failedNoStock, { name: emptyComponent.name })
              : record.errors?.[0]?.message;
            const accountLevel = accountLevelRecordIds?.has(record.id) === true;
            const fixUrl = accountLevel ? null : buildFixUrl?.(record);
            const shown = accountLevel && accountLevelRowLabel ? accountLevelRowLabel : (firstMessage ?? copy.failed);
            return (
              <span className="bulk-batch__err-cell">
                <span
                  className={`bulk-batch__err${accountLevel ? ' bulk-batch__err--account' : ''}`}
                  title={firstMessage ?? copy.failed}
                >
                  {shown}
                </span>
                <Button
                  tone="ghost"
                  className="button--xs"
                  aria-label={interpolate(copy.detailsAria, { id: record.internalVariantId })}
                  onClick={() => {
                    setDetailRecord(record);
                  }}
                >
                  {copy.details}
                </Button>
                {fixUrl !== null && fixUrl !== undefined ? (
                  <Link
                    className="button button--ghost button--xs"
                    to={fixUrl}
                    aria-label={interpolate(copy.fixAria, { id: record.internalVariantId })}
                  >
                    {copy.fix}
                  </Link>
                ) : null}
              </span>
            );
          }
          if (record.status === 'pending') {
            return <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{copy.queued}</span>;
          }
          if (record.status === 'validating') {
            return (
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                {copy.validating}
              </span>
            );
          }
          return <span className="dim">-</span>;
        },
      },
      {
        id: 'updatedAt',
        header: copy.columns.updated,
        align: 'right',
        cell: (record) =>
          record.status === 'pending' ? (
            <span className="mono-text dim">-</span>
          ) : (
            <span className="mono-text">
              <TimeDisplay iso={record.updatedAt} format="datetime" />
            </span>
          ),
        hideBelow: 768,
      },
    ],
    [
      buildExternalOfferUrl,
      buildFixUrl,
      bundles,
      bundleCopy,
      copy,
      accountLevelRecordIds,
      accountLevelRowLabel,
    ],
  );

  return (
    <>
      {groups.length > 0 ? (
        <section className="bulk-progress" aria-label={copy.perProductAria}>
          <ul className="bulk-progress__list">
            {groups.map((group) => (
              <ProductRollupRow key={group.key} group={group} />
            ))}
          </ul>
          {hasFailedGroup && hasOfferLevelFailure ? (
            <p className="dim" style={{ marginTop: 'var(--space-3)', fontSize: 12 }}>
              {copy.retryHint}
            </p>
          ) : null}
        </section>
      ) : null}

      <DataTable<BulkBatchRecordSummary>
        caption={copy.caption}
        columns={columns}
        rows={records}
        rowKey={(record) => record.id}
        virtualize={records.length > VIRTUALIZE_THRESHOLD}
      />

      <Dialog
        open={detailRecord !== null}
        onOpenChange={(open) => {
          if (!open) setDetailRecord(null);
        }}
      >
        <DialogContent>
          {detailRecord ? (
            <RecordFailureDetail
              record={detailRecord}
              buildExternalOfferUrl={buildExternalOfferUrl}
            />
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button tone="secondary">{copy.close}</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface ProductGroup {
  key: string;
  name: string;
  live: number;
  total: number;
  /** Label of the first failed variant, or null when the group has no failure. */
  failedLabel: string | null;
}

/** Errors listed per record before 'show more'. */
const ERRORS_PAGE = 5;

function groupByProduct(
  records: BulkBatchRecordSummary[],
  productFallback: string,
): ProductGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, BulkBatchRecordSummary[]>();

  for (const record of records) {
    const key = record.productId ?? record.internalVariantId;
    const bucket = byKey.get(key);
    if (bucket) {
      bucket.push(record);
    } else {
      byKey.set(key, [record]);
      order.push(key);
    }
  }

  return order.map((key) => {
    const bucket = byKey.get(key) ?? [];
    const live = bucket.filter((r) => LIVE_STATUSES.includes(r.status)).length;
    const firstFailed = bucket.find((r) => r.status === 'failed');
    const failedLabel = firstFailed
      ? firstFailed.variantLabel ?? firstFailed.internalVariantId
      : null;
    return {
      key,
      name: bucket[0]?.productName ?? productFallback,
      live,
      total: bucket.length,
      failedLabel,
    };
  });
}

/** Kind chip, contents and the stock a bundle record was published with. */
function BundleRecordInfo({ bundle }: { bundle: BundleOfferPreviewOk }): ReactElement {
  const copy = useMessages('listings').bundleOffer;
  const plural = usePlural();
  const packSize = packSizeOf(bundle);
  const contents = bundle.components
    .map((component) => `${component.quantity} × ${component.name}`)
    .join(' + ');
  const stock =
    bundle.availableSets === null
      ? copy.setsUnknown
      : interpolate(copy.stockAsSets, { sets: plural(bundle.availableSets, copy.sets) });
  return (
    <span className="bulk-batch__bundle" data-testid="batch-bundle-info">
      <span className={`cx-tag bundle-row-tag${packSize !== null ? ' bundle-row-tag--pack' : ''}`}>
        {packSize !== null
          ? interpolate(copy.packMarker, { n: packSize })
          : plural(bundle.components.length, copy.marker)}
      </span>
      <small>{interpolate(copy.batchLine, { contents, stock })}</small>
    </span>
  );
}

function ProductRollupRow({ group }: { group: ProductGroup }): ReactElement {
  const copy = useMessages('listings').bulkBatchProgressTable;
  const format = useFormat();
  const { name, live, total, failedLabel } = group;
  const incomplete = failedLabel !== null;
  const complete = !incomplete && live === total;
  const pct = total > 0 ? Math.round((live / total) * 100) : 0;

  const rowClass = ['bulk-progress__row', incomplete ? 'bulk-progress__row--incomplete' : '']
    .filter(Boolean)
    .join(' ');
  const barClass = ['bulk-progress__bar', incomplete ? 'bulk-progress__bar--warn' : '']
    .filter(Boolean)
    .join(' ');

  const chipTone = incomplete ? 'warning' : complete ? 'success' : 'neutral';
  const chipLabel = incomplete
    ? copy.chip.incomplete
    : complete
      ? copy.chip.complete
      : copy.chip.inProgress;

  const summary = incomplete
    ? interpolate(copy.summaryIncomplete, {
        live: format.number(live),
        total: format.number(total),
        failed: failedLabel,
      })
    : interpolate(copy.summaryLive, { live: format.number(live), total: format.number(total) });

  return (
    <li className={rowClass}>
      <div className={barClass}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="bulk-progress__name">
        {name}
        <small>{summary}</small>
      </div>
      <span className={`bulk-chip bulk-chip--${chipTone}`}>
        <span className="bulk-chip__dot" aria-hidden="true" />
        {chipLabel}
      </span>
    </li>
  );
}

function RecordFailureDetail({
  record,
  buildExternalOfferUrl,
}: {
  record: BulkBatchRecordSummary;
  buildExternalOfferUrl?: (externalOfferId: string) => string;
}): ReactElement {
  const copy = useMessages('listings').bulkBatchProgressTable.detail;
  const [errorsShown, setErrorsShown] = useState(ERRORS_PAGE);
  const offerUrl = record.externalOfferId
    ? buildExternalOfferUrl?.(record.externalOfferId)
    : undefined;
  return (
    <>
      <DialogTitle>{copy.title}</DialogTitle>
      <DialogDescription>
        {renderRich(
          copy.description,
          { mono: (text) => <span className="mono-text">{text}</span> },
          { id: record.internalVariantId },
        )}
      </DialogDescription>
      <dl className="bulk-batch__detail">
        <div className="bulk-batch__detail-row">
          <dt className="bulk-batch__detail-label">{copy.status}</dt>
          <dd>
            <RecordStatusBadge status={record.status} />
          </dd>
        </div>
        {record.externalOfferId ? (
          <div className="bulk-batch__detail-row">
            <dt className="bulk-batch__detail-label">{copy.offer}</dt>
            <dd>
              {offerUrl ? (
                <a
                  className="bulk-batch__ext-link"
                  href={offerUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {record.externalOfferId} ↗
                </a>
              ) : (
                <span className="mono-text">{record.externalOfferId}</span>
              )}
            </dd>
          </div>
        ) : null}
        <div className="bulk-batch__detail-row">
          <dt className="bulk-batch__detail-label">{copy.updated}</dt>
          <dd className="mono-text">
            <TimeDisplay iso={record.updatedAt} format="datetime" />
          </dd>
        </div>
        <div className="bulk-batch__detail-row bulk-batch__detail-row--errors">
          <dt className="bulk-batch__detail-label">{copy.errors}</dt>
          <dd>
            {record.errors && record.errors.length > 0 ? (
              <ul className="bulk-batch__err-list">
                {record.errors.slice(0, errorsShown).map((err, i) => (
                  <li key={`${err.code}-${i}`} className="bulk-batch__err-item">
                    <span className="bulk-batch__err-code">{err.code}</span>
                    {err.field ? (
                      <span className="bulk-batch__err-field mono-text">{err.field}</span>
                    ) : null}
                    {/* eslint-disable-next-line no-restricted-syntax -- a stored per-record failure message shown beside its code; the backend stores no code-only form yet (#3866) */}
                    <span className="bulk-batch__err-msg">{err.message}</span>
                  </li>
                ))}
                {record.errors.length > errorsShown ? (
                  <li>
                    <button type="button" className="button button--ghost button--sm" onClick={() => setErrorsShown((n) => n + ERRORS_PAGE)}>
                      {interpolate(copy.showMoreErrors, { count: record.errors.length - errorsShown })}
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : (
              <span className="dim">{copy.noErrors}</span>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}

function RecordStatusBadge({ status }: { status: OfferCreationStatus }): ReactElement {
  const copy = useMessages('listings').bulkBatchProgressTable.statusBadge;
  switch (status) {
    case 'pending':
      return <StatusBadge tone="neutral" withDot>{copy.pending}</StatusBadge>;
    case 'validating':
      return <StatusBadge tone="info" withDot pulse>{copy.running}</StatusBadge>;
    case 'draft':
      return <StatusBadge tone="success" withDot>{copy.draft}</StatusBadge>;
    case 'active':
      return <StatusBadge tone="success" withDot>{copy.succeeded}</StatusBadge>;
    case 'reused':
      return <StatusBadge tone="success" withDot>{copy.alreadyExisted}</StatusBadge>;
    case 'failed':
      return <StatusBadge tone="error" withDot>{copy.failed}</StatusBadge>;
  }
}
