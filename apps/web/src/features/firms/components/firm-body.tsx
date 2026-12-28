/**
 * Firm Body
 *
 * Everything about one firm, unfolded in place: its tools, the guide, and the
 * map or the list.
 *
 * @module features/firms/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import { Button, Input, SegmentedControl } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useFirmCopy } from '../hooks/use-firm-copy';
import { AccountPanel } from './account-panel';
import { useFirmsPage, type FirmsView } from './firms-page-context';
import { Guide } from './guide';
import { WayList } from './way-list';
import { WayMap } from './way-map';

interface FirmBodyProps {
  detailsOf: string | undefined;
  onView: (view: FirmsView) => void;
}

export function FirmBody({ detailsOf, onView }: FirmBodyProps): ReactElement {
  const page = useFirmsPage();
  const { copy } = useFirmCopy();
  const [replay, setReplay] = useState(0);
  return (
    <div className="f-body">
      <div className="c-row f-tools">
        {page.canWrite && <RenameFirm key={page.firm.id} />}
        <SegmentedControl
          aria-label={copy.page.view}
          value={page.view}
          onChange={onView}
          options={[
            { value: 'map', label: copy.page.map },
            { value: 'list', label: copy.page.list },
          ]}
        />
        {page.list.length > 0 && page.canAdd && (
          <Button tone="secondary" onClick={() => page.add(null)}>
            {copy.page.addConnection}
          </Button>
        )}
      </div>
      <Guide onReplay={() => setReplay((n) => n + 1)} />
      {page.view === 'map' ? <WayMap replay={replay} /> : <WayList />}
      <AccountPanel account={page.list.find((a) => a.id === detailsOf)} />
    </div>
  );
}

function RenameFirm(): ReactElement {
  const { firm, actions } = useFirmsPage();
  const { copy, firmName } = useFirmCopy();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (name === null) {
    return (
      <button type="button" className="c-link" onClick={() => setName(firmName(firm))}>
        {copy.page.rename}
      </button>
    );
  }
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const next = name.trim();
    if (!next) return;
    try {
      await actions.updateFirm(firm.id, { name: next });
      setName(null);
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    }
  };
  return (
    <form className="c-row f-rename" onSubmit={(event) => void save(event)}>
      <Input
        autoFocus
        aria-label={copy.page.firmName}
        aria-invalid={error !== ''}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError('');
        }}
      />
      <Button type="submit" tone="primary" disabled={!name.trim()}>
        {copy.faults.save}
      </Button>
      <Button tone="ghost" onClick={() => setName(null)}>
        {copy.faults.cancel}
      </Button>
      {error && (
        <small role="alert" className="is-bad">
          {error}
        </small>
      )}
    </form>
  );
}
