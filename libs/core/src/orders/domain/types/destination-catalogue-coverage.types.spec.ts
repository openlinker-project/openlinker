/**
 * #4455 - the destination-catalogue coverage rule.
 *
 * Pins the "widest reading" contract: a destination knows a line when it holds
 * a coverage mapping for EITHER the line's product or its variant, and an order
 * is outside its catalogue only when it knows none of the lines.
 */
import {
  countLinesUnknownToDestination,
  isOrderOutsideDestinationCatalogue,
  type KnownConnectionsById,
} from './destination-catalogue-coverage.types';

const DEST = 'conn-dest';
const OTHER = 'conn-other';

const known = (entries: Record<string, string[]>): KnownConnectionsById =>
  new Map(Object.entries(entries).map(([id, connections]) => [id, new Set(connections)]));

describe('destination catalogue coverage', () => {
  it('should never skip an empty order', () => {
    expect(isOrderOutsideDestinationCatalogue([], known({}), DEST)).toBe(false);
  });

  it('should treat a line as known when only its product is mapped on the destination', () => {
    const lines = [{ productId: 'p1', variantId: 'v1' }];

    expect(isOrderOutsideDestinationCatalogue(lines, known({ p1: [DEST] }), DEST)).toBe(false);
    expect(countLinesUnknownToDestination(lines, known({ p1: [DEST] }), DEST)).toBe(0);
  });

  it('should treat a line as known when only its variant is mapped on the destination', () => {
    const lines = [{ productId: 'p1', variantId: 'v1' }];

    expect(isOrderOutsideDestinationCatalogue(lines, known({ v1: [DEST] }), DEST)).toBe(false);
  });

  it('should skip when the mappings exist only on another connection', () => {
    const lines = [{ productId: 'p1', variantId: 'v1' }];

    expect(
      isOrderOutsideDestinationCatalogue(lines, known({ p1: [OTHER], v1: [OTHER] }), DEST)
    ).toBe(true);
  });

  it('should skip an order whose only line is catalogue-less', () => {
    // A catalogue-less line (#4280) has no product, so no mapping is ever read for it.
    const lines = [{ productId: 'unmatched:x' }];

    expect(isOrderOutsideDestinationCatalogue(lines, known({}), DEST)).toBe(true);
  });

  it('should not skip a mixed order where one line is known and one is catalogue-less', () => {
    const lines = [{ productId: 'p1' }, { productId: 'unmatched:x' }];

    expect(isOrderOutsideDestinationCatalogue(lines, known({ p1: [DEST] }), DEST)).toBe(false);
    expect(countLinesUnknownToDestination(lines, known({ p1: [DEST] }), DEST)).toBe(1);
  });
});
