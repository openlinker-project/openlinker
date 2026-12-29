import {
  AUTO_DISPATCH_OUTCOME_REASONS,
  checkAutoDispatchParcelRequirements,
  classifyAutoDispatchJob,
  planAutoDispatch,
  planAutoDispatchParcel,
  planAutoDispatchTarget,
  resolveAutoDispatchDeliveryIntent,
  findMissingParcelRequirement,
  mergeAutoDispatchParcelOptions,
  resolveAutoDispatchParcel,
  resolveAutoDispatchRecipient,
  type AutoDispatchWorkLine,
} from './auto-dispatch';
import type { Address, OrderPickupPoint, OrderShipping } from '@openlinker/core/orders';
import { REDACTED_PLACEHOLDER } from '@openlinker/core/orders';

function makeAddress(overrides: Partial<Address> = {}): Address {
  return {
    address1: 'ul. Testowa 1',
    city: 'Poznań',
    postalCode: '61-001',
    country: 'PL',
    phone: '+48123456789',
    firstName: 'Jan',
    lastName: 'Kowalski',
    ...overrides,
  };
}

describe('resolveAutoDispatchDeliveryIntent', () => {
  it('should resolve pickup_point when a pickup point is present, regardless of the method name', () => {
    const pickupPoint: OrderPickupPoint = { id: 'POZ08A' };
    const shipping: OrderShipping = { methodId: 'm1', methodName: 'DPD Courier' };

    expect(resolveAutoDispatchDeliveryIntent(shipping, pickupPoint)).toBe('pickup_point');
  });

  it('should resolve address when there is no shipping reference at all', () => {
    expect(resolveAutoDispatchDeliveryIntent(undefined, undefined)).toBe('address');
  });

  it('should resolve pickup_point from a locker-keyword method name', () => {
    const shipping: OrderShipping = { methodId: 'm1', methodName: 'Paczkomat 24/7' };
    expect(resolveAutoDispatchDeliveryIntent(shipping, undefined)).toBe('pickup_point');
  });

  it('should resolve pickup_point from a locker-keyword method id when no name is present', () => {
    const shipping: OrderShipping = { methodId: 'allegro-automat-24' };
    expect(resolveAutoDispatchDeliveryIntent(shipping, undefined)).toBe('pickup_point');
  });

  it('should resolve address for an ordinary courier method', () => {
    const shipping: OrderShipping = { methodId: 'm1', methodName: 'DPD Courier' };
    expect(resolveAutoDispatchDeliveryIntent(shipping, undefined)).toBe('address');
  });
});

