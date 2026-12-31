/**
 * Orders Placed From Row
 *
 * The floor "orders placed from" on the Order import panel (#4776): orders the
 * shop placed before it are not imported, even when they change later, unless
 * OpenLinker already holds them. It is set when order import starts (the start
 * moment for "new orders only", the start day for "from a date", none for
 * "every order") and an admin can change or remove it here. Also says how many
 * older orders were skipped, so a held-back order is never a silent gap.
 *
 * @module features/connections/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { useSetOrdersPlacedFromMutation } from '../hooks/use-set-orders-placed-from-mutation';

interface OrdersPlacedFromRowProps {
  connectionId: string;
  /** ISO instant of the floor, or null when the connection has none. */
  placedFrom: string | null;
  /** Orders skipped in the last 7 days because of the floor; null when not known. */
  skippedLast7d: number | null;
  /** Whether the change control renders at all. */
  canSeeChange: boolean;
  /** Visible but disabled (demo mode, a paused connection). */
  changeDisabled: boolean;
  changeDisabledReason?: string;
}

/** `datetime-local` wants local wall time without seconds or zone. */
function toLocalInputValue(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function OrdersPlacedFromRow({
  connectionId,
  placedFrom,
  skippedLast7d,
  canSeeChange,
  changeDisabled,
  changeDisabledReason,
}: OrdersPlacedFromRowProps): ReactElement {
  const copy = useMessages('connections').orderSyncPanel.placedFrom;
  const format = useFormat();
  const plural = usePlural();
  const { showToast } = useToast();
  const mutation = useSetOrdersPlacedFromMutation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  function startEditing(): void {
    setValue(placedFrom === null ? toLocalInputValue(new Date().toISOString()) : toLocalInputValue(placedFrom));
    setInvalid(false);
    mutation.reset();
    setEditing(true);
  }

  async function save(next: string | null): Promise<void> {
    try {
      await mutation.mutateAsync({ connectionId, placedFrom: next });
      setEditing(false);
      showToast({
        tone: 'success',
        title: next === null ? copy.removedTitle : copy.savedTitle,
        description: next === null ? copy.removedMessage : copy.savedMessage,
      });
    } catch {
      // Shown in the Alert below.
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const date = value === '' ? null : new Date(value);
    if (date === null || Number.isNaN(date.getTime()) || date.getTime() > Date.now()) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void save(date.toISOString());
  }

  const text =
    placedFrom === null
      ? copy.none
      : interpolate(copy.set, { date: format.dateTime(placedFrom) });

  return (
    <div className="order-sync-panel__start-row" data-testid="orders-placed-from">
      <div className="order-sync-panel__start-main">
        <span className="order-sync-panel__start-label">{copy.label}</span>
        <p className="order-sync-panel__start">{text}</p>
        {skippedLast7d !== null && skippedLast7d > 0 ? (
          <p className="connection-card__hint" data-testid="orders-placed-from-skipped">
            {plural(skippedLast7d, copy.skipped)}
          </p>
        ) : null}
      </div>
      {canSeeChange && !editing ? (
        <Button
          tone="ghost"
          onClick={startEditing}
          disabled={changeDisabled}
          title={changeDisabledReason}
        >
          {copy.change}
        </Button>
      ) : null}
      {editing ? (
        <form className="orders-placed-from__form" onSubmit={onSubmit} noValidate>
          {mutation.error ? (
            <Alert tone="error">{describeApiError(mutation.error, 'connections')}</Alert>
          ) : null}
          <FormField
            label={copy.inputLabel}
            name="placedFrom"
            description={copy.inputHint}
            error={invalid ? copy.invalid : undefined}
          >
            <Input
              type="datetime-local"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              invalid={invalid}
            />
          </FormField>
          <div className="orders-placed-from__actions">
            <Button type="submit" tone="primary" disabled={mutation.isPending}>
              {mutation.isPending ? copy.saving : copy.save}
            </Button>
            {placedFrom !== null ? (
              <Button
                type="button"
                tone="secondary"
                disabled={mutation.isPending}
                onClick={() => void save(null)}
              >
                {copy.remove}
              </Button>
            ) : null}
            <Button
              type="button"
              tone="ghost"
              disabled={mutation.isPending}
              onClick={() => setEditing(false)}
            >
              {copy.cancel}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
