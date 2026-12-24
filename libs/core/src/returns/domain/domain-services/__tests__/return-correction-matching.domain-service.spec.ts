/**
 * Return Correction Matching — table-driven spec (#2374)
 *
 * The issue calls this matrix "unusually heavy" for a reason: a correction wrong
 * by a price delta on a transmitted document is not retractable, so every arm of
 * the classification is pinned rather than sampled.
 *
 * @module libs/core/src/returns/domain/domain-services/__tests__
 */
import {
  classifyReturnCorrectionDelivery,
  classifyReturnCorrectionLines,
  describeCorrectionDeliveryStatus,
  describeCorrectionNoMatchReason,
  normalizeCorrectionLineName,
} from '../return-correction-matching.domain-service';
import type {
  CorrectionReturnLineInput,
  CorrectionSnapshotLine,
} from '../return-correction-matching.domain-service';
import {
  ReturnCorrectionDeliveryStatusValues,
  ReturnCorrectionNoMatchReasonValues,
} from '../../types/return-correction-proposal.types';

function line(overrides: Partial<CorrectionReturnLineInput> = {}): CorrectionReturnLineInput {
  return {
    returnLineId: 'line-1',
    lineIndex: 0,
    name: 'Widget',
    sku: 'W-1',
    quantityDisposed: 1,
    hasUnconfirmedDisposition: false,
    resolvedOrderLineId: null,
    ...overrides,
  };
}

function snapshotLine(overrides: Partial<CorrectionSnapshotLine> = {}): CorrectionSnapshotLine {
  return { name: 'Widget', quantity: 3, unitPriceGross: 123.45, taxRate: '23', ...overrides };
}

