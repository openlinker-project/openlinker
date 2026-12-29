/**
 * promotions.list-config tests (#4565): the built-in views keep the `tab`
 * param the old status tabs wrote, and the filters accept only the values
 * `ListPromotionsQueryDto` accepts.
 */
import { describe, expect, it } from 'vitest';
import type { Promotion } from '../api/promotions.types';
import { PromotionTabValues } from './promotion-view';
import {
  ALL_PROMOTIONS_VIEW_ID,
  createPromotionsListRegistry,
  promotionsSystemViews,
  type PromotionsListConfigInput,
} from './promotions.list-config';

const viewNames: PromotionsListConfigInput['viewNames'] = {
  all: 'All',
  active: 'Active',
  paused: 'Paused',
  scheduled: 'Scheduled',
  draft: 'Draft',
  ended: 'Ended',
};

const cell = (_row: Promotion): string => '';

const registry = createPromotionsListRegistry({
  labels: { promotion: 'Promotion', promotionFields: 'Fields', benefit: 'Benefit', channels: 'Channels', state: 'State', usage: 'Usage' },
  viewNames,
  headers: { usage: 'Usage' },
  cells: { promotion: cell, benefit: cell, channels: cell, state: cell, usage: cell },
});

function parserFor(key: string): (raw: string) => boolean {
  const filter = registry.filters.find((candidate) => candidate.key === key);
  if (!filter?.parse) throw new Error(`no parser for ${key}`);
  return filter.parse;
}

describe('promotions saved-views config', () => {
  it('should declare All plus one built-in view per status, each writing tab=<status>', () => {
    const views = promotionsSystemViews(viewNames);
    expect(views[0]).toMatchObject({ id: ALL_PROMOTIONS_VIEW_ID, query: '' });
    expect(views.slice(1).map((view) => view.id)).toEqual([...PromotionTabValues]);
    for (const tab of PromotionTabValues) {
      expect(views.find((view) => view.id === tab)?.query).toBe(`tab=${tab}`);
    }
  });

  it('should accept every status in the tab filter and reject an unknown one', () => {
    const parse = parserFor('tab');
    for (const tab of PromotionTabValues) expect(parse(tab)).toBe(true);
    expect(parse('archived')).toBe(false);
    expect(parse('')).toBe(false);
  });

  it('should reject an unknown attention value', () => {
    const parse = parserFor('attention');
    expect(parse('stock')).toBe(true);
    expect(parse('limit')).toBe(true);
    expect(parse('budget')).toBe(false);
  });

  it('should reject an unknown benefit value', () => {
    const parse = parserFor('benefit');
    expect(parse('gift')).toBe(true);
    expect(parse('discount')).toBe(false);
  });
});