describe('resolveAutoDispatchParcel', () => {
  const lines: AutoDispatchWorkLine[] = [
    { productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 0 },
    { productVariantId: 'v2', totalQuantity: 1, cancelledQuantity: 0 },
  ];

  it('should sum (totalQuantity - cancelledQuantity) * variant weight over every line', () => {
    const weights = new Map([
      ['v1', 200],
      ['v2', 500],
    ]);

    const parcel = resolveAutoDispatchParcel(lines, weights, {});

    expect(parcel).toEqual({ weightGrams: 900 });
  });

  it('should exclude a fully-cancelled line from the sum', () => {
    const partiallyCancelled: AutoDispatchWorkLine[] = [
      { productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 2 },
      { productVariantId: 'v2', totalQuantity: 1, cancelledQuantity: 0 },
    ];
    const weights = new Map([
      ['v1', 200],
      ['v2', 500],
    ]);

    const parcel = resolveAutoDispatchParcel(partiallyCancelled, weights, {});

    expect(parcel).toEqual({ weightGrams: 500 });
  });

  it('should fall back to defaultWeightGrams for a line whose variant carries no weight', () => {
    const weights = new Map<string, number | null | undefined>([
      ['v1', null],
      ['v2', 500],
    ]);

    const parcel = resolveAutoDispatchParcel(lines, weights, { defaultWeightGrams: 100 });

    // v1: 2 * 100 (fallback) + v2: 1 * 500 = 700
    expect(parcel).toEqual({ weightGrams: 700 });
  });

  it('should refuse (return null) when a line has no weight and no fallback', () => {
    const weights = new Map<string, number | null | undefined>([
      ['v1', undefined],
      ['v2', 500],
    ]);

    expect(resolveAutoDispatchParcel(lines, weights, {})).toBeNull();
  });

  it('should refuse when a variant is entirely absent from the weight map', () => {
    const weights = new Map([['v2', 500]]);

    expect(resolveAutoDispatchParcel(lines, weights, {})).toBeNull();
  });

  it('should refuse a non-positive or non-finite fallback', () => {
    const weights = new Map<string, number | null | undefined>([
      ['v1', undefined],
      ['v2', 500],
    ]);

    expect(resolveAutoDispatchParcel(lines, weights, { defaultWeightGrams: 0 })).toBeNull();
    expect(
      resolveAutoDispatchParcel(lines, weights, { defaultWeightGrams: Number.NaN })
    ).toBeNull();
  });

  it('should refuse when every line is fully cancelled (nothing to weigh)', () => {
    const allCancelled: AutoDispatchWorkLine[] = [
      { productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 2 },
    ];
    const weights = new Map([['v1', 200]]);

    expect(resolveAutoDispatchParcel(allCancelled, weights, {})).toBeNull();
  });

  it('should refuse when there are no lines at all', () => {
    expect(resolveAutoDispatchParcel([], new Map(), {})).toBeNull();
  });

  it('should carry the operator-chosen parcelTemplate alongside the resolved weight, never summing dimensions', () => {
    const weights = new Map([
      ['v1', 200],
      ['v2', 500],
    ]);

    const parcel = resolveAutoDispatchParcel(lines, weights, { parcelTemplate: 'small' });

    expect(parcel).toEqual({ weightGrams: 900, template: 'small' });
  });

  it('should round a fractional total', () => {
    const weights = new Map([['v1', 133.4]]);
    const oneLine: AutoDispatchWorkLine[] = [
      { productVariantId: 'v1', totalQuantity: 1, cancelledQuantity: 0 },
    ];

    expect(resolveAutoDispatchParcel(oneLine, weights, {})).toEqual({ weightGrams: 133 });
  });
});

describe('mergeAutoDispatchParcelOptions (#3651)', () => {
  const emptyProfile = {
    parcelTemplate: null,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
    defaultWeightGrams: null,
  };

  it('should yield exactly the connection options when there is no profile', () => {
    expect(
      mergeAutoDispatchParcelOptions(null, { parcelTemplate: 'small', defaultWeightGrams: 90 })
    ).toEqual({
      parcelTemplate: 'small',
      defaultWeightGrams: 90,
    });
    expect(mergeAutoDispatchParcelOptions(emptyProfile, {})).toEqual({});
  });

  it('should let the profile win per field and fall through where it is null', () => {
    expect(
      mergeAutoDispatchParcelOptions(
        { ...emptyProfile, parcelTemplate: 'large' },
        { parcelTemplate: 'small', defaultWeightGrams: 90 }
      )
    ).toEqual({ parcelTemplate: 'large', defaultWeightGrams: 90 });
  });

  it('should emit dimensions only for a complete box', () => {
    expect(
      mergeAutoDispatchParcelOptions(
        { ...emptyProfile, lengthMm: 300, widthMm: 200, heightMm: 100 },
        {}
      ).dimensions
    ).toEqual({ length: 300, width: 200, height: 100 });
    expect(
      mergeAutoDispatchParcelOptions({ ...emptyProfile, lengthMm: 300 }, {}).dimensions
    ).toBeUndefined();
  });

  it('should fall back to the connection default box when the profile has none (#3571)', () => {
    const connection = { lengthMm: 400, widthMm: 300, heightMm: 200 };
    expect(mergeAutoDispatchParcelOptions(null, connection).dimensions).toEqual({
      length: 400,
      width: 300,
      height: 200,
    });
    expect(
      mergeAutoDispatchParcelOptions(
        { ...emptyProfile, lengthMm: 300, widthMm: 200, heightMm: 100 },
        connection
      ).dimensions
    ).toEqual({ length: 300, width: 200, height: 100 });
    expect(
      mergeAutoDispatchParcelOptions({ ...emptyProfile, lengthMm: 300 }, connection).dimensions
    ).toEqual({ length: 400, width: 300, height: 200 });
  });

  it('should put connection default dimensions on the resolved parcel (#3571)', () => {
    const lines = [{ productVariantId: 'v1', totalQuantity: 1, cancelledQuantity: 0 }];
    const parcel = resolveAutoDispatchParcel(
      lines,
      new Map([['v1', 200]]),
      mergeAutoDispatchParcelOptions(null, { lengthMm: 400, widthMm: 300, heightMm: 200 })
    );
    expect(parcel?.dimensions).toEqual({ length: 400, width: 300, height: 200 });
  });

  it('should produce a byte-identical parcel to today when the rule has no profile', () => {
    const lines = [{ productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 0 }];
    const weights = new Map([['v1', 200]]);
    const connection = { parcelTemplate: 'small' };
    expect(
      resolveAutoDispatchParcel(lines, weights, mergeAutoDispatchParcelOptions(null, connection))
    ).toEqual(resolveAutoDispatchParcel(lines, weights, connection));
  });

  it('should attach dimensions to the resolved parcel', () => {
    const lines = [{ productVariantId: 'v1', totalQuantity: 1, cancelledQuantity: 0 }];
    expect(
      resolveAutoDispatchParcel(lines, new Map([['v1', 500]]), {
        dimensions: { length: 300, width: 200, height: 100 },
      })
    ).toEqual({ weightGrams: 500, dimensions: { length: 300, width: 200, height: 100 } });
  });
});

