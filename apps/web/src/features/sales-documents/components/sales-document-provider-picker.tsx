/**
 * SalesDocumentProviderPicker (#4437)
 *
 * The connection that issues a document, offered only among those that can issue the chosen kind.
 * There can be several of one platform, so each is named and says when it issues.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { IssueMode } from './issue-mode';
import { SearchGlyph } from './sales-document-glyphs';

const SEARCH_FROM = 7;

export interface SalesDocumentProviderPickerProps {
  kind: ConcreteDocumentKind;
  value: string;
  onChange: (connectionId: string) => void;
  connections: SalesDocumentConnections;
}

export function SalesDocumentProviderPicker({
  kind,
  value,
  onChange,
  connections,
}: SalesDocumentProviderPickerProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const [query, setQuery] = useState('');
  const able = connections.providers.filter((p) => p.kinds.includes(kind));
  const needle = query.trim().toLowerCase();
  const shown = able.filter((p) =>
    `${p.connection.name} ${p.connection.platformLabel}`.toLowerCase().includes(needle)
  );
  return (
    <div className="sd-chpick">
      {able.length >= SEARCH_FROM ? (
        <label className="sd-search">
          <SearchGlyph size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={copy.common.searchByName}
            aria-label={copy.composer.connectionPicker.search}
          />
        </label>
      ) : null}
      <div className="sd-provs" role="radiogroup" aria-label={copy.composer.connectionPicker.group}>
        {shown.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={value === p.id}
            className={['sd-prov', value === p.id ? 'is-on' : ''].filter(Boolean).join(' ')}
            onClick={() => onChange(p.id)}
            title={p.connection.platformLabel}
          >
            <ConnectionLogo connection={p.connection} size={30} off={p.state !== 'active'} />
            <span className="sd-prov__t">
              <b>{p.connection.name}</b>
              <IssueMode mode={p.modeFor(kind)} batchTime={p.batchTimeFor(kind)} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
