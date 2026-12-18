/**
 * Webhook Controller
 *
 * HTTP REST API endpoints for webhook ingestion. Handles inbound webhook
 * requests from external systems (e.g., PrestaShop), validates signatures,
 * performs deduplication, and publishes events to the event bus.
 *
 * @module apps/api/src/webhooks/http
 */
import {
  Controller,
  Post,
  Param,
  Headers,
  Query,
  Req,
  Res,
  HttpCode,
  HttpStatus,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiHeader } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator';
import { WebhookService } from '../application/services/webhook.service';
import { RequestWithRawBody } from './middleware/raw-body.middleware';
import { readStringQuery } from './read-string-query';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { webhookPayloadTooLarge, webhookUnauthorized } from './webhook-errors';
import { WebhookAuthenticationException } from '../application/errors/webhook-authentication.exception';
import { WebhookReplayException } from '../application/errors/webhook-replay.exception';
import { WebhookDecodeException } from '../application/errors/webhook-decode.exception';
import { WebhookRoutingUnavailableException } from '../application/errors/webhook-routing-unavailable.exception';
import { Logger } from '@openlinker/shared/logging';

@Public()
@ApiTags('webhooks')
// Version-neutral (#1133): external platforms provision `/webhooks/...` URLs and
// the raw-body middleware is keyed on the literal `/webhooks` path — this ingress
// must stay reachable without the `/v1` prefix.
@Controller({ path: 'webhooks', version: VERSION_NEUTRAL })
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);
  private readonly MAX_BODY_SIZE = 256 * 1024; // 256KB

  constructor(
    private readonly webhookService: WebhookService,
  ) {}

  @Post(':provider/:connectionId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Receive inbound webhook from external system' })
  @ApiParam({ name: 'provider', description: 'Provider identifier (e.g., "prestashop")', example: 'prestashop' })
  @ApiParam({ name: 'connectionId', description: 'Connection identifier (UUID)', example: '123e4567-e89b-12d3-a456-426614174000' })
  @ApiHeader({
    name: 'X-OpenLinker-Timestamp',
    description:
      'Provider-specific signature timestamp. OL-module providers (e.g. PrestaShop) send Unix ms here; third-party providers use their own header (e.g. InPost `x-inpost-timestamp`). The connection\'s registered decoder reads the right one (ADR-021).',
    required: false,
  })
  @ApiHeader({
    name: 'X-OpenLinker-Signature',
    description:
      'Provider-specific webhook signature. OL-module providers send `sha256=<hex>`; third-party providers use their own scheme + header (e.g. InPost `x-inpost-signature`, base64 HMAC). Resolved per-provider by the registered decoder.',
    required: false,
  })
  @ApiResponse({ status: 200, description: 'Subscription-verification handshake echoed back' })
  @ApiResponse({ status: 202, description: 'Webhook accepted and queued for processing' })
  @ApiResponse({ status: 400, description: 'Invalid request payload or malformed data' })
  @ApiResponse({ status: 401, description: 'Invalid signature or timestamp out of window' })
  @ApiResponse({ status: 404, description: 'Connection not found or disabled' })
  @ApiResponse({ status: 413, description: 'Request payload too large' })
  @ApiResponse({
    status: 503,
    description:
      'Routing temporarily unavailable (e.g. the connection could not be read). The delivery was NOT recorded — retry it.',
  })
  async receiveWebhook(
    @Param('provider') provider: string,
    @Param('connectionId') connectionId: string,
    @Headers() headers: Record<string, string>,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithRawBody,
    // Only usage of the raw Response object in this controller — needed to
    // override the route's default 202 with 200 on the handshake-echo path
    // (see the res.status(HttpStatus.OK) call below). Passthrough mode still
    // lets Nest serialize the returned body as normal.
    @Res({ passthrough: true }) res: Response,
  ): Promise<Record<string, unknown> | void> {
    // No `@Body() WebhookRequestDto` — the body shape is the provider's, not
    // OL's (ADR-021). The per-provider decoder (resolved in WebhookService)
    // verifies + parses the raw bytes; the host OL-module default decoder still
    // validates the WebhookRequestDto envelope for OL-enveloped providers.
    // Get raw body from request (set by express.json() verify hook in main.ts)
    const rawBody = req.rawBody;

    if (!rawBody) {
      this.logger.warn(`Raw body not available: provider=${provider}, connectionId=${connectionId}`);
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_RAW_BODY_MISSING',
        'Raw body not available for signature verification',
      );
    }

    // Validate request size
    if (rawBody.length > this.MAX_BODY_SIZE) {
      this.logger.warn(
        `Request body too large: provider=${provider}, connectionId=${connectionId}, size=${rawBody.length}`,
      );
      throw webhookPayloadTooLarge(
        `Request body exceeds maximum size of ${this.MAX_BODY_SIZE} bytes. Actual size: ${rawBody.length} bytes`,
        { maxBytes: this.MAX_BODY_SIZE, actualBytes: rawBody.length },
      );
    }

    // Validate provider and connectionId format
    if (!provider || !/^[a-z]+$/.test(provider)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PROVIDER_INVALID',
        'Invalid provider format. Must be lowercase letters only.',
      );
    }

    if (!connectionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(connectionId)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_CONNECTION_ID_INVALID',
        'Invalid connectionId format. Must be a valid UUID.',
      );
    }

    try {
      const result = await this.webhookService.processWebhook(
        provider,
        connectionId,
        rawBody,
        headers,
        readStringQuery(query),
      );
      if (result !== undefined) {
        // A body to send means 200: Infakt's handshake echo reports "could not
        // verify" on our default 202 (2026-07-01), and Furgonetka verifies a
        // webhook only on 200 `{"status":"ok"}` (2026-12-07). A provider with
        // neither keeps the route's default 202 via @HttpCode above.
        res.status(HttpStatus.OK);
      }
      return result;
    } catch (error) {
      // Map domain exceptions to HTTP exceptions
      if (error instanceof WebhookDecodeException) {
        // Authentic request, unusable body (decoder `reject`) → 400.
        this.logger.warn(
          `Webhook body decode failed: provider=${provider}, connectionId=${connectionId}`,
          error.message,
        );
        throw codedHttpError(HttpStatus.BAD_REQUEST, 'WEBHOOK_BODY_UNREADABLE', error.message, {
          provider,
          connectionId,
        });
      }

      if (error instanceof WebhookAuthenticationException) {
        this.logger.warn(
          `Webhook authentication failed: provider=${provider}, connectionId=${connectionId}`,
          error.message,
        );
        throw webhookUnauthorized('WEBHOOK_AUTHENTICATION_FAILED', error.message, {
          provider,
          connectionId,
        });
      }

      if (error instanceof WebhookReplayException) {
        this.logger.warn(
          `Webhook replay detected: provider=${provider}, connectionId=${connectionId}`,
          error.message,
        );
        throw webhookUnauthorized('WEBHOOK_REPLAY_REJECTED', error.message, {
          provider,
          connectionId,
        });
      }

      // Transient routing failure (#2280): 503, so the source retries. This
      // MUST precede the legacy message matcher below — an inner
      // `AdapterNotFoundException` reads "Adapter not found: …", which that
      // matcher would turn into a 404, and a marketplace commonly answers a
      // 404 by tearing the webhook subscription down.
      if (error instanceof WebhookRoutingUnavailableException) {
        // Log the CAUSE's stack: this wrapper's own stack starts at the
        // routing service and never shows where the failure originated.
        const cause = error.cause;
        this.logger.error(
          `Webhook routing unavailable (asking the source to retry): provider=${provider}, connectionId=${connectionId}`,
          cause instanceof Error ? (cause.stack ?? cause.message) : error.stack,
        );
        throw codedHttpError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'WEBHOOK_ROUTING_UNAVAILABLE',
          error.message,
          { provider, connectionId },
        );
      }

      if (error instanceof Error) {
        if (error.message.includes('not found') || error.message.includes('disabled')) {
          throw codedHttpError(HttpStatus.NOT_FOUND, 'WEBHOOK_TARGET_UNAVAILABLE', error.message, {
            provider,
            connectionId,
          });
        }
        if (error.message.includes('signature') || error.message.includes('authentication')) {
          throw webhookUnauthorized('WEBHOOK_AUTHENTICATION_FAILED', error.message, {
            provider,
            connectionId,
          });
        }
        if (error.message.includes('replay') || error.message.includes('timestamp')) {
          throw webhookUnauthorized('WEBHOOK_REPLAY_REJECTED', error.message, {
            provider,
            connectionId,
          });
        }
      }

      // Re-throw unknown errors
      this.logger.error(
        `Unexpected error processing webhook: provider=${provider}, connectionId=${connectionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }
}

