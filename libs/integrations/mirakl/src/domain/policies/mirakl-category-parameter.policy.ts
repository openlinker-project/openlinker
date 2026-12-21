/**
 * Mirakl Category Parameter Policy
 *
 * Maps PM11 card attributes (with their VL11 values) onto core's neutral
 * `CategoryParameter`. Card attributes describe the product card, so every
 * parameter is `section: 'product'`. An attribute type this plugin does not
 * know is read as text rather than dropped, so a required one is still asked
 * for. A single-value LIST whose list is too long to send is text marked
 * `valueSearch`, so the wizard searches the list instead (#4616).
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import type { CategoryParameter, CategoryParameterType } from '@openlinker/core/listings';
import type { MiraklProductAttribute, MiraklValueList } from '../types/mirakl-catalog.types';

const TYPE_BY_MIRAKL: Readonly<Record<string, CategoryParameterType>> = {
  INTEGER: 'integer',
  DECIMAL: 'float',
  LIST: 'dictionary',
  LIST_MULTIPLE_VALUES: 'dictionary',
};

export function mapMiraklAttribute(
  attribute: MiraklProductAttribute,
  valueList: MiraklValueList | undefined,
  options: { valueSearch?: boolean } = {}
): CategoryParameter | null {
  if (!attribute.code) {
    return null;
  }
  const type = TYPE_BY_MIRAKL[(attribute.type ?? '').toUpperCase()] ?? 'string';
  const multi = (attribute.type ?? '').toUpperCase() === 'LIST_MULTIPLE_VALUES';
  const dictionary =
    type === 'dictionary'
      ? (valueList?.values ?? [])
          .filter((value) => value.code)
          .map((value) => ({
            id: value.code as string,
            value: value.label?.trim() || (value.code as string),
          }))
      : undefined;
  // A single-value LIST too long to send is searched by the wizard (#4616).
  // A long multi-value list stays free text: the search picks one value.
  const valueSearch = options.valueSearch === true && type === 'dictionary' && !multi;
  return {
    id: attribute.code,
    name: attribute.label?.trim() || attribute.code,
    // A LIST whose values could not be read is offered as free text, so the
    // operator can still fill it.
    type: type === 'dictionary' && (dictionary?.length ?? 0) === 0 ? 'string' : type,
    required:
      attribute.required === true ||
      (attribute.requirement_level ?? '').toUpperCase() === 'REQUIRED',
    ...(multi && { multiValue: true }),
    ...(valueSearch && { valueSearch: true }),
    ...(dictionary && dictionary.length > 0 && { dictionary }),
    restrictions: multi ? { multipleChoices: true } : {},
    section: 'product',
  };
}
