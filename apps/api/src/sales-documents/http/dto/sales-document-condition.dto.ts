/**
 * Sales-Document Condition DTO (#2170)
 *
 * Request/response shape for one entry of a rule's `conditions` array.
 * Deliberately permissive at the class-validator layer (a discriminated union
 * is awkward to express with decorators) — `toDomain` is the real gate: it
 * requires the exact sub-field the discriminant `field` needs and rejects a
 * missing/wrong-typed one with a 400 rather than defaulting it to `''` /
 * `false` / a coerced `op`, which would otherwise persist an unconditional
 * "match everything" (or wrong-comparison) rule with no error anywhere.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { HttpStatus, type HttpException } from '@nestjs/common';
import { codedHttpError } from '../../../common/errors/coded-http.exception';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  SALES_DOCUMENT_CONDITION_MAX_VALUES,
  SalesDocumentConditionFieldValues,
  SalesDocumentPaymentMethodValues,
  SalesDocumentSetOpValues,
  SalesDocumentThresholdComparisonOpValues,
  type SalesDocumentCondition,
  isCurrencyCode,
  isDecimalAmountString,
  isSalesDocumentCondition,
  toSalesDocumentSourceConnectionId,
} from '@openlinker/core/sales-documents';

const CONDITION_OP_VALUES = [
  'eq',
  ...SalesDocumentThresholdComparisonOpValues,
  ...SalesDocumentSetOpValues,
] as const;

export class SalesDocumentConditionDto {
  @ApiProperty({ enum: SalesDocumentConditionFieldValues })
  @IsIn(SalesDocumentConditionFieldValues)
  field!: SalesDocumentCondition['field'];

  @ApiProperty({ enum: CONDITION_OP_VALUES })
  @IsIn(CONDITION_OP_VALUES)
  op!: (typeof CONDITION_OP_VALUES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  boolValue?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  stringValue?: string;

  /**
   * The amount an `orderTotalGross` condition compares against (#3189), as a
   * DECIMAL STRING — `'450.00'`, never a JSON number. The value is persisted in
   * jsonb and shown back to the operator verbatim, and a JSON number cannot
   * round-trip `450.10` as itself. `toDomain` rejects anything the core guard
   * would not accept, so a malformed amount is a 400 here rather than a rule
   * that saves and silently never matches.
   */
  @ApiProperty({ required: false, example: '450.00' })
  @IsOptional()
  @IsString()
  amount?: string;

  /**
   * The currency that amount is expressed in (#3189), ISO 4217 uppercase. Never
   * converted: a rule written in one currency does not match an order priced in
   * another, and a second currency is a second rule.
   */
  @ApiProperty({ required: false, example: 'PLN' })
  @IsOptional()
  @IsString()
  currency?: string;

  /**
   * The set a `sourceConnection` (connection ids) or `paymentMethod`
   * (`online` / `bank_transfer` / `cash_on_delivery`) condition names (#4437).
   */
  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SALES_DOCUMENT_CONDITION_MAX_VALUES)
  @IsString({ each: true })
  values?: string[];

  static toDomain(dto: SalesDocumentConditionDto): SalesDocumentCondition {
    // Refused rather than coerced to `eq`: a stored op that differs from the
    // one the operator sent is a rule that silently means something else.
    if ((dto.field === 'buyerWantsInvoice' || dto.field === 'orderCurrency') && dto.op !== 'eq') {
      throw conditionInvalid(
        `Condition field "${dto.field}" requires "op" to be "eq", got "${dto.op}"`,
        dto.field,
        'op',
      );
    }
    if (dto.field === 'buyerWantsInvoice') {
      if (typeof dto.boolValue !== 'boolean') {
        throw conditionInvalid(
          `Condition field "buyerWantsInvoice" requires a boolean "boolValue"`,
          'buyerWantsInvoice',
          'boolValue',
        );
      }
      return { field: 'buyerWantsInvoice', op: 'eq', value: dto.boolValue };
    }
    if (dto.field === 'orderCurrency') {
      const currency = dto.stringValue?.trim().toUpperCase();
      if (!isCurrencyCode(currency)) {
        throw conditionInvalid(
          `Condition field "orderCurrency" requires "stringValue" as a 3-letter ISO 4217 code, e.g. "PLN"`,
          'orderCurrency',
          'stringValue',
        );
      }
      return { field: 'orderCurrency', op: 'eq', value: currency };
    }
    let values = dto.values;
    if (dto.field === 'sourceConnection' && values !== undefined) {
      // Facts are trimmed and the system placeholder reads as "no source", so
      // an untrimmed, blank or placeholder value could never match an order -
      // and in `notIn` would exclude nothing. Normalised with the facts' own rule.
      const ids = values.map((value) => toSalesDocumentSourceConnectionId(value));
      if (ids.some((id) => id === null)) {
        throw conditionInvalid(
          `Condition field "sourceConnection" requires real connection ids in "values" (no blank or system id)`,
          'sourceConnection',
          'values',
        );
      }
      values = [...new Set(ids as string[])];
    }
    if (dto.field === 'sourceConnection' || dto.field === 'paymentMethod') {
      // Narrowed through the core guard, so "authorable over HTTP" and
      // "evaluable by the engine" cannot diverge.
      const candidate = { field: dto.field, op: dto.op, values };
      if (!isSalesDocumentCondition(candidate)) {
        const expected =
          dto.field === 'sourceConnection'
            ? `"op" "in" or "notIn" and "values" as 1 to ${SALES_DOCUMENT_CONDITION_MAX_VALUES} connection ids`
            : `"op" "in" and "values" from ${SalesDocumentPaymentMethodValues.join(', ')}`;
        throw conditionInvalid(`Condition field "${dto.field}" requires ${expected}`, dto.field, 'values');
      }
      return candidate;
    }
    if (dto.field === 'buyerHasTaxId') {
      if (typeof dto.boolValue !== 'boolean') {
        throw conditionInvalid(
          `Condition field "buyerHasTaxId" requires a boolean "boolValue"`,
          'buyerHasTaxId',
          'boolValue',
        );
      }
      return { field: 'buyerHasTaxId', op: 'eq', value: dto.boolValue };
    }
    if (dto.field === 'orderCountry') {
      // Blank-after-TRIM, not merely empty (#3190 review). `'   '` is length 3
      // and passed the old check, and the service then normalises it to `''` -
      // which the rule repository's own `toDomain` filters out on read, leaving
      // a rule with no conditions at all. `evaluateScope` treats that as
      // vacuously true, so the rule matches EVERY order in the market and holds
      // each one against any sibling rule. `SalesDocumentRulesService.createRule`
      // re-asserts the same invariant on the normalised array, which is the
      // durable guard; this one is the boundary's own, so the caller gets a
      // named 400 instead of a generic invalid-condition index.
      if (typeof dto.stringValue !== 'string' || dto.stringValue.trim().length === 0) {
        throw conditionInvalid(
          `Condition field "orderCountry" requires a non-blank "stringValue"`,
          'orderCountry',
          'stringValue',
        );
      }
      return { field: 'orderCountry', op: 'eq', value: dto.stringValue };
    }
    if (dto.op !== 'gte' && dto.op !== 'lt') {
      throw conditionInvalid(
        `Condition field "orderTotalGross" requires "op" to be "gte" or "lt", got "${dto.op}"`,
        'orderTotalGross',
        'op',
      );
    }
    // Narrowed through the CORE guards rather than re-stated here, so
    // "authorable over HTTP" and "evaluable by the engine" cannot diverge: a
    // shape this DTO accepted but `isSalesDocumentCondition` rejected would
    // persist a rule that reads as "never matches" with nothing said to the
    // operator.
    if (!isDecimalAmountString(dto.amount)) {
      throw conditionInvalid(
        `Condition field "orderTotalGross" requires "amount" as a decimal string, e.g. "450.00"`,
        'orderTotalGross',
        'amount',
      );
    }
    if (!isCurrencyCode(dto.currency)) {
      throw conditionInvalid(
        `Condition field "orderTotalGross" requires "currency" as a 3-letter ISO 4217 code, e.g. "PLN"`,
        'orderTotalGross',
        'currency',
      );
    }
    return { field: 'orderTotalGross', op: dto.op, amount: dto.amount, currency: dto.currency };
  }

  static fromDomain(condition: SalesDocumentCondition): SalesDocumentConditionDto {
    const dto = new SalesDocumentConditionDto();
    dto.field = condition.field;
    dto.op = condition.op;
    if (condition.field === 'buyerHasTaxId' || condition.field === 'buyerWantsInvoice') {
      dto.boolValue = condition.value;
    } else if (condition.field === 'orderCountry' || condition.field === 'orderCurrency') {
      dto.stringValue = condition.value;
    } else if (condition.field === 'sourceConnection' || condition.field === 'paymentMethod') {
      dto.values = [...condition.values];
    } else {
      dto.amount = condition.amount;
      dto.currency = condition.currency;
    }
    return dto;
  }
}

/** A condition the rule engine could not evaluate. `property` names the missing or bad value. */
function conditionInvalid(message: string, field: string, property: string): HttpException {
  return codedHttpError(HttpStatus.BAD_REQUEST, 'SALES_DOCUMENT_CONDITION_INVALID', message, {
    field,
    property,
  });
}
