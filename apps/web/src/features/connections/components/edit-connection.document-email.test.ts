/**
 * Sales document by email config merge tests (#4768)
 *
 * @module apps/web/src/features/connections/components
 */
import { describe, expect, it } from 'vitest';
import { mergeStructuredIntoConfig } from './edit-connection.schema';
import {
  fromDocumentEmailToBuyerChoice,
  readDocumentEmailToBuyerSetting,
  toDocumentEmailToBuyerChoice,
} from '../lib/document-email-to-buyer';

describe('mergeStructuredIntoConfig documentEmailToBuyer', () => {
  it('should write an explicit true or false', () => {
    expect(mergeStructuredIntoConfig({ a: 1 }, { documentEmailToBuyer: true })).toEqual({
      a: 1,
      documentEmailToBuyer: true,
    });
    expect(mergeStructuredIntoConfig({ a: 1 }, { documentEmailToBuyer: false })).toEqual({
      a: 1,
      documentEmailToBuyer: false,
    });
  });

  it('should write null for Automatic, so the channel decides again', () => {
    expect(
      mergeStructuredIntoConfig({ a: 1, documentEmailToBuyer: false }, { documentEmailToBuyer: null })
    ).toEqual({ a: 1, documentEmailToBuyer: null });
  });

  it('should leave the key alone when the section did not change it', () => {
    expect(mergeStructuredIntoConfig({ a: 1, documentEmailToBuyer: true }, {})).toEqual({
      a: 1,
      documentEmailToBuyer: true,
    });
  });
});

describe('document email to buyer reader', () => {
  it('should read only a boolean as a choice', () => {
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: true })).toBe(true);
    expect(readDocumentEmailToBuyerSetting({ documentEmailToBuyer: 'true' })).toBeNull();
    expect(readDocumentEmailToBuyerSetting({})).toBeNull();
  });

  it('should map the setting to the choice and back', () => {
    expect(toDocumentEmailToBuyerChoice(null)).toBe('auto');
    expect(toDocumentEmailToBuyerChoice(true)).toBe('on');
    expect(toDocumentEmailToBuyerChoice(false)).toBe('off');
    expect(fromDocumentEmailToBuyerChoice('auto')).toBeNull();
    expect(fromDocumentEmailToBuyerChoice('on')).toBe(true);
    expect(fromDocumentEmailToBuyerChoice('off')).toBe(false);
  });
});
