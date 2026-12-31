import { baselinkerCategoryDirectory, baselinkerCategoryPath } from '../baselinker-category.mapper';

const table = new Map(
  [
    { category_id: 1, name: 'Odzież', parent_id: 0 },
    { category_id: 2, name: 'Koszulki', parent_id: 1 },
    { category_id: 3, name: 'Sierota', parent_id: 99 },
    { category_id: 4, name: 'A', parent_id: 5 },
    { category_id: 5, name: 'B', parent_id: 4 },
  ].map((category) => [String(category.category_id), category]),
);

describe('Base categories', () => {
  it('should build the path from the root down', () => {
    expect(baselinkerCategoryPath(table, '2')).toEqual([
      { id: '1', name: 'Odzież', depth: 0 },
      { id: '2', name: 'Koszulki', parentId: '1', depth: 1 },
    ]);
  });

  it.each([
    ['an unknown category', '77'],
    ['a missing ancestor', '3'],
    ['a parent loop', '4'],
  ])('should refuse a path with %s instead of shortening it', (_case, id) => {
    expect(baselinkerCategoryPath(table, id)).toBeNull();
  });

  it('should list every category, a broken one without a depth', () => {
    const directory = baselinkerCategoryDirectory(table);

    expect(directory).toHaveLength(5);
    expect(directory.find((category) => category.id === '3')).toEqual({
      id: '3',
      name: 'Sierota',
      parentId: '99',
    });
  });
});
