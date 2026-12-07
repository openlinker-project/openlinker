/**
 * SalesDocumentDefaultRow (#4437)
 *
 * One step of "Gdy żadna reguła nie pasuje": a country's (or the rest of the world's) default
 * document, read in place and edited in place - the document, then who issues it, or none.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { Fragment, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { SalesDocumentProviderPicker } from './sales-document-provider-picker';
import { InvoiceGlyph, PauseGlyph, ReceiptGlyph } from './sales-document-glyphs';
import { Reveal } from './reveal';
import { SalesDocumentTag } from './sales-document-tag';
import { Seg } from './seg';

export interface SalesDocumentDefaultValue {
  kind: ConcreteDocumentKind;
  connectionId: string;
}

export interface SalesDocumentDefaultRowProps {
  /** The stored defaults; a country may hold one per kind. */
  value: readonly SalesDocumentDefaultValue[];
  onSave: (value: SalesDocumentDefaultValue | null) => Promise<void>;
  canWrite: boolean;
  connections: SalesDocumentConnections;
  title: string;
  sub?: string;
  lead?: ReactNode;
  /** Shown instead of "none, held" when nothing is set. */
  empty?: ReactNode;
  noneHelp: string;
  /** The default is shared by every channel (the channel page says so). */
  shared?: boolean;
}

type Choice = ConcreteDocumentKind | 'none';

export function SalesDocumentDefaultRow({
  value,
  onSave,
  canWrite,
  connections,
  title,
  sub,
  lead,
  empty,
  noneHelp,
  shared,
}: SalesDocumentDefaultRowProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const first = value[0];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Choice>(first?.kind ?? 'fiscal-receipt');
  const [prov, setProv] = useState(first?.connectionId ?? '');
  useEffect(() => {
    setKind(first?.kind ?? 'fiscal-receipt');
    setProv(first?.connectionId ?? '');
  }, [first?.kind, first?.connectionId, open]);
  const ok = kind === 'none' || connections.providerOf(prov).kinds.includes(kind);

  const pickKind = (next: Choice): void => {
    setKind(next);
    if (next !== 'none' && !connections.providerOf(prov).kinds.includes(next)) {
      setProv(connections.providers.find((p) => p.kinds.includes(next))?.id ?? '');
    }
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(kind === 'none' ? null : { kind, connectionId: prov });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={['sd-default', open ? 'is-open' : ''].filter(Boolean).join(' ')}>
      <div className="sd-default__row">
        <span className="sd-default__t">
          {lead}
          <span className="sd-default__name">
            <b>{title}</b>
            {sub ? <small>{sub}</small> : null}
          </span>
          {shared ? (
            <SalesDocumentTag tone="quiet" title={copy.common.sharedDefaultTitle}>
              {copy.common.tag.sharedDefault}
            </SalesDocumentTag>
          ) : null}
        </span>
        {!open ? (
          <span className="sd-default__v">
            {value.length
              ? value.map((d) => (
                  <Fragment key={d.kind}>
                    <DocumentKindChip kind={d.kind} size="sm" />
                    <ConnectionName
                      connection={connections.providerOf(d.connectionId).connection}
                      small
                    />
                  </Fragment>
                ))
              : empty ?? (
                  <span className="sd-dec sd-dec--held">
                    <PauseGlyph size={15} />
                    {copy.market.defaultRow.noneHeld}
                  </span>
                )}
          </span>
        ) : null}
        {canWrite && !open ? (
          <Button tone="secondary" className="sd-btn-sm" onClick={() => setOpen(true)}>
            {copy.common.change}
          </Button>
        ) : null}
      </div>
      <Reveal open={open}>
        <div className="sd-default__edit">
          <Seg
            label={copy.market.defaultRow.segLabel}
            value={kind}
            onChange={pickKind}
            options={[
              [
                'fiscal-receipt',
                <>
                  <ReceiptGlyph size={16} />
                  {copy.common.kind.receipt}
                </>,
              ],
              [
                'invoice',
                <>
                  <InvoiceGlyph size={16} />
                  {copy.common.kind.invoice}
                </>,
              ],
              ['none', copy.market.defaultRow.none],
            ]}
          />
          {kind !== 'none' ? (
            <SalesDocumentProviderPicker
              kind={kind}
              value={prov}
              onChange={setProv}
              connections={connections}
            />
          ) : (
            <p className="sd-help">{noneHelp}</p>
          )}
          <p className="sd-default__act">
            <Button tone="secondary" className="sd-btn-sm" onClick={() => setOpen(false)}>
              {copy.common.cancel}
            </Button>
            <Button
              tone="primary"
              className="sd-btn-sm"
              disabled={!ok || busy}
              onClick={() => void save()}
            >
              {copy.common.save}
            </Button>
          </p>
        </div>
      </Reveal>
    </div>
  );
}