describe('classifyReturnCorrectionLines (#2374)', () => {
  describe('matched', () => {
    it('should select the only candidate and emit a quantity-only delta when exactly one line matches by name', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 2 })],
        [snapshotLine({ name: 'Other' }), snapshotLine({ quantity: 5 })]
      );

      expect(result.status).toBe('matched');
      expect(result.selectedOriginalLineNumber).toBe(2);
      expect(result.newQuantity).toBe(3);
      expect(result.candidates).toHaveLength(1);
      expect(result.noMatchReason).toBeNull();
    });

    it('should emit a 1-based originalLineNumber so it feeds CorrectionLine directly', () => {
      const [result] = classifyReturnCorrectionLines([line()], [snapshotLine()]);

      expect(result.selectedOriginalLineNumber).toBe(1);
    });

    it('should allow a full return of the line, producing a zero post-correction quantity', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 3 })],
        [snapshotLine({ quantity: 3 })]
      );

      expect(result.status).toBe('matched');
      expect(result.newQuantity).toBe(0);
    });

    it.each([
      ['leading and trailing whitespace', '  Widget  '],
      ['collapsed internal whitespace', 'Widget   Pro'],
      ['case differences', 'WIDGET'],
    ])('should match through %s', (_label, invoiceName) => {
      const returnName = invoiceName === 'Widget   Pro' ? 'Widget Pro' : 'Widget';
      const [result] = classifyReturnCorrectionLines(
        [line({ name: returnName })],
        [snapshotLine({ name: invoiceName })]
      );

      expect(result.status).toBe('matched');
    });

    it('should NOT diacritic-fold, so two genuinely distinct products never share a candidate set', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ name: 'Muslin' })],
        [snapshotLine({ name: 'Muślin' })]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('no-line-by-name');
    });
  });

  describe('id-first matching (#3312)', () => {
    it('should match deterministically by orderLineId when it disagrees with what by-name would pick', () => {
      // Two identically-named snapshot lines — by-name alone would be
      // ambiguous. The id resolves to exactly one of them.
      const [result] = classifyReturnCorrectionLines(
        [line({ resolvedOrderLineId: 'order-item-2' })],
        [
          snapshotLine({ orderLineId: 'order-item-1' }),
          snapshotLine({ orderLineId: 'order-item-2' }),
        ]
      );

      expect(result.status).toBe('matched');
      expect(result.selectedOriginalLineNumber).toBe(2);
      expect(result.candidates).toHaveLength(1);
    });

    it('should never consult the by-name index once the id resolves', () => {
      // The id-matched line and the by-name-matched line have DIFFERENT
      // names — if the by-name index were consulted, this would resolve to
      // 'no-line-by-name' instead of a match.
      const [result] = classifyReturnCorrectionLines(
        [line({ name: 'Widget', resolvedOrderLineId: 'order-item-1' })],
        [snapshotLine({ name: 'Completely Different Name', orderLineId: 'order-item-1' })]
      );

      expect(result.status).toBe('matched');
      expect(result.selectedOriginalLineNumber).toBe(1);
    });

    it('should report quantity-exceeds-invoiced via the id path exactly as the by-name path does', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 4, resolvedOrderLineId: 'order-item-1' })],
        [snapshotLine({ quantity: 3, orderLineId: 'order-item-1' })]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('quantity-exceeds-invoiced');
    });

    it('should treat document lines sharing one orderLineId as one logical line and credit the 1-unit remainder part first (E-45 split)', () => {
      const results = classifyReturnCorrectionLines(
        [line({ resolvedOrderLineId: 'order-item-1', quantityDisposed: 2 })],
        [
          snapshotLine({ quantity: 2, orderLineId: 'order-item-1' }),
          snapshotLine({ quantity: 1, unitPriceGross: 56.93, orderLineId: 'order-item-1' }),
        ]
      );

      expect(
        results.map((r) => [r.selectedOriginalLineNumber, r.quantityDisposed, r.newQuantity])
      ).toEqual([
        [2, 1, 0],
        [1, 1, 1],
      ]);
      expect(results.every((r) => r.status === 'matched' && r.returnLineId === 'line-1')).toBe(
        true
      );
    });

    it('should match by name across split parts sharing one orderLineId and credit the remainder part first when the return has no resolved id (E-45 split, by name)', () => {
      const results = classifyReturnCorrectionLines(
        [line({ resolvedOrderLineId: null, quantityDisposed: 2 })],
        [
          snapshotLine({ quantity: 2, orderLineId: 'order-item-1' }),
          snapshotLine({ quantity: 1, orderLineId: 'order-item-1' }),
        ]
      );

      expect(
        results.map((r) => [r.selectedOriginalLineNumber, r.quantityDisposed, r.newQuantity])
      ).toEqual([
        [2, 1, 0],
        [1, 1, 1],
      ]);
    });

    it('should stay ambiguous by name when same-name candidates carry different orderLineIds (E-45 split, by name)', () => {
      const [result] = classifyReturnCorrectionLines(
        [line()],
        [
          snapshotLine({ orderLineId: 'order-item-1' }),
          snapshotLine({ orderLineId: 'order-item-2' }),
        ]
      );

      expect(result.noMatchReason).toBe('ambiguous-invoice-line');
    });

    it('should report quantity-exceeds-invoiced when the split parts together invoiced fewer units than returned (E-45 split)', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ resolvedOrderLineId: 'order-item-1', quantityDisposed: 4 })],
        [
          snapshotLine({ quantity: 2, orderLineId: 'order-item-1' }),
          snapshotLine({ quantity: 1, orderLineId: 'order-item-1' }),
        ]
      );

      expect(result.noMatchReason).toBe('quantity-exceeds-invoiced');
    });

    it('should fall through to by-name matching when resolvedOrderLineId matches no snapshot line', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ name: 'Widget', resolvedOrderLineId: 'order-item-does-not-exist' })],
        [snapshotLine({ name: 'Widget' })]
      );

      expect(result.status).toBe('matched');
      expect(result.selectedOriginalLineNumber).toBe(1);
    });

    it('should fall through to by-name matching for a pre-#3312 snapshot (every orderLineId undefined) — byte-identical to resolvedOrderLineId: null', () => {
      const withId = classifyReturnCorrectionLines(
        [line({ name: 'Widget', resolvedOrderLineId: 'order-item-1' })],
        [snapshotLine({ name: 'Widget' })]
      );
      const withoutId = classifyReturnCorrectionLines(
        [line({ name: 'Widget', resolvedOrderLineId: null })],
        [snapshotLine({ name: 'Widget' })]
      );

      expect(withId).toEqual(withoutId);
    });

    it('should fall through to by-name matching when resolvedOrderLineId is null (routine, not only historical)', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ name: 'Widget', resolvedOrderLineId: null })],
        [snapshotLine({ name: 'Widget', orderLineId: 'order-item-1' })]
      );

      expect(result.status).toBe('matched');
    });

    it('should still exit at disposition-not-confirmed ahead of the id lookup', () => {
      const [result] = classifyReturnCorrectionLines(
        [
          line({
            hasUnconfirmedDisposition: true,
            resolvedOrderLineId: 'order-item-1',
          }),
        ],
        [snapshotLine({ orderLineId: 'order-item-1' })]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('disposition-not-confirmed');
    });

    it('should still exit at no-line-name ahead of the id lookup', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ name: null, resolvedOrderLineId: 'order-item-1' })],
        [snapshotLine({ orderLineId: 'order-item-1' })]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('no-line-name');
    });
  });

  describe('ambiguous-invoice-line — the residual case (#3312, formerly status: ambiguous)', () => {
    it('should list EVERY candidate and select none when one order repeats the same offer', () => {
      const [result] = classifyReturnCorrectionLines(
        [line()],
        [snapshotLine(), snapshotLine({ name: 'Other' }), snapshotLine()]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('ambiguous-invoice-line');
      expect(result.candidates.map((c) => c.originalLineNumber)).toEqual([1, 3]);
      expect(result.selectedOriginalLineNumber).toBeNull();
      expect(result.newQuantity).toBeNull();
    });

    it('should stay unresolved even when every candidate would credit the same amount', () => {
      const [result] = classifyReturnCorrectionLines([line()], [snapshotLine(), snapshotLine()]);

      // Reporting the coincidence is allowed; acting on it is not.
      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('ambiguous-invoice-line');
      expect(result.candidatesPriceOrRateDiffer).toBe(false);
      expect(result.selectedOriginalLineNumber).toBeNull();
    });

    it('should report a price divergence between candidates', () => {
      const [result] = classifyReturnCorrectionLines(
        [line()],
        [snapshotLine(), snapshotLine({ unitPriceGross: 99 })]
      );

      expect(result.candidatesPriceOrRateDiffer).toBe(true);
    });

    it('should report a tax-rate divergence between candidates', () => {
      const [result] = classifyReturnCorrectionLines(
        [line()],
        [snapshotLine(), snapshotLine({ taxRate: '0' })]
      );

      expect(result.candidatesPriceOrRateDiffer).toBe(true);
    });

    it('should list three candidates when three identical lines exist', () => {
      const [result] = classifyReturnCorrectionLines(
        [line()],
        [snapshotLine(), snapshotLine(), snapshotLine()]
      );

      expect(result.candidates).toHaveLength(3);
    });
  });

  describe('no-match — every reason is a different operator action', () => {
    it('should report no-line-by-name when the document holds no line with that name', () => {
      const [result] = classifyReturnCorrectionLines([line()], [snapshotLine({ name: 'Other' })]);

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('no-line-by-name');
      expect(result.candidates).toEqual([]);
    });

    it.each([
      ['null', null],
      ['empty', ''],
      ['whitespace-only', '   '],
    ])('should report no-line-name for a %s return-line name', (_label, name) => {
      const [result] = classifyReturnCorrectionLines([line({ name })], [snapshotLine()]);

      expect(result.noMatchReason).toBe('no-line-name');
    });

    it('should report quantity-exceeds-invoiced rather than proposing a negative quantity', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 4 })],
        [snapshotLine({ quantity: 3 })]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('quantity-exceeds-invoiced');
      expect(result.newQuantity).toBeNull();
    });

    it('should still surface the considered candidates when the quantity filter empties the set', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 9 })],
        [snapshotLine({ quantity: 3 }), snapshotLine({ quantity: 4 })]
      );

      expect(result.candidates.map((c) => c.originalLineNumber)).toEqual([1, 2]);
    });

    it('should keep only the feasible candidates when SOME exceed the returned quantity', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 4 })],
        [snapshotLine({ quantity: 3 }), snapshotLine({ quantity: 10 })]
      );

      expect(result.status).toBe('matched');
      expect(result.selectedOriginalLineNumber).toBe(2);
    });

    it('should report disposition-not-confirmed BEFORE any name lookup, so the operator is told to attest', () => {
      const [result] = classifyReturnCorrectionLines(
        // Name matches perfectly; the disposal is what is unconfirmed.
        [line({ hasUnconfirmedDisposition: true })],
        [snapshotLine()]
      );

      expect(result.status).toBe('no-match');
      expect(result.noMatchReason).toBe('disposition-not-confirmed');
      expect(result.candidates).toEqual([]);
    });
  });

  describe('shape guarantees', () => {
    it('should return one entry per input line, in input order', () => {
      const results = classifyReturnCorrectionLines(
        [
          line({ returnLineId: 'a', lineIndex: 0 }),
          line({ returnLineId: 'b', lineIndex: 1, name: 'Other' }),
          line({ returnLineId: 'c', lineIndex: 2, name: null }),
        ],
        [snapshotLine()]
      );

      expect(results.map((r) => r.returnLineId)).toEqual(['a', 'b', 'c']);
    });

    it('should carry the unit through only when the snapshot declared one', () => {
      const [withUnit] = classifyReturnCorrectionLines([line()], [snapshotLine({ unit: 'szt' })]);
      const [withoutUnit] = classifyReturnCorrectionLines([line()], [snapshotLine()]);

      expect(withUnit.candidates[0].unit).toBe('szt');
      expect(withoutUnit.candidates[0]).not.toHaveProperty('unit');
    });

    it('should classify every line no-match against an empty snapshot', () => {
      const results = classifyReturnCorrectionLines([line()], []);

      expect(results[0].noMatchReason).toBe('no-line-by-name');
    });

    it('should never mutate its inputs', () => {
      const lines = [line()];
      const snapshot = [snapshotLine()];
      const snapshotBefore = JSON.stringify(snapshot);

      classifyReturnCorrectionLines(lines, snapshot);

      expect(JSON.stringify(snapshot)).toBe(snapshotBefore);
      expect(lines[0].quantityDisposed).toBe(1);
    });

    it('should compute no money — the delta is quantity only', () => {
      const [result] = classifyReturnCorrectionLines(
        [line({ quantityDisposed: 1 })],
        [snapshotLine({ quantity: 2, unitPriceGross: 10.01 })]
      );

      expect(Object.keys(result)).not.toContain('newUnitPriceGross');
      expect(result.newQuantity).toBe(1);
    });
  });
});

