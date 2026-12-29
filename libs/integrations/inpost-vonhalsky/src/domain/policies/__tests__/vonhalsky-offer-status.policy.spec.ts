/**
 * InPost Von Halsky Offer Status Policy - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import { resolveOfferLifecycle } from '@openlinker/core/listings';

import { readVonHalskyOffer } from '../../../infrastructure/mappers/vonhalsky-offer.mapper';
import { mapVonHalskyOfferStatus } from '../vonhalsky-offer-status.policy';

const VALIDATION = [{ validationCode: 'DESCRIPTION_TOO_SHORT', validationMessage: 'Opis jest za krótki' }];

function map(status: string, metadata: Record<string, unknown> = {}): ReturnType<typeof mapVonHalskyOfferStatus> {
  return mapVonHalskyOfferStatus(readVonHalskyOffer({ offer: { id: 'offer-1', status }, metadata }));
}

describe('mapVonHalskyOfferStatus', () => {
  it('should map PENDING without errors to activating', () => {
    expect(map('PENDING')).toEqual({ publicationStatus: 'activating', validationErrors: [] });
  });

  it('should map PENDING with errors to inactive, with the errors', () => {
    expect(map('PENDING', { validationErrors: VALIDATION })).toEqual({
      publicationStatus: 'inactive',
      validationErrors: [{ code: 'DESCRIPTION_TOO_SHORT', message: 'Opis jest za krótki' }],
    });
  });

  it('should name the code of an error that has no message', () => {
    expect(map('PENDING', { validationErrors: [{ validationCode: 'BAD_IMAGE' }] }).validationErrors).toEqual([
      { code: 'BAD_IMAGE', message: 'InPost reports the error BAD_IMAGE' },
    ]);
  });

  it('should map PUBLISHED to active', () => {
    expect(map('PUBLISHED')).toEqual({ publicationStatus: 'active', validationErrors: [] });
  });

  it('should map SOLDOUT to inactive, never with validation errors', () => {
    const status = map('SOLDOUT', { validationErrors: VALIDATION });
    expect(status).toEqual({ publicationStatus: 'inactive', validationErrors: [] });
    expect(
      resolveOfferLifecycle({
        publicationStatus: status.publicationStatus,
        hasValidationMessages: status.validationErrors.length > 0,
      }),
    ).not.toBe('Invalid');
  });

  it('should map CLOSED to ended', () => {
    expect(map('CLOSED')).toEqual({ publicationStatus: 'ended', validationErrors: [] });
  });

  it('should map REJECTED to inactive, with the reasons', () => {
    expect(map('REJECTED', { rejectionReasons: [{ reasonMessage: 'Produkt zabroniony' }] })).toEqual({
      publicationStatus: 'inactive',
      validationErrors: [{ code: 'REJECTED', message: 'Produkt zabroniony' }],
    });
  });

  it('should still explain a REJECTED offer that has no reason', () => {
    expect(map('REJECTED').validationErrors).toHaveLength(1);
  });

  it('should not call an offer with an unknown status active', () => {
    expect(map('SOMETHING_NEW')).toEqual({ publicationStatus: 'inactive', validationErrors: [] });
  });
});
