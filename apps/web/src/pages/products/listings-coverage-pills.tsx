/**
 * Listings Coverage Pills
 *
 * Per-connection listings coverage for the products cockpit (#1720). Renders
 * one pill per ACTIVE publish-destination connection the product has at least
 * one offer on - strictly connection-driven: coverage rows for connections the
 * operator no longer has are ignored, and a connection with nothing listed
 * renders no pill (#4558). At most two pills show inline, the rest fold behind
 * "+N more". The `connections` prop is capability-agnostic
 * here (marketplace OfferCreator or shop ProductPublisher, #1838 follow-up
 * fix); the caller decides which connections qualify. Visual states:
 * - full:    listed >= variantCount and variantCount > 0 (success)
 * - partial: 0 < listed < variantCount (warning)
 * - none:    variantCount = 0 (muted)
 *
 * @module apps/web/src/pages/products
 */
import type { ReactElement } from 'react';
import type { Connection } from '../../features/connections';
import type { ProductListingsCoverage } from '../../features/products/api/products.types';
import { usePlatforms } from '../../shared/plugins';
import { findPlatformDisplayName } from '../../features/mappings';
import { useMessages, usePlural } from '../../shared/i18n';
import { CollapsibleList, OverflowChips, type OverflowItem } from '../../shared/ui/overflow-list';

export interface ListingsCoveragePillsProps {
  coverage: ProductListingsCoverage[] | undefined;
  variantCount: number;
  /** Active publish-destination connections - the pill set is derived from these. */
  connections: readonly Connection[];
  /** 'accordion' folds a long list into a collapsible section (product drawer); default is inline chips. */
  layout?: 'chips' | 'accordion';
}

type CoverageState = 'full' | 'partial' | 'none';

function coverageState(listed: number, variantCount: number): CoverageState {
  if (variantCount > 0 && listed >= variantCount) return 'full';
  if (listed > 0 && listed < variantCount) return 'partial';
  return 'none';
}

export function ListingsCoveragePills({
  coverage,
  variantCount,
  connections,
  layout = 'chips',
}: ListingsCoveragePillsProps): ReactElement | null {
  const platforms = usePlatforms();
  const copy = useMessages('products').listingsCoveragePills;
  const plural = usePlural();

  if (connections.length === 0) return null;

  const listedByConnection = new Map<string, number>();
  for (const row of coverage ?? []) {
    listedByConnection.set(row.connectionId, row.listedVariants);
  }

  // Only the channels the product is on: where it is missing is the Listings filter's job.
  const listedConnections = connections.filter((c) => (listedByConnection.get(c.id) ?? 0) > 0);
  const items: OverflowItem[] = listedConnections.map((connection) => {
    const listed = listedByConnection.get(connection.id) ?? 0;
    const state = coverageState(listed, variantCount);
    // Label by platform display name when it is the only connection of
    // that platform; fall back to the connection name to disambiguate
    // multiple shops/accounts on the same platform.
    const soleOfPlatform =
      connections.filter((c) => c.platformType === connection.platformType).length === 1;
    const label = soleOfPlatform
      ? findPlatformDisplayName(platforms, connection) ?? connection.name
      : connection.name;
    return {
      key: connection.id,
      searchText: `${label} ${connection.name} ${connection.platformType}`,
      node: (
        <span
          className={`coverage-pill coverage-pill--${state}`}
          data-channel={connection.platformType}
          title={plural(variantCount, copy.pillTitle, { label, listed })}
        >
          <span className="coverage-pill__label">{label}</span>
          <span className="coverage-pill__count tabular">
            {listed}/{variantCount}
          </span>
        </span>
      ),
    };
  });

  if (items.length === 0) return null;
  if (layout === 'accordion' && items.length > 3) {
    return (
      <CollapsibleList
        className="coverage-pills-accordion"
        title={copy.accordionTitle}
        items={items}
      />
    );
  }
  return <OverflowChips className="coverage-pills" items={items} limit={2} />;
}
