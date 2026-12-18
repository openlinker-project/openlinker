/**
 * Furgonetka API Wire Types
 *
 * Only the response shapes this package reads. Error bodies come in two
 * shapes (measured on the sandbox): a validation list
 * `{"errors":[{path,message,details,code}]}` and a single object
 * `{"code":"access_denied","message":"...","details":""}`; both are
 * normalised to a list of `FurgonetkaApiError`.
 *
 * @module libs/integrations/furgonetka/src/domain/types
 */

export interface FurgonetkaApiError {
  readonly path: string;
  readonly message: string;
  readonly details: string;
  readonly code: string;
}

/** `POST /oauth/token` reply. */
export interface FurgonetkaTokenResponse {
  readonly token_type?: string;
  readonly expires_in?: number;
  readonly access_token?: string;
  readonly refresh_token?: string;
}

/** `POST /oauth/token` refusal (OAuth2 error body). */
export interface FurgonetkaTokenErrorBody {
  readonly error?: string;
  readonly error_description?: string;
  readonly hint?: string;
}

export interface FurgonetkaCompany {
  readonly company_id: number;
  readonly name: string;
  readonly account_type?: string;
  readonly acl_role?: string;
  readonly actual?: boolean;
}

/** `GET /account/companies` reply. */
export interface FurgonetkaCompaniesResponse {
  readonly companies?: readonly FurgonetkaCompany[];
}

/** `GET /account/balance` reply (the fields the connection test reads). */
export interface FurgonetkaBalanceResponse {
  /** Current balance in the account currency. */
  readonly balance?: number;
  /** Present when the account pays on credit; `amount_left` is what can still be spent. */
  readonly credit_usage?: { readonly amount_left?: number } | null;
}
