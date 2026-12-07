/**
 * SalesDocumentRuleRow (#4437, round 11)
 *
 * One rule, one row: the channels it covers, when it applies and its state, the document and its
 * issuer, and the actions. The state is told by shape and label, never by fading alone: a draft is
 * hatched, a rule that overlaps an enabled one sits on an error surface that names the other rule
 * and offers the fix. "Włącz" stays visible on a draft that would collide, marked unavailable, with
 * the reason beside it (`aria-describedby`). Overlaps are the server's `overlapsWith`, never a guess.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { channelCondition } from '../lib/rule-conditions';
import { capitalize, type RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { DecisionLine } from './decision-line';
import { Reveal } from './reveal';
import { LockGlyph, MoreGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentMenu } from './sales-document-menu';
import { SalesDocumentTag } from './sales-document-tag';

const STACK_MAX = 3;

export interface SalesDocumentRuleRowProps {
  rule: SalesDocumentChannelRule;
  /** Every rule of the market, to name the ones this one collides with. */
  rules: readonly SalesDocumentChannelRule[];
  today: string;
  canWrite: boolean;
  /** The channel page's channel, so a rule shared with other channels says so. */
  scope: string | null;
  fresh?: boolean;
  text: RuleCopy;
  connections: SalesDocumentConnections;
  onEnable: () => void;
  onEdit: () => void;
  onDisable: () => void;
  onTest: () => void;
  onDelete: () => void;
  /** Open the composer on this rule with the colliding one highlighted. */
  onFix: (other: SalesDocumentChannelRule) => void;
}

/** "Każdy kanał", "Każdy kanał oprócz X i Y", or the channels' names. */
export function useRuleChannels(
  text: RuleCopy,
  connections: SalesDocumentConnections
): (rule: SalesDocumentChannelRule) => string {
  const copy = useMessages('sales-documents').perChannel;
  return (rule) => {
    const ch = channelCondition(rule);
    const names = (ch?.v ?? []).map((id) => connections.channelOf(id).connection.name);
    if (!ch) return copy.common.everyChannel;
    return ch.not
      ? interpolate(copy.market.rules.everyChannelExcept, { names: text.list(names, 'and') })
      : text.list(names, 'comma');
  };
}

