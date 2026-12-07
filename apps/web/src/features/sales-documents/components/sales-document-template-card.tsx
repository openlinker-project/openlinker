/**
 * SalesDocumentTemplateCard (#4437)
 *
 * The starter rule set a country's market page offers while it has no rules (Poland today): review
 * the rules, pick a connection for each, adopt them in one go, or start from scratch. The rules
 * come from the server's template, so the card never states a threshold the server does not hold.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { Select } from '../../../shared/ui/select';
import type { SalesDocumentStarterTemplate } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { DocumentKindChip } from './document-kind-chip';
import { Reveal } from './reveal';
import { ChevronGlyph, InfoGlyph, LockGlyph } from './sales-document-glyphs';

/** The template's slot ids to the copy that reads them; an unknown slot falls back to the server's label. */
const SLOT_COPY = {
  'tax-id-below-threshold': 'plBelow',
  'tax-id-above-threshold': 'plFrom',
  'tax-id-below-threshold-eur': 'eurBelow',
  'tax-id-above-threshold-eur': 'eurFrom',
} as const;

export interface SalesDocumentTemplateCardProps {
  template: SalesDocumentStarterTemplate;
  canWrite: boolean;
  connections: SalesDocumentConnections;
  busy: boolean;
  onAdopt: (selections: { slot: string; connectionId: string }[]) => void;
  onDismiss: () => void;
}

export function SalesDocumentTemplateCard({
  template,
  canWrite,
  connections,
  busy,
  onAdopt,
  onDismiss,
}: SalesDocumentTemplateCardProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const t = copy.template;
  const kindOf = (kind: string): ConcreteDocumentKind =>
    kind === 'invoice' ? 'invoice' : 'fiscal-receipt';
  const able = (kind: string): string[] =>
    connections.providers.filter((p) => p.kinds.includes(kindOf(kind))).map((p) => p.id);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Record<string, string>>(() =>
    Object.fromEntries(template.rules.map((r) => [r.slot, able(r.documentKind)[0] ?? '']))
  );
  const complete = template.rules.every((r) => pick[r.slot]);

  return (
    <section className={['sd-card sd-tpl', open ? 'is-open' : ''].filter(Boolean).join(' ')}>
      <div className="sd-tpl__head">
        <span className="sd-tpl__flag" aria-hidden="true">
          {template.country}
        </span>
        <div>
          <h2>{t.title}</h2>
          <p>{t.lead}</p>
        </div>
        {!open ? (
          <span className="sd-tpl__ctl">
            <Button tone="primary" onClick={() => setOpen(true)}>
              {t.review}
            </Button>
            <Button tone="ghost" onClick={onDismiss}>
              {t.fromScratch}
            </Button>
          </span>
        ) : null}
      </div>
      <Reveal open={open}>
        <ul className="sd-tpl__rules">
          {template.rules.map((r) => {
            const key = SLOT_COPY[r.slot as keyof typeof SLOT_COPY] as
              | keyof typeof t.slot
              | undefined;
            const kind = kindOf(r.documentKind);
            const kindWord =
              kind === 'invoice'
                ? copy.common.kindAccusative.invoice
                : copy.common.kindAccusative.receipt;
            return (
              <li key={r.slot}>
                <span className="sd-tpl__when">
                  {key ? renderRich(t.slot[key], { b: (chunk) => <b>{chunk}</b> }) : r.label}
                </span>
                <ChevronGlyph size={14} />
                <DocumentKindChip kind={kind} size="sm" />
                <label className="sd-tpl__prov">
                  <span className="sd-sr">{interpolate(t.connectionFor, { kind: kindWord })}</span>
                  {able(r.documentKind).length === 0 ? (
                    <small className="sd-help">
                      {interpolate(t.noConnection, { kind: kindWord })}
                    </small>
                  ) : (
                    <Select
                      value={pick[r.slot] ?? ''}
                      disabled={!canWrite}
                      onChange={(event) => setPick((x) => ({ ...x, [r.slot]: event.target.value }))}
                    >
                      {able(r.documentKind).map((id) => (
                        <option key={id} value={id}>
                          {connections.providerOf(id).connection.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
        <div className="sd-callout" role="note">
          <InfoGlyph size={18} />
          <div>
            <b>{t.taxCalloutTitle}</b>
            <p>{t.taxCalloutBody}</p>
          </div>
        </div>
        <p className="sd-foot-note">
          {renderRich(
            t.source,
            {
              link: (chunk) => (
                <a className="sd-link" href={template.sourceUrl} target="_blank" rel="noreferrer">
                  {chunk}
                </a>
              ),
            },
            { source: template.sourceLabel }
          )}
        </p>
        <div className="sd-tpl__ctl sd-tpl__ctl--end">
          <Button tone="ghost" onClick={() => setOpen(false)}>
            {copy.common.cancel}
          </Button>
          {canWrite ? (
            <Button
              tone="primary"
              disabled={!complete || busy}
              onClick={() =>
                onAdopt(template.rules.map((r) => ({ slot: r.slot, connectionId: pick[r.slot] })))
              }
            >
              {t.adopt}
            </Button>
          ) : (
            <span className="sd-locked">
              <LockGlyph size={14} />
              {t.adoptLocked}
            </span>
          )}
        </div>
      </Reveal>
    </section>
  );
}
