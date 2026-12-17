/**
 * Automation Email Channels (#4472)
 *
 * One row per sales channel: does this email go out there, and from which
 * address. The default is the channel's own default mailbox; a row may pick
 * one of that channel's other addresses or switch the channel off, and several
 * selected rows can be set at once, by the address name they share
 * ("Shipping" sends each from its own shipping address). The table shows the outcome, never a rule to work out: a channel
 * with no address says that buyers will not get the email.
 *
 * Search and the outcome filter appear once the list is long (more than ten
 * channels); the table virtualizes past sixty rows and turns into cards on a phone.
 *
 * @module apps/web/src/features/automation/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import {
  BulkActionBar,
  Button,
  CheckboxCell,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  SegmentedControl,
  Select,
  Switch,
  type DataTableColumn,
} from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { NO_MAILBOX } from '../../mailboxes/api/mailboxes.types';
import { addressLabelText } from '../../mailboxes/lib/address-label';
import {
  channelSenderOptions,
  countOutcomes,
  outcomeOf,
  withSender,
  withSenderByLabel,
  type ChannelOutcomeKind,
  type EmailChannel,
  type EmailSender,
} from '../lib/email-channels';

type Filter = 'all' | ChannelOutcomeKind;

const SEARCH_FROM = 10;
const VIRTUALIZE_FROM = 60;

export interface AutomationEmailChannelsProps {
  channels: readonly EmailChannel[];
  marketplaceCount: number;
  mailboxes: readonly EmailSender[];
  senders: Record<string, string>;
  onSendersChange: (next: Record<string, string>) => void;
  disabled?: boolean;
  /** False in the rule composer, where the rule's own channels decide where it acts (#4472). */
  allowOff?: boolean;
  /** What to say when no channel is listed; defaults to "no channel takes orders". */
  emptyText?: string;
}