describe('normalizeCorrectionLineName (#2374)', () => {
  it('should trim, collapse internal whitespace and case-fold', () => {
    expect(normalizeCorrectionLineName('  Blue   WIDGET ')).toBe('blue widget');
  });

  it('should preserve diacritics', () => {
    expect(normalizeCorrectionLineName('Muślin')).toBe('muślin');
  });
});

describe('describeCorrectionNoMatchReason (#2374)', () => {
  it.each(ReturnCorrectionNoMatchReasonValues)(
    'should describe %s in operator-facing, country-agnostic prose',
    (reason) => {
      const copy = describeCorrectionNoMatchReason(reason);

      expect(copy.length).toBeGreaterThan(0);
      // ADR-026: no regime/provider/country vocabulary in libs/core.
      expect(copy.toLowerCase()).not.toMatch(/ksef|nip|faktura|vat|kor/);
    }
  );
});

describe('classifyReturnCorrectionLines - a set presented as its components', () => {
  // Set line `set` of 2 units: component a (2 per set) at 23, component b (1 per set) at 8.
  const componentLines = (): CorrectionSnapshotLine[] => [
    snapshotLine({
      name: 'Soap',
      quantity: 4,
      taxRate: '23',
      orderLineId: 'set~c:a',
      bundleSetQuantity: 2,
    }),
    snapshotLine({
      name: 'Book',
      quantity: 2,
      taxRate: '8',
      orderLineId: 'set~c:b',
      bundleSetQuantity: 2,
    }),
  ];

  it('should credit EVERY component line when a whole set comes back', () => {
    const results = classifyReturnCorrectionLines(
      [line({ name: 'Gift set', quantityDisposed: 1, resolvedOrderLineId: 'set' })],
      componentLines()
    );

    expect(
      results.map((r) => [r.componentVariantId, r.selectedOriginalLineNumber, r.newQuantity])
    ).toEqual([
      ['a', 1, 2],
      ['b', 2, 1],
    ]);
    expect(results.every((r) => r.status === 'matched')).toBe(true);
  });

  it('should credit only the returned component line for a component returned on its own', () => {
    const results = classifyReturnCorrectionLines(
      [
        line({
          name: 'Gift set',
          quantityDisposed: 0,
          resolvedOrderLineId: 'set',
          partialComponents: [{ variantId: 'b', bundleUnits: 1 }],
        }),
      ],
      componentLines()
    );

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      componentVariantId: 'b',
      selectedOriginalLineNumber: 2,
      newQuantity: 1,
      status: 'matched',
    });
  });

  it('should not guess when a component line does not say how many set units it covers', () => {
    const [result] = classifyReturnCorrectionLines(
      [line({ name: 'Gift set', quantityDisposed: 1, resolvedOrderLineId: 'set' })],
      [snapshotLine({ name: 'Soap', quantity: 4, orderLineId: 'set~c:a' })]
    );

    expect(result.status).toBe('no-match');
    expect(result.noMatchReason).toBe('ambiguous-invoice-line');
  });
});

