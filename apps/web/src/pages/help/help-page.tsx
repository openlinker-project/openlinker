/**
 * Help page (#4563)
 *
 * One place that lists every guide the app has. Each card opens the real guide
 * drawer in place (same copy, same drawer as on its page) and links to the page
 * it explains. The guides for the page the operator came from (`?from=`, else
 * the last page visited) come first.
 *
 * @module pages/help
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Input, PageLayout } from '@openlinker/ui';
import { interpolate, useMessages } from '../../shared/i18n';
import { GuideShortcutOff, PageGuide, useGuide, type GuideSection } from '../../shared/ui/guide-drawer';
import { useLastVisitedPath } from '../../shared/lib/last-visited-path';
import { GiftsGuide, type GiftsGuideVariant } from '../../features/gifts';
import { PromotionsGuide } from '../../features/promotions';
import { useGiftReportGuide } from '../../features/gift-report';
import { useGiftDocumentsGuide } from '../../features/gift-documents';
import { useSalesDocumentsGuide } from '../../features/sales-documents';
import { BundleGuide } from '../../features/bundles/components/bundle-guide';
import { StockMovementGuideDrawer } from '../../features/inventory/components/stock-movement-guide-drawer';
import { useSalesSpacesGuide } from '../../features/sales-spaces/hooks/use-sales-spaces-guide';
import { arrangeHelpEntries, type HelpEntryMeta } from './help-guides';

interface HelpEntry extends HelpEntryMeta {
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

function HelpCard({ entry, openLabel }: { entry: HelpEntry; openLabel: string }): ReactElement {
  const card = (
    <article className="help-card" data-testid={`help-card-${entry.id}`}>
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

export function HelpPage(): ReactElement {
  const app = useMessages('app');
  const copy = app.help;
  const pages = app.pages;
  const [params] = useSearchParams();
  const lastVisited = useLastVisitedPath();
  const from = params.get('from') ?? lastVisited;
  const [query, setQuery] = useState('');
  const [stockOpen, setStockOpen] = useState(false);

  const gifts = useMessages('gifts').guide.variants;
  const bundles = useMessages('bundles').guide;
  const promotions = useMessages('promotions').guide;
  const stock = useMessages('inventory').stockHistory;
  const report = useGiftReportGuide();
  const giftDocs = useGiftDocumentsGuide();
  const sales = useSalesDocumentsGuide();
  const spaces = useSalesSpacesGuide();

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
    { id: 'sales-spaces', area: 'connections', title: spaces.title, lede: spaces.lede, page: { label: pages.connections, to: '/connections' }, for: ['/connections'], wrap: pageGuide(spaces) },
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

  const { here, groups } = arrangeHelpEntries(entries, query, from);
  const nothing = here.length === 0 && groups.length === 0;

  return (
    <PageLayout title={pages.help}>
      <GuideShortcutOff>
        <div className="help-page">
          <div className="help-page__search">
            <Input
              type="search"
              aria-label={copy.searchLabel}
              placeholder={copy.searchPlaceholder}
              value={query}
              data-testid="help-search"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {here.length > 0 ? (
            <section className="help-page__group help-page__group--here" aria-labelledby="help-group-here" data-testid="help-group-here">
              <h2 id="help-group-here">{interpolate(copy.forPage, { page: here[0]?.page.label ?? '' })}</h2>
              <div className="help-page__grid">
                {here.map((e) => (
                  <HelpCard key={e.id} entry={e} openLabel={copy.open} />
                ))}
              </div>
            </section>
          ) : null}
          {groups.map((group) => (
            <section key={group.area} className="help-page__group" aria-labelledby={`help-group-${group.area}`}>
              <h2 id={`help-group-${group.area}`}>{copy.areas[group.area]}</h2>
              <div className="help-page__grid">
                {group.entries.map((e) => (
                  <HelpCard key={e.id} entry={e} openLabel={copy.open} />
                ))}
              </div>
            </section>
          ))}
          {nothing ? <p className="help-page__empty">{interpolate(copy.empty, { query })}</p> : null}
        </div>
      </GuideShortcutOff>
      <StockMovementGuideDrawer open={stockOpen} focusId={null} copy={stock} onOpenChange={setStockOpen} />
    </PageLayout>
  );
}
