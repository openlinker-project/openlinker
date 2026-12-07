/**
 * Furgonetka Webhook Provisioning Adapter
 *
 * `install(connectionId)` rotates the connection's webhook secret and points
 * the Furgonetka account's tracking webhook at OpenLinker:
 * `PUT /account/settings/notification/webhook` with
 * `{ url, format: 'json', token }`, where the url is
 * `${openlinkerCallbackBaseUrl}/webhooks/furgonetka/<connectionId>` and the
 * token is the secret Furgonetka mixes into each delivery's `control` md5.
 *
 * One webhook per Furgonetka account: installing again replaces it, and two
 * OpenLinker connections on one account would take the webhook from each
 * other (the status poll still covers the one that lost it).
 *
 * Unverified: the sandbox reads the setting (`GET` answers
 * `{url, format, token}`) but answered 405 to PUT, POST and PATCH on that path
 * (2026-12-07), so the write may need a different route or be panel-only. The
 * shape follows the read.
 *
 * The secret travels only in the request body; it is never logged.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import { BadRequestException } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type {
  CredentialsResolverPort,
  IWebhookSecretService,
  WebhookProvisioningPort,
  WebhookProvisioningResult,
} from '@openlinker/core/integrations';

import { FURGONETKA_PLATFORM_TYPE } from '../../furgonetka.constants';
import { buildFurgonetkaClient, type FurgonetkaClientRuntime } from '../http/furgonetka-client.builder';

export const FURGONETKA_WEBHOOK_SETTINGS_PATH = '/account/settings/notification/webhook';

export class FurgonetkaWebhookProvisioningAdapter implements WebhookProvisioningPort {
  private readonly logger = new Logger(FurgonetkaWebhookProvisioningAdapter.name);

  constructor(
    private readonly connectionPort: ConnectionPort,
    private readonly webhookSecretService: IWebhookSecretService,
    private readonly credentialsResolver: CredentialsResolverPort,
    private readonly http: HttpTransportFactoryPort,
    private readonly runtime: FurgonetkaClientRuntime,
  ) {}

  async install(connectionId: string, actorUserId?: string): Promise<WebhookProvisioningResult> {
    const connection = await this.connectionPort.get(connectionId);
    const config = (connection.config ?? {}) as Record<string, unknown>;
    const base = typeof config.openlinkerCallbackBaseUrl === 'string' ? config.openlinkerCallbackBaseUrl.trim() : '';
    if (base.length === 0) {
      throw new BadRequestException(
        'Set the OpenLinker callback URL on the connection-edit page before configuring webhooks. ' +
          'Furgonetka needs a public OpenLinker URL to POST tracking updates to.',
      );
    }
    const { client } = await buildFurgonetkaClient(
      connection,
      this.credentialsResolver,
      this.http.forConnection(connection),
      this.runtime,
    );
    const { secret } = await this.webhookSecretService.rotate(FURGONETKA_PLATFORM_TYPE, connectionId, actorUserId);
    const url = `${base.replace(/\/+$/, '')}/webhooks/${FURGONETKA_PLATFORM_TYPE}/${connectionId}`;
    // Replacing the account setting is idempotent.
    await client.put(FURGONETKA_WEBHOOK_SETTINGS_PATH, { url, format: 'json', token: secret }, { idempotent: true });

    let warning: string | undefined;
    try {
      await this.connectionPort.update(connectionId, { config: { ...connection.config, webhooksConfigured: true } });
    } catch (error) {
      warning = 'state-update-failed';
      this.logger.warn(
        `Furgonetka webhook set for ${connectionId} but the connection flag was not saved: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.logger.log(`Furgonetka tracking webhook set for connection ${connectionId}`);
    return { webhooksConfigured: true, testPingTriggered: false, ...(warning ? { warning } : {}) };
  }
}
