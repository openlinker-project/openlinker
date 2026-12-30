/**
 * useSalesSpacesGuide
 *
 * The content of "How spaces and connections work", for the connections page and
 * the Help page.
 *
 * @module features/sales-spaces/hooks
 */
import { useMemo } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { GuideItem, GuideSection } from '../../../shared/ui/guide-drawer';

interface SalesSpacesGuide {
  title: string;
  lede: string;
  sections: readonly GuideSection[];
  defaultOpen: readonly string[];
}

const DEFAULT_OPEN = ['basics'];

export function useSalesSpacesGuide(): SalesSpacesGuide {
  const { help } = useMessages('sales-spaces');
  return useMemo(() => {
    const { basics, way, shop, map, packing, changes } = help;
    const section = (
      id: string,
      number: string,
      { title, sum }: { title: string; sum: string },
      items: readonly Omit<GuideItem, 'id'>[]
    ): GuideSection => ({
      id,
      number,
      title,
      summary: sum,
      items: items.map((item, i) => ({ ...item, id: `${id}-${i + 1}` })),
    });
    return {
      title: help.title,
      lede: help.lede,
      defaultOpen: DEFAULT_OPEN,
      sections: [
        section('basics', '01', basics, [
          basics.connection,
          basics.space,
          basics.second,
          basics.shared,
          basics.stray,
        ]),
        section('way', '02', way, [way.orders, way.products, way.parcel, way.invoice]),
        section('shop', '03', shop, [shop.one, shop.only, shop.none, shop.down]),
        section('map', '04', map, [map.solid, map.broken, map.faint, map.click]),
        section('packing', '05', packing, [packing.see, packing.who, packing.taken]),
        section('changes', '06', changes, [changes.off, changes.archive, changes.detach]),
      ],
    };
  }, [help]);
}
