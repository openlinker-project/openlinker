import {
  isDocumentEmailToBuyerOn,
  isPresentButInvalidDocumentEmailToBuyer,
  readDocumentEmailToBuyerSetting,
} from './document-email-to-buyer.types';

describe('document email to buyer setting (#4768)', () => {
  it('should read only a boolean as the connection choice', () => {
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: true })).toBe(true);
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: false })).toBe(false);
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: null })).toBeNull();
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: 'true' })).toBeNull();
    expect(readDocumentEmailToBuyerSetting({})).toBeNull();
    expect(readDocumentEmailToBuyerSetting(undefined)).toBeNull();
  });

  it('should report a present value that is neither a boolean nor null as invalid', () => {
    expect(isPresentButInvalidDocumentEmailToBuyer({ documentEmailToBuyer: 'no' })).toBe(true);
    expect(isPresentButInvalidDocumentEmailToBuyer({ documentEmailToBuyer: 0 })).toBe(true);
    expect(isPresentButInvalidDocumentEmailToBuyer({ documentEmailToBuyer: false })).toBe(false);
    expect(isPresentButInvalidDocumentEmailToBuyer({ documentEmailToBuyer: null })).toBe(false);
    expect(isPresentButInvalidDocumentEmailToBuyer({})).toBe(false);
  });

  it('should follow the channel when the connection made no choice', () => {
    expect(isDocumentEmailToBuyerOn({ config: {}, orderEmailReachesBuyer: true })).toBe(true);
    expect(isDocumentEmailToBuyerOn({ config: {}, orderEmailReachesBuyer: false })).toBe(false);
    expect(
      isDocumentEmailToBuyerOn({ config: { documentEmailToBuyer: null }, orderEmailReachesBuyer: true })
    ).toBe(true);
  });

  it('should let the connection choice win over the channel', () => {
    expect(
      isDocumentEmailToBuyerOn({ config: { documentEmailToBuyer: false }, orderEmailReachesBuyer: true })
    ).toBe(false);
    expect(
      isDocumentEmailToBuyerOn({ config: { documentEmailToBuyer: true }, orderEmailReachesBuyer: false })
    ).toBe(true);
  });
});
