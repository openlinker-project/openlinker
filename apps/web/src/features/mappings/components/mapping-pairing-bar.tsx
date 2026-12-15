/**
 * MappingPairingBar (#1784)
 *
 * The pairing route strip shown under the Mapping Configuration page title.
 * Renders the resolved source -> destination pair as two platform nodes joined
 * by a directional connector. The source node becomes a picker only when the
 * pairing is ambiguous (opened from a master shop with several paired
 * marketplaces); otherwise both sides are read-only, since the pair is
 * config-stamped on the marketplace connection.
 *
 * Presentational only - resolution lives in `useMappingPairing`.
 *
 * @module apps/web/src/features/mappings/components
 */

import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, Select } from '@openlinker/ui';
import { usePlatforms } from '../../../shared/plugins';
import { ConnectionChip, toConnectionChipChannel, type Connection } from '../../connections';
import type { MappingPairing } from '../hooks/use-mapping-pairing.types';
import { resolvePlatformLabel } from '../lib/platform-label';
import { interpolate, renderRich, usePlural, useMessages } from '../../../shared/i18n';

/** Id of the pick-source select, so the page can focus it from the empty state (#1784 I5). */
export const MAPPING_SOURCE_PICKER_ID = 'mapping-pairing-source-select';

interface MappingPairingBarProps {
  pairing: MappingPairing;
  /**
   * Called with the chosen source connection id in the ambiguous (pick-source)
   * case. Optional - the read-only states (`ready` / `unsupported` / `no-source` /
   * `no-catalogue`)
   * never invoke it, so those call sites can omit it (#1784 follow-up S18).
   */
  onPickSource?: (connectionId: string) => void;
}

export function MappingPairingBar({ pairing, onPickSource }: MappingPairingBarProps): ReactElement | null {
  const platforms = usePlatforms();
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const copy = useMessages('mappings').mappingPairingBar;
  const plural = usePlural();

  function labelFor(connection: Connection): string {
    return resolvePlatformLabel(platforms, connection);
  }

  function chip(connection: Connection): ReactElement {
    return (
      <ConnectionChip
        expanded
        connectionId={connection.id}
        name={connection.name}
        channel={toConnectionChipChannel(connection, platforms) ?? { platformType: null, label: null }}
      />
    );
  }

  // The arrow travels with the destination, so a wrapped row never ends on a bare arrow.
  const to = (node: ReactElement): ReactElement => (
    <span className="mapping-pair__to">
      <span className="mapping-pair__arrow" aria-hidden="true">
        →
      </span>
      {node}
    </span>
  );

  const empty = (text: string): ReactElement => <span className="mapping-pair__empty">{text}</span>;

  if (pairing.status === 'loading' || pairing.status === 'error') {
    return null;
  }

  if (pairing.status === 'pick-source') {
    return (
      <div className="mapping-pair" role="group" aria-label={copy.groupLabel}>
        <div className="mapping-pair__row">
          <div className="mapping-pair__picker">
              <Select
                id={MAPPING_SOURCE_PICKER_ID}
                aria-label={copy.pickLabel}
                value={selectedSourceId}
                onChange={(e) => {
                  setSelectedSourceId(e.target.value);
                }}
              >
                <option value="" disabled>
                  {copy.pickPlaceholder}
                </option>
                {pairing.candidates.map((c) => {
                  const isDisabled = c.status !== 'active';
                  return (
                    <option key={c.id} value={c.id}>
                      {interpolate(isDisabled ? copy.candidateDisabled : copy.candidate, {
                        name: c.name,
                        platform: labelFor(c),
                      })}
                    </option>
                  );
                })}
              </Select>
              <Button
                tone="primary"
                disabled={selectedSourceId.length === 0}
                onClick={() => {
                  if (selectedSourceId) onPickSource?.(selectedSourceId);
                }}
              >
                {copy.configure}
              </Button>
          </div>
          {to(chip(pairing.master))}
        </div>
        <p className="mapping-pair__meta">
          {plural(pairing.candidates.length, copy.pickMeta, { master: pairing.master.name })}
        </p>
      </div>
    );
  }

  if (pairing.status === 'no-source') {
    return (
      <div className="mapping-pair" role="group" aria-label={copy.groupLabel}>
        <div className="mapping-pair__row">
          {empty(copy.noSource)}
          {to(chip(pairing.master))}
        </div>
        <p className="mapping-pair__meta">{copy.noSourceMeta}</p>
      </div>
    );
  }

  if (pairing.status === 'no-catalogue') {
    const source = pairing.source;
    return (
      <div className="mapping-pair" role="group" aria-label={copy.groupLabel}>
        <div className="mapping-pair__row">
          {chip(source)}
          {to(empty(copy.noCatalogue))}
        </div>
        <p className="mapping-pair__meta">
          {renderRich(copy.noCatalogueMeta, {
            link: (chunk) => <Link to={`/connections/${source.id}/edit`}>{chunk}</Link>,
          })}
        </p>
      </div>
    );
  }

  // ready | unsupported - both render a fixed, read-only pair.
  const source = pairing.source;
  const destination = pairing.destination;

  return (
    <div className="mapping-pair" role="group" aria-label={copy.groupLabel}>
      <div className="mapping-pair__row">
        {chip(source)}
        {to(destination ? chip(destination) : empty(copy.notLinked))}
      </div>
      {pairing.status === 'ready' ? (
        <p className="mapping-pair__meta">
          {renderRich(copy.readyMeta, {
            link: (chunk) => <Link to={`/connections/${source.id}/edit`}>{chunk}</Link>,
          })}
        </p>
      ) : (
        <p className="mapping-pair__meta">
          {copy.unsupportedMeta}
        </p>
      )}
    </div>
  );
}
