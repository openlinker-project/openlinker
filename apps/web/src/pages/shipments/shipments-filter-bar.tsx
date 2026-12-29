/**
 * ShipmentsFilterBar (#4044, shared toolbar #4565)
 *
 * The shipments list's toolbar in the shared `ListToolbar` order: Filters
 * (`F`), Columns & sort, Views. The applied-filter pills sit under it and the
 * Filters side panel (bottom sheet on phones) holds every filter: Processor,
 * Method, Connection, Tracking and Created. Status is not here: the views own
 * it, so it is neither a pill nor cleared by Clear all. No result count in the
 * toolbar: the pagination under the table states it.
 *
 * Method stays visible when a Processor is set. A processor already picks the
 * method, so the section says so instead of disappearing (it used to vanish).
 *
 * Every value lives in the URL; this component only renders and calls back.
 *
 * @module apps/web/src/pages/shipments
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { interpolate, useMessages, usePlural } from '../../shared/i18n';
import { ActiveFilterChips, Button, FilterCheck, FilterChecks, FilterRange, FilterSection, FilterToggleButton, Input, ListToolbar, SidePanel } from '@openlinker/ui';
import type { ActiveFilterChip } from '@openlinker/ui';
import { RadioFilterSection } from '../../shared/ui/list-filters-panel';
import {
  SHIPPING_METHOD_LABEL,
  SHIPPING_METHOD_VALUES,
  type ShippingMethod,
} from '../../features/shipments/api/shipments.types';
import {
  PROCESSOR_FILTER_VALUES,
  PROCESSOR_KIND_LABEL,
  type ProcessorFilter,
} from '../../features/shipments/lib/processor';

export interface ShipmentsFilterBarProps {
  processor: ProcessorFilter | undefined;
  processorCounts: Readonly<Record<ProcessorFilter, number | undefined>>;
  onProcessorChange: (value: ProcessorFilter | null) => void;

  shippingMethod: ShippingMethod | undefined;
  methodCounts: Readonly<Record<ShippingMethod, number | undefined>>;
  onMethodChange: (value: ShippingMethod | null) => void;

  connections: readonly { id: string; name: string }[];
  connectionCounts: (id: string) => number | undefined;
  connectionId: string | undefined;
  onConnectionChange: (value: string | null) => void;

  hasTracking: boolean | undefined;
  onTrackingChange: (value: boolean | undefined) => void;
  waybillRelayStuck: boolean;
  onRelayChange: (on: boolean) => void;
  createdFrom: string | undefined;
  createdTo: string | undefined;
  onCreatedChange: (key: 'createdFrom' | 'createdTo', value: string) => void;

  /** `null` while unknown; only the panel's "Show N" button reads it. */
  resultCount: number | null;
  /** Clears every filter except status (the views strip owns it). */
  onClearAll: () => void;
  /** The saved-views "Columns & sort" trigger (#4241). */
  columns?: ReactNode;
  /** The saved-views Views menu. */
  views?: ReactNode;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function ShipmentsFilterBar(props: ShipmentsFilterBarProps): ReactElement {
  const {
    processor,
    processorCounts,
    onProcessorChange,
    shippingMethod,
    methodCounts,
    onMethodChange,
    connections,
    connectionCounts,
    connectionId,
    onConnectionChange,
    hasTracking,
    onTrackingChange,
    waybillRelayStuck,
    onRelayChange,
    createdFrom,
    createdTo,
    onCreatedChange,
    resultCount,
    onClearAll,
    columns,
    views,
  } = props;
  const page = useMessages('shipments').shipmentsPage;
  const COPY = page.listFilters;
  const plural = usePlural();
  const filtersRef = useRef<HTMLButtonElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    function onKeydown(e: KeyboardEvent): void {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setSheetOpen((open) => !open);
      }
    }
    document.addEventListener('keydown', onKeydown);
    return () => {
      document.removeEventListener('keydown', onKeydown);
    };
  }, []);

  const connectionName = (id: string): string => connections.find((c) => c.id === id)?.name ?? id;
  const trackingLabel = (value: boolean): string =>
    value ? page.filters.withTracking : page.filters.withoutTracking;
  const createdText = [
    createdFrom ? interpolate(COPY.pills.createdFrom, { date: createdFrom }) : '',
    createdTo ? interpolate(COPY.pills.createdTo, { date: createdTo }) : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Pills, in the order the controls sit. Status is the tabs' job.
  const chips: ActiveFilterChip[] = [];
  const pill = (key: string, label: string, text: string, onRemove: () => void): void => {
    chips.push({ key, label, value: text, valueText: text, onRemove });
  };
  if (processor) pill('processor', COPY.pills.processor, PROCESSOR_KIND_LABEL[processor], () => { onProcessorChange(null); });
  if (shippingMethod) pill('method', COPY.pills.method, SHIPPING_METHOD_LABEL[shippingMethod], () => { onMethodChange(null); });
  if (connectionId) pill('connection', COPY.pills.connection, connectionName(connectionId), () => { onConnectionChange(null); });
  if (hasTracking !== undefined) pill('tracking', COPY.pills.tracking, trackingLabel(hasTracking), () => { onTrackingChange(undefined); });
  if (waybillRelayStuck) pill('relay', COPY.pills.relay, COPY.pills.relayValue, () => { onRelayChange(false); });
  if (createdText) {
    pill('created', COPY.pills.created, createdText, () => {
      onCreatedChange('createdFrom', '');
      onCreatedChange('createdTo', '');
    });
  }

  // Every filter lives in the panel now, so the button counts all of them.
  const filtersCount = chips.length;
  const trackingSummary = [hasTracking === undefined ? '' : trackingLabel(hasTracking), waybillRelayStuck ? COPY.pills.relayValue : '']
    .filter(Boolean)
    .join(', ');

  return (
    <div className="list-filters">
      <ListToolbar
        filters={
          <FilterToggleButton
            ref={filtersRef}
            expanded={sheetOpen}
            count={filtersCount}
            label={COPY.filters}
            shortcut="F"
            title={COPY.filtersTitle}
            aria-haspopup="dialog"
            data-testid="shipments-filter-toggle"
            onClick={() => {
              setSheetOpen(true);
            }}
          />
        }
        columns={columns}
        views={views}
      />

      <ActiveFilterChips
        chips={chips}
        onClearAll={onClearAll}
        onEmptyFocus={() => filtersRef.current?.focus()}
        clearAllLabel={COPY.clearAll}
      />

      <SidePanel
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title={COPY.allFiltersTitle}
        description={COPY.panelHint}
        width={420}
        className="filters-panel"
        closeIcon
        closeLabel={COPY.closeFilters}
        footer={
          <>
            <Button tone="secondary" onClick={onClearAll}>
              {COPY.clearAll}
            </Button>
            <Button
              tone="primary"
              onClick={() => {
                setSheetOpen(false);
              }}
            >
              {resultCount === null ? COPY.showShipmentsUnknown : plural(resultCount, COPY.showShipments)}
            </Button>
          </>
        }
      >
        <div className="filter-sections">
          <RadioFilterSection<ProcessorFilter>
            title={COPY.processor}
            anyLabel={page.filters.allProcessors}
            value={processor ?? null}
            options={PROCESSOR_FILTER_VALUES.map((value) => ({
              value,
              label: PROCESSOR_KIND_LABEL[value],
              count: processorCounts[value],
            }))}
            onChange={onProcessorChange}
            defaultOpen
          />
          <RadioFilterSection<ShippingMethod>
            title={COPY.method}
            anyLabel={page.filters.allMethods}
            value={shippingMethod ?? null}
            options={SHIPPING_METHOD_VALUES.map((value) => ({
              value,
              label: SHIPPING_METHOD_LABEL[value],
              count: methodCounts[value],
            }))}
            onChange={onMethodChange}
            disabledNote={processor ? COPY.methodLocked : undefined}
          />
          <RadioFilterSection
            title={COPY.connection}
            anyLabel={page.filters.allConnections}
            value={connectionId ?? null}
            options={connections.map((c) => ({ value: c.id, label: c.name, count: connectionCounts(c.id) }))}
            onChange={onConnectionChange}
          />
          <FilterSection
            title={COPY.groups.tracking}
            summary={trackingSummary || COPY.sectionAny}
            active={trackingSummary !== ''}
            defaultOpen={trackingSummary !== ''}
          >
            <FilterChecks role="radiogroup" aria-label={COPY.groups.tracking}>
              <FilterCheck
                type="radio"
                name="shipments-tracking"
                label={page.filters.anyTracking}
                checked={hasTracking === undefined}
                onChange={() => { onTrackingChange(undefined); }}
              />
              <FilterCheck
                type="radio"
                name="shipments-tracking"
                label={page.filters.withTracking}
                checked={hasTracking === true}
                onChange={() => { onTrackingChange(true); }}
              />
              <FilterCheck
                type="radio"
                name="shipments-tracking"
                label={page.filters.withoutTracking}
                checked={hasTracking === false}
                onChange={() => { onTrackingChange(false); }}
              />
            </FilterChecks>
            <FilterChecks>
              <FilterCheck
                label={page.filters.relayStuck}
                checked={waybillRelayStuck}
                tone="error"
                onChange={() => { onRelayChange(!waybillRelayStuck); }}
              />
            </FilterChecks>
          </FilterSection>
          <FilterSection
            title={COPY.groups.created}
            summary={createdText || COPY.sectionAny}
            active={createdText !== ''}
            defaultOpen={createdText !== ''}
          >
            <FilterRange
              rows={[
                {
                  label: COPY.from,
                  control: (
                    <Input
                      type="date"
                      aria-label={page.filters.createdFrom}
                      value={createdFrom ?? ''}
                      onChange={(e) => { onCreatedChange('createdFrom', e.target.value); }}
                    />
                  ),
                },
                {
                  label: COPY.to,
                  control: (
                    <Input
                      type="date"
                      aria-label={page.filters.createdTo}
                      value={createdTo ?? ''}
                      onChange={(e) => { onCreatedChange('createdTo', e.target.value); }}
                    />
                  ),
                },
              ]}
            />
          </FilterSection>
        </div>
      </SidePanel>
    </div>
  );
}
