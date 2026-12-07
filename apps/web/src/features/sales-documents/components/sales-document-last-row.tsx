/**
 * SalesDocumentLastRow (#4437, round 11)
 *
 * The last row of a country's rules: what an order no rule takes gets - a document and its issuer,
 * "jak pozostałe kraje", or a deliberate hold. Read in place and edited in place. A hold warns with
 * the number of waiting orders it would stop and its button says that number. Rest of the world
 * has nothing to inherit from, so it offers only a document or a hold.
 *
 * @module features/sales-documents/components
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import type { SalesDocumentCountryDefaultMode } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import type { SalesDocumentLastRowDocument, SalesDocumentLastRowValue } from '../lib/last-row';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { InvoiceGlyph, LockGlyph, PauseGlyph, ReceiptGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentProviderPicker } from './sales-document-provider-picker';
import { Reveal } from './reveal';
import { Seg } from './seg';

export type { SalesDocumentLastRowDocument, SalesDocumentLastRowValue };

export interface SalesDocumentLastRowProps {
  id?: string;
  title: string;
  sub: string;
  lead: ReactNode;
  value: SalesDocumentLastRowValue;
  /** What the rest of the world gives, shown for "jak pozostałe kraje". */
  world: SalesDocumentLastRowDocument | null;
  onSave: (value: SalesDocumentLastRowValue) => Promise<void>;
  say: (text: string) => void;
  canWrite: boolean;
  connections: SalesDocumentConnections;
  /** `false` for the rest of the world, which has nothing to inherit from. */
  allowInherit?: boolean;
  /** Waiting orders a hold would stop; `undefined` while it is being counted. */
  reach?: number;
  /** Called once the editor offers a hold, so the caller can start counting `reach`. */
  onHoldShown?: () => void;
  /** Whom a hold stops, said in the warning. */
  holdWho: string;
  openInit?: boolean;
}

export interface SalesDocumentLastRowValueViewProps {
  value: SalesDocumentLastRowValue;
  world: SalesDocumentLastRowDocument | null;
  connections: SalesDocumentConnections;
}

/** The last row's value as read: the document and its issuer, a hold, or "jak pozostałe kraje". */
export function SalesDocumentLastRowValueView({
  value,
  world,
  connections,
}: SalesDocumentLastRowValueViewProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const lr = copy.lastRow;
  if (value.mode === 'document') {
    return (
      <span className="sd-fb__v">
        <DocumentKindChip kind={value.kind} size="sm" />
        <ConnectionName connection={connections.providerOf(value.connectionId).connection} small prov />
      </span>
    );
  }
  if (value.mode === 'hold') {
    return (
      <span className="sd-fb__v">
        <span className="sd-dec sd-dec--held">
          <PauseGlyph size={15} />
          {lr.valueHold}
        </span>
        <small>{lr.valueHoldSub}</small>
      </span>
    );
  }
  const kindWord = (k: ConcreteDocumentKind): string =>
    (k === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt).toLowerCase();
  return (
    <span className="sd-fb__v sd-fb__v--inherit">
      <span>{lr.mode.inherit}</span>
      <small>
        {world
          ? interpolate(lr.inheritSub, {
              kind: kindWord(world.kind),
              name: connections.providerOf(world.connectionId).connection.name,
            })
          : lr.inheritHeld}
      </small>
    </span>
  );
}

