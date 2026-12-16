/**
 * Help entries and card (#4563)
 *
 * The one list of guides the app has, and the card that shows one. The Help
 * page renders all of them; Start picks a few by id, so the two cannot drift.
 *
 * @module pages/help
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@openlinker/ui';
import { useMessages } from '../../shared/i18n';
import { PageGuide, useGuide, type GuideSection } from '../../shared/ui/guide-drawer';
import { GiftsGuide, type GiftsGuideVariant } from '../../features/gifts';
import { PromotionsGuide } from '../../features/promotions';
import { useGiftReportGuide } from '../../features/gift-report';
import { useGiftDocumentsGuide } from '../../features/gift-documents';
import { useSalesDocumentsGuide } from '../../features/sales-documents';
import { BundleGuide } from '../../features/bundles';
import { StockMovementGuideDrawer } from '../../features/inventory/components/stock-movement-guide-drawer';
import type { HelpEntryMeta } from './help-guides';

export interface HelpEntry extends HelpEntryMeta {
  title: string;
  lede: string;
  page: { label: string; to: string };
  /** Wraps the card in the guide's own provider; the card opens it with `useGuide()`. */
  wrap?: (card: ReactNode) => ReactElement;
  /** A guide that is not a `GuideProvider` opens itself. */
  open?: () => void;
}

interface PageGuideCopy {
  title: string;
  lede: string;
  sections: readonly GuideSection[];
  defaultOpen?: readonly string[];
}

function OpenButton({ label, onOpen }: { label: string; onOpen?: () => void }): ReactElement {
  const openGuide = useGuide();
  return (
    <Button tone="secondary" className="button--sm" onClick={() => (onOpen ? onOpen() : openGuide?.(null))}>
      {label}
    </Button>
  );
}

export function HelpCard({
  entry,
  openLabel,
  testIdPrefix = 'help-card',
}: {
  entry: HelpEntry;
  openLabel: string;
  testIdPrefix?: string;
}): ReactElement {
  const card = (
    <article className="help-card" data-testid={`${testIdPrefix}-${entry.id}`}>
      <div>
        <h3>{entry.title}</h3>
        <p>{entry.lede}</p>
      </div>
      <div className="help-card__foot">
        <OpenButton label={openLabel} {...(entry.open ? { onOpen: entry.open } : {})} />
        <Link className="help-card__page" to={entry.page.to}>
          {entry.page.label}
        </Link>
      </div>
    </article>
  );
  return entry.wrap ? entry.wrap(card) : card;
}

/**
 * Every guide, in the Help page's order. `stockGuide` is the drawer the stock
 * entry opens; render it once wherever that entry is shown.
 */
export function useHelpEntries(): { entries: HelpEntry[]; stockGuide: ReactElement } {
  const app = useMessages('app');
  const copy = app.help;
  const pages = app.pages;
  const [stockOpen, setStockOpen] = useState(false);

  const gifts = useMessages('gifts').guide.variants;
  const bundles = useMessages('bundles').guide;
  const promotions = useMessages('promotions').guide;
  const stock = useMessages('inventory').stockHistory;
  const report = useGiftReportGuide();
  const giftDocs = useGiftDocumentsGuide();
  const sales = useSalesDocumentsGuide();

  const giftWrap =
    (variant: GiftsGuideVariant) =>
    (card: ReactNode): ReactElement => <GiftsGuide variant={variant}>{card}</GiftsGuide>;
  const pageGuide =
    (g: PageGuideCopy) =>
    (card: ReactNode): ReactElement => (
      <PageGuide
        title={g.title}
        lede={g.lede}
        sections={g.sections}
        {...(g.defaultOpen ? { defaultOpen: g.defaultOpen } : {})}
      >
        {card}
      </PageGuide>
    );

  const raw: Omit<HelpEntry, 'searchText'>[] = [
    { id: 'gifts-list', area: 'orders', title: gifts.list.title, lede: gifts.list.intro, page: { label: pages.orders, to: '/orders' }, for: ['/orders'], wrap: giftWrap('list') },
    { id: 'gifts-detail', area: 'orders', title: gifts.detail.title, lede: gifts.detail.intro, page: { label: pages.orders, to: '/orders' }, for: ['/orders/'], wrap: giftWrap('detail') },
    { id: 'gifts-bench', area: 'orders', title: gifts.bench.title, lede: gifts.bench.intro, page: { label: pages.packBench, to: '/bench' }, for: ['/bench'], wrap: giftWrap('bench') },
    { id: 'gifts-returns', area: 'orders', title: gifts.returns.title, lede: gifts.returns.intro, page: { label: pages.returns, to: '/returns' }, for: ['/returns'], wrap: giftWrap('returns') },
    { id: 'bundles', area: 'products', title: bundles.title, lede: bundles.lede, page: { label: pages.bundles, to: '/products/bundles' }, for: ['/products/bundles'], wrap: (card) => <BundleGuide>{card}</BundleGuide> },
    { id: 'stock', area: 'stock', title: stock.guide.title, lede: stock.guide.description, page: { label: pages.stockMovements, to: '/inventory/movements' }, for: ['/inventory'], open: () => setStockOpen(true) },
    { id: 'gifts-stock', area: 'stock', title: gifts.stock.title, lede: gifts.stock.intro, page: { label: pages.stockMovements, to: '/inventory/movements' }, for: ['/inventory'], wrap: giftWrap('stock') },
    { id: 'promotions', area: 'sales', title: promotions.title, lede: promotions.lede, page: { label: pages.promotions, to: '/promotions' }, for: ['/promotions'], wrap: (card) => <PromotionsGuide>{card}</PromotionsGuide> },
    { id: 'sales-documents', area: 'sales', title: sales.title, lede: sales.lede, page: { label: pages.salesDocuments, to: '/settings/sales-documents' }, for: ['/settings/sales-documents'], wrap: pageGuide(sales) },
    { id: 'gift-documents', area: 'sales', title: giftDocs.title, lede: giftDocs.lede, page: { label: pages.connections, to: '/connections' }, for: ['/connections'], wrap: pageGuide(giftDocs) },
    { id: 'gift-report', area: 'analytics', title: report.title, lede: report.lede, page: { label: pages.giftCost, to: '/analytics/gifts' }, for: ['/analytics/gifts'], wrap: pageGuide(report) },
  ];
  const entries: HelpEntry[] = raw.map((e) => ({
    ...e,
    searchText: `${e.title} ${e.lede} ${copy.areas[e.area]} ${e.page.label}`,
  }));

  return {
    entries,
    stockGuide: <StockMovementGuideDrawer open={stockOpen} focusId={null} copy={stock} onOpenChange={setStockOpen} />,
  };
}
