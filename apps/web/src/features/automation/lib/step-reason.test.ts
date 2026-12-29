import { describe, expect, it } from 'vitest';
import { getMessages } from '../../../shared/i18n';
import type { AutomationStepResult } from '../api/automation.types';
import { describeStepReason } from './step-reason';
import pl from '../../../locales/pl/automation.json';
import en from '../../../locales/en/automation.json';

const CODES = [
  'skipped-after-failure', 'unknown-action', 'unexpected-error', 'action-unavailable', 'relay-unavailable',
  'relay-not-for-return', 'relay-no-participant', 'relay-none-accepted', 'relay-failed', 'email-wrong-step',
  'email-no-sender', 'email-no-buyer-address', 'email-buyer-emails-unavailable', 'email-order-unreadable',
  'email-suppressed', 'email-bounced', 'email-failed', 'email-no-mailbox', 'email-mailbox-off',
  'hold-not-for-return', 'hold-unavailable', 'hold-none-open', 'hold-other-reason', 'hold-resume-failed', 'hold-already-open', 'hold-placed-by-person', 'hold-failed', 'document-not-for-return', 'document-unavailable', 'document-order-missing', 'document-already-issued', 'document-not-routed', 'document-blocked', 'document-indeterminate', 'document-failed', 'shipment-not-for-return', 'shipment-unavailable', 'shipment-order-missing', 'shipment-marketplace-ships', 'shipment-other-carrier', 'shipment-no-weight', 'shipment-no-dimensions', 'shipment-no-template', 'shipment-no-address', 'shipment-failed', 'hold-placed', 'hold-released', 'document-sent', 'shipment-label-bought',
];

function step(overrides: Partial<AutomationStepResult>): AutomationStepResult {
  return {
    stepIndex: 0, action: 'send-email', status: 'failed', detail: 'English detail', report: null,
    syncJobId: null, unavailableReason: null, reasonCode: null, ...overrides,
  };
}

describe('describeStepReason', () => {
  it('should have Polish and English copy for every reason code', () => {
    for (const code of CODES) {
      expect((pl.stepReasons as Record<string, string>)[code]).toBeTruthy();
      expect((en.stepReasons as Record<string, string>)[code]).toBeTruthy();
    }
  });

  it('should prefer our sentence for a reason code over the English detail', () => {
    expect(describeStepReason(step({ reasonCode: 'email-no-buyer-address' }))).toBe(
      getMessages('automation').stepReasons['email-no-buyer-address'],
    );
  });

  it('should keep a third party message verbatim and attributed', () => {
    const text = describeStepReason(
      step({ reasonCode: 'email-failed', report: { attributedTo: 'Mail server', message: '550 rejected' } }),
    );
    expect(text).toContain('550 rejected');
    expect(text).toContain('Mail server');
  });

  it('should fall back to the detail for an unknown code or none', () => {
    expect(describeStepReason(step({ reasonCode: 'from-the-future' }))).toBe('English detail');
    expect(describeStepReason(step({}))).toBe('English detail');
  });
});
