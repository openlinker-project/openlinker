/**
 * SalesDocumentRuleRow (#4437)
 *
 * One rule in the market page's list: when it applies, since when, the document and who issues it,
 * and its actions. "Włącz" is refused while the draft would collide with an active rule, and the
 * row says with which - from the server's `overlapsWith`, never a client-side guess.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { ActionIcon } from '../../../shared/ui/action-icon';
import { Button } from '../../../shared/ui/button';
import { IconWithOnHoverPopoverTooltip } from '../../../shared/ui/icon-with-popover-tooltip';
import {
  EditIcon,
  EnableIcon,
  TestRunIcon,
  TrashIcon,
  WarningIcon,
} from '../../../shared/ui/icons';
import { PopoverCard } from '../../../shared/ui/popover-card';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { channelCondition } from '../lib/rule-conditions';
import type { RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { PauseGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';

export interface SalesDocumentRuleRowProps {
  rule: SalesDocumentChannelRule;
  /** Every rule of the market, to name the ones this one collides with. */
  rules: readonly SalesDocumentChannelRule[];
  today: string;
  canWrite: boolean;
  fresh?: boolean;
  text: RuleCopy;
  connections: SalesDocumentConnections;
  onEnable: () => void;
  onEdit: () => void;
  onDisable: () => void;
  onTest: () => void;
  onDelete: () => void;
}

export function SalesDocumentRuleRow({
  rule,
  rules,
  today,
  canWrite,
  fresh,
  text,
  connections,
  onEnable,
  onEdit,
  onDisable,
  onTest,
  onDelete,
}: SalesDocumentRuleRowProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const r = copy.market.ruleRow;
  const fmt = useFormat();
  const plural = usePlural();
  const [ask, setAsk] = useState(false);
  const when = text.ruleWhen(rule);
  const ch = channelCondition(rule);
  const deadNames =
    ch?.v
      .filter((id) => connections.channelOf(id).state === 'deleted')
      .map((id) => connections.channelOf(id).connection.name) ?? [];
  const dead = deadNames.length > 0;
  const isDraft = rule.status === 'draft';
  const from = rule.effectiveFrom.slice(0, 10);
  const future = from > today;
  // A draft lists the ACTIVE rules it would collide with; an active rule's own overlaps are the matrix's to show.
  const blockers = isDraft
    ? rules.filter((x) => x.status === 'active' && rule.overlapsWith.includes(x.id))
    : [];
  const provider = connections.providerOf(rule.connectionId);

  return (
    <li
      className={[
        'sd-rule',
        fresh ? 'is-fresh' : '',
        isDraft ? 'is-draft' : '',
        dead ? 'is-dead' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="sd-rule__when">
        <b>{when || r.everyOrder}</b>
        <small>
          {isDraft ? (
            <SalesDocumentTag tone="draft">{copy.common.tag.draft}</SalesDocumentTag>
          ) : null}
          {future && !isDraft
            ? interpolate(r.startsOn, { date: fmt.date(from) })
            : interpolate(r.since, { date: fmt.date(from) })}
        </small>
        {dead ? (
          <span className="sd-rule__warn">
            <WarningGlyph size={14} />
            {!ch?.not && deadNames.length === ch?.v.length
              ? interpolate(r.deadAll, { names: text.list(deadNames, 'and') })
              : interpolate(r.deadSome, { names: text.list(deadNames, 'and') })}
          </span>
        ) : null}
        {blockers.length > 0 ? (
          <span className="sd-rule__warn">
            <IconWithOnHoverPopoverTooltip
              icon={<WarningIcon />}
              tone="warning"
              label={r.overlapLabel}
              width={320}
            >
              <PopoverCard
                icon={<WarningIcon />}
                tone="warning"
                title={plural(blockers.length, r.overlapTitle)}
                summary={r.overlapSummary}
                items={blockers.map((x) => text.ruleText(x))}
              />
            </IconWithOnHoverPopoverTooltip>
            {plural(blockers.length, r.overlapActive)}
          </span>
        ) : null}
      </span>
      <span className="sd-rule__then">
        <DocumentKindChip kind={rule.documentKind} size="sm" />
        <span className="sd-rule__prov" title={provider.connection.platformLabel}>
          <ConnectionLogo connection={provider.connection} size={18} />
          {provider.connection.name}
        </span>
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
            {isDraft && canWrite ? (
              <ActionIcon
                text={r.enable.text}
                icon={<EnableIcon />}
                label={r.enable.label}
                blocked={blockers.length > 0}
                onClick={onEnable}
                summary={
                  blockers.length
                    ? r.enable.blocked
                    : future
                      ? interpolate(r.enable.future, { date: fmt.date(from) })
                      : r.enable.now
                }
              />
            ) : null}
            {canWrite ? (
              <ActionIcon
                icon={<EditIcon />}
                label={isDraft ? r.edit.labelDraft : r.edit.labelActive}
                summary={isDraft ? r.edit.summaryDraft : r.edit.summaryActive}
                onClick={onEdit}
              />
            ) : null}
            {!isDraft && canWrite ? (
              <ActionIcon
                icon={<PauseGlyph size={18} />}
                label={r.disable.label}
                summary={r.disable.summary}
                onClick={onDisable}
              />
            ) : null}
            <ActionIcon
              icon={<TestRunIcon />}
              label={r.test.label}
              summary={r.test.summary}
              onClick={onTest}
            />
            {canWrite ? (
              <ActionIcon
                icon={<TrashIcon />}
                tone="danger"
                label={r.remove.label}
                summary={r.remove.summary}
                onClick={() => setAsk(true)}
              />
            ) : null}
          </>
        )}
      </span>
    </li>
  );
}
