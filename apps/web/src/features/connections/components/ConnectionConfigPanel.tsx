import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { useFormat, useMessages, usePlural } from '../../../shared/i18n';

interface ConnectionConfigPanelProps {
  config: Record<string, unknown>;
  /** Where the config is changed; omitted when the connection has no edit form. */
  editPath?: string;
}

export function ConnectionConfigPanel({
  config,
  editPath,
}: ConnectionConfigPanelProps): ReactElement {
  const copy = useMessages('connections').connectionConfigPanel;
  const plural = usePlural();
  const format = useFormat();
  const keys = Object.keys(config);

  return (
    <section className="connection-card">
      <header className="connection-card__head">
        <h3>{copy.title}</h3>
        <span className="connection-card__count">
          {plural(keys.length, copy.keyCount, { n: format.number(keys.length) })}
        </span>
      </header>
      <p className="connection-card__hint">{copy.hint}</p>
      {keys.length === 0 ? (
        <p className="muted-text">{copy.empty}</p>
      ) : (
        <pre className="connection-config__json">{JSON.stringify(config, null, 2)}</pre>
      )}
      {editPath ? (
        <Link className="button button--secondary connection-config__open" to={editPath}>
          {copy.open}
        </Link>
      ) : null}
    </section>
  );
}
