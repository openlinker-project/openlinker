/**
 * The "add a blocklist entry" form (#3599). Checks only what the operator can
 * fix while typing; what is comparable is decided by the API.
 *
 * @module apps/web/src/features/customers/components
 */
import { z } from 'zod';
import {
  BuyerBlocklistEntryTypeValues,
  type AddBuyerBlocklistEntryRequest,
} from '../api/buyer-blocklist.types';

export const BLOCKLIST_REASON_MAX_LENGTH = 500;
const MIN_PHONE_DIGITS = 7;

export interface BlocklistFormMessages {
  valueRequired: string;
  emailInvalid: string;
  phoneTooShort: string;
  addressRequired: string;
  countryInvalid: string;
}

export function buildAddBlocklistEntrySchema(messages: BlocklistFormMessages) {
  return z
    .object({
      type: z.enum(BuyerBlocklistEntryTypeValues),
      value: z.string().trim(),
      address1: z.string().trim(),
      postcode: z.string().trim(),
      city: z.string().trim(),
      countryIso2: z.string().trim(),
      reason: z.string().trim().max(BLOCKLIST_REASON_MAX_LENGTH),
    })
    .superRefine((form, ctx) => {
      const issue = (path: string, message: string): void => {
        ctx.addIssue({ code: 'custom', path: [path], message });
      };
      if (form.type === 'address') {
        if (!form.address1) issue('address1', messages.addressRequired);
        if (!form.postcode) issue('postcode', messages.valueRequired);
        if (!/^[A-Za-z]{2}$/.test(form.countryIso2)) issue('countryIso2', messages.countryInvalid);
        return;
      }
      if (!form.value) issue('value', messages.valueRequired);
      else if (form.type === 'email' && !/^\S+@\S+\.\S+$/.test(form.value)) {
        issue('value', messages.emailInvalid);
      } else if (form.type === 'phone' && form.value.replace(/\D/g, '').length < MIN_PHONE_DIGITS) {
        issue('value', messages.phoneTooShort);
      }
    });
}

export type AddBlocklistEntryForm = z.infer<ReturnType<typeof buildAddBlocklistEntrySchema>>;

export function toAddBlocklistEntryRequest(form: AddBlocklistEntryForm): AddBuyerBlocklistEntryRequest {
  const reason = form.reason ? { reason: form.reason } : {};
  if (form.type !== 'address') return { type: form.type, value: form.value, ...reason };
  return {
    type: 'address',
    address: {
      address1: form.address1,
      postcode: form.postcode,
      ...(form.city ? { city: form.city } : {}),
      countryIso2: form.countryIso2.toUpperCase(),
    },
    ...reason,
  };
}
