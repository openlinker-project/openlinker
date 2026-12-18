/**
 * Furgonetka Webhook Provisioning Adapter
 *
 * `install(connectionId)` rotates the connection's webhook secret and points
 * the Furgonetka account's tracking webhook at OpenLinker. Furgonetka saves a
 * webhook only after verifying it, so the install is two calls (measured on
 * the sandbox 2026-12-03/07):
 *
 * 1. `PUT /account/settings/notification/webhook/check-command/{uuid}` with
 *    `{ webhookUrl, webhookToken, webhookFormat }`, polled until `successful`.
 *    Furgonetka POSTs a test delivery to the url and needs a 200 back.
 * 2. `POST /account/settings/notification` with the same three fields plus
 *    `orderNotifications` and `trackingNotifications`. Without step 1 this
 *    answers 400 "Zweryfikuj dane Webhook'a".
 *
 * The url is `${openlinkerCallbackBaseUrl}/webhooks/furgonetka/<connectionId>`;
 * the token is the secret Furgonetka mixes into each delivery's `control` md5.
 * Reading back: `GET /account/settings/notification/webhook` -> `{url, format, token}`.
 *
 * The POST replaces the account's notification settings and there is no read
 * of the full set (`GET /account/settings/notification` answers 405), so the
 * install keeps Furgonetka's e-mail on cancellation switched on and enables the
 * webhook for every tracking state the endpoint accepts.
 *
 * One webhook per Furgonetka account: installing again replaces it, and two
 * OpenLinker connections on one account would take the webhook from each
 * other (the status poll still covers the one that lost it).
 *
 * The secret travels only in the request body; it is never logged.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import { randomUUID } from 'crypto';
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

export const FURGONETKA_WEBHOOK_CHECK_COMMAND_PATH = '/account/settings/notification/webhook/check-command';
export const FURGONETKA_NOTIFICATION_SETTINGS_PATH = '/account/settings/notification';

/**
 * Longest `webhookUrl` Furgonetka accepts: 100 characters passes, 101 answers
 * 400 "Podana wartość jest za długa" (sandbox, 2026-12-07). The path and the
 * connection id take 57 of them, so the callback base may be 43 at most.
 */
export const FURGONETKA_WEBHOOK_URL_MAX_LENGTH = 100;

/** Tracking states the notification endpoint accepts (sandbox, 2026-12-07). */
export const FURGONETKA_WEBHOOK_TRACKING_STATES = [
  'collected',
  'collect-problem',
  'transit',
  'delivery',
  'delivery-problem',
  'delivered',
  'returned',
  'canceled',
] as const;

const CHECK_COMMAND_POLLS = 15;
const CHECK_COMMAND_POLL_MS = 2_000;

interface FurgonetkaCheckCommand {
  readonly status?: string;
  readonly errors?: ReadonlyArray<{ readonly message?: string }>;
}

export class FurgonetkaWebhookProvisioningAdapter implements WebhookProvisioningPort {
  private readonly logger = new Logger(FurgonetkaWebhookProvisioningAdapter.name);

  constructor(
    private readonly connectionPort: ConnectionPort,
    private readonly webhookSecretService: IWebhookSecretService,
    private readonly credentialsResolver: CredentialsResolverPort,
    private readonly http: HttpTransportFactoryPort,
    private readonly runtime: FurgonetkaClientRuntime,
    private readonly checkPollMs: number = CHECK_COMMAND_POLL_MS,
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
    const url = `${base.replace(/\/+$/, '')}/webhooks/${FURGONETKA_PLATFORM_TYPE}/${connectionId}`;
    // Checked before the secret is rotated, so a refused install leaves the
    // stored secret unchanged.
    if (url.length > FURGONETKA_WEBHOOK_URL_MAX_LENGTH) {
      throw new BadRequestException(
        `Furgonetka accepts a webhook URL of at most ${FURGONETKA_WEBHOOK_URL_MAX_LENGTH} characters, ` +
          `and ${url} has ${url.length}. Use a shorter OpenLinker callback URL ` +
          `(at most ${FURGONETKA_WEBHOOK_URL_MAX_LENGTH - (url.length - base.replace(/\/+$/, '').length)} characters).`,
      );
    }
    const { client } = await buildFurgonetkaClient(
      connection,
      this.credentialsResolver,
      this.http.forConnection(connection),
      this.runtime,
    );
    const { secret } = await this.webhookSecretService.rotate(FURGONETKA_PLATFORM_TYPE, connectionId, actorUserId);
    const webhook = { webhookUrl: url, webhookToken: secret, webhookFormat: 'json' };
    // The secret must rotate before the check, since the test delivery is signed
    // with the new one. So a failed re-install has already broken the webhook
    // that worked before: say so, and that the status poll is covering tracking.
    const brokenPrevious =
      config.webhooksConfigured === true
        ? ' The webhook set up before no longer works: OpenLinker already switched to a new secret, ' +
          'so every delivery signed with the old one is refused. Until a re-install succeeds, ' +
          'the status poll keeps tracking up to date.'
        : '';
    await this.verify(client, webhook, brokenPrevious);
    // Replacing the account setting is idempotent.
    await client.post(
      FURGONETKA_NOTIFICATION_SETTINGS_PATH,
      {
        ...webhook,
        orderNotifications: [{ state: 'canceled', webhook: false, email: true }],
        trackingNotifications: FURGONETKA_WEBHOOK_TRACKING_STATES.map((state) => ({ state, webhook: true })),
      },
      { idempotent: true },
    );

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

  /** Furgonetka test-delivers to the url and refuses to save an unverified one. */
  private async verify(
    client: { put<T>(path: string, body: unknown, options?: { idempotent?: boolean }): Promise<T>; get<T>(path: string): Promise<T> },
    webhook: Record<string, string>,
    brokenPrevious: string,
  ): Promise<void> {
    const path = `${FURGONETKA_WEBHOOK_CHECK_COMMAND_PATH}/${randomUUID()}`;
    await client.put(path, webhook, { idempotent: true });
    for (let attempt = 0; attempt < CHECK_COMMAND_POLLS; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, this.checkPollMs));
      const command = await client.get<FurgonetkaCheckCommand>(path);
      if (command.status === 'successful') {
        return;
      }
      if (command.status === 'error' || command.status === 'cancelled') {
        const reason = (command.errors ?? []).map((e) => e.message).filter(Boolean).join('; ');
        throw new BadRequestException(
          `Furgonetka could not reach the webhook URL ${webhook.webhookUrl}` +
            (reason ? `: ${reason}` : '') +
            '. The URL must be public and answer HTTP 200.' +
            brokenPrevious,
        );
      }
    }
    throw new BadRequestException(
      'Furgonetka did not finish verifying the webhook URL in time. Try again.' + brokenPrevious,
    );
  }
}
