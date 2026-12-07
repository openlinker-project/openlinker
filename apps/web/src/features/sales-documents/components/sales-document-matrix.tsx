/**
 * SalesDocumentMatrix (#4437, round 11) - "Co dostanie zamówienie (po kanałach)"
 *
 * The rules list read per channel: channels the same rules apply to share one entry, one line per
 * rule, then "Pozostałe zamówienia" for the country's last row. A line opens the order check with an
 * example order it speaks about, traced by the server; a clashing line's example is one both rules
 * match. One container, rows divided by a hairline. The rules card owns the search and the
 * "Tylko z problemami" filter; past eight entries the list pages.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import type {
  SalesDocumentChannelRule,
  SalesDocumentDecision,
} from '../api/sales-document-channel.types';
import { buildMatrixRows } from '../lib/matrix-rows';
import { exampleSample, type PickedExample, type RuleSample } from '../lib/rule-sample';
import { capitalize, type RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { DecisionLine } from './decision-line';
import { Reveal } from './reveal';
import { ChevronGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';

const FIRST_PAGE = 8;
const NEXT_PAGE = 20;
const LINES_BEFORE_MORE = 4;
const FLASH_MS = 1400;
const STACK_MAX = 3;

export interface SalesDocumentMatrixProps {
  rules: readonly SalesDocumentChannelRule[];
  channelIds: readonly string[];
  /** What an order no rule matches gets: the country's last row, resolved. */
  rest: SalesDocumentDecision;
  country: string;
  showUnknown: boolean;
  connections: SalesDocumentConnections;
  text: RuleCopy;
  /** Open the order check with this line's example order. */
  onPick: (example: PickedExample) => void;
  /** Open a channel's page; absent on the channel page itself. */
  onScope?: (connectionId: string) => void;
  /** Only channels with a collision or a held "other orders" line. */
  problemsOnly?: boolean;
  query?: string;
}

