/**
 * SalesDocumentMatrix (#4437) - "Co dostanie zamówienie"
 *
 * One row per group of channels the same rules apply to, one line per rule, then "other orders"
 * for the default. A line opens the order check with an example order it speaks about, traced by
 * the server; a clashing line's example is one both rules match. Past eight
 * rows the table gets a search, a "rules overlap" filter and paging, for a 3PL's hundred channels.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { WarningIcon } from '../../../shared/ui/icons';
import type {
  SalesDocumentChannelRule,
  SalesDocumentDecision,
} from '../api/sales-document-channel.types';
import { buildMatrixRows } from '../lib/matrix-rows';
import { exampleSample, type PickedExample, type RuleSample } from '../lib/rule-sample';
import { capitalize, type RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import type { SalesDocumentDefaultValue } from './sales-document-default-row';
import { ConnectionLogo } from './connection-name';
import { DecisionLine } from './decision-line';
import { Reveal } from './reveal';
import { ChevronGlyph, SearchGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';

const FIRST_PAGE = 8;
const NEXT_PAGE = 20;
const LINES_BEFORE_MORE = 4;
const FLASH_MS = 1400;

export interface SalesDocumentMatrixProps {
  rules: readonly SalesDocumentChannelRule[];
  channelIds: readonly string[];
  /** What an order no rule matches gets; `null` is held. */
  fallback: SalesDocumentDefaultValue | null;
  country: string;
  showUnknown: boolean;
  connections: SalesDocumentConnections;
  text: RuleCopy;
  /** Open the order check with this line's example order. */
  onPick: (example: PickedExample) => void;
  /** Open a channel's page; absent on the channel page itself. */
  onScope?: (connectionId: string) => void;
}

