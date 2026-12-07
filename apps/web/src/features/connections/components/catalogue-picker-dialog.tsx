/**
 * CataloguePickerDialog
 *
 * Lets the operator choose which shop supplies product data (names,
 * descriptions, images, prices) to a marketplace connection (#4457). An
 * install can run several marketplace connections and several catalogues at
 * once, so the choice is the operator's: the only candidate is preselected,
 * but nothing is saved until they confirm.
 *
 * Native radios inside a fieldset, so arrow keys and screen readers behave as
 * any radio group does without a hand-rolled roving tabindex.
 *
 * @module apps/web/src/features/connections/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { Input } from '../../../shared/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../shared/ui/dialog';
import { resolvePlatformLabel } from '../../mappings';
import type { Connection } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';

interface CataloguePickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The marketplace connection the catalogue is chosen for. */
  connection: Connection;
  /** Active connections that can serve as a product catalogue. */
  candidates: Connection[];
  /** Every connection, to show who already reads from each catalogue. */
  allConnections: Connection[];
}

/**
 * Past this many shops the list gets a search field: an install with dozens
 * of catalogue connections cannot be scanned by eye.
 */
const SEARCH_THRESHOLD = 6;

/** Two letters for the platform tile: `PrestaShop` -> `PS`, `Shopify` -> `Sh`. */
function monogram(label: string): string {
  const capitals = label.match(/[A-Z]/g) ?? [];
  return capitals.length >= 2 ? `${capitals[0]}${capitals[1]}` : label.slice(0, 2);
}

export function CataloguePickerDialog({
  open,
  onOpenChange,
  connection,
  candidates,
  allConnections,
}: CataloguePickerDialogProps): ReactElement {
  const copy = useMessages('connections').connectionDetailPage.catalogBanner;
  const platforms = usePlatforms();
  const update = useUpdateConnectionMutation();
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  // A fresh choice each time the dialog opens: the only candidate preselected,
  // otherwise nothing, so a stale pick never rides into the next save.
  useEffect(() => {
    if (!open) return;
    setPicked(candidates.length === 1 ? candidates[0].id : null);
    setQuery('');
    update.reset();
    // Deps are `open` only on purpose: `update` and `candidates` change identity
    // on every render, and re-running would wipe the operator's pick mid-choice.
  }, [open]);

  const usersOf = (catalogueId: string): string[] =>
    allConnections
      .filter(
        (c) =>
          c.id !== connection.id &&
          c.status === 'active' &&
          c.config.masterCatalogConnectionId === catalogueId
      )
      .map((c) => c.name);

  const needle = query.trim().toLocaleLowerCase();
  const visible = [...candidates]
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter(
      (c) =>
        needle === '' ||
        c.name.toLocaleLowerCase().includes(needle) ||
        resolvePlatformLabel(platforms, c).toLocaleLowerCase().includes(needle)
    );

  const save = (): void => {
    if (picked === null) return;
    update.mutate(
      {
        connectionId: connection.id,
        input: { config: { ...connection.config, masterCatalogConnectionId: picked } },
      },
      { onSuccess: () => onOpenChange(false) }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="catalogue-picker">
        <DialogTitle>{copy.dialogTitle}</DialogTitle>
        <DialogDescription>
          {renderRich(
            copy.dialogDescription,
            { strong: (text) => <strong>{text}</strong> },
            { name: connection.name }
          )}
        </DialogDescription>

        {candidates.length > SEARCH_THRESHOLD ? (
          <Input
            type="search"
            className="catalogue-picker__search"
            aria-label={copy.searchLabel}
            placeholder={copy.searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        ) : null}

        {/* The list scrolls on its own, so the title and the buttons stay put
            however many shops there are. */}
        <fieldset className="catalogue-picker__list">
          <legend className="sr-only">{copy.dialogOptionsLabel}</legend>
          {visible.length === 0 ? (
            <p className="catalogue-picker__empty">
              {interpolate(copy.searchEmpty, { query: query.trim() })}
            </p>
          ) : null}
          {visible.map((candidate) => {
            const platform = resolvePlatformLabel(platforms, candidate);
            const users = usersOf(candidate.id);
            const selected = picked === candidate.id;
            const usage =
              users.length > 0
                ? interpolate(copy.usedBy, { names: users.join(', ') })
                : copy.unused;
            return (
              <label
                key={candidate.id}
                className={[
                  'catalogue-picker__option',
                  selected ? 'catalogue-picker__option--selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <span className="catalogue-picker__tile" aria-hidden="true">
                  {monogram(platform)}
                </span>
                <span className="catalogue-picker__text">
                  <span className="catalogue-picker__name">
                    {candidate.name}
                    {platform !== candidate.name ? (
                      <span className="catalogue-picker__platform">{platform}</span>
                    ) : null}
                  </span>
                  <span className="catalogue-picker__usage" title={usage}>
                    {usage}
                  </span>
                </span>
                <input
                  type="radio"
                  name="master-catalogue"
                  className="catalogue-picker__radio"
                  value={candidate.id}
                  checked={selected}
                  onChange={() => setPicked(candidate.id)}
                />
              </label>
            );
          })}
        </fieldset>

        <p className="catalogue-picker__note">{copy.dialogNote}</p>
        {update.error ? (
          <Alert tone="error">{describeApiError(update.error, 'connections')}</Alert>
        ) : null}

        <DialogFooter>
          <Button tone="ghost" onClick={() => onOpenChange(false)}>
            {copy.cancel}
          </Button>
          <Button disabled={picked === null || update.isPending} onClick={save}>
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
