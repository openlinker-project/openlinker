/**
 * Sales space Body
 *
 * Everything about one sales space, unfolded in place: the guide, and the map or the
 * list. Its colour and name unfold from the sales space's own line.
 *
 * @module features/sales-spaces/components
 */
import { useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { Button, Input, SegmentedControl } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import { troublesOf } from '../lib/sales-space-view';
import { AccountPanel } from './account-panel';
import { SalesSpaceColor } from './sales-space-color';
import { useSalesSpacesPage, type SalesSpacesView } from './sales-spaces-page-context';
import { cx, reducedMotion, show } from './bits';
import { Guide, stepOf } from './guide';
import { WayList } from './way-list';
import { WayMap } from './way-map';

interface SalesSpaceBodyProps {
  detailsOf: string | undefined;
  onView: (view: SalesSpacesView) => void;
}

export function SalesSpaceBody({ detailsOf, onView }: SalesSpaceBodyProps): ReactElement {
  const page = useSalesSpacesPage();
  const { copy } = useSalesSpaceCopy();
  const [replay, setReplay] = useState(0);
  return (
    <div className="f-body">
      <Guide onReplay={() => setReplay((n) => n + 1)} />
      <div className="c-row f-view">
        <SegmentedControl
          aria-label={copy.page.view}
          value={page.view}
          onChange={onView}
          options={[
            { value: 'map', label: copy.page.map, disabled: page.salesSpace.draft },
            { value: 'list', label: copy.page.list, disabled: page.salesSpace.draft },
          ]}
        />
        {page.list.length > 0 && page.canAdd && (
          <Button tone="secondary" onClick={() => page.add(null)}>
            {copy.page.addConnection}
          </Button>
        )}
      </div>
      <Lock>
        {page.view === 'map' ? (
          <WayMap
            replay={replay}
            lead={
              troublesOf(page.list).some(({ account }) => account.since !== null)
                ? undefined
                : stepOf(page)
            }
            connectingId={page.connecting?.id}
          />
        ) : (
          <WayList />
        )}
      </Lock>
      <AccountPanel account={page.list.find((a) => a.id === detailsOf)} />
    </div>
  );
}

/** The colour and the name of the sales space, unfolded from its line. */
export function SalesSpaceSettings(): ReactElement {
  return (
    <div className="c-row f-tools">
      <SalesSpaceColor />
      <RenameSalesSpace />
    </div>
  );
}

/** Greyed out until the sales space has a name; a click there is not lost, it leads to the field. */
function Lock({ children }: { children: ReactNode }): ReactElement {
  const { salesSpace } = useSalesSpacesPage();
  const { copy } = useSalesSpaceCopy();
  const point = (): void => {
    const field = salesSpace.draft
      ? document.querySelector<HTMLInputElement>('.g-name input')
      : null;
    if (!field) return;
    show();
    field.focus({ preventScroll: true });
    if (reducedMotion()) return;
    field.animate?.(
      [{ translate: '0' }, { translate: '-6px' }, { translate: '6px' }, { translate: '0' }],
      { duration: 220, iterations: 2 }
    );
  };
  return (
    // A shortcut to the field above, which the keyboard reaches by itself.
    <div className={cx('g-lock', salesSpace.draft && 'is-on')} onClick={point}>
      <div inert={salesSpace.draft}>{children}</div>
      {salesSpace.draft && <p>{copy.page.locked}</p>}
    </div>
  );
}

function RenameSalesSpace(): ReactElement {
  const { salesSpace, actions } = useSalesSpacesPage();
  const { copy, salesSpaceName } = useSalesSpaceCopy();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (name === null) {
    return (
      <button type="button" className="c-link" onClick={() => setName(salesSpaceName(salesSpace))}>
        {copy.page.rename}
      </button>
    );
  }
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const next = name.trim();
    if (!next) return;
    try {
      await actions.updateSalesSpace(salesSpace.id, { name: next });
      setName(null);
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    }
  };
  return (
    <form className="c-row f-rename" onSubmit={(event) => void save(event)}>
      <Input
        autoFocus
        aria-label={copy.page.salesSpaceName}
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
