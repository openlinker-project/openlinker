/**
 * What a step says about itself, in the operator's language (#4406)
 *
 * Precedence: a third party's own words (`report`) stay verbatim and attributed;
 * else our sentence for the step's `reasonCode`; else the executor's `detail`
 * (an English sentence on rows written before reason codes existed). An
 * unrecognised code is "no translation", never an error.
 *
 * @module apps/web/src/features/automation/lib
 */
import { getMessages } from '../../../shared/i18n';
import type { AutomationStepResult } from '../api/automation.types';
import { stepReasonText } from './automation-failure';

export function describeStepReason(step: AutomationStepResult): string | null {
  if (step.report !== null) return stepReasonText(step);
  if (step.reasonCode !== null && step.reasonCode !== undefined) {
    const own = (getMessages('automation').stepReasons as Record<string, string | undefined>)[
      step.reasonCode
    ];
    if (own !== undefined) return own;
  }
  return step.detail;
}