export function SalesDocumentMatrix({
  rules,
  channelIds,
  rest,
  country,
  showUnknown,
  connections,
  text,
  onPick,
  onScope,
  problemsOnly = false,
  query = '',
}: SalesDocumentMatrixProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const m = copy.market.matrix;
  const plural = usePlural();
  const rows = buildMatrixRows(rules, channelIds, {
    showUnknown,
    isDeleted: (id) => connections.channelOf(id).state === 'deleted',
  });
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setLimit(FIRST_PAGE), [query, problemsOnly]);
  const nameOf = (id: string | null): string =>
    id ? connections.channelOf(id).connection.name : copy.common.unknownSourceLower;
  const restHeld = rest.kind === 'unresolved';
  const problem = (r: (typeof rows)[number]): boolean =>
    r.clash.size > 0 || (restHeld && !r.catchAll);
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!problemsOnly || problem(r)) &&
      (!needle || r.members.some((c) => nameOf(c).toLowerCase().includes(needle)))
  );
  const nCh = (xs: typeof rows): number =>
    xs.reduce((n, r) => n + r.members.filter((c) => c !== null).length, 0);

  // A line whose answer changed since the last render flashes once, so an edit shows where it landed.
  const seen = useRef<Set<string> | null>(null);
  const flashUntil = useRef<Record<string, number>>({});
  const now = new Set<string>();
  useEffect(() => {
    seen.current = now;
  });

  return (
    <div className="sd-matrix">
      {channelIds.length > 3 ? (
        <p className="sd-matrix__n">
          {plural(nCh(rows), m.shownOfChannels, { shown: nCh(shown) })}
          {showUnknown ? m.andNoChannel : ''}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="sd-group__empty">
          {problemsOnly && !needle ? m.noProblem : interpolate(copy.common.noChannelMatch, { query })}
        </p>
      ) : null}
      <ul className="sd-matrix__list" aria-label={m.listAria}>
        {shown.slice(0, limit).map(({ key, members, rules: rs, clash, catchAll }) => {
          const ch = members[0];
          const one = members.length === 1;
          const chs = members.filter((c): c is string => c !== null);
          const all = chs.length === channelIds.length && members.includes(null) && channelIds.length > 1;
          const channel = ch ? connections.channelOf(ch) : null;
          const title = all
            ? copy.common.everyChannel
            : one
              ? channel
                ? channel.connection.name
                : copy.common.unknownSource
              : `${plural(chs.length, copy.common.channels)}${members.includes(null) ? m.andNone : ''}`;
          const sub = one
            ? channel
              ? channel.state === 'deleted'
                ? m.connectionDeleted
                : channel.connection.platformLabel
              : m.unknownSourceHint
            : text.list(members.map(nameOf), 'comma', 2);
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
            if (seen.current && !seen.current.has(fk)) flashUntil.current[fk] = Date.now() + FLASH_MS;
            const changed = (flashUntil.current[fk] ?? 0) > Date.now();
            const provider =
              decision.kind === 'unresolved' ? null : connections.providerOf(decision.connectionId);
            const decisionText =
              decision.kind === 'unresolved'
                ? copy.common.heldLower
                : `${decision.documentKind === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt}, ${provider?.connection.name ?? ''}`;
            return (
              <li key={fk}>
                <button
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
                  <DecisionLine
                    decision={decision}
                    connection={provider?.connection ?? null}
                    mode={provider && decision.kind !== 'unresolved' ? provider.modeFor(decision.documentKind) : undefined}
                  />
                  {example ? <ChevronGlyph size={14} /> : null}
                </button>
              </li>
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
              exampleSample(other ? [rule, other] : [rule], ch ?? null),
              other ? (
                <SalesDocumentTag tone="err" title={interpolate(m.overlapTitle, { rule: text.ruleText(other) })}>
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
                rest,
                { ...exampleSample([], ch ?? null), pay: '' },
                null,
                rs.length > 0
              )
            );
          }
          const cut = !full.has(key) && lines.length > LINES_BEFORE_MORE;
          const stack = members.length > STACK_MAX ? members.slice(0, STACK_MAX - 1) : members;
          return (
            <li key={key} className="sd-mband">
              <div className="sd-mband__ch">
                {one ? (
                  <ConnectionLogo
                    connection={channel?.connection ?? null}
                    size={24}
                    off={!!channel && channel.state !== 'active'}
                  />
                ) : (
                  <span className="sd-stack" aria-hidden="true">
                    {stack.map((c, i) => (
                      <ConnectionLogo
                        key={c ?? `u${i}`}
                        connection={c ? connections.channelOf(c).connection : null}
                        size={22}
                      />
                    ))}
                    {members.length > stack.length ? (
                      <span className="sd-logo sd-logo--more" style={{ width: 22, height: 22 }}>
                        +{members.length - stack.length}
                      </span>
                    ) : null}
                  </span>
                )}
                <span className="sd-mband__name">
                  <h3>
                    {one && ch && onScope ? (
                      <button type="button" className="sd-namebtn" onClick={() => onScope(ch)}>
                        {title}
                      </button>
                    ) : (
                      title
                    )}
                  </h3>
                  <small>{sub}</small>
                  {one && channel?.state === 'disabled' ? (
                    <SalesDocumentTag tone="off">{copy.common.connectionState.disabled}</SalesDocumentTag>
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
              </div>
              <ul className="sd-mband__lines" aria-label={interpolate(m.linesAria, { title })}>
                {cut ? lines.slice(0, LINES_BEFORE_MORE - 1) : lines}
                {cut ? (
                  <li>
                    <button
                      type="button"
                      className="sd-disclose sd-mmore"
                      onClick={() => setFull((x) => new Set([...x, key]))}
                    >
                      <ChevronGlyph size={13} />
                      {interpolate(m.showMoreLines, { count: lines.length - (LINES_BEFORE_MORE - 1) })}
                    </button>
                  </li>
                ) : null}
              </ul>
              {!one ? (
                <div className="sd-mband__more">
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
                              <ConnectionLogo connection={connections.channelOf(c).connection} size={20} />
                              {connections.channelOf(c).connection.name}
                            </button>
                          ) : (
                            <span className="sd-chip-btn">
                              <ConnectionLogo connection={null} size={20} />
                              {copy.common.unknownSource}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </Reveal>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {shown.length > limit ? (
        <p className="sd-more">
          <Button tone="secondary" className="sd-btn-sm" onClick={() => setLimit((n) => n + NEXT_PAGE)}>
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
