/**
 * #2703 / #2704 — the destination-routing reason vocabulary.
 *
 * The assertions that matter here are about the COUNTED SUBSET, because getting
 * it wrong is invisible until an operator sees a red badge on a healthy install.
 */
import {
  DestinationRoutingAttentionReasonValues,
  DestinationRoutingBlockReasonValues,
  buildDestinationRoutingDetail,
  deriveDestinationRoutingBlock,
  isDestinationRoutingBlockReason,
} from './destination-routing-block.types';

describe('destination-routing block vocabulary', () => {
  describe('the counted subset', () => {
    it('should exclude routed-to-no-destination when listing attention-worthy reasons', () => {
      // The #2100 `trigger-model-manual` rule: a working router deciding an
      // order goes nowhere is a DECISION, and counting it would put a permanent
      // red badge on an install that legitimately routes some orders nowhere.
      expect(DestinationRoutingAttentionReasonValues).not.toContain('routed-to-no-destination');
    });

    it('should exclude no-destination-configured, which is true of every order on a single-shop install (#3959)', () => {
      expect(DestinationRoutingAttentionReasonValues).not.toContain('no-destination-configured');
    });

    it('should count every reason that names an unreachable destination', () => {
      expect([...DestinationRoutingAttentionReasonValues].sort()).toEqual(
        [
          'routed-destinations-partially-unavailable',
          'routed-destinations-unavailable',
          'routed-to-source-only',
          'no-active-destination',
          'chosen-shop-unavailable',
          'chosen-shop-other-sales-space',
          'source-without-sales-space',
        ].sort()
      );
    });

    it('should be a strict subset of the full vocabulary', () => {
      // Derived by `.filter`, so this cannot drift — but assert it, because a
      // hand-written list is the obvious "simplification" a later reader makes.
      for (const reason of DestinationRoutingAttentionReasonValues) {
        expect(DestinationRoutingBlockReasonValues).toContain(reason);
      }
      expect(DestinationRoutingAttentionReasonValues.length).toBeLessThan(
        DestinationRoutingBlockReasonValues.length
      );
    });
  });

  describe('isDestinationRoutingBlockReason', () => {
    it.each(DestinationRoutingBlockReasonValues)('should recognise %s', (reason) => {
      expect(isDestinationRoutingBlockReason(reason)).toBe(true);
    });

    it('should reject a value written by a newer release when it is not recognised', () => {
      // The column is plain `text` with no CHECK, so a rolled-back deploy must
      // read as "nothing recognised" rather than widening the union at runtime.
      expect(isDestinationRoutingBlockReason('routed-somewhere-new')).toBe(false);
    });

    it.each([null, undefined, 42, {}, []])('should reject the non-string %p', (value) => {
      expect(isDestinationRoutingBlockReason(value)).toBe(false);
    });
  });

  describe('buildDestinationRoutingDetail', () => {
    it('should return null when no destination went unresolved', () => {
      expect(buildDestinationRoutingDetail([])).toBeNull();
    });

    it('should name the unresolved connection ids when there are few', () => {
      expect(buildDestinationRoutingDetail(['conn-a', 'conn-b'])).toBe(
        '2 unresolved destination(s): conn-a, conn-b'
      );
    });

    it('should bound the listed ids and still state the true total when there are many', () => {
      // The ids come from a routing decision OL does not author and the value is
      // rendered verbatim, so the string is bounded — but truncation must never
      // hide the scale, which is why the total is stated first.
      const ids = Array.from({ length: 25 }, (_, index) => `conn-${index}`);

      const detail = buildDestinationRoutingDetail(ids);

      expect(detail).toContain('25 unresolved destination(s)');
      expect(detail).toContain('and 15 more');
      expect(detail).toContain('conn-0');
      expect(detail).not.toContain('conn-24');
    });

    it('should carry no buyer data, only ids and counts', () => {
      const detail = buildDestinationRoutingDetail(['conn-a']);

      expect(detail).toBe('1 unresolved destination(s): conn-a');
    });
  });
});

describe('deriveDestinationRoutingBlock', () => {
  it('should return null when no routing filter was supplied', () => {
    // Every order on every install without a router: the unfiltered fan-out.
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: undefined,
        resolvedCount: 3,
        unresolvedRequestedIds: undefined,
      })
    ).toBeNull();
  });

  it('should return null for an unfiltered run when the caller did not count destinations', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: undefined,
        resolvedCount: 0,
        unresolvedRequestedIds: undefined,
      })
    ).toBeNull();
  });

  it('should report no-destination-configured when no other destination exists at all (#3959)', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: undefined,
        resolvedCount: 0,
        unresolvedRequestedIds: undefined,
        configuredDestinationCount: 0,
      })
    ).toEqual({ reason: 'no-destination-configured', detail: null });
  });

  it('should report no-active-destination when destinations exist but none resolved (#3959)', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: undefined,
        resolvedCount: 0,
        unresolvedRequestedIds: undefined,
        configuredDestinationCount: 2,
      })
    ).toEqual({ reason: 'no-active-destination', detail: null });
  });

  it('should ignore the configured count once a destination resolved', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: undefined,
        resolvedCount: 1,
        unresolvedRequestedIds: undefined,
        configuredDestinationCount: 3,
      })
    ).toBeNull();
  });

  it('should report routed-to-no-destination when the router selected nobody', () => {
    // `[]` is a decision, and must stay distinct from `undefined` above.
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: [],
        resolvedCount: 0,
        unresolvedRequestedIds: [],
      })
    ).toEqual({ reason: 'routed-to-no-destination', detail: null });
  });

  it('should report routed-to-source-only when nothing resolved and nothing is unreachable', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: ['source-conn'],
        resolvedCount: 0,
        unresolvedRequestedIds: [],
      })
    ).toEqual({ reason: 'routed-to-source-only', detail: null });
  });

  it('should report routed-destinations-unavailable with detail when nothing resolved', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: ['a', 'b'],
        resolvedCount: 0,
        unresolvedRequestedIds: ['a', 'b'],
      })
    ).toEqual({
      reason: 'routed-destinations-unavailable',
      detail: buildDestinationRoutingDetail(['a', 'b']),
    });
  });

  it('should report routed-destinations-partially-unavailable when only some resolved', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: ['a', 'b'],
        resolvedCount: 1,
        unresolvedRequestedIds: ['a'],
      })
    ).toEqual({
      reason: 'routed-destinations-partially-unavailable',
      detail: buildDestinationRoutingDetail(['a']),
    });
  });

  it('should return null when every requested destination resolved', () => {
    expect(
      deriveDestinationRoutingBlock({
        requestedDestinationIds: ['a', 'b'],
        resolvedCount: 2,
        unresolvedRequestedIds: [],
      })
    ).toBeNull();
  });
});