export function AutomationEmailChannels({
  channels,
  marketplaceCount,
  mailboxes,
  senders,
  onSendersChange,
  disabled = false,
  allowOff = true,
  emptyText,
}: AutomationEmailChannelsProps): ReactElement {
  const COPY = useMessages('buyer-emails').editor.channels;
  const labelNames = useMessages('mailboxes').card.labels;
  const nameOf = (label: string): string => addressLabelText(label, labelNames);
  const plural = usePlural();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const counts = countOutcomes(channels, senders, mailboxes);
  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      channels.filter(
        (c) =>
          (filter === 'all' || outcomeOf(c, senders[c.id], mailboxes).kind === filter) &&
          c.name.toLowerCase().includes(needle),
      ),
    [channels, filter, senders, mailboxes, needle],
  );

  const allShownSelected = shown.length > 0 && shown.every((c) => selected.has(c.id));
  const someShownSelected = shown.some((c) => selected.has(c.id));
  const toggleAll = (): void =>
    setSelected(allShownSelected ? new Set() : new Set(shown.map((c) => c.id)));
  const toggle = (id: string): void => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  /** `undefined` resets the selected channels to their own default mailbox. */
  const applyToSelected = (value: string | undefined): void => {
    let next = { ...senders };
    for (const channel of channels) if (selected.has(channel.id)) next = withSender(next, channel, value);
    onSendersChange(next);
  };
  const selectedChannels = channels.filter((c) => selected.has(c.id));
  // The address names the selected channels carry, in the order they first appear.
  const selectedLabels = [...new Set(selectedChannels.flatMap((c) => c.addresses.map((a) => a.label)))];
  const [labelNote, setLabelNote] = useState<string | null>(null);
  const applyLabel = (label: string): void => {
    const { senders: next, missing } = withSenderByLabel(senders, selectedChannels, label);
    onSendersChange(next);
    setLabelNote(missing > 0 ? plural(missing, COPY.labelMissing, { name: nameOf(label) }) : null);
  };

  const sendSwitch = (c: EmailChannel): ReactElement => {
    const off = senders[c.id] === NO_MAILBOX;
    return (
      <Switch
        checked={!off}
        disabled={disabled}
        onCheckedChange={(on) => onSendersChange(withSender(senders, c, on ? undefined : NO_MAILBOX))}
        aria-label={interpolate(off ? COPY.sendsOff : COPY.sendsOn, { name: c.name })}
        data-testid={`buyer-email-channel-switch-${c.id}`}
      />
    );
  };

  const fromCell = (c: EmailChannel): ReactElement => {
    const outcome = outcomeOf(c, senders[c.id], mailboxes);
    if (outcome.kind === 'off') return <span className="muted-text">{COPY.offText}</span>;
    return (
      <div className="email-editor__fromcell">
        <Select
          aria-label={interpolate(COPY.fromAria, { name: c.name })}
          invalid={outcome.kind === 'no-address'}
          disabled={disabled}
          value={outcome.kind === 'sends' ? outcome.mailbox.id : ''}
          onChange={(event) => onSendersChange(withSender(senders, c, event.target.value))}
          data-testid={`buyer-email-channel-from-${c.id}`}
        >
          {outcome.kind === 'no-address' ? (
            <option value="" disabled>
              {COPY.pickAddress}
            </option>
          ) : null}
          {channelSenderOptions(c, senders[c.id], mailboxes).map((option) => (
            <option key={option.mailbox.id} value={option.mailbox.id}>
              {option.isDefault
                ? interpolate(COPY.optionDefault, { address: option.mailbox.fromAddress })
                : option.label
                  ? `${nameOf(option.label)}: ${option.mailbox.fromAddress}`
                  : option.mailbox.fromAddress}
            </option>
          ))}
        </Select>
        {outcome.kind === 'no-address' ? (
          <small className="email-editor__warn-text">{COPY.noAddressRow}</small>
        ) : outcome.isDefault ? (
          <small className="muted-text">{COPY.defaultAddress}</small>
        ) : (
          <small className="email-editor__changed">{COPY.changedAddress}</small>
        )}
      </div>
    );
  };

  const columns: DataTableColumn<EmailChannel>[] = [
    {
      id: 'pick',
      width: '48px',
      header: (
        <CheckboxCell
          state={allShownSelected ? 'all' : someShownSelected ? 'some' : 'none'}
          onToggle={toggleAll}
          disabled={disabled}
          ariaLabel={COPY.selectVisible}
        />
      ),
      cell: (c) => (
        <CheckboxCell
          state={selected.has(c.id) ? 'all' : 'none'}
          onToggle={() => toggle(c.id)}
          disabled={disabled}
          ariaLabel={interpolate(COPY.selectOne, { name: c.name })}
        />
      ),
    },
    { id: 'name', header: COPY.colChannel, cell: (c) => <span className="email-editor__cname">{c.name}</span> },
    ...(allowOff ? [{ id: 'sends', header: COPY.colSends, width: '110px', cell: sendSwitch }] : []),
    { id: 'from', header: COPY.colFrom, width: '300px', cell: fromCell },
  ];

  if (channels.length === 0) {
    return <p className="muted-text email-editor__channels">{emptyText ?? COPY.none}</p>;
  }

  return (
    <div className="email-editor__channels" data-testid="buyer-email-channels">
      <p className="email-editor__outcome" data-testid="buyer-email-channels-summary">
        {plural(channels.length, COPY.summary, { sends: counts.sends.toLocaleString() })}
        {counts['no-address'] > 0 ? (
          <>
            {' '}
            <button
              type="button"
              className="email-editor__textbtn email-editor__warn-text"
              onClick={() => setFilter('no-address')}
            >
              {plural(counts['no-address'], COPY.noAddress)}
            </button>
            .
          </>
        ) : null}
      </p>
      {marketplaceCount > 0 ? (
        <p className="email-editor__fine">{interpolate(COPY.marketplaceNote, { n: marketplaceCount })}</p>
      ) : null}

      {channels.length > SEARCH_FROM ? (
        <div className="email-editor__toolbar">
          <Input
            aria-label={COPY.search}
            placeholder={COPY.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            data-testid="buyer-email-channels-search"
          />
          <SegmentedControl<Filter>
            aria-label={COPY.filterLabel}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: interpolate(COPY.filterAll, { n: channels.length }) },
              { value: 'sends', label: interpolate(COPY.filterSends, { n: counts.sends }) },
              ...(allowOff ? [{ value: 'off' as const, label: interpolate(COPY.filterOff, { n: counts.off }) }] : []),
              { value: 'no-address', label: interpolate(COPY.filterNoAddress, { n: counts['no-address'] }) },
            ]}
          />
        </div>
      ) : null}

      {selected.size > 0 ? (
        <BulkActionBar
          count={selected.size}
          selectedLabel={COPY.selected}
          data-testid="buyer-email-channels-bulk"
          actions={
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button tone="secondary" className="button--sm" data-testid="buyer-email-channels-set-address">
                    {COPY.setAddress}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => applyToSelected(undefined)}>{COPY.defaultEach}</DropdownMenuItem>
                  {selectedLabels.map((label) => (
                    <DropdownMenuItem key={label} onSelect={() => applyLabel(label)}>
                      {interpolate(COPY.labelEach, { name: nameOf(label) })}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {allowOff ? (
                <Button tone="secondary" className="button--sm" onClick={() => applyToSelected(NO_MAILBOX)}>
                  {COPY.turnOff}
                </Button>
              ) : null}
              <Button tone="ghost" className="button--sm" onClick={() => setSelected(new Set())}>
                {COPY.unselect}
              </Button>
            </>
          }
        />
      ) : null}

      {labelNote ? <p className="email-editor__fine">{labelNote}</p> : null}

      <DataTable<EmailChannel>
        columns={columns}
        rows={shown}
        rowKey={(c) => c.id}
        rowTestId={(c) => `buyer-email-channel-${c.id}`}
        virtualize={shown.length > VIRTUALIZE_FROM}
        containerHeight={shown.length > VIRTUALIZE_FROM ? 520 : undefined}
        estimateRowHeight={72}
        cardView={{
          title: (c) => c.name,
          select: (c) => (
            <CheckboxCell
              state={selected.has(c.id) ? 'all' : 'none'}
              onToggle={() => toggle(c.id)}
              disabled={disabled}
              ariaLabel={interpolate(COPY.selectOne, { name: c.name })}
            />
          ),
          summary: (c) =>
            allowOff ? (
              <div className="email-editor__cardrow">
                <span>{COPY.colSends}</span>
                {sendSwitch(c)}
              </div>
            ) : null,
          detail: fromCell,
        }}
        emptyState={<p className="muted-text">{COPY.noMatch}</p>}
      />
    </div>
  );
}
