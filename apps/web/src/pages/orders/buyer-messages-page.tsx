/**
 * Buyer messages inbox (#3609, mockup Wr6n91C53M1rQhDQJcZ3LA `s-skrzynka`)
 *
 * One list of the conversations buyers started, from every channel that passes
 * them; on the right the same thread view the order page shows. Conversations
 * only (D27): checkout notes stay on the order page. A channel that passes no
 * messages still appears in the channel filter, marked, and says where its
 * messages are instead of showing an empty list as if nobody wrote.
 *
 * @module apps/web/src/pages/orders
 */
import { useState, type ReactElement } from 'react';
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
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
  type BuyerContactCapabilities,
  type BuyerInboxFilter,
} from '../../features/buyer-messages';
import { resolvePlatformLabel } from '../../features/mappings';
import { interpolate, useFormat, useMessages } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';

const FILTERS: BuyerInboxFilter[] = ['all', 'unread', 'awaiting', 'claim'];

export function BuyerMessagesPage(): ReactElement {
  const m = useMessages('buyer-messages');
  const copy = m.inbox;
  const format = useFormat();
  const platforms = usePlatforms();
  const [filter, setFilter] = useState<BuyerInboxFilter>('all');
  const [connectionId, setConnectionId] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  // On a narrow screen only one pane shows: the list, or the opened thread with a way back.
  const [opened, setOpened] = useState(false);
  const query = useBuyerInboxQuery({ filter, connectionId: connectionId || undefined, limit: 100 });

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
          : copy.capsNone;

  const items = query.data?.items ?? [];
  const row = items.find((t) => t.id === selected) ?? items[0] ?? null;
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
            onClick={() => {
              setFilter('all');
              setConnectionId('');
            }}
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
                onClick={() => {
                  setSelected(t.id);
                  setOpened(true);
                }}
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
            <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>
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
          onChange={(e) => {
            setConnectionId(e.target.value);
            setSelected(null);
          }}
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
          <div className="bm-inbox__left">{list}</div>
          <div className="bm-inbox__right">
            {showPane && row && rowCaps ? (
              <div key={row.id} className="bm-stack">
                <button
                  type="button"
                  className="bm-linkbtn bm-inbox__back"
                  onClick={() => setOpened(false)}
                >
                  ← {copy.back}
                </button>
                <BuyerThreadCard
                  thread={row}
                  caps={rowCaps}
                  channel={label(rowCaps)}
                  orderLabel={row.orderNumber ?? row.externalOrderId}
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
