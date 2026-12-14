/**
 * PromotionsFilterBar (#3935, shared toolbar #4565)
 *
 * The shared `ListToolbar`: search (focused by `/`) and Filters, whose panel
 * holds Channel and Benefit, then the applied filters as pills. Status is not
 * here: the tabs own it. The result count and the "checked top to bottom" hint
 * sit under the table (the list has no pagination). Every value lives in the
 * URL; this only renders and calls back.
 *
 * @module apps/web/src/features/promotions/components
 */
import { useEffect, useRef, type ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { ActiveFilterChips, ListToolbar } from '@openlinker/ui';
import type { ActiveFilterChip } from '@openlinker/ui';
import { ListFilters, ListSearch, RadioFilterSection } from '../../../shared/ui/list-filters-panel';

export type PromotionBenefitFilter = 'gift';

export interface PromotionsFilterBarProps {
  query: string;
  onQueryChange: (next: string) => void;
  channels: readonly { id: string; name: string; count: number }[];
  channelId: string | null;
  onChannelChange: (next: string | null) => void;
  benefit: PromotionBenefitFilter | null;
  benefitCount: number;
  onBenefitChange: (next: PromotionBenefitFilter | null) => void;
  onClearAll: () => void;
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

export function PromotionsFilterBar({
  query,
  onQueryChange,
  channels,
  channelId,
  onChannelChange,
  benefit,
  benefitCount,
  onBenefitChange,
  onClearAll,
}: PromotionsFilterBarProps): ReactElement {
  const copy = useMessages('promotions');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKeydown);
    return () => {
      document.removeEventListener('keydown', onKeydown);
    };
  }, []);

  const chips: ActiveFilterChip[] = [];
  const channelName = channels.find((c) => c.id === channelId)?.name;
  if (channelId !== null && channelName !== undefined) {
    chips.push({
      key: 'channel',
      label: copy.toolbar.channel,
      value: channelName,
      valueText: channelName,
      onRemove: () => {
        onChannelChange(null);
      },
    });
  }
  if (benefit !== null) {
    chips.push({
      key: 'benefit',
      label: copy.toolbar.benefit,
      value: copy.toolbar.benefitGift,
      valueText: copy.toolbar.benefitGift,
      onRemove: () => {
        onBenefitChange(null);
      },
    });
  }

  return (
    <div className="list-filters">
      <ListToolbar
        search={
          <ListSearch
            inputRef={searchRef}
            label={copy.toolbar.search}
            value={query}
            onChange={onQueryChange}
            shortcut="/"
            data-testid="promotions-search"
          />
        }
        filters={
          <ListFilters activeCount={chips.length} onClearAll={onClearAll}>
            <RadioFilterSection
              title={copy.toolbar.channel}
              anyLabel={copy.toolbar.anyChannel}
              value={channelId}
              options={channels.map((c) => ({ value: c.id, label: c.name, count: c.count }))}
              onChange={onChannelChange}
              defaultOpen
            />
            <RadioFilterSection<PromotionBenefitFilter>
              title={copy.toolbar.benefit}
              anyLabel={copy.toolbar.anyBenefit}
              value={benefit}
              options={[{ value: 'gift', label: copy.toolbar.benefitGift, count: benefitCount }]}
              onChange={onBenefitChange}
              defaultOpen
            />
          </ListFilters>
        }
      />
      <ActiveFilterChips chips={chips} onClearAll={onClearAll} onEmptyFocus={() => undefined} clearAllLabel={copy.toolbar.clear} />
    </div>
  );
}
