/**
 * Pack Sales Spaces (#4667)
 *
 * The sales spaces a packer packs for. For an admin a field that opens a list to
 * tick, in place; for everybody else plain words. The same on the Users page and
 * on the fulfilment board. Nothing with one sales space: there is nothing to
 * choose.
 *
 * Saved with a button and not on every tick, because taking a sales space away
 * hands parcels back.
 *
 * @module apps/web/src/features/users/components
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@openlinker/ui';
import { useApiClient } from '../../../app/api/api-client-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { useSalesSpaceNames } from '../../sales-spaces';
import { useDemoMode } from '../../system';
import { usersQueryKeys } from '../api/users.query-keys';

/** The packer, from the user list or from the roster. */
interface Packer {
  readonly id: string;
  readonly username: string;
  readonly packSalesSpaceIds?: readonly string[] | null;
}
type NamedSalesSpace = ReturnType<typeof useSalesSpaceNames>[number];

export interface PackSalesSpacesProps {
  readonly packer: Packer;
  /** Says "Packs for:" first, where no column heading does. */
  readonly labelled?: boolean;
}

export function PackSalesSpaces({ packer, labelled = false }: PackSalesSpacesProps): ReactElement | null {
  const { packSalesSpaces: copy, columns } = useMessages('users');
  const format = useFormat();
  const salesSpaces = useSalesSpaceNames();
  const write = useWriteAccess('users:write', useDemoMode());
  const [open, setOpen] = useState(false);
  if (salesSpaces.length < 2) return null;
  const ids = packer.packSalesSpaceIds ?? null;
  const names = salesSpaces.filter(({ id }) => ids?.includes(id)).map(({ name }) => name);
  const value = ids === null ? copy.all : format.list(names) || copy.none;
  const label = labelled ? <span className="cell-meta">{columns.salesSpaces}:</span> : null;
  if (!write.visible) {
    return (
      <div className="pack-spaces-field">
        {label}
        <span className="cell-meta">{value}</span>
      </div>
    );
  }
  return (
    <div className="pack-spaces-field">
      {label}
      <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              tone="secondary"
              className="button--sm pack-spaces-field__button"
              disabled={write.demoReadOnly}
              title={value}
              aria-label={`${interpolate(copy.title, { username: packer.username })}: ${value}`}
            >
              <span>{value}</span>
              <i className="pack-spaces-field__chevron" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="pack-spaces"
            aria-label={interpolate(copy.title, { username: packer.username })}
          >
            <PackSalesSpacesForm
              packer={packer}
              salesSpaces={salesSpaces}
              onDone={() => {
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </ReadOnlyLock>
    </div>
  );
}

interface PackSalesSpacesFormProps {
  readonly packer: Packer;
  readonly salesSpaces: readonly NamedSalesSpace[];
  readonly onDone: () => void;
}

/** Mounted with every opening, so what was ticked and not saved is gone. */
function PackSalesSpacesForm({ packer, salesSpaces, onDone }: PackSalesSpacesFormProps): ReactElement {
  const copy = useMessages('users').packSalesSpaces;
  const { showToast } = useToast();
  const api = useApiClient();
  const queryClient = useQueryClient();
  // A deleted sales space is still in the stored list; it is not offered and not sent back.
  const given = packer.packSalesSpaceIds?.filter((id) => salesSpaces.some((s) => s.id === id));
  /** `null` is all of them. */
  const [chosen, setChosen] = useState<readonly string[] | null>(given ?? null);
  const save = useMutation({
    mutationFn: () => api.users.updatePackSalesSpaces(packer.id, chosen && [...chosen]),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: usersQueryKeys.all });
      // Parcels nobody has started went back to unassigned.
      void queryClient.invalidateQueries({ queryKey: ['fulfillment'] });
      showToast({
        tone: 'success',
        title: copy.savedTitle,
        description: interpolate(copy.saved, { username: packer.username }),
      });
      onDone();
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <label>
        <input
          type="checkbox"
          checked={chosen === null}
          onChange={(event) => {
            setChosen(event.target.checked ? null : []);
          }}
        />
        <span>
          {copy.all}
          <small>{copy.allHint}</small>
        </span>
      </label>
      <div className="pack-spaces__list">
        {salesSpaces.map(({ id, name }) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={chosen?.includes(id) ?? false}
              onChange={(event) => {
                const { checked } = event.target;
                setChosen((ids) =>
                  checked ? [...(ids ?? []), id] : (ids ?? []).filter((other) => other !== id)
                );
              }}
            />
            <span>{name}</span>
          </label>
        ))}
      </div>
      <p className="pack-spaces__note">{copy.taken}</p>
      {save.error ? (
        <p role="alert" className="pack-spaces__error">
          {describeApiError(save.error, 'users')}
        </p>
      ) : null}
      <div className="pack-spaces__actions">
        <Button type="submit" className="button--sm" disabled={save.isPending || chosen?.length === 0}>
          {save.isPending ? copy.submitting : copy.submit}
        </Button>
      </div>
    </form>
  );
}