describe('classifyReturnCorrectionDelivery (#3290)', () => {
  const product = (name: string): CorrectionSnapshotLine => ({
    name,
    quantity: 2,
    unitPriceGross: 50,
    taxRate: '23',
    lineKind: 'product',
  });
  const delivery = (
    quantity: number,
    unitPriceGross: number,
    taxRate = '23'
  ): CorrectionSnapshotLine => ({
    name: 'Dostawa',
    quantity,
    unitPriceGross,
    taxRate,
    lineKind: 'delivery',
  });

  it('should offer every paid delivery line when a mixed-rate basket split it', () => {
    const result = classifyReturnCorrectionDelivery([
      product('Kubek'),
      delivery(1, 9.2),
      delivery(1, 3.1, '8'),
    ]);
    expect(result.status).toBe('creditable');
    expect(result.candidates.map((c) => c.originalLineNumber)).toEqual([2, 3]);
  });

  it('should refuse to guess on a snapshot issued before lines were marked, even with a line named like delivery', () => {
    const unmarked = [
      { name: 'Kubek', quantity: 1, unitPriceGross: 10, taxRate: '23' },
      { name: 'Shipping', quantity: 1, unitPriceGross: 9, taxRate: '23' },
    ];
    expect(classifyReturnCorrectionDelivery(unmarked)).toEqual({
      status: 'unidentifiable',
      candidates: [],
    });
  });

  it('should report no delivery when the invoice printed free delivery or none at all', () => {
    expect(classifyReturnCorrectionDelivery([product('Kubek'), delivery(1, 0)]).status).toBe(
      'no-delivery'
    );
    expect(classifyReturnCorrectionDelivery([product('Kubek')]).status).toBe('no-delivery');
  });

  it('should report a delivery an earlier correction brought to zero as already credited', () => {
    expect(classifyReturnCorrectionDelivery([product('Kubek'), delivery(0, 9.2)]).status).toBe(
      'already-credited'
    );
  });

  it('should describe every status', () => {
    for (const status of ReturnCorrectionDeliveryStatusValues) {
      expect(describeCorrectionDeliveryStatus(status).length).toBeGreaterThan(0);
    }
  });
});
