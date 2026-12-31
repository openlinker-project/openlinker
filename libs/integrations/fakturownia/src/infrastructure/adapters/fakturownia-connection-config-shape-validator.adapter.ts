/**
 * Fakturownia Config Shape Validator
 *
 * Refuses at save time what would otherwise fail, or be dropped silently, when
 * a document is issued. `null` is an explicitly cleared setting and is allowed
 * everywhere except the subdomain, which every call needs.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 * @implements {ConnectionConfigShapeValidatorPort}
 */
import {
  InvalidConnectionConfigException,
  type ConnectionConfigShapeValidatorPort,
  type FlatValidationIssue,
} from '@openlinker/core/integrations';
import { ExemptionBasisKindValues } from '@openlinker/core/invoicing';
import { parseFakturowniaSubdomain } from '../../domain/policies/fakturownia-subdomain.policy';
import {
  FakturowniaNpTaxKindValues,
  FakturowniaPaymentMethodValues,
} from '../../domain/types/fakturownia-connection.types';

/** KSeF's limit for the text, the same one a KSeF connection applies. */
const MAX_EXEMPTION_TEXT_LENGTH = 256;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export class FakturowniaConnectionConfigShapeValidatorAdapter
  implements ConnectionConfigShapeValidatorPort
{
  constructor(private readonly pluginName: string) {}

  validate(config: Record<string, unknown>): Promise<void> {
    const issues: FlatValidationIssue[] = [];

    if (parseFakturowniaSubdomain(config.subdomain) === null) {
      issues.push({
        path: 'subdomain',
        message:
          'must be the account subdomain, e.g. "my-company" from https://my-company.fakturownia.pl',
      });
    }
    this.oneOf(config, 'defaultPaymentMethod', FakturowniaPaymentMethodValues, issues);
    this.oneOf(config, 'npTaxKind', FakturowniaNpTaxKindValues, issues);
    this.bankAccount(config.bankAccount, issues);
    this.exemptionBasis(config.annotationsDefault, issues);

    return issues.length > 0
      ? Promise.reject(new InvalidConnectionConfigException(this.pluginName, issues))
      : Promise.resolve();
  }

  private oneOf(
    config: Record<string, unknown>,
    path: string,
    allowed: readonly string[],
    issues: FlatValidationIssue[]
  ): void {
    const value = config[path];
    if (value === undefined || value === null) return;
    if (typeof value !== 'string' || !allowed.includes(value)) {
      issues.push({ path, message: `must be one of: ${allowed.join(', ')}` });
    }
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

  private exemptionBasis(annotations: unknown, issues: FlatValidationIssue[]): void {
    if (annotations === undefined || annotations === null) return;
    if (!isObject(annotations)) {
      issues.push({ path: 'annotationsDefault', message: 'must be an object' });
      return;
    }
    const basis = annotations.exemptionBasis;
    if (basis === undefined || basis === null) return;
    const { kind, text } = isObject(basis) ? basis : { kind: undefined, text: undefined };
    if (!(ExemptionBasisKindValues as readonly unknown[]).includes(kind)) {
      issues.push({
        path: 'annotationsDefault.exemptionBasis.kind',
        message: `must be one of: ${ExemptionBasisKindValues.join(', ')}`,
      });
    }
    if (!isText(text) || [...text.trim()].length > MAX_EXEMPTION_TEXT_LENGTH) {
      issues.push({
        path: 'annotationsDefault.exemptionBasis.text',
        message: `must be 1 to ${MAX_EXEMPTION_TEXT_LENGTH} characters`,
      });
    }
  }
}
