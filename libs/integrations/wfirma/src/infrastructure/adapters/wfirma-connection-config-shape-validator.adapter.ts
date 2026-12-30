/**
 * wFirma Config Shape Validator
 *
 * Refuses at save time what would otherwise fail, or be dropped silently, when
 * a document is issued. `null` is an explicitly cleared setting and is allowed
 * everywhere except the company ID, which every call needs.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
 * @implements {ConnectionConfigShapeValidatorPort}
 */
import {
  InvalidConnectionConfigException,
  type ConnectionConfigShapeValidatorPort,
  type FlatValidationIssue,
} from '@openlinker/core/integrations';
import {
  WfirmaPaymentMethodValues,
  parseWfirmaCompanyId,
} from '../../domain/types/wfirma-connection.types';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export class WfirmaConnectionConfigShapeValidatorAdapter
  implements ConnectionConfigShapeValidatorPort
{
  constructor(private readonly pluginName: string) {}

  validate(config: Record<string, unknown>): Promise<void> {
    const issues: FlatValidationIssue[] = [];

    if (parseWfirmaCompanyId(config.companyId) === null) {
      issues.push({ path: 'companyId', message: 'must be the numeric wFirma company ID' });
    }
    const method = config.defaultPaymentMethod;
    if (
      method !== undefined &&
      method !== null &&
      !(WfirmaPaymentMethodValues as readonly unknown[]).includes(method)
    ) {
      issues.push({
        path: 'defaultPaymentMethod',
        message: `must be one of: ${WfirmaPaymentMethodValues.join(', ')}`,
      });
    }
    this.bankAccount(config.bankAccount, issues);

    return issues.length > 0
      ? Promise.reject(new InvalidConnectionConfigException(this.pluginName, issues))
      : Promise.resolve();
  }

  private bankAccount(value: unknown, issues: FlatValidationIssue[]): void {
    if (value === undefined || value === null) return;
    if (!isObject(value)) {
      issues.push({ path: 'bankAccount', message: 'must be an object' });
      return;
    }
    for (const key of ['id', 'accountNumber', 'bankName']) {
      if (!isText(value[key])) {
        issues.push({ path: `bankAccount.${key}`, message: 'must be a non-empty string' });
      }
    }
  }
}
