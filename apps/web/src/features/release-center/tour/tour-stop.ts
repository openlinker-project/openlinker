/**
 * Where a tour entry points
 *
 * A setup step resolves from the step catalog (route params may need the
 * connection); a showcase stop resolves from its own stop list. One function so
 * the provider (which navigates) and the card (which highlights) cannot disagree.
 *
 * @module features/release-center/tour
 */
import { generatePath } from 'react-router-dom';
import { RELEASE_SHOWCASES } from '../catalog/release-showcases';
import { RELEASE_STEPS } from '../catalog/release-steps';
import type { TourStepInput } from './tour-context';

export interface TourStop {
  path: string;
  target: string;
  /**
   * The query the page needs to show the target, e.g. `?tab=actions`; `''` clears the query.
   * Undefined leaves the one it has.
   */
  search?: string;
  /** The page a link in the step leads to, and what to highlight there. */
  follow?: { path: string; targets: readonly string[]; prefix?: boolean };
}

export function resolveTourStop(step: TourStepInput): TourStop | null {
  if (step.showcase) {
    const showcase = RELEASE_SHOWCASES.find((candidate) => candidate.id === step.stepId);
    const stop = showcase?.stops[step.showcase.stopIndex];
    return stop
      ? {
          path: generatePath(`/${stop.routePattern}`),
          target: stop.target,
          search: stop.search,
          follow: stop.follow ? { path: `/${stop.follow.pathPrefix}`, targets: [stop.follow.target], prefix: true } : undefined,
        }
      : null;
  }
  const entry = RELEASE_STEPS.find((candidate) => candidate.id === step.stepId);
  if (!entry) return null;
  const params = entry.routeParams({
    connection: step.connectionId
      ? { id: step.connectionId, platformType: '', capabilities: [], config: {} }
      : null,
    unassignedCarrierMethods: null,
    omsRouting: 'unknown',
  });
  return {
    path: generatePath(`/${entry.routePattern}`, params),
    search: entry.search,
    target: entry.target,
    follow: entry.follow ? { path: generatePath(`/${entry.follow.routePattern}`), targets: entry.follow.targets } : undefined,
  };
}

/**
 * Whether the query shown has what the stop asks for. Other keys may stay (`?tab=actions&from=bell`
 * shows `?tab=actions`); `''` asks for no query at all; undefined asks for nothing.
 */
export function showsTourStopQuery(search: string | undefined, shownSearch: string): boolean {
  if (search === undefined) return true;
  if (search === '') return shownSearch === '';
  const shown = new URLSearchParams(shownSearch);
  return [...new URLSearchParams(search)].every(([key, value]) => shown.get(key) === value);
}

/** Whether the browser shows the page of this stop, with the query it asks for. */
export function isAtTourStop(
  stop: Pick<TourStop, 'path' | 'search'>,
  location: { pathname: string; search: string }
): boolean {
  return stop.path === location.pathname && showsTourStopQuery(stop.search, location.search);
}

/** Whether a person without the right to change settings can open this step's page (the view tour skips the rest). */
export function stepViewable(stepId: string): boolean {
  return RELEASE_STEPS.find((candidate) => candidate.id === stepId)?.viewable !== false;
}

/** The steps a person can walk: without the right to change settings, a setup step whose page is closed to them is left out (showcase stops are always view pages). */
export function walkableSteps<T extends { stepId: string; showcase?: unknown }>(steps: readonly T[], canConfig: boolean): T[] {
  return canConfig ? [...steps] : steps.filter((step) => step.showcase || stepViewable(step.stepId));
}

/** `major.minor` of the release that ships this entry, or null for an unknown id. */
export function tourItemMinor(step: TourStepInput): string | null {
  const introducedIn = step.showcase
    ? RELEASE_SHOWCASES.find((candidate) => candidate.id === step.stepId)?.introducedIn
    : RELEASE_STEPS.find((candidate) => candidate.id === step.stepId)?.introducedIn;
  const match = introducedIn ? /^(\d+)\.(\d+)\./.exec(introducedIn) : null;
  return match ? `${match[1]}.${match[2]}` : null;
}

/** Identity of the item a tour entry belongs to: all stops of one showcase share it. */
export function tourItemKey(step: TourStepInput): string {
  return `${step.stepId}:${step.connectionId ?? ''}`;
}
