/**
 * Order Packed Control
 *
 * The mark/unmark affordance for the operator "packed" fact (#2288). The list
 * displays and the DETAIL page acts (#2081 rule 3), so this is the only place
 * the fact is written.
 *
 * It deliberately does NOT live in `OrderShipmentPanel`: that panel renders only
 * when a connection declares `ShippingProviderManager`, and packing is a fact
 * about every order — including one the shop fulfils itself. Hosting it there
 * would have hidden the control for exactly the orders whose packing nobody else
 * tracks. Staying out of that panel also leaves its #1615/#1826
 * `usePermission('shipments:write')` doctrine untouched.
 *
 * Gating mirrors the orders list's per-row Retry (`orders-list-page.tsx`):
 * `useWriteAccess` hides the affordance from a viewer entirely, and renders it
 * visible-but-disabled under a `ReadOnlyLock` tooltip for a demo viewer — a demo
 * visitor should see that the action exists, a viewer should not be shown one
 * they can never use. The packed FACT is read-only information, so it renders
 * for everyone; only the button is gated.
 *
 * An order the operator packs in the shop's own panel (#4452) says so here, with
 * the way to change it, and its button drops to secondary: the shop can still
 * report the order packed, but OpenLinker is not where it is packed.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { TimeDisplay } from '../../../shared/ui/time-display';
import { useToast } from '../../../shared/ui/toast-provider';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { useMarkPackedMutation } from '../hooks/use-mark-packed-mutation';
import { describeApiError } from '../../../shared/api/describe-api-error';

export interface OrderPackedControlProps {
  internalOrderId: string;
  packedAt: string | null | undefined;
  packedByUserId: string | null | undefined;
  /** Set when the operator packs this order in the shop's panel (#4452). */
  packedInShop?: PackedInShop | null;
}

/** Where an own-shop order is packed, and the way to change it (#4452). */
export interface PackedInShop {
  /** The shop's name, or `null` while connections are unknown. */
  connectionName: string | null;
  /** The shop's packing question. */
  changeHref: string;
}

export function OrderPackedControl({
  internalOrderId,
  packedAt,
  packedByUserId,
  packedInShop = null,
}: OrderPackedControlProps): ReactElement {
  const { showToast } = useToast();
  const demoMode = useDemoMode();
  const packWrite = useWriteAccess('orders:write', demoMode);
  const markPacked = useMarkPackedMutation();
  const copy = useMessages('orders').packedControl;

  const packed = Boolean(packedAt);

  const handleToggle = (): void => {
    markPacked.mutate(
      { internalOrderId, packed: !packed },
      {
        onSuccess: () => {
          showToast({
            tone: 'success',
            description: packed ? copy.toasts.cleared : copy.toasts.marked,
          });
        },
        onError: (error: Error) => {
          showToast({
            tone: 'error',
            description: describeApiError(error, 'orders'),
          });
        },
      },
    );
  };

  const buttonLabel = markPacked.isPending
    ? packed
      ? copy.clearing
      : copy.marking
    : packed
      ? copy.undo
      : copy.markPacked;

  return (
    <section className="detail-section">
      <h3 className="detail-section__title">{copy.title}</h3>
      <div className="ds-row order-packed-control">
        {packedAt ? (
          <span className="orders-packed-state">
            {/* Glyph + word, never colour alone (#2081). */}
            <span className="orders-packed-tick__mark" aria-hidden="true">
              ✓
            </span>{' '}
            {renderRich(packedByUserId ? copy.packedAtBy : copy.packedAt, {
              time: () => <TimeDisplay iso={packedAt} format="relative" />,
              user: () => <span className="mono-text">{packedByUserId}</span>,
            })}
          </span>
        ) : packedInShop ? (
          <span className="order-packed-control__elsewhere" data-testid="packed-in-shop">
            {packedInShop.connectionName
              ? interpolate(copy.packedInShop, { connection: packedInShop.connectionName })
              : copy.packedInShopUnnamed}{' '}
            <Link to={packedInShop.changeHref}>{copy.changeWhere}</Link>
          </span>
        ) : (
          <span className="text-muted">{copy.notPacked}</span>
        )}
        {packWrite.visible ? (
          <ReadOnlyLock active={packWrite.demoReadOnly} message={demoReadOnlyActionMessage()}>
            <Button
              tone={packed ? 'ghost' : packedInShop ? 'secondary' : 'primary'}
              className="button--sm"
              disabled={markPacked.isPending || packWrite.demoReadOnly}
              onClick={handleToggle}
            >
              {buttonLabel}
            </Button>
          </ReadOnlyLock>
        ) : null}
      </div>
    </section>
  );
}
