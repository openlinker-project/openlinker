import type { CatalogueMode } from '../../connections';
import type { DeliveryOnDocumentsConfig } from '../../delivery-on-documents';
import type { OrderSyncStart } from '../../connections';

export interface StartAllegroOAuthInput {
  /**
   * Required to create a connection. A re-authentication (`connectionId`) may
   * omit both: the server reuses the pair stored on the connection (#4568).
   */
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  environment?: 'sandbox' | 'production';
  connectionName?: string;
  masterCatalogConnectionId?: string;
  /** `none` declares a marketplace-only connection with no product catalogue; seeded into the new connection (#4281). */
  catalogueMode?: Extract<CatalogueMode, 'none'>;
  /**
   * UUID of an existing Allegro connection to re-authenticate in place. When
   * set, the callback rotates that connection's credentials and clears its
   * needs_reauth flag instead of creating a new connection (#819).
   */
  connectionId?: string;
  /** How delivery appears on receipts and invoices; seeded into the new connection (#3911). */
  deliveryOnDocuments?: DeliveryOnDocumentsConfig;
  /** Where order sync starts for the new connection; absent means only new orders (#4228). */
  orderSyncStart?: OrderSyncStart;
  /** The sales space the new connection belongs to, and the item of its setup plan it completes. */
  salesSpaceId?: string;
  setupItemId?: string;
}

export interface StartAllegroOAuthResponse {
  authorizationUrl: string;
  state: string;
}

export interface AllegroCallbackResponse {
  message: string;
  connectionId: string;
  connectionName: string;
}

/**
 * One entry from `GET /integrations/allegro/connections/:id/responsible-producers`.
 * Mirrors the BE neutral `ResponsibleProducerEntry` shape so the FE Select
 * can render directly from the API response.
 */
export interface AllegroResponsibleProducer {
  id: string;
  name: string;
  kind:
    | 'PRODUCER'
    | 'IMPORTER'
    | 'AUTHORIZED_REPRESENTATIVE'
    | 'FULFILLMENT_SERVICE_PROVIDER';
}

/**
 * Result of `POST /integrations/allegro/connections/:id/safety-attachments`.
 * Only `id` is referenced by Allegro on offer create; the remaining
 * fields are echoed for the wizard's attachment list rendering.
 */
export interface AllegroSafetyAttachmentUploadResponse {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AllegroApi {
  startOAuth: (input: StartAllegroOAuthInput) => Promise<StartAllegroOAuthResponse>;
  handleCallback: (code: string, state: string) => Promise<AllegroCallbackResponse>;
  listResponsibleProducers: (connectionId: string) => Promise<AllegroResponsibleProducer[]>;
  uploadSafetyAttachment: (
    connectionId: string,
    file: File,
  ) => Promise<AllegroSafetyAttachmentUploadResponse>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export function createAllegroApi(request: ApiRequest): AllegroApi {
  return {
    startOAuth(input): Promise<StartAllegroOAuthResponse> {
      return request<StartAllegroOAuthResponse>('/integrations/allegro/oauth/connect', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    handleCallback(code, state): Promise<AllegroCallbackResponse> {
      const params = new URLSearchParams({ code, state });
      return request<AllegroCallbackResponse>(`/integrations/allegro/oauth/callback?${params.toString()}`);
    },

    listResponsibleProducers(connectionId): Promise<AllegroResponsibleProducer[]> {
      return request<AllegroResponsibleProducer[]>(
        `/integrations/allegro/connections/${connectionId}/responsible-producers`,
      );
    },

    uploadSafetyAttachment(connectionId, file): Promise<AllegroSafetyAttachmentUploadResponse> {
      const formData = new FormData();
      formData.append('file', file, file.name);
      return request<AllegroSafetyAttachmentUploadResponse>(
        `/integrations/allegro/connections/${connectionId}/safety-attachments`,
        {
          method: 'POST',
          body: formData,
        },
      );
    },
  };
}
