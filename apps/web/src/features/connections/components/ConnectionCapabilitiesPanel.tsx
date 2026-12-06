/**
 * Connection Capabilities Panel
 *
 * Renders the adapter's supported capabilities as togglable checkboxes.
 * Checked = enabled on this connection, unchecked = supported but disabled.
 * Toggling fires the update-connection mutation with the new set.
 *
 * Carries the sales-document routing note (#3192) - see
 * `SALES_DOCUMENT_CAPABILITIES` below for why it lives in this shared panel
 * rather than in a provider plugin.
 *
 * @module apps/web/src/features/connections/components
 */
import { interpolate, renderRich, useFormat, useMessages } from '../../../shared/i18n';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import type { Connection, CoreCapability, OrderSyncStart } from '../api/connections.types';
import { CORE_CAPABILITY_VALUES } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';
import { useAdaptersQuery } from '../../adapters';
import {
  ORDER_SYNC_START_DEFAULT_MODES,
  ORDER_SYNC_START_DEFAULT_VALUE,
  orderSyncStartSchema,
  toOrderSyncStart,
  type OrderSyncStartValue,
} from '../lib/order-sync-start';
import { OrderSyncStartField } from './order-sync-start-field';
import {
  CAPABILITY_HELP,
  capabilityConflictMessage,
  getCapabilityConflict,
  hasMasterPublisherConflict,
} from '../lib/capability-metadata';
import { MCP_TOOL_CAPABILITIES, useMcpConnectionChangeHint } from '../../mcp-tokens';
import { AccessGate } from '../../../shared/ui/access-gate';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { useToast } from '../../../shared/ui/toast-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { CapabilityName } from './capability-name';
import { OwnShopPackingSection } from './own-shop-packing-section';

interface ConnectionCapabilitiesPanelProps {
  connection: Connection;
  /** Shows the roles without letting them be toggled (a connection managed from its own settings page). */
  readOnly?: boolean;
  /** OpenLinker routes orders: opens the own-shop packing question under "Order source" (#4452). */
  omsRoutingOn?: boolean;
}

const CORE_CAPABILITY_SET = new Set<string>(CORE_CAPABILITY_VALUES);

function isCoreCapability(value: string): value is CoreCapability {
  return CORE_CAPABILITY_SET.has(value);
}

/**
 * The two capabilities that make a connection a candidate to produce a sales
 * document (ADR-041). The routing note below is keyed on them and on nothing
 * else - it is a statement about how routing works, true of ANY connection
 * holding one of these, so it belongs in this shared panel rather than in a
 * provider plugin's own surface.
 */
const SALES_DOCUMENT_CAPABILITIES = ['Invoicing', 'Fiscalization'] as const;

/**
 * The stable test hook for one toggle: the capability name lowercased, so a
 * spec derives it from the wire value with no per-capability table to keep in
 * step (`Invoicing` -> `capability-toggle-invoicing`). Deliberately not
 * kebab-cased: a transform that has to guess word boundaries inside
 * `OrderProcessorManager` is a second rule nobody would be able to predict.
 */
export function capabilityToggleTestId(capability: string): string {
  return `capability-toggle-${capability.toLowerCase()}`;
}

/**
 * The stable test hook for one capability ROW — the mockup's own
 * `capability-invoicing` / `capability-fiscalization`
 * (`docs/plans/mockups/sales-document-eparagony-invoicing.html`), which is how
 * a spec asserts that ONE connection carries BOTH sales-document lanes
 * (ADR-073 decision 3, #3192) rather than only that a checkbox exists.
 *
 * Derived from the wire value by the same lowercase rule as the toggle above,
 * for the same reason: one transform, no per-capability table to keep in step.
 */
export function capabilityRowTestId(capability: string): string {
  return `capability-${capability.toLowerCase()}`;
}

/**
 * What this connection would become eligible to produce. Named from what the
 * adapter SUPPORTS rather than from a fixed word, because "issue invoices" is
 * plainly false on a connection that only registers receipts, and half true
 * on one that does both.
 */
