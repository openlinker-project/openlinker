/**
 * Price changes page (`/listings/price-changes`, #3152)
 *
 * @module pages/listings
 */
import type { ReactElement } from 'react';
import { PriceChangesQueue } from '../../features/price-changes';

export function PriceChangesPage(): ReactElement {
  return <PriceChangesQueue />;
}
