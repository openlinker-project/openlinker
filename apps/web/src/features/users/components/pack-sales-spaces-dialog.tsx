/**
 * Pack Sales Spaces Dialog (#4667)
 *
 * An admin chooses the sales spaces a packer packs for: all of them, also the
 * ones added later, or a list. Opens for `target`; the caller remounts it per
 * user (`key`), so a draft never carries over.
 *
 * @module apps/web/src/features/users/components
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@openlinker/ui';
import { useApiClient } from '../../../app/api/api-client-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { usersQueryKeys } from '../api/users.query-keys';
import type { UserSummary } from '../api/users.types';

/** The packer, from the user list or from the roster. */
export type PackSalesSpacesOf = Pick<UserSummary, 'id' | 'username'> & {
  readonly packSalesSpaceIds?: readonly string[] | null;
};

export interface PackSalesSpacesDialogProps {
  readonly target: PackSalesSpacesOf;
  readonly salesSpaces: readonly { id: string; name: string }[];
  readonly onClose: () => void;
}

export function PackSalesSpacesDialog({ target, salesSpaces, onClose }: PackSalesSpacesDialogProps): ReactElement {
  const copy = useMessages('users').packSalesSpaces;
  const { showToast } = useToast();
  const api = useApiClient();
  const queryClient = useQueryClient();
  // A deleted sales space is still in the stored list; it is not offered and not sent back.
  const given = target.packSalesSpaceIds?.filter((id) => salesSpaces.some((s) => s.id === id));
  const [all, setAll] = useState(given === undefined);
  const [chosen, setChosen] = useState<readonly string[]>(given ?? []);
  const save = useMutation({
    mutationFn: () => api.users.updatePackSalesSpaces(target.id, all ? null : [...chosen]),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: usersQueryKeys.all });
      // Parcels nobody has started went back to unassigned.
      void queryClient.invalidateQueries({ queryKey: ['fulfillment'] });
      showToast({ tone: 'success', title: copy.savedTitle, description: interpolate(copy.saved, { username: target.username }) });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>{interpolate(copy.title, { username: target.username })}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
        {save.error ? (
          <Alert tone="error" title={copy.saveFailed}>
            {describeApiError(save.error, 'users')}
          </Alert>
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <fieldset className="pack-spaces">
            <legend className="sr-only">{copy.legend}</legend>
            <label>
              <input
                type="radio"
                name="pack-spaces"
                checked={all}
                onChange={() => {
                  setAll(true);
                }}
              />
              <span>
                {copy.all}
                <small>{copy.allHint}</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="pack-spaces"
                checked={!all}
                onChange={() => {
                  setAll(false);
                }}
              />
              <span>{copy.chosen}</span>
            </label>
            {all ? null : (
              <div className="pack-spaces__list">
                {salesSpaces.map(({ id, name }) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(id)}
                      onChange={(event) => {
                        const { checked } = event.target;
                        setChosen((ids) => (checked ? [...ids, id] : ids.filter((other) => other !== id)));
                      }}
                    />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <p className="pack-spaces__note">{copy.taken}</p>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" tone="ghost">
                {copy.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={save.isPending || (!all && chosen.length === 0)}>
              {save.isPending ? copy.submitting : copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