function salesDocumentKind(
  supportsInvoicing: boolean,
  supportsFiscalization: boolean
): 'both' | 'invoices' | 'receipts' {
  if (supportsInvoicing && supportsFiscalization) return 'both';
  return supportsInvoicing ? 'invoices' : 'receipts';
}

export function ConnectionCapabilitiesPanel({
  connection,
  readOnly = false,
  omsRoutingOn = false,
}: ConnectionCapabilitiesPanelProps): ReactElement {
  const copy = useMessages('connections').connectionCapabilitiesPanel;
  const format = useFormat();
  const mcpConnectionChangeHint = useMcpConnectionChangeHint();
  const updateMutation = useUpdateConnectionMutation();
  const { showToast } = useToast();
  const [pending, setPending] = useState<CoreCapability | null>(null);
  const adapters = useAdaptersQuery();
  const [startPrompt, setStartPrompt] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [startValue, setStartValue] = useState<OrderSyncStartValue>(ORDER_SYNC_START_DEFAULT_VALUE);
  const adapter =
    adapters.data?.find((a) => a.adapterKey === connection.adapterKey) ??
    adapters.data?.find((a) => a.platformType === connection.platformType && a.isDefault);
  const supportedStartModes = adapter?.orderSyncStartModes ?? ORDER_SYNC_START_DEFAULT_MODES;
  const startParsed = orderSyncStartSchema.safeParse(startValue);
  const startError = startParsed.success ? undefined : startParsed.error.issues[0]?.message;

  // Today the panel only renders the well-known core capabilities (the
  // CoreCapabilityValues set, mirrored here as CORE_CAPABILITY_VALUES).
  // Plugin-registered capabilities beyond that set (#576) are valid on the
  // connection entity but not editable from this UI yet — the backend's request
  // DTO is strict on CoreCapabilityValues (see plan §3.1). When the
  // runtime-aware DTO validator follow-up lands, this narrow can be removed.
  //
  // Hazard: handleToggle below saves `enabledCapabilities` as exactly this
  // filtered `enabled` set, so toggling any checkbox here on a connection that
  // also has a non-core capability enabled (e.g. a plugin-registered
  // ShippingProviderManager) silently drops that capability from the saved
  // list. Tracked under the same #576 follow-up.
  const supported = connection.supportedCapabilities.filter(isCoreCapability);
  const enabled = new Set(connection.enabledCapabilities.filter(isCoreCapability));

  // Deliberately keyed on SUPPORTED, not ENABLED (#1949). MCP tool registration
  // reads `enabledCapabilities`, so gating the hint on that would make it vanish
  // the instant an operator toggles a capability off — exactly the moment it is
  // needed, since that toggle is what just staled the client's tool list.
  // `supportedCapabilities` is stable across the toggle and answers the question
  // the hint actually depends on: could this connection ever back an MCP tool?
  //
  // Iterated MCP-side-first on purpose: `supported.includes(capability)` type-checks
  // only while every MCP_TOOL_CAPABILITIES member is a CoreCapability, so the
  // hand-maintained mirror of the backend's McpToolCapabilityValues fails to COMPILE
  // if it ever drifts to a non-core capability. The reverse iteration would need a
  // `readonly string[]` cast and would silently accept the same drift.
  const backsMcpTools = MCP_TOOL_CAPABILITIES.some((capability) => supported.includes(capability));

  // Keyed on SUPPORTED, not ENABLED, for the same reason the MCP hint above
  // is: the note explains what enabling a role does and does NOT do, so it has
  // to be readable BEFORE the operator enables one. Gating it on `enabled`
  // would hide it at exactly the moment it answers the question being asked.
  const supportsInvoicing = supported.includes('Invoicing');
  const supportsFiscalization = supported.includes('Fiscalization');
  const supportsSalesDocument = SALES_DOCUMENT_CAPABILITIES.some((capability) =>
    supported.includes(capability)
  );

  async function handleToggle(
    capability: CoreCapability,
    checked: boolean,
    orderSyncStart?: OrderSyncStart
  ): Promise<void> {
    // Switching order reading on is where the operator says how far back to read, so the
    // choice comes before the write instead of silently defaulting to "only new orders".
    if (
      capability === 'OrderSource' &&
      checked &&
      !enabled.has('OrderSource') &&
      supportedStartModes.length > 0 &&
      orderSyncStart === undefined &&
      !startPrompt
    ) {
      setStartPrompt(true);
      return;
    }
    // Switching order reading off stops new orders arriving without any further sign, so it
    // is confirmed first (the confirm step runs the toggle again with the flag set).
    if (capability === 'OrderSource' && !checked && enabled.has('OrderSource') && !confirmOff) {
      setConfirmOff(true);
      return;
    }
    const next = new Set(enabled);
    if (checked) {
      next.add(capability);
    } else {
      next.delete(capability);
    }
    setPending(capability);
    try {
      await updateMutation.mutateAsync({
        connectionId: connection.id,
        input: {
          enabledCapabilities: Array.from(next),
          ...(orderSyncStart ? { orderSyncStart } : {}),
        },
      });
      setStartPrompt(false);
      setConfirmOff(false);
      setStartValue(ORDER_SYNC_START_DEFAULT_VALUE);
      showToast({
        tone: 'success',
        title: copy.updatedTitle,
        description: interpolate(checked ? copy.enabledToast : copy.disabledToast, { capability }),
      });
    } catch {
      // mutation.error renders via Alert below
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="panel panel--dense">
      <div className="panel__header">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h3 className="section-title">{copy.title}</h3>
        </div>
        <span className="panel__meta" data-testid="capability-count">
          {/* Counter reflects the well-known core caps only — both sides
           * were narrowed via `isCoreCapability` above. If a connection
           * ever stores plugin-registered capabilities, those are
           * excluded from both numerator and denominator until this
           * panel grows a separate plugin-cap surface. */}
          {interpolate(copy.count, {
            enabled: format.number(enabled.size),
            total: format.number(supported.length),
          })}
        </span>
      </div>

      {updateMutation.error ? (
        <Alert tone="error" title={copy.errorTitle}>
          {describeApiError(updateMutation.error, 'connections')}
        </Alert>
      ) : null}

      {/* The hint describes what happens when capabilities CHANGE, so it is
       * only actionable for a session that can change them. A read-only
       * session (a public-demo viewer holds `connections:read` alone) would
       * otherwise be told to reconnect an agent it cannot have, over a control
       * it cannot operate — hence a content gate, not a `ReadOnlyLock`. */}
      {backsMcpTools ? (
        <AccessGate require="connections:write">
          <Alert tone="info">{mcpConnectionChangeHint}</Alert>
        </AccessGate>
      ) : null}

      {supported.length > 0 ? (
        <div className="capability-list__pills" aria-label={copy.supported}>
          {supported.map((capability) => (
            <StatusBadge
              key={`pill-${capability}`}
              tone={enabled.has(capability) ? 'success' : 'neutral'}
              withDot
              compact
            >
              {capability}
            </StatusBadge>
          ))}
        </div>
      ) : null}

      {supported.length === 0 ? (
        <p className="muted-text">{copy.none}</p>
      ) : (
        <ul className="capability-list">
          {supported.map((capability) => {
            const id = `cap-${connection.id}-${capability}`;
            const isChecked = enabled.has(capability);
            // Mutual-exclusion guard: the backend rejects the conflicting
            // pair with a 400, so keep the invalid state unreachable here.
            const conflict = getCapabilityConflict(enabled, capability);
            const isBlocked = conflict !== null && !isChecked;
            // #4452 - an unticked catalogue role on a shop that brings in orders
            // is a choice, not a fault: its row says what that means.
            const catalogueElsewhere =
              capability === 'ProductMaster' && !isChecked && enabled.has('OrderSource');
            return (
              <li
                key={capability}
                className="capability-list__item"
                data-testid={capabilityRowTestId(capability)}
              >
                <label htmlFor={id} className="capability-list__label">
                  <input
                    id={id}
                    type="checkbox"
                    data-testid={capabilityToggleTestId(capability)}
                    checked={isChecked}
                    disabled={
                      readOnly || isBlocked || pending === capability || updateMutation.isPending
                    }
                    onChange={(e) => void handleToggle(capability, e.target.checked)}
                  />
                  <CapabilityName capability={capability} />
                </label>
                <p
                  className="capability-list__help muted-text"
                  data-testid={catalogueElsewhere ? 'capability-catalogue-elsewhere' : undefined}
                >
                  {isBlocked && conflict
                    ? capabilityConflictMessage(conflict)
                    : catalogueElsewhere
                      ? interpolate(copy.catalogueElsewhereHelp, { connection: connection.name })
                      : CAPABILITY_HELP[capability]}
                </p>
                {capability === 'OrderSource' && !readOnly ? (
                  <OwnShopPackingSection connection={connection} omsRoutingOn={omsRoutingOn} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {startPrompt ? (
        <div className="capability-list__order-start" data-testid="capability-order-start">
          <OrderSyncStartField
            value={startValue}
            onChange={setStartValue}
            supportedModes={supportedStartModes}
            windowImport={adapter?.orderWindowImport ?? false}
            error={
              startValue.mode === 'from' && (startValue.from ?? '') !== '' ? startError : undefined
            }
          />
          <div className="capability-list__order-start-actions">
            <Button
              tone="secondary"
              onClick={() => {
                setStartPrompt(false);
                setStartValue(ORDER_SYNC_START_DEFAULT_VALUE);
              }}
              disabled={updateMutation.isPending}
            >
              {copy.orderStart.cancel}
            </Button>
            <Button
              tone="primary"
              onClick={() =>
                void handleToggle(
                  'OrderSource',
                  true,
                  toOrderSyncStart(startValue) ?? { mode: 'now' }
                )
              }
              disabled={!startParsed.success || updateMutation.isPending}
            >
              {copy.orderStart.confirm}
            </Button>
          </div>
        </div>
      ) : null}

      {confirmOff ? (
        <div className="capability-list__order-start" data-testid="capability-order-off-confirm">
          <Alert tone="warning" title={copy.orderOff.title}>
            {copy.orderOff.body}
          </Alert>
          <div className="capability-list__order-start-actions">
            <Button
              tone="secondary"
              onClick={() => setConfirmOff(false)}
              disabled={updateMutation.isPending}
            >
              {copy.orderOff.cancel}
            </Button>
            <Button
              tone="primary"
              onClick={() => void handleToggle('OrderSource', false)}
              disabled={updateMutation.isPending}
            >
              {copy.orderOff.confirm}
            </Button>
          </div>
        </div>
      ) : null}

      {/* #3192 - the consequence an operator otherwise discovers by waiting:
       * a role makes the connection ELIGIBLE, it routes nothing to it. Not
       * gated on a permission, unlike the MCP hint above: that one instructs
       * the reader to go and reconnect an agent, whereas this states how the
       * system decides, which is as true for a viewer as for an admin. */}
      {supportsSalesDocument ? (
        <Alert tone="info" data-testid="capability-routing-note" title={copy.routingNote.title}>
          {renderRich(
            copy.routingNote.body[salesDocumentKind(supportsInvoicing, supportsFiscalization)],
            {
              em: (text) => <em>{text}</em>,
              link: (text) => <Link to="/settings/sales-documents">{text}</Link>,
            }
          )}
        </Alert>
      ) : null}

      {/* A connection saved before the master/publisher exclusion (#3985) can
       * still hold both. Saves are not refused for it, so say so once. */}
      {hasMasterPublisherConflict(Array.from(enabled)) ? (
        <Alert
          tone="warning"
          data-testid="capability-legacy-conflict"
          title={copy.legacyMasterPublisher.title}
        >
          {copy.legacyMasterPublisher.body}
        </Alert>
      ) : null}

      {enabled.size === 0 && supported.length > 0 ? (
        <Alert tone="warning" title={copy.noneEnabled.title}>
          {copy.noneEnabled.body}
        </Alert>
      ) : null}
    </div>
  );
}