export function SalesDocumentMatrix({
  rules,
  channelIds,
  fallback,
  country,
  showUnknown,
  connections,
  text,
  onPick,
  onScope,
}: SalesDocumentMatrixProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const m = copy.market.matrix;
  const plural = usePlural();
  const rows = buildMatrixRows(rules, channelIds, {
    showUnknown,
    isDeleted: (id) => connections.channelOf(id).state === 'deleted',
  });
  const big = rows.length > FIRST_PAGE;
  const [query, setQuery] = useState('');
  const [clashOnly, setClashOnly] = useState(false);
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<ReadonlySet<string>>(new Set());
  const nameOf = (id: string | null): string =>
    id ? connections.channelOf(id).connection.name : copy.common.unknownSourceLower;
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!clashOnly || r.clash.size > 0) &&
      (!needle || r.members.some((c) => nameOf(c).toLowerCase().includes(needle)))
  );
  const count = (xs: typeof rows): number => xs.reduce((n, r) => n + r.members.length, 0);
  const clashingChannels = count(rows.filter((r) => r.clash.size > 0));

  // A line whose answer changed since the last render flashes once, so an edit shows where it landed.
  const seen = useRef<Set<string> | null>(null);
  const flashUntil = useRef<Record<string, number>>({});
  const now = new Set<string>();
  useEffect(() => {
    seen.current = now;
  });

  const fallbackDecision: SalesDocumentDecision = fallback
    ? { kind: 'route', documentKind: fallback.kind, connectionId: fallback.connectionId }
    : { kind: 'unresolved', reason: 'no-matching-rule' };

  return (
    <div className="sd-matrix">
      {big ? (
        <div className="sd-mtools">
          <label className="sd-search">
            <SearchGlyph size={16} />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(FIRST_PAGE);
              }}
              placeholder={copy.common.searchChannel}
              aria-label={m.searchAria}
            />
          </label>
          {clashingChannels > 0 ? (
            <button
              type="button"
              className={['sd-chip-btn', clashOnly ? 'is-on' : ''].filter(Boolean).join(' ')}
              aria-pressed={clashOnly}
              onClick={() => {
                setClashOnly((v) => !v);
                setLimit(FIRST_PAGE);
              }}
            >
              <WarningIcon size={14} />
              {plural(clashingChannels, m.clashChip)}
            </button>
          ) : null}
          <span className="sd-mtools__n">
            {interpolate(m.shownOf, { shown: count(shown), total: count(rows) })}
          </span>
        </div>
      ) : null}
      <div role="table" aria-label={m.title} className="sd-matrix__table">
        <div className="sd-matrix__row sd-matrix__row--head" role="row">
          <span role="columnheader">{m.colChannel}</span>
          <span className="sd-mline sd-mline--head">
            <span role="columnheader">{m.colWhen}</span>
            <span role="columnheader">{m.colDocument}</span>
          </span>
        </div>
        {shown.length === 0 ? (
          <p className="sd-group__empty">{interpolate(copy.common.noChannelMatch, { query })}</p>
        ) : null}
        {shown.slice(0, limit).map(({ key, members, rules: rs, clash, catchAll }) => {
          const ch = members[0];
          const one = members.length === 1;
          const chs = members.filter((c): c is string => c !== null);
          const all =
            chs.length === channelIds.length && members.includes(null) && channelIds.length > 1;
          const channel = ch ? connections.channelOf(ch) : null;
          const title = all
            ? copy.common.everyChannel
            : one
              ? channel
                ? channel.connection.name
                : copy.common.unknownSource
              : plural(members.length, copy.common.channels);
          const names = members.map(nameOf);
          const sub = one
            ? channel
              ? channel.state === 'deleted'
                ? m.connectionDeleted
                : channel.connection.platformLabel
              : m.unknownSourceHint
            : text.list(names, 'comma', 2);
          const lineChannel = ch ?? null;
          const line = (
            lineKey: string,
            when: string,
            decision: SalesDocumentDecision,
            example: RuleSample | null,
            extra?: ReactElement | null,
            quiet?: boolean
          ): ReactElement => {
            const fk = `${key}|${lineKey}|${decision.kind === 'unresolved' ? 'held' : `${decision.documentKind}:${decision.connectionId}`}`;
            now.add(fk);
            if (seen.current && !seen.current.has(fk))
              flashUntil.current[fk] = Date.now() + FLASH_MS;
            const changed = (flashUntil.current[fk] ?? 0) > Date.now();
            const provider =
              decision.kind === 'unresolved' ? null : connections.providerOf(decision.connectionId);
            const decisionText =
              decision.kind === 'unresolved'
                ? copy.common.heldLower
                : `${decision.documentKind === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt}, ${provider?.connection.name ?? ''}`;
            return (
              <button
                key={fk}
                type="button"
                className={[
                  'sd-mline sd-cell',
                  decision.kind === 'unresolved' ? 'sd-cell--held' : '',
                  quiet ? 'sd-mline--rest' : '',
                  changed ? 'is-changed' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                disabled={!example}
                aria-label={interpolate(m.cellAria, { title, when, decision: decisionText })}
                onClick={() =>
                  example &&
                  onPick({
                    sample: example,
                    country,
                    label: `${title}, ${when.charAt(0).toLowerCase()}${when.slice(1)}`,
                  })
                }
              >
                <span className="sd-mline__when">
                  {when}
                  {extra}
                </span>
                <DecisionLine decision={decision} connection={provider?.connection ?? null} />
              </button>
            );
          };
          const lines = rs.map((rule) => {
            const when = text.ruleWhen(rule);
            const other = clash.get(rule.id);
            const decision: SalesDocumentDecision = other
              ? { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' }
              : { kind: 'route', documentKind: rule.documentKind, connectionId: rule.connectionId };
            return line(
              rule.id,
              when ? capitalize(when) : copy.common.everyOrder,
              decision,
              exampleSample(other ? [rule, other] : [rule], lineChannel),
              other ? (
                <SalesDocumentTag
                  tone="err"
                  title={interpolate(m.overlapTitle, { rule: text.ruleText(other) })}
                >
                  {copy.common.tag.overlaps}
                </SalesDocumentTag>
              ) : null
            );
          });
          if (!catchAll) {
            lines.push(
              line(
                'rest',
                rs.length ? m.otherOrders : copy.common.everyOrder,
                fallbackDecision,
                fallback ? { ...exampleSample([], lineChannel), pay: '' } : null,
                null,
                rs.length > 0
              )
            );
          }
          const cut = !full.has(key) && lines.length > LINES_BEFORE_MORE;
          return (
            <div key={key} className="sd-matrix__row sd-matrix__band" role="row">
              <span className="sd-matrix__ch" role="rowheader">
                {one ? (
                  <ConnectionLogo
                    connection={channel?.connection ?? null}
                    size={28}
                    off={!!channel && channel.state !== 'active'}
                  />
                ) : (
                  <span className="sd-stack" aria-hidden="true">
                    {members.slice(0, 2).map((c, i) => (
                      <ConnectionLogo
                        key={c ?? `u${i}`}
                        connection={c ? connections.channelOf(c).connection : null}
                        size={22}
                      />
                    ))}
                  </span>
                )}
                <span className="sd-matrix__name">
                  {one && ch && onScope ? (
                    <button type="button" className="sd-namebtn" onClick={() => onScope(ch)}>
                      {title}
                    </button>
                  ) : (
                    <b>{title}</b>
                  )}
                  <small>
                    {sub}
                    {rs.length > 1 ? `, ${plural(rs.length, copy.common.rules)}` : ''}
                  </small>
                  {one && channel?.state === 'disabled' ? (
                    <SalesDocumentTag tone="off">
                      {copy.common.connectionState.disabled}
                    </SalesDocumentTag>
                  ) : null}
                  {!one ? (
                    <button
                      type="button"
                      className="sd-disclose sd-disclose--sm"
                      aria-expanded={open === key}
                      onClick={() => setOpen(open === key ? null : key)}
                    >
                      <ChevronGlyph size={13} />
                      {open === key ? m.hideChannels : m.showChannels}
                    </button>
                  ) : null}
                </span>
              </span>
              <span className="sd-matrix__lines" role="cell">
                {cut ? lines.slice(0, LINES_BEFORE_MORE - 1) : lines}
                {cut ? (
                  <button
                    type="button"
                    className="sd-disclose sd-mmore"
                    onClick={() => setFull((s) => new Set([...s, key]))}
                  >
                    <ChevronGlyph size={13} />
                    {interpolate(m.showMoreLines, {
                      count: lines.length - (LINES_BEFORE_MORE - 1),
                    })}
                  </button>
                ) : null}
              </span>
              {!one ? (
                <div className="sd-matrix__more" role="cell" aria-colspan={2}>
                  <Reveal open={open === key}>
                    <ul className="sd-chiplist">
                      {members.map((c, i) => (
                        <li key={c ?? `u${i}`}>
                          {c ? (
                            <button
                              type="button"
                              className="sd-chip-btn"
                              onClick={() => onScope?.(c)}
                              title={connections.channelOf(c).connection.platformLabel}
                            >
                              <ConnectionLogo
                                connection={connections.channelOf(c).connection}
                                size={16}
                              />
                              {connections.channelOf(c).connection.name}
                            </button>
                          ) : (
                            <span className="sd-chip-btn">
                              <ConnectionLogo connection={null} size={16} />
                              {copy.common.unknownSource}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </Reveal>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {shown.length > limit ? (
        <p className="sd-more">
          <Button
            tone="secondary"
            className="sd-btn-sm"
            onClick={() => setLimit((n) => n + NEXT_PAGE)}
          >
            {interpolate(m.showNext, {
              count: Math.min(NEXT_PAGE, shown.length - limit),
              left: shown.length - limit,
            })}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