export function SalesDocumentRuleRow({
  rule,
  rules,
  today,
  canWrite,
  scope,
  fresh,
  text,
  connections,
  onEnable,
  onEdit,
  onDisable,
  onTest,
  onDelete,
  onFix,
}: SalesDocumentRuleRowProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const r = copy.market.ruleRow;
  const fmt = useFormat();
  const plural = usePlural();
  const ruleChannels = useRuleChannels(text, connections);
  const [ask, setAsk] = useState(false);
  const [why, setWhy] = useState(false);
  const when = text.ruleWhen(rule);
  const ch = channelCondition(rule);
  const deadNames =
    ch?.v
      .filter((id) => connections.channelOf(id).state === 'deleted')
      .map((id) => connections.channelOf(id).connection.name) ?? [];
  const isDraft = rule.status === 'draft';
  const from = rule.effectiveFrom.slice(0, 10);
  const future = from > today;
  const others = rules.filter((x) => x.id !== rule.id && x.status === 'active' && rule.overlapsWith.includes(x.id));
  const blocked = isDraft && others.length > 0;
  const clash = isDraft ? [] : others;
  const wide = scope !== null && (!ch || ch.not || ch.v.length > 1);
  const logos = ch && !ch.not ? ch.v.map((id) => connections.channelOf(id)) : [null];
  const shownLogos = logos.length > STACK_MAX ? logos.slice(0, STACK_MAX - 1) : logos;
  const provider = connections.providerOf(rule.connectionId);
  const reasonId = `sd-why-${rule.id}`;

  return (
    <li
      className={[
        'sd-rule',
        fresh ? 'is-fresh' : '',
        isDraft ? 'is-draft' : 'is-active',
        clash.length ? 'is-clash' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="sd-rule__logo">
        {logos.length > 1 ? (
          <span className="sd-stack" aria-hidden="true">
            {shownLogos.map((c, i) => (
              <ConnectionLogo key={c?.id ?? i} connection={c?.connection ?? null} size={18} />
            ))}
            {logos.length > shownLogos.length ? (
              <span className="sd-logo sd-logo--more" style={{ width: 18, height: 18 }}>
                +{logos.length - shownLogos.length}
              </span>
            ) : null}
          </span>
        ) : (
          <ConnectionLogo
            connection={logos[0]?.connection ?? null}
            size={24}
            off={!!logos[0] && logos[0].state !== 'active'}
          />
        )}
      </span>
      <span className="sd-rule__when">
        <b>{when ? capitalize(when) : copy.common.everyOrder}</b>
        <small>
          {isDraft ? <SalesDocumentTag tone="draft">{copy.common.tag.draft}</SalesDocumentTag> : null}
          {clash.length ? <SalesDocumentTag tone="err">{copy.common.tag.overlaps}</SalesDocumentTag> : null}
          <span>{ruleChannels(rule)}</span>
          {wide ? (
            <span className="sd-rule__wide">
              {!ch || ch.not ? r.wideAll : plural(ch.v.length, r.wideSome)}
            </span>
          ) : null}
          {isDraft || future ? (
            <span>
              {future
                ? interpolate(r.startsOn, { date: fmt.date(from) })
                : interpolate(r.since, { date: fmt.date(from) })}
            </span>
          ) : null}
        </small>
        {deadNames.length ? (
          <span className="sd-rule__warn">
            <WarningGlyph size={14} />
            {!ch?.not && deadNames.length === ch?.v.length
              ? interpolate(r.deadAll, { names: text.list(deadNames, 'and') })
              : interpolate(r.deadSome, { names: text.list(deadNames, 'and') })}
          </span>
        ) : null}
        {clash.length ? (
          <span className="sd-rule__warn sd-rule__warn--err">
            {interpolate(r.clashWarn, {
              rule: text.ruleText(clash[0]),
              more: clash.length > 1 ? plural(clash.length - 1, r.clashMore) : '',
            })}
            {canWrite ? (
              <button type="button" className="sd-link sd-linkbtn" onClick={() => onFix(clash[0])}>
                {r.fix}
              </button>
            ) : null}
          </span>
        ) : null}
        {blocked ? (
          <span className="sd-rule__block" id={reasonId}>
            {plural(others.length, r.blocked)}
            <button
              type="button"
              className="sd-link sd-linkbtn"
              aria-expanded={why}
              onClick={() => setWhy((v) => !v)}
            >
              {why ? copy.common.hide : r.showWhich}
            </button>
            <Reveal open={why}>
              <ul className="sd-clash">
                {others.map((x) => (
                  <li key={x.id}>{text.ruleText(x)}</li>
                ))}
              </ul>
            </Reveal>
          </span>
        ) : null}
      </span>
      <span className="sd-rule__then">
        <DecisionLine
          decision={{ kind: 'route', documentKind: rule.documentKind, connectionId: rule.connectionId }}
          connection={provider.connection}
          mode={provider.modeFor(rule.documentKind)}
        />
      </span>
      <span className="sd-rule__act">
        {ask ? (
          <>
            <span className="sd-rule__ask">{r.deleteAsk}</span>
            <Button tone="secondary" className="sd-btn-sm" onClick={() => setAsk(false)} autoFocus>
              {copy.common.cancel}
            </Button>
            <Button tone="danger" className="sd-btn-sm" onClick={onDelete}>
              {copy.common.delete}
            </Button>
          </>
        ) : (
          <>
            {isDraft ? (
              <Button
                tone="secondary"
                className="sd-btn-sm sd-enable"
                aria-disabled={blocked || !canWrite || undefined}
                aria-describedby={blocked ? reasonId : undefined}
                onClick={() => {
                  if (!blocked && canWrite) onEnable();
                }}
              >
                {!canWrite ? <LockGlyph size={13} /> : null}
                {r.enable.text}
              </Button>
            ) : null}
            <Button tone="secondary" className="sd-btn-sm" disabled={!canWrite} onClick={onEdit}>
              {!canWrite ? <LockGlyph size={13} /> : null}
              {r.edit.text}
            </Button>
            <SalesDocumentMenu
              trigger={<MoreGlyph size={18} />}
              label={interpolate(r.more, { rule: when || r.everyOrder })}
              className="sd-rule__more"
              items={[
                { label: r.test.label, hint: r.test.hint, onClick: onTest },
                ...(canWrite && !isDraft ? [{ label: r.disable.text, hint: r.disable.hint, onClick: onDisable }] : []),
                ...(canWrite
                  ? [{ label: copy.common.delete, hint: r.remove.hint, danger: true, onClick: () => setAsk(true) }]
                  : []),
              ]}
            />
          </>
        )}
      </span>
    </li>
  );
}
