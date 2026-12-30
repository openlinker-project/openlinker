/**
 * Buyer messages inbox (#3609, mockup Wr6n91C53M1rQhDQJcZ3LA `s-skrzynka`)
 *
 * One list of the conversations buyers started, from every channel that passes
 * them; on the right the same thread view the order page shows. Conversations
 * only (D27): checkout notes stay on the order page. A channel that passes no
 * messages still appears in the channel filter, marked, and says where its
 * messages are instead of showing an empty list as if nobody wrote.
 *
 * Filter, channel, opened thread and page live in the URL, so a link or a
 * reload lands on the same view.
 *
 * @module apps/web/src/pages/orders
 */
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  ListPagination,
  LoadingState,
  PageLayout,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  StatusBadge,
} from '@openlinker/ui';

import {
  BuyerThreadCard,
  useBuyerInboxQuery,
  useOpenBuyerThreadQuery,
  type BuyerContactCapabilities,
  type BuyerInboxFilter,
} from '../../features/buyer-messages';
import { resolvePlatformLabel } from '../../features/mappings';
import { interpolate, useFormat, useMessages } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';

const FILTERS: BuyerInboxFilter[] = ['all', 'unread', 'awaiting', 'claim'];
const PAGE_SIZE = 50;

function readFilter(value: string | null): BuyerInboxFilter {
  return FILTERS.find((f) => f === value) ?? 'all';
}

