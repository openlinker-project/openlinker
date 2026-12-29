/**
 * SalesDocumentProviderPicker (#4437)
 *
 * The issuer (wystawca) of a document, offered only among those that can issue the chosen kind.
 * There can be several of one platform, so each is named and says when it issues ("po opłaceniu"
 * goes unsaid). Issuers already in use come first; past six, the rest wait behind one disclosure.
 * A radio group with roving focus: one tab stop, arrows move the choice.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { useRoving } from '../lib/use-roving';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { IssueMode } from './issue-mode';
import { CheckGlyph, ChevronGlyph, SearchGlyph } from './sales-document-glyphs';

const MANY = 6;

export interface SalesDocumentProviderPickerProps {
  kind: ConcreteDocumentKind;
  value: string;
  onChange: (connectionId: string) => void;
  connections: SalesDocumentConnections;
  /** Issuers the country's rules already use; listed first. */
  used?: readonly string[];
}

export function SalesDocumentProviderPicker({
  kind,
  value,
  onChange,
  connections,
  used = [],
}: SalesDocumentProviderPickerProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const cp = copy.composer.connectionPicker;
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const able = connections.providers.filter((p) => p.kinds.includes(kind));
  const needle = query.trim().toLowerCase();
  const matched = able.filter((p) =>
    `${p.connection.name} ${p.connection.platformLabel}`.toLowerCase().includes(needle)
  );
  const first = matched.filter((p) => used.includes(p.id) || p.id === value);
  const collapse = !needle && able.length > MANY && first.length > 0 && !all;
  const shown = collapse ? first : [...first, ...matched.filter((p) => !first.includes(p))];
  const roving = useRoving(
    shown.map((p) => p.id),
    value,
    onChange
  );
  return (
    <div className="sd-chpick">
      {able.length > MANY ? (
        <label className="sd-search">
          <SearchGlyph size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={copy.common.searchByName}
            aria-label={cp.search}
          />
        </label>
      ) : null}
      <div
        ref={roving.ref}
        className="sd-provs"
        role="radiogroup"
        aria-label={kind === 'invoice' ? cp.groupInvoice : cp.groupReceipt}
        onKeyDown={roving.onKeyDown}
      >
        {shown.map((p) => (
          <button
            key={p.id}
            data-v={p.id}
            type="button"
            role="radio"
            aria-checked={value === p.id}
            tabIndex={roving.tab(p.id)}
            className={['sd-prov', value === p.id ? 'is-on' : ''].filter(Boolean).join(' ')}
            onClick={() => onChange(p.id)}
            title={p.connection.platformLabel}
          >
            <ConnectionLogo connection={p.connection} size={28} off={p.state !== 'active'} prov />
            <span className="sd-prov__t">
              <b>{p.connection.name}</b>
              <IssueMode mode={p.modeFor(kind)} batchTime={p.batchTimeFor(kind)} quietAuto />
            </span>
            <i className="sd-prov__check" aria-hidden="true">
              <CheckGlyph size={13} />
            </i>
          </button>
        ))}
      </div>
      {collapse ? (
        <button type="button" className="sd-disclose" onClick={() => setAll(true)}>
          <ChevronGlyph size={14} />
          {interpolate(cp.showRest, { count: matched.length - first.length })}
        </button>
      ) : null}
    </div>
  );
}