describe('findMissingParcelRequirement (#3651)', () => {
  it('should report dimensions when required and absent', () => {
    expect(findMissingParcelRequirement({ weightGrams: 1 }, { requiresDimensions: true })).toBe(
      'dimensions'
    );
  });

  it('should report nothing when dimensions are present or not required', () => {
    expect(
      findMissingParcelRequirement(
        { weightGrams: 1, dimensions: { length: 1, width: 1, height: 1 } },
        { requiresDimensions: true }
      )
    ).toBeNull();
    expect(
      findMissingParcelRequirement({ weightGrams: 1 }, { requiresDimensions: false })
    ).toBeNull();
  });

  it('should report a missing size template only when the carrier requires one', () => {
    const locker = { requiresDimensions: false, requiresTemplate: true };
    expect(findMissingParcelRequirement({ weightGrams: 1 }, locker)).toBe('template');
    expect(findMissingParcelRequirement({ weightGrams: 1, template: 'small' }, locker)).toBeNull();
  });
});

describe('resolveAutoDispatchRecipient', () => {
  it('should build a courier recipient with the full address', () => {
    const recipient = resolveAutoDispatchRecipient({
      address: makeAddress(),
      customerEmail: 'buyer@example.com',
      deliveryIntent: 'address',
    });

    expect(recipient).toEqual({
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'buyer@example.com',
      phone: '+48123456789',
      address: {
        street: 'ul. Testowa 1',
        buildingNumber: 'ul. Testowa 1',
        city: 'Poznań',
        postCode: '61-001',
        countryCode: 'PL',
      },
    });
  });

  it('should build a pickup_point recipient with no address block', () => {
    const recipient = resolveAutoDispatchRecipient({
      address: makeAddress(),
      customerEmail: 'buyer@example.com',
      deliveryIntent: 'pickup_point',
    });

    expect(recipient?.address).toBeUndefined();
    expect(recipient?.email).toBe('buyer@example.com');
    expect(recipient?.phone).toBe('+48123456789');
  });

  it('should refuse when there is no customer email', () => {
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress(),
        customerEmail: undefined,
        deliveryIntent: 'pickup_point',
      })
    ).toBeNull();
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress(),
        customerEmail: '   ',
        deliveryIntent: 'pickup_point',
      })
    ).toBeNull();
  });

  it('should refuse when there is no phone, even for a pickup_point delivery', () => {
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress({ phone: undefined }),
        customerEmail: 'buyer@example.com',
        deliveryIntent: 'pickup_point',
      })
    ).toBeNull();
  });

  it('should refuse a courier delivery missing any address field', () => {
    for (const field of ['address1', 'city', 'postalCode', 'country'] as const) {
      const address = makeAddress({ [field]: undefined });
      expect(
        resolveAutoDispatchRecipient({
          address,
          customerEmail: 'buyer@example.com',
          deliveryIntent: 'address',
        })
      ).toBeNull();
    }
  });

  it('should refuse a courier delivery whose country is not a 2-letter ISO code', () => {
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress({ country: 'Poland' }),
        customerEmail: 'buyer@example.com',
        deliveryIntent: 'address',
      })
    ).toBeNull();
  });

  it('should refuse a PII-redacted address rather than sending a half-formed recipient', () => {
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress({ address1: REDACTED_PLACEHOLDER }),
        customerEmail: 'buyer@example.com',
        deliveryIntent: 'address',
      })
    ).toBeNull();
    expect(
      resolveAutoDispatchRecipient({
        address: makeAddress({ city: REDACTED_PLACEHOLDER }),
        customerEmail: 'buyer@example.com',
        deliveryIntent: 'pickup_point',
      })
    ).toBeNull();
  });

  it('should refuse a pickup_point delivery with no address at all (no phone to read)', () => {
    expect(
      resolveAutoDispatchRecipient({
        address: undefined,
        customerEmail: 'buyer@example.com',
        deliveryIntent: 'pickup_point',
      })
    ).toBeNull();
  });
});