function readOffset(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export function BuyerMessagesPage(): ReactElement {
  const m = useMessages('buyer-messages');
  const copy = m.inbox;
  const format = useFormat();
  const platforms = usePlatforms();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = readFilter(searchParams.get('filter'));
  const connectionId = searchParams.get('connectionId') ?? '';
  const selected = searchParams.get('thread');
  const offset = readOffset(searchParams.get('offset'));
  // On a narrow screen only one pane shows: the list, or the opened thread with a way back.
  const opened = selected !== null;
  const update = (patch: Record<string, string | null>): void => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  };
  // A new filter or channel is a new list: back to its first page, nothing opened.
  const changeView = (patch: Record<string, string | null>): void =>
    update({ ...patch, offset: null, thread: null });
  const query = useBuyerInboxQuery({
    filter,
    connectionId: connectionId || undefined,
    limit: PAGE_SIZE,
    offset,
  });

  // Shared with the pane's own read, so it costs no second request.
  const openedThread = useOpenBuyerThreadQuery(selected);

  const connections = query.data?.connections ?? [];
  const capsById = new Map(connections.map((c) => [c.connectionId, c]));
  const label = (c: BuyerContactCapabilities): string =>
    resolvePlatformLabel(platforms, c.platformType);
  const filterLabel: Record<BuyerInboxFilter, string> = {
    all: copy.filterAll,
    unread: copy.filterUnread,
    awaiting: copy.filterAwaiting,
    claim: copy.filterClaim,
  };
  const capsSummary = (c: BuyerContactCapabilities): string =>
    c.readsThreads
      ? copy.capsMessage
      : c.reply === 'message-types'
        ? copy.capsMessageTypes
        : c.reply === 'customer-note'
          ? copy.capsCustomerNote
          : c.reply === 'email'
            ? copy.capsEmail
            : copy.capsNone;

  const items = query.data?.items ?? [];
  // The opened thread stays in the pane when it leaves the list: marked read, it
  // drops out of the Unread filter. The first row is only a preview.
  const preview = selected === null || openedThread.isError ? (items[0] ?? null) : null;
  const row =
    items.find((t) => t.id === selected) ??
    (openedThread.data ? { ...openedThread.data.record, orderNumber: null } : preview);
  const chosenCaps = connectionId ? capsById.get(connectionId) : undefined;

  let list: ReactElement;
  if (query.isPending) {
    list = <LoadingState title={copy.loadingTitle} message={copy.loadingBody} />;
  } else if (query.isError) {
    list = (
      <ErrorState
        title={copy.errorTitle}
        message={copy.errorBody}
        action={
          <Button tone="secondary" className="button--sm" onClick={() => void query.refetch()}>
            {m.contact.retry}
          </Button>
        }
      />
    );
  } else if (items.length === 0 && chosenCaps && !chosenCaps.readsThreads) {
    list = (
      <EmptyState
        title={interpolate(copy.channelNoMessagesTitle, { channel: label(chosenCaps) })}
        message={interpolate(copy.channelNoMessagesBody, { channel: label(chosenCaps) })}
      />
    );
  } else if (items.length === 0 && filter === 'all' && !connectionId) {
    list = <EmptyState title={copy.emptyTitle} message={copy.emptyBody} />;
  } else if (items.length === 0) {
    list = (
      <EmptyState
        title={copy.emptyFilterTitle}
        message={copy.emptyFilterBody}
        action={
          <Button
            tone="secondary"
            className="button--sm"
            onClick={() => changeView({ filter: null, connectionId: null })}
          >
            {copy.showAll}
          </Button>
        }
      />
    );
  } else {
    list = (
      <ul className="bm-inbox__list" aria-label={copy.listLabel}>
        {items.map((t) => {
          const caps = capsById.get(t.connectionId);
          const active = t.id === row?.id;
          return (
            <li key={t.id}>
              <button
                type="button"
                data-testid="inbox-row"
                className={`bm-row${active ? ' is-active' : ''}${t.unread ? ' is-unread' : ''}`}
                aria-current={active ? 'true' : undefined}
                onClick={() => update({ thread: t.id })}
              >
                <span className="bm-row__top">
                  <span
                    className={`bm-dot${t.unread ? '' : ' is-off'}`}
                    aria-label={t.unread ? m.contact.badgeNew : undefined}
                    aria-hidden={t.unread ? undefined : true}
                  />
                  <span className="bm-row__name">
                    {t.buyerLabel ?? t.subject ?? t.externalOrderId ?? t.offerTitle}
                  </span>
                  {t.lastMessageAt && (
                    <time className="bm-row__time tabular" dateTime={t.lastMessageAt}>
                      {format.dateTime(t.lastMessageAt)}
                    </time>
                  )}
                </span>
                <span className="bm-row__meta">
                  {caps && (
                    <span className="channel-pill" data-channel={caps.platformType}>
                      {label(caps)} · {caps.connectionName}
                    </span>
                  )}
                  {t.kind === 'claim' ? (
                    <StatusBadge tone="warning" withDot>
                      {copy.kindClaim}
                    </StatusBadge>
                  ) : (
                    <span className="bm-quiet bm-small">
                      {t.internalOrderId || t.externalOrderId
                        ? copy.kindConversation
                        : copy.kindPreSale}
                      {t.awaitingReply ? copy.awaitingSuffix : ''}
                    </span>
                  )}
                </span>
                <span className="bm-row__preview" lang="und">
                  {t.lastMessagePreview ?? copy.previewHidden}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  const rowCaps = row ? capsById.get(row.connectionId) : undefined;
  const showPane = !query.isPending && !query.isError && row !== null && rowCaps !== undefined;

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      actions={
        <Popover>
          <PopoverTrigger asChild>
            <Button tone="ghost" className="button--sm">
              {copy.whatEach}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="bm-pop" align="end" aria-label={copy.whatEach}>
            <ul className="bm-caps">
              {connections.map((c) => (
                <li key={c.connectionId}>
                  <span className="channel-pill" data-channel={c.platformType}>
                    {label(c)} · {c.connectionName}
                  </span>
                  <span className="bm-small">{capsSummary(c)}</span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      }
    >
      <div className="bm-inbox__bar">
        <div className="bm-chips" role="group" aria-label={copy.listLabel}>
          {FILTERS.map((f) => (
            <Chip
              key={f}
              active={filter === f}
              onClick={() => changeView({ filter: f === 'all' ? null : f })}
            >
              {filterLabel[f]}
              {f === 'unread' && query.data ? (
                <span className="tabular"> {query.data.counts.unread}</span>
              ) : null}
            </Chip>
          ))}
        </div>
        <Select
          aria-label={copy.channelLabel}
          value={connectionId}
          onChange={(e) => changeView({ connectionId: e.target.value })}
          className="bm-inbox__channel"
        >
          <option value="">{copy.allChannels}</option>
          {connections.map((c) => (
            <option key={c.connectionId} value={c.connectionId}>
              {label(c)} · {c.connectionName}
              {c.readsThreads ? '' : copy.noMessagesSuffix}
            </option>
          ))}
        </Select>
      </div>
      <div className="bm-inbox-wrap">
        <div className={`bm-inbox${opened ? ' is-open' : ''}`}>
          <div className="bm-inbox__left">
            {list}
            {query.data && items.length > 0 && (
              <ListPagination
                variant="quiet"
                offset={offset}
                limit={PAGE_SIZE}
                rowCount={items.length}
                total={query.data.total}
                totalState="known"
                showTotalLoader={false}
                rowsArePlaceholder={query.isPlaceholderData}
                onOffsetChange={(next) =>
                  update({ offset: next > 0 ? String(next) : null, thread: null })
                }
              />
            )}
          </div>
          <div className="bm-inbox__right">
            {showPane && row && rowCaps ? (
              <div key={row.id} className="bm-stack">
                <button
                  type="button"
                  className="bm-linkbtn bm-inbox__back"
                  onClick={() => update({ thread: null })}
                >
                  ← {copy.back}
                </button>
                <BuyerThreadCard
                  thread={row}
                  caps={rowCaps}
                  channel={label(rowCaps)}
                  orderLabel={row.orderNumber ?? row.externalOrderId}
                  openedByOperator={row.id === selected}
                />
              </div>
            ) : (
              <p className="bm-quiet bm-small">
                {!query.isPending && items.length > 0 ? copy.selectHint : ''}
              </p>
            )}
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
