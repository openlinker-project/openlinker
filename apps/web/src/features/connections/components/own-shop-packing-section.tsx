/**
 * OwnShopPackingSection (#4452)
 *
 * One question per catalogue shop: are its orders packed in OpenLinker (it is a
 * sales channel) or in the shop's own panel (it is the operator's own shop)?
 * The answer is `config.ownShopOrdersBypassRouting`, read by core's own-shop
 * routing rule.
 *
 * Rendered under the "Order source" capability row, because it is a setting
 * of that role: it unfolds beneath the checkboxes that make it matter
 * (`ProductMaster` and `OrderSource` enabled, OpenLinker routing orders). It
 * stays mounted and expands or collapses, so the list does not jump; while
 * collapsed it is `inert`, so no hidden radio can take focus.
 *
 * Saves on change through `configPatch` (#4387), which merges this one key and
 * keeps every other config key, the same way the capability toggles beside it
 * save at once. The outcome is said beside the control, not in a toast that
 * would cover it.
 *
 * @module features/connections/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';

import { useMessages } from '../../../shared/i18n';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert } from '../../../shared/ui/alert';
import { useDemoMode } from '../../system';
import type { Connection } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';
import {
  OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY,
  OWN_SHOP_PACKING_ANCHOR,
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
  const write = useWriteAccess('connections:write', useDemoMode());
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);
  const [saved, setSaved] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const { hash } = useLocation();
  const open = isOwnShopPackingQuestionOpen(connection.enabledCapabilities, omsRoutingOn);

  // The order page's "Change where you pack" link lands here.
  useEffect(() => {
    if (open && hash === `#${OWN_SHOP_PACKING_ANCHOR}`) {
      fieldRef.current?.scrollIntoView({ block: 'center' });
    }
  }, [open, hash]);

  // A connection that can never be a catalogue shop never gets the question.
  const supported = connection.supportedCapabilities;
  if (!supported.includes('ProductMaster') || !supported.includes('OrderSource')) return null;

  const stored = readOwnShopOrdersBypassRouting(connection.config);
  const answered = hasOwnShopPackingAnswer(connection.config);
  // Neither option is checked until an answer is stored: a pre-checked default
  // could not be confirmed, because clicking a checked radio fires no change.
  const selected = pendingValue ?? (answered ? stored : null);
  const disabled = !write.canWrite || update.isPending;
  const legendId = `own-shop-packing-${connection.id}`;

  async function choose(value: boolean): Promise<void> {
    if (answered && value === stored) return;
    setPendingValue(value);
    setSaved(false);
    try {
      await update.mutateAsync({
        connectionId: connection.id,
        input: { configPatch: { [OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY]: value } },
      });
      setSaved(true);
    } catch {
      // update.error renders below
    } finally {
      setPendingValue(null);
    }
  }

  const options: { value: boolean; title: string; hint: string }[] = [
    { value: false, title: copy.inOpenLinker.title, hint: copy.inOpenLinker.hint },
    { value: true, title: copy.inShop.title, hint: copy.inShop.hint },
  ];
  const selectedHint = options.find((option) => option.value === selected)?.hint ?? copy.unanswered;

  return (
    <div
      className={`own-shop-reveal${open ? ' own-shop-reveal--open' : ''}`}
      aria-hidden={!open}
      inert={!open}
      data-testid="own-shop-packing-section"
      data-open={open}
    >
      <div className="own-shop-reveal__clip">
        {/* Tour target and anchor only while open: collapsed, the node keeps its
            height inside the clip, so a tour would ring an invisible block. The
            `? undefined :` order is the shape the release-center catalog check reads. */}
        <div
          ref={fieldRef}
          className="own-shop-field"
          data-tour={!open ? undefined : 'own-shop-packing'}
          id={open ? OWN_SHOP_PACKING_ANCHOR : undefined}
        >
          <p className="own-shop-field__legend" id={legendId}>
            {copy.title}
          </p>
          <div className="own-shop-choice" role="radiogroup" aria-labelledby={legendId}>
            {options.map((option) => (
              <label
                key={String(option.value)}
                className={`own-shop-choice__option${selected === option.value ? ' own-shop-choice__option--on' : ''}`}
                data-testid={`own-shop-packing-${option.value ? 'in-shop' : 'in-openlinker'}`}
              >
                <input
                  type="radio"
                  name={legendId}
                  checked={selected === option.value}
                  disabled={disabled}
                  onChange={() => void choose(option.value)}
                />
                {option.title}
              </label>
            ))}
          </div>
          <p className="own-shop-field__hint muted-text">
            {selectedHint} {copy.note}{' '}
            <span className="own-shop-field__status" role="status">
              {update.isPending ? copy.saving : saved ? copy.saved : ''}
            </span>
          </p>
          {update.error ? (
            <Alert tone="error" title={copy.errorTitle}>
              {describeApiError(update.error, 'connections')}
            </Alert>
          ) : null}
        </div>
      </div>
    </div>
  );
}
