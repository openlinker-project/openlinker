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
import { useMemo, type ReactElement, type ReactNode } from 'react';
import { Button, FactList, TimeDisplay, type FactRow } from '@openlinker/ui';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { useMarkPackedMutation } from '../hooks/use-mark-packed-mutation';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Link } from 'react-router-dom';
import type { OrderHandledInOpenLinker } from '../api/orders.types';
import { usePackersQuery } from '../../users';
import { derivePackerLabel, derivePackingStage, type WaitingView } from '../lib/handled-in-openlinker';

export interface OrderPackedControlProps {
  internalOrderId: string;
  packedAt: string | null | undefined;
  packedByUserId: string | null | undefined;
  /** Set when the operator packs this order in the shop's panel (#4452). */
  packedInShop?: PackedInShop | null;
  /** Live pack-bench work, when OpenLinker packs the order itself (OMS on). */
  handled?: OrderHandledInOpenLinker;
  /** OpenLinker holds the order before it reaches the bench (OMS on). */
  waiting?: WaitingView | null;
  /** The order is cancelled: there is nothing left to pack, so nothing offers to. */
  cancelled?: boolean;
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
  handled,
  waiting = null,
  cancelled = false,
}: OrderPackedControlProps): ReactElement | null {
  const { showToast } = useToast();
  const demoMode = useDemoMode();
  const packWrite = useWriteAccess('orders:write', demoMode);
  const markPacked = useMarkPackedMutation();
  const copy = useMessages('orders').packedControl;

  const packed = Boolean(packedAt);
  const ordersCopy = useMessages('orders');
  // #4526 - with the OMS on, the card reports the pack bench: stage, who packs it, how many
  // parcels, and the way to the packing tasks. Marking packed by hand is a fallback then.
  const stage = derivePackingStage(handled, ordersCopy);
  const needsRoster =
    Boolean(packedByUserId) || (handled?.assignment === 'single' && Boolean(handled.assignedToUserId));
  const packersQuery = usePackersQuery({ enabled: needsRoster });
  // `null` until the roster LOADED, so a failed or pending read never claims a name.
  const packerNameById = useMemo(
    () =>
      packersQuery.isSuccess
        ? new Map(packersQuery.data.packers.map((packer) => [packer.id, packer.username]))
        : null,
    [packersQuery.isSuccess, packersQuery.data]
  );
  const omsActive = Boolean(stage) || Boolean(waiting);
  const packedByName = packedByUserId ? (packerNameById?.get(packedByUserId) ?? null) : null;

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
      : omsActive
        ? copy.markPackedManual
        : copy.markPacked;

  const omsRows: FactRow[] = [];
  if (!packed && stage) {
    omsRows.push({
      key: 'stage',
      label: copy.oms.stage,
      value: (
        <span className={`order-packed-control__stage order-packed-control__stage--${stage.stage}`}>
          <span aria-hidden="true">{stage.mark}</span> {stage.label}
        </span>
      ),
    });
    const who = derivePackerLabel(handled, packerNameById, ordersCopy);
    if (who) omsRows.push({ key: 'packer', label: copy.oms.packer, value: who });
    if (handled && handled.workCount > 1) {
      omsRows.push({ key: 'parcels', label: copy.oms.parcels, value: String(handled.workCount) });
    }
  }
  let omsBody: ReactNode = null;
  if (!packed && waiting) {
    omsBody = (
      <p className="order-packed-control__hint" data-testid="order-waiting-reason">
        <strong>{waiting.label}.</strong> {waiting.hint}
      </p>
    );
  } else if (omsRows.length > 0 && stage) {
    omsBody = (
      <>
        <FactList rows={omsRows} />
        <p className="order-packed-control__hint">{stage.hint}</p>
      </>
    );
  }

  const nothingToPack = cancelled && !packed;
  if (nothingToPack && !omsActive) return null;

  return (
    <section className="detail-section">
      <h3 className="detail-section__title">{copy.title}</h3>
      {omsBody}
      <div className="ds-row order-packed-control">
        {omsActive && !packed && !cancelled ? (
          <Link className="button button--secondary button--sm" to="/fulfillment">
            {copy.oms.boardLink}
          </Link>
        ) : null}
        {packedAt ? (
          <span className="orders-packed-state">
            {/* Glyph + word, never colour alone (#2081). */}
            <span className="orders-packed-tick__mark" aria-hidden="true">
              ✓
            </span>{' '}
            {renderRich(packedByName ? copy.packedAtBy : copy.packedAt, {
              time: () => <TimeDisplay iso={packedAt} format="relative" />,
              user: () => <span>{packedByName}</span>,
            })}
          </span>
        ) : packedInShop ? (
          <span className="order-packed-control__elsewhere" data-testid="packed-in-shop">
            {packedInShop.connectionName
              ? interpolate(copy.packedInShop, { connection: packedInShop.connectionName })
              : copy.packedInShopUnnamed}{' '}
            <Link to={packedInShop.changeHref}>{copy.changeWhere}</Link>
          </span>
        ) : omsActive ? null : (
          <span className="order-packed-control__hint">{copy.manualHint}</span>
        )}
        {packWrite.visible && !nothingToPack ? (
          <ReadOnlyLock active={packWrite.demoReadOnly} message={demoReadOnlyActionMessage()}>
            <Button
              tone={packed || omsActive ? 'ghost' : 'secondary'}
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
