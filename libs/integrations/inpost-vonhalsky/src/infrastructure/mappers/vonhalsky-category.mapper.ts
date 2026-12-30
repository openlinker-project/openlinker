/**
 * InPost Von Halsky Category Mapper
 *
 * Reads the category tree and the attributes of a category.
 *
 * One unreadable node refuses the whole tree. The taxonomy sync deletes every
 * category that a complete run did not see, so a tree with a hole would delete
 * good categories.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import type { CategoryParameter, CategoryParameterType } from '@openlinker/core/listings';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import {
  VONHALSKY_BRAND_PARAMETER_ID,
  VONHALSKY_MPN_PARAMETER_ID,
  type VonHalskyCategory,
} from '../../domain/types/vonhalsky-category.types';

/** The longest value that an attribute takes. */
const MAX_ATTRIBUTE_VALUE = 1_024;

/** Text, long text, date and url attributes all go out as typed text. */
const PARAMETER_TYPES: Readonly<Record<string, CategoryParameterType>> = {
  DICTIONARY: 'dictionary',
  NUMERIC: 'integer',
  NUMERIC_FLOAT: 'float',
};

/** The names are Polish, as the attribute names that InPost returns. */
const PRODUCT_FIELD_PARAMETERS: readonly CategoryParameter[] = [
  {
    id: VONHALSKY_BRAND_PARAMETER_ID,
    name: 'Marka',
    type: 'string',
    required: true,
    multiValue: false,
    restrictions: { maxLength: 100 },
    section: 'product',
  },
  {
    id: VONHALSKY_MPN_PARAMETER_ID,
    name: 'Numer producenta (MPN)',
    type: 'string',
    required: false,
    multiValue: false,
    restrictions: { maxLength: 255 },
    section: 'product',
  },
];

/** Every category of the tree, parents before their children. */
export function readVonHalskyCategoryTree(answer: unknown): VonHalskyCategory[] {
  if (!Array.isArray(answer) || answer.length === 0) {
    throw new VonHalskyUnreadableAnswerException('the category tree is empty or not a list');
  }
  const categories: VonHalskyCategory[] = [];
  const visit = (nodes: readonly unknown[], parentId: string | null): void => {
    for (const node of nodes) {
      const source = readJsonObject(node);
      const id = readJsonText(source?.id);
      const name = readJsonText(source?.name);
      if (id === null || name === null) {
        throw new VonHalskyUnreadableAnswerException('a category has no id or no name');
      }
      const children = Array.isArray(source?.children) ? (source.children as unknown[]) : [];
      categories.push({ id, name, parentId, leaf: source?.leaf === true });
      visit(children, id);
    }
  };
  visit(answer, null);
  return categories;
}

/** The product fields that InPost keeps outside the attributes, then the attributes. */
export function readVonHalskyCategoryParameters(answer: unknown): CategoryParameter[] {
  if (!Array.isArray(answer)) {
    throw new VonHalskyUnreadableAnswerException('the category attributes are not a list');
  }
  return [...PRODUCT_FIELD_PARAMETERS, ...answer.map(toParameter)];
}

function toParameter(row: unknown): CategoryParameter {
  const source = readJsonObject(row);
  const id = readJsonText(source?.id);
  const name = readJsonText(source?.name);
  if (id === null || name === null) {
    // Skipping it could hide a required attribute.
    throw new VonHalskyUnreadableAnswerException('a category attribute has no id or no name');
  }
  const type = PARAMETER_TYPES[readJsonText(source?.type) ?? ''] ?? 'string';
  const expected = readJsonText(source?.expectedValue);
  const multiValue = expected === 'AT_LEAST_ONE' || expected === 'ANY';
  const unit = readJsonText(readJsonObject(source?.unitOfMeasureDetails)?.symbol);
  return {
    id,
    name,
    type,
    required: expected === 'ONE' || expected === 'AT_LEAST_ONE',
    multiValue,
    ...(unit === null ? {} : { unit }),
    ...(type === 'dictionary' ? { dictionary: readOptions(source?.dictionary) } : {}),
    restrictions: {
      ...(type === 'dictionary' ? { multipleChoices: multiValue } : {}),
      ...(type === 'string' ? { maxLength: MAX_ATTRIBUTE_VALUE } : {}),
      ...(multiValue ? {} : { allowedNumberOfValues: 1 }),
    },
    section: 'product',
  };
}

/** Active options in Polish, or without a language. */
function readOptions(dictionary: unknown): Array<{ id: string; value: string }> {
  const options = readJsonObject(dictionary)?.options;
  return (Array.isArray(options) ? options : []).flatMap((entry: unknown) => {
    const option = readJsonObject(entry);
    const id = readJsonText(option?.id);
    const value = readJsonText(option?.value);
    const lang = readJsonText(option?.lang);
    const usable = option?.active !== false && (lang === null || lang.startsWith('pl') || lang === '*');
    return id === null || value === null || !usable ? [] : [{ id, value }];
  });
}
