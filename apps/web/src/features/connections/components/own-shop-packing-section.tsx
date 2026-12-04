/**
 * OwnShopPackingSection (#4452)
 *
 * One question per catalogue shop: are its orders packed in OpenLinker (it is a
 * sales channel) or in the shop's own panel (it is the operator's own shop)?
 * The answer is `config.ownShopOrdersBypassRouting`, read by core's own-shop
 * routing rule.
 *
 * Shown only while the question has an effect: the connection has
 * `ProductMaster` and `OrderSource` enabled and OpenLinker routes orders. The
 * section stays mounted and expands or collapses, so unticking the catalogue
 * role does not make the page jump; while collapsed it is `inert`, so no
 * hidden radio can take focus.
 *
 * Saves on change through `configPatch` (#4387), which merges this one key and
 * keeps every other config key, the same way the capability toggles beside it
 * save at once.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert } from '../../../shared/ui/alert';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { useToast } from '../../../shared/ui/toast-provider';
import { useDemoMode } from '../../system';
import type { Connection } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';
import {
  OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY,
  hasOwnShopPackingAnswer,
  isOwnShopPackingQuestionOpen,
  readOwnShopOrdersBypassRouting,
} from '../lib/own-shop-packing';

export interface OwnShopPackingSectionProps {
  connection: Connection;
  /** OpenLinker routes orders (the page reads it once). */
  omsRoutingOn: boolean;
}

export function OwnShopPackingSection({
  connection,
  omsRoutingOn,
}: OwnShopPackingSectionProps): ReactElement | null {
  const copy = useMessages('connections').ownShopPacking;
  const update = useUpdateConnectionMutation();
  const { showToast } = useToast();
  const write = useWriteAccess('connections:write', useDemoMode());
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);

  // A connection that can never be a catalogue shop never gets the section.
  const supported = connection.supportedCapabilities;
  if (!supported.includes('ProductMaster') || !supported.includes('OrderSource')) return null;

  const open = isOwnShopPackingQuestionOpen(connection.enabledCapabilities, omsRoutingOn);
  const stored = readOwnShopOrdersBypassRouting(connection.config);
  const selected = pendingValue ?? stored;
  const disabled = !write.canWrite || update.isPending;

  async function choose(value: boolean): Promise<void> {
    if (value === stored && hasOwnShopPackingAnswer(connection.config)) return;
    setPendingValue(value);
    try {
      await update.mutateAsync({
        connectionId: connection.id,
        input: { configPatch: { [OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY]: value } },
      });
      showToast({
        tone: 'success',
        description: interpolate(copy.savedToast, { connection: connection.name }),
      });
    } catch {
      // update.error renders below
    } finally {
      setPendingValue(null);
    }
  }

  const options: { value: boolean; title: string; body: string }[] = [
    { value: false, title: copy.inOpenLinker.title, body: copy.inOpenLinker.body },
    { value: true, title: copy.inShop.title, body: copy.inShop.body },
  ];

  return (
    <div
      className={`own-shop-reveal${open ? ' own-shop-reveal--open' : ''}`}
      aria-hidden={!open}
      inert={!open}
      data-testid="own-shop-packing-section"
      data-open={open}
    >
      <div className="own-shop-reveal__clip">
        <div className="panel panel--dense own-shop-reveal__panel" data-tour="own-shop-packing">
          <div className="panel__header">
            <div>
              <p className="eyebrow">{copy.eyebrow}</p>
              <h3 className="section-title" id={`own-shop-packing-${connection.id}`}>
                {copy.title}
              </h3>
            </div>
            {hasOwnShopPackingAnswer(connection.config) ? null : (
              <StatusBadge tone="info">{copy.badgeNew}</StatusBadge>
            )}
          </div>

          {update.error ? (
            <Alert tone="error" title={copy.errorTitle}>
              {describeApiError(update.error, 'connections')}
            </Alert>
          ) : null}

          <div
            className="own-shop-choice"
            role="radiogroup"
            aria-labelledby={`own-shop-packing-${connection.id}`}
          >
            {options.map((option) => (
              <label
                key={String(option.value)}
                className={`own-shop-choice__option${selected === option.value ? ' own-shop-choice__option--on' : ''}`}
                data-testid={`own-shop-packing-${option.value ? 'in-shop' : 'in-openlinker'}`}
              >
                <input
                  type="radio"
                  name={`own-shop-packing-${connection.id}`}
                  checked={selected === option.value}
                  disabled={disabled}
                  onChange={() => void choose(option.value)}
                />
                <span className="own-shop-choice__body">
                  <span className="own-shop-choice__title">{option.title}</span>
                  <span className="own-shop-choice__hint">{option.body}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="muted-text own-shop-reveal__note">{copy.note}</p>
        </div>
      </div>
    </div>
  );
}
