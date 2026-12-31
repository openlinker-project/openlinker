/**
 * The global exception-filter roster (review of PR #2675)
 *
 * One producer, two consumers: `main.ts` (production) and the integration
 * harness's `configureApp`. Before this the roster was written out twice, and
 * the second copy is the one that decides what every int-spec's status-code
 * assertion is actually testing — so a filter added to `main.ts` and forgotten
 * in the harness leaves the whole suite exercising a DIFFERENT error pipeline
 * from the one that ships, with every assertion still green because a 500 is
 * only ever asserted where it is expected.
 *
 * That is a check that stops checking without going red, which is exactly the
 * class this roster is now shaped to make impossible: there is nowhere left for
 * the two to disagree.
 *
 * The domain filters catch disjoint exception types, so their order among
 * themselves is irrelevant. The catch-all `ApiErrorCodeFilter` (#3860) is the
 * exception: Nest reverses this list and runs the FIRST filter whose `@Catch`
 * matches, and its empty `@Catch()` matches everything, so it must stay first
 * here (= checked last) or it would answer for every domain error.
 *
 * @module apps/api/src/common/filters
 */
import type { ExceptionFilter } from '@nestjs/common';
import { ApiErrorCodeFilter } from './api-error-code.filter';
import { AutomationExceptionFilter } from './automation-exception.filter';
import { AvailabilityUnknownFilter } from './availability-unknown.filter';
import { CapabilityNotSupportedFilter } from './capability-not-supported.filter';
import { ConnectionExceptionFilter } from './connection-exception.filter';
import { SalesSpacesExceptionFilter } from './sales-spaces-exception.filter';
import { InventoryCorrectionExceptionFilter } from './inventory-correction-exception.filter';
import { InventoryLocationExceptionFilter } from './inventory-location-exception.filter';
import { PromotionExceptionFilter } from './promotion-exception.filter';
import { ReleaseCenterExceptionFilter } from './release-center-exception.filter';
import { RateLimitBusyFilter } from './rate-limit-busy.filter';
import { ReturnsExceptionFilter } from './returns-exception.filter';
import { TaxonomySourceUnavailableFilter } from './taxonomy-source-unavailable.filter';

/**
 * Fresh instances per call: an app under test and the production app must not
 * share filter objects, and nothing here holds state worth reusing.
 */
export function buildGlobalExceptionFilters(): ExceptionFilter[] {
  return [
    // Must stay first - see the module docblock.
    new ApiErrorCodeFilter(),
    new CapabilityNotSupportedFilter(),
    new ConnectionExceptionFilter(),
    new TaxonomySourceUnavailableFilter(),
    new InventoryLocationExceptionFilter(),
    new InventoryCorrectionExceptionFilter(),
    new AvailabilityUnknownFilter(),
    new RateLimitBusyFilter(),
    new ReturnsExceptionFilter(),
    new AutomationExceptionFilter(),
    new PromotionExceptionFilter(),
    new ReleaseCenterExceptionFilter(),
    new SalesSpacesExceptionFilter(),
  ];
}
