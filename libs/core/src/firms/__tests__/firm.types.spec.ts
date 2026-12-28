import { InvalidSetupPlanError } from '../domain/exceptions/firm.exceptions';
import { firmNameKey, parseSetupPlan, SETUP_PLAN_MAX_ITEMS } from '../domain/types/firm.types';

const item = { id: 'a', platformType: 'allegro', roles: ['sales'] };
const plan = { guide: true, step: 'products', items: [item], marketplaceLabels: false };

describe('parseSetupPlan', () => {
  it('should keep a valid plan as it is', () => {
    expect(parseSetupPlan(plan)).toEqual(plan);
  });

  it.each([
    ['a login field on the plan', { ...plan, password: 'x' }],
    ['a login field on an item', { ...plan, items: [{ ...item, apiKey: 'x' }] }],
    ['an unknown step', { ...plan, step: 'payments' }],
    ['an item without a role', { ...plan, items: [{ ...item, roles: [] }] }],
    ['two items with one id', { ...plan, items: [item, item] }],
    ['free text as a platform', { ...plan, items: [{ ...item, platformType: 'My Shop' }] }],
    ['too many items', { ...plan, items: Array.from({ length: SETUP_PLAN_MAX_ITEMS + 1 }, (_, i) => ({ ...item, id: `i${i}` })) }],
    ['a list', []],
  ])('should refuse %s', (_name, value) => {
    expect(() => parseSetupPlan(value)).toThrow(InvalidSetupPlanError);
  });

  it('should not repeat a refused value in the message', () => {
    expect(() => parseSetupPlan({ ...plan, password: 'hunter2' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') })
    );
  });
});

it('should compare firm names without case and extra spaces', () => {
  expect(firmNameKey('  Sklep   ŁÓDŹ ')).toBe(firmNameKey('sklep łódź'));
});