describe('the shared auto-dispatch decision (#2729)', () => {
  const lines: AutoDispatchWorkLine[] = [
    { productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 0 },
  ];
  const weights = new Map<string, number | null>([['v1', 500]]);
  const order = {
    shipping: { methodId: 'm1', methodName: 'DPD Courier' } as OrderShipping,
    pickupPoint: undefined,
    shippingAddress: makeAddress(),
    customerEmail: 'buyer@example.com',
  };
  const base = {
    lines,
    variantWeightGrams: weights,
    parcelProfile: null,
    config: {},
    order,
    requirementsFor: (): { requiresDimensions: boolean } | null => null,
  };

  describe('planAutoDispatch', () => {
    it('should be ready with the summed weight, the recipient and the delivery shape', () => {
      const plan = planAutoDispatch(base);

      expect(plan.kind).toBe('ready');
      if (plan.kind !== 'ready') return;
      expect(plan.parcel.weightGrams).toBe(1000);
      expect(plan.deliveryIntent).toBe('address');
      expect(plan.recipient.email).toBe('buyer@example.com');
    });

    it('should refuse no-weight when a line has no weight and there is no fallback', () => {
      expect(planAutoDispatch({ ...base, variantWeightGrams: new Map() })).toEqual({
        kind: 'refused',
        reason: 'no-weight',
      });
    });

    it('should use the configured fallback weight instead of refusing', () => {
      const plan = planAutoDispatch({
        ...base,
        variantWeightGrams: new Map(),
        config: { defaultWeightGrams: 250 },
      });

      expect(plan.kind).toBe('ready');
      if (plan.kind === 'ready') expect(plan.parcel.weightGrams).toBe(500);
    });

    it('should refuse no-address when no deliverable recipient exists', () => {
      expect(
        planAutoDispatch({ ...base, order: { ...order, shippingAddress: undefined } })
      ).toEqual({ kind: 'refused', reason: 'no-address' });
    });

    it('should refuse no-dimensions when the carrier needs a box and none is configured', () => {
      expect(
        planAutoDispatch({ ...base, requirementsFor: () => ({ requiresDimensions: true }) })
      ).toEqual({ kind: 'refused', reason: 'no-dimensions' });
    });

    it('should be ready when the carrier needs a box and the configured default supplies one', () => {
      const plan = planAutoDispatch({
        ...base,
        config: { lengthMm: 300, widthMm: 200, heightMm: 100 },
        requirementsFor: () => ({ requiresDimensions: true }),
      });

      expect(plan.kind).toBe('ready');
      if (plan.kind === 'ready') {
        expect(plan.parcel.dimensions).toEqual({ length: 300, width: 200, height: 100 });
      }
    });

    it('should decide weight before address, and address before the carrier lookup', () => {
      const requirementsFor = jest.fn(() => ({ requiresDimensions: true }));

      // No weight AND no address: the weight refusal wins, as in the handler.
      expect(
        planAutoDispatch({
          ...base,
          variantWeightGrams: new Map(),
          order: { ...order, shippingAddress: undefined },
          requirementsFor,
        })
      ).toEqual({ kind: 'refused', reason: 'no-weight' });
      // No address: refused before the carrier is ever asked.
      planAutoDispatch({
        ...base,
        order: { ...order, shippingAddress: undefined },
        requirementsFor,
      });
      expect(requirementsFor).not.toHaveBeenCalled();
    });

    it('should let a routing rule profile win over the connection default', () => {
      const parcel = planAutoDispatchParcel({
        ...base,
        variantWeightGrams: new Map(),
        parcelProfile: {
          parcelTemplate: 'large',
          lengthMm: null,
          widthMm: null,
          heightMm: null,
          defaultWeightGrams: 100,
        },
        config: { defaultWeightGrams: 900, parcelTemplate: 'small' },
      });

      expect(parcel).toEqual({ weightGrams: 200, template: 'large' });
    });
  });

  describe('planAutoDispatchTarget / checkAutoDispatchParcelRequirements', () => {
    it('should report no-address through the target step on its own', () => {
      expect(planAutoDispatchTarget({ ...order, customerEmail: '' })).toEqual({
        kind: 'refused',
        reason: 'no-address',
      });
    });

    it('should not refuse dimensions when the carrier declares no requirement', () => {
      expect(checkAutoDispatchParcelRequirements({ weightGrams: 1 }, null)).toBeNull();
      expect(
        checkAutoDispatchParcelRequirements({ weightGrams: 1 }, { requiresDimensions: false })
      ).toBeNull();
    });

    it('should name which requirement is missing', () => {
      expect(
        checkAutoDispatchParcelRequirements({ weightGrams: 1 }, { requiresDimensions: true })
      ).toBe('no-dimensions');
      expect(
        checkAutoDispatchParcelRequirements(
          { weightGrams: 1 },
          { requiresDimensions: false, requiresTemplate: true }
        )
      ).toBe('no-template');
    });
  });

  describe('classifyAutoDispatchJob', () => {
    it.each(Object.entries(AUTO_DISPATCH_OUTCOME_REASONS))(
      'should classify the terminal outcomeReason %s as %s, needing input',
      (outcomeReason, code) => {
        expect(
          classifyAutoDispatchJob({
            status: 'succeeded',
            outcome: 'business_failure',
            outcomeReason,
          })
        ).toEqual({ code, bucket: 'needs-input' });
      }
    );

    it('should not drop a terminal refusal whose reason this build does not know', () => {
      expect(
        classifyAutoDispatchJob({
          status: 'succeeded',
          outcome: 'business_failure',
          outcomeReason: 'auto_dispatch_from_the_future',
        })
      ).toEqual({ code: 'unknown', bucket: 'needs-input' });
      expect(classifyAutoDispatchJob({ status: 'succeeded', outcome: 'business_failure' })).toEqual(
        {
          code: 'unknown',
          bucket: 'needs-input',
        }
      );
    });

    it('should not treat a successful job as a refusal (already-has-label is a success)', () => {
      expect(classifyAutoDispatchJob({ status: 'succeeded', outcome: 'ok' })).toBeNull();
      expect(classifyAutoDispatchJob({ status: 'succeeded', outcome: null })).toBeNull();
    });

    it('should read a failing job still on the ladder as retrying', () => {
      expect(classifyAutoDispatchJob({ status: 'queued' })).toEqual({
        code: 'purchase-failed',
        bucket: 'retrying',
      });
      expect(classifyAutoDispatchJob({ status: 'running' })?.bucket).toBe('retrying');
    });

    it('should read a dead job as needing input, because its retries are spent', () => {
      expect(classifyAutoDispatchJob({ status: 'dead' })).toEqual({
        code: 'purchase-failed',
        bucket: 'needs-input',
      });
    });
  });
});