export function SalesDocumentLastRow({
  id,
  title,
  sub,
  lead,
  value,
  world,
  onSave,
  say,
  canWrite,
  connections,
  allowInherit = true,
  reach,
  onHoldShown,
  holdWho,
  openInit,
}: SalesDocumentLastRowProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const lr = copy.lastRow;
  const plural = usePlural();
  const firstOf = (kind: ConcreteDocumentKind): string =>
    connections.providers.find((p) => p.kinds.includes(kind))?.id ?? '';
  const [open, setOpen] = useState(!!openInit);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SalesDocumentCountryDefaultMode>(value.mode);
  const [kind, setKind] = useState<ConcreteDocumentKind>(
    value.mode === 'document' ? value.kind : 'fiscal-receipt'
  );
  const [provider, setProvider] = useState(
    value.mode === 'document' ? value.connectionId : firstOf('fiscal-receipt')
  );
  // Keyed on the value's content: the caller rebuilds the object on every render.
  const valueKey = JSON.stringify(value);
  useEffect(() => {
    setMode(value.mode);
    if (value.mode === 'document') {
      setKind(value.kind);
      setProvider(value.connectionId);
    }
  }, [valueKey, open]);
  useEffect(() => {
    if (open && mode === 'hold') onHoldShown?.();
  }, [open, mode, onHoldShown]);

  const ok = mode !== 'document' || connections.providerOf(provider).kinds.includes(kind);
  const next: SalesDocumentLastRowValue =
    mode === 'document' ? { mode, kind, connectionId: provider } : { mode };
  const worldName = world ? connections.providerOf(world.connectionId).connection.name : '';

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(next);
      setOpen(false);
      say(
        mode === 'hold' && reach !== undefined
          ? interpolate(plural(reach, lr.savedHold), { title })
          : interpolate(lr.saved, { title })
      );
    } catch {
      // The caller says why; the editor stays open so nothing typed is lost.
    } finally {
      setBusy(false);
    }
  };

  const options: (readonly [SalesDocumentCountryDefaultMode, ReactNode])[] = [
    ['document', lr.mode.document],
    ...(allowInherit ? [['inherit', lr.mode.inherit] as const] : []),
    ['hold', lr.mode.hold],
  ];

  return (
    <div
      id={id}
      className={['sd-fb', open ? 'is-open' : '', value.mode === 'hold' ? 'is-hold' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <div className="sd-fb__row">
        <span className="sd-fb__t">
          {lead}
          <span className="sd-fb__name">
            <b>{title}</b>
            <small>{sub}</small>
          </span>
        </span>
        {!open ? <SalesDocumentLastRowValueView value={value} world={world} connections={connections} /> : null}
        {!open ? (
          <Button tone="secondary" className="sd-btn-sm" disabled={!canWrite} onClick={() => setOpen(true)}>
            {!canWrite ? <LockGlyph size={13} /> : null}
            {copy.common.change}
          </Button>
        ) : null}
      </div>
      <Reveal open={open}>
        <div className="sd-fb__edit">
          <Seg label={title} value={mode} onChange={setMode} options={options} />
          {mode === 'document' ? (
            <>
              <Seg
                label={lr.documentLabel}
                value={kind}
                onChange={(k) => {
                  setKind(k);
                  if (!connections.providerOf(provider).kinds.includes(k)) setProvider(firstOf(k));
                }}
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
                ]}
              />
              <SalesDocumentProviderPicker
                kind={kind}
                value={provider}
                onChange={setProvider}
                connections={connections}
              />
            </>
          ) : null}
          {mode === 'inherit' ? (
            <p className="sd-help">
              {interpolate(lr.inheritHelp, {
                what: world
                  ? interpolate(lr.inheritWhat, {
                      kind:
                        world.kind === 'invoice'
                          ? copy.common.kindAccusative.invoice
                          : copy.common.kindAccusative.receipt,
                      name: worldName,
                    })
                  : lr.inheritWhatHeld,
              })}
            </p>
          ) : null}
          {mode === 'hold' ? (
            <div className="sd-callout sd-callout--warn" role="note">
              <WarningGlyph size={18} />
              <div>
                <b>
                  {reach === undefined ? lr.holdCounting : reach ? plural(reach, lr.holdWarn) : lr.holdNone}
                </b>
                <p>{interpolate(lr.holdBody, { who: holdWho })}</p>
              </div>
            </div>
          ) : null}
          <p className="sd-fb__act">
            <Button tone="secondary" className="sd-btn-sm" onClick={() => setOpen(false)}>
              {copy.common.cancel}
            </Button>
            <Button
              tone={mode === 'hold' ? 'danger' : 'primary'}
              className="sd-btn-sm"
              disabled={!ok || busy}
              onClick={() => void save()}
            >
              {mode === 'hold' ? (reach ? plural(reach, lr.holdButton) : lr.holdButtonNone) : copy.common.save}
            </Button>
          </p>
        </div>
      </Reveal>
    </div>
  );
}
