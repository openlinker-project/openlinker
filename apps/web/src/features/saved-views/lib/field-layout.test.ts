import { describe, expect, it } from 'vitest';
import {
  appendNewFields,
  defaultVisibleFieldIds,
  describeLayoutColumn,
  hideColumn,
  hideField,
  layoutFields,
  layoutFromDefinition,
  mergeUp,
  moveColumn,
  moveFieldToColumn,
  sanitizeLayout,
  showField,
  splitField,
  type FieldLayout,
} from './field-layout';
import { testRegistry } from './saved-views.fixtures';

const fields = layoutFields(testRegistry);
const byId = new Map(fields.map((field) => [field.id, field]));
const known = new Set(byId.keys());
const base: FieldLayout = [['customer'], ['total.amount', 'total.payment']];

describe('layoutFields', () => {
  it('should make one field per plain column and one per part', () => {
    expect(fields.map((field) => field.id)).toEqual([
      'customer',
      'total.amount',
      'total.payment',
      'total.created',
      'stock',
      'tags',
    ]);
  });
});

describe('layoutFromDefinition (the suggested layout)', () => {
  it('should read a view as one layout column per visible column, default parts included', () => {
    expect(layoutFromDefinition(testRegistry, { columns: ['customer', 'total'], parts: {} })).toEqual([
      ['customer'],
      ['total.amount', 'total.payment', 'total.created'],
    ]);
  });

  it('should follow a view that reorders parts and skip unknown columns', () => {
    expect(
      layoutFromDefinition(testRegistry, { columns: ['gone', 'total'], parts: { total: ['created', 'amount'] } }),
    ).toEqual([['total.created', 'total.amount']]);
  });
});

describe('moves', () => {
  it('should stack a field at the end of a column', () => {
    expect(moveFieldToColumn(base, 'customer', 1)).toEqual([['total.amount', 'total.payment', 'customer']]);
  });

  it('should stack a field before the hovered field', () => {
    expect(moveFieldToColumn(base, 'customer', 1, 'total.payment')).toEqual([['total.amount', 'customer', 'total.payment']]);
  });

  it('should show a hidden field when it is dropped on a column', () => {
    expect(moveFieldToColumn(base, 'stock', 0)).toEqual([['customer', 'stock'], ['total.amount', 'total.payment']]);
  });

  it('should split a field into its own column at the chosen gap', () => {
    expect(splitField(base, 'total.payment', 2)).toEqual([['customer'], ['total.amount'], ['total.payment']]);
    expect(splitField(base, 'total.payment', 0)).toEqual([['total.payment'], ['customer'], ['total.amount']]);
  });

  it('should merge a single field up under the previous column', () => {
    expect(mergeUp([['customer'], ['stock']], 'stock')).toEqual([['customer', 'stock']]);
    expect(mergeUp(base, 'customer')).toBe(base);
  });

  it('should move a whole column to a gap', () => {
    expect(moveColumn(base, 0, 2)).toEqual([['total.amount', 'total.payment'], ['customer']]);
    expect(moveColumn(base, 1, 0)).toEqual([['total.amount', 'total.payment'], ['customer']]);
  });

  it('should hide a field, dropping a column it leaves empty, and hide a column', () => {
    expect(hideField(base, 'total.payment')).toEqual([['customer'], ['total.amount']]);
    expect(hideField(base, 'customer')).toEqual([['total.amount', 'total.payment']]);
    expect(hideColumn(base, 1)).toEqual([['customer']]);
  });

  it('should show a hidden field as its own column at the end, once', () => {
    expect(showField(base, 'stock')).toEqual([...base, ['stock']]);
    expect(showField(base, 'customer')).toBe(base);
  });

  it('should never mutate the layout it is given', () => {
    const copy = JSON.parse(JSON.stringify(base)) as FieldLayout;
    moveFieldToColumn(base, 'customer', 1);
    splitField(base, 'total.payment', 0);
    moveColumn(base, 0, 2);
    expect(base).toEqual(copy);
  });
});

describe('new registry fields', () => {
  it('should list the default-visible fields, without default-hidden parts', () => {
    expect(defaultVisibleFieldIds(fields)).toEqual(['customer', 'total.amount', 'total.payment', 'total.created']);
  });

  it('should append fields unknown at save time as their own columns, and leave hidden ones hidden', () => {
    const knownAtSave = new Set(['customer', 'total.amount', 'total.payment']);
    expect(appendNewFields([['customer']], knownAtSave, defaultVisibleFieldIds(fields))).toEqual([
      ['customer'],
      ['total.created'],
    ]);
    expect(appendNewFields(base, known, defaultVisibleFieldIds(fields))).toBe(base);
  });
});

describe('sanitizeLayout', () => {
  it('should keep a valid layout and drop unknown and repeated ids', () => {
    expect(sanitizeLayout([['customer', 'retired'], ['total.amount', 'customer']], known)).toEqual([
      ['customer'],
      ['total.amount'],
    ]);
  });

  it('should reject anything that is not a layout', () => {
    expect(sanitizeLayout({ columns: [] }, known)).toBeNull();
    expect(sanitizeLayout(['customer'], known)).toBeNull();
    expect(sanitizeLayout('x', known)).toBeNull();
  });

  it('should fall back when every field it named is gone, but keep an empty layout', () => {
    expect(sanitizeLayout([['retired']], known)).toBeNull();
    expect(sanitizeLayout([], known)).toEqual([]);
  });
});

describe('describeLayoutColumn (header labels)', () => {
  it('should keep a whole registry column as it is', () => {
    expect(describeLayoutColumn(base, 1, byId)).toMatchObject({
      kind: 'whole',
      column: { id: 'total' },
      partIds: ['amount', 'payment'],
    });
  });

  it('should label a mixed column with its fields own labels', () => {
    const shape = describeLayoutColumn([['customer', 'total.amount', 'total.created']], 0, byId);
    expect(shape).toMatchObject({
      kind: 'free',
      labels: [
        { id: 'customer', label: 'Customer' },
        { id: 'total.amount', label: 'Total', sort: 'total' },
      ],
      fallbackLabel: 'Customer · Total · Created',
    });
  });

  it('should treat a split home column as free on both sides', () => {
    const split: FieldLayout = [['total.amount'], ['total.payment']];
    expect(describeLayoutColumn(split, 0, byId)?.kind).toBe('free');
    expect(describeLayoutColumn(split, 1, byId)?.kind).toBe('free');
  });
});
