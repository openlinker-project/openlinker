/**
 * Buyer Blocklist API Client (#3599)
 *
 * @module apps/web/src/features/customers/api
 */
import type {
  AddBuyerBlocklistEntryRequest,
  BuyerAccount,
  BuyerBlocklistEntry,
} from './buyer-blocklist.types';

export interface BuyerBlocklistApi {
  list: () => Promise<BuyerBlocklistEntry[]>;
  add: (entry: AddBuyerBlocklistEntryRequest) => Promise<BuyerBlocklistEntry>;
  remove: (entryId: string) => Promise<void>;
  findBuyerAccount: (orderNumber: string) => Promise<BuyerAccount>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export function createBuyerBlocklistApi(request: ApiRequest): BuyerBlocklistApi {
  return {
    list() {
      return request<BuyerBlocklistEntry[]>('/buyer-blocklist');
    },
    add(entry) {
      return request<BuyerBlocklistEntry>('/buyer-blocklist', {
        method: 'POST',
        body: JSON.stringify(entry),
      });
    },
    remove(entryId) {
      return request<void>(`/buyer-blocklist/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
    },
    findBuyerAccount(orderNumber) {
      const params = new URLSearchParams({ orderNumber });
      return request<BuyerAccount>(`/buyer-blocklist/buyer-account?${params.toString()}`);
    },
  };
}
