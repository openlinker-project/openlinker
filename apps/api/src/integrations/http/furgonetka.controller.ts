/**
 * Furgonetka Integration Controller
 *
 * Connects a Furgonetka.pl account through the OAuth2 authorization-code
 * flow, over the neutral `IOAuthConnectionService`. This controller supplies
 * the platform binding, the connection config seed (`environment`, optional
 * `companyId`) and the app credentials, which are DEPLOYMENT settings read
 * from env vars rather than request input:
 *   - `OL_FURGONETKA_CLIENT_ID`, `OL_FURGONETKA_CLIENT_SECRET` (required);
 *   - `OL_FURGONETKA_REDIRECT_URI`, defaulting to the web callback page
 *     `${WEB_URL}/integrations/furgonetka/connect/callback`.
 *
 * The callback is a JSON endpoint the web callback page calls with the code;
 * a replay inside the completed-state window answers the same connection.
 *
 * @module apps/api/src/integrations/http
 */
import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FURGONETKA_ADAPTER_KEY, FURGONETKA_PLATFORM_TYPE } from '@openlinker/integrations-furgonetka';
import { Logger } from '@openlinker/shared/logging';

import { Public } from '../../auth/decorators/public.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  IOAuthConnectionService,
  OAUTH_CONNECTION_SERVICE_TOKEN,
} from '../application/interfaces/oauth-connection.service.interface';
import { FurgonetkaOAuthCallbackQueryDto } from './dto/furgonetka-oauth-callback-query.dto';
import { FurgonetkaOAuthConnectDto } from './dto/furgonetka-oauth-connect.dto';

export const FURGONETKA_CALLBACK_PATH = '/integrations/furgonetka/connect/callback';
const DEFAULT_WEB_URL = 'http://localhost:4173';

export interface FurgonetkaOAuthCallbackResponse {
  message: string;
  connectionId: string;
  connectionName: string;
}

@ApiTags('furgonetka')
@Controller('integrations/furgonetka')
export class FurgonetkaController {
  private readonly logger = new Logger(FurgonetkaController.name);

  constructor(
    @Inject(OAUTH_CONNECTION_SERVICE_TOKEN)
    private readonly oauthService: IOAuthConnectionService,
    private readonly config: ConfigService,
  ) {}

  @Roles('admin')
  @ApiBearerAuth()
  @Post('oauth/connect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start the Furgonetka OAuth flow' })
  @ApiResponse({ status: 200, description: 'Authorization URL to send the operator to, and the state' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 503, description: 'The Furgonetka OAuth app is not configured on this deployment' })
  async connect(@Body() dto: FurgonetkaOAuthConnectDto): Promise<{ authorizationUrl: string; state: string }> {
    const clientId = this.config.get<string>('OL_FURGONETKA_CLIENT_ID')?.trim() ?? '';
    const clientSecret = this.config.get<string>('OL_FURGONETKA_CLIENT_SECRET')?.trim() ?? '';
    if (clientId.length === 0 || clientSecret.length === 0) {
      throw codedHttpError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'OAUTH_ADAPTER_NOT_REGISTERED',
        'Furgonetka OAuth is not configured: set OL_FURGONETKA_CLIENT_ID and OL_FURGONETKA_CLIENT_SECRET',
        { adapterKey: FURGONETKA_ADAPTER_KEY },
      );
    }
    this.logger.log(`Initiating Furgonetka OAuth flow (environment: ${dto.environment})`);
    return this.oauthService.generateAuthorizationUrl({
      adapterKey: FURGONETKA_ADAPTER_KEY,
      platformType: FURGONETKA_PLATFORM_TYPE,
      clientId,
      clientSecret,
      redirectUri: this.redirectUri(),
      connectionName: dto.connectionName || `Furgonetka ${dto.environment}`,
      connectionId: dto.connectionId,
      salesSpaceId: dto.salesSpaceId,
      setupItemId: dto.setupItemId,
      // A reauth rotates credentials only; the seed is used to reach the right host.
      initialConfig: {
        environment: dto.environment,
        ...(dto.companyId !== undefined ? { companyId: dto.companyId } : {}),
      },
    });
  }

  @Public()
  @Get('oauth/callback')
  @ApiOperation({ summary: 'Complete the Furgonetka OAuth flow with the redirect code and state' })
  @ApiResponse({ status: 200, description: 'Connection created or re-authorized' })
  @ApiResponse({ status: 400, description: 'Missing, invalid or expired state, or a refused code' })
  async callback(@Query() query: FurgonetkaOAuthCallbackQueryDto): Promise<FurgonetkaOAuthCallbackResponse> {
    if (!query.state) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'OAUTH_STATE_MISSING',
        'Missing state parameter (required for CSRF protection)',
      );
    }
    const stateData = await this.oauthService.validateState(query.state);
    if (!stateData) {
      const completed = await this.oauthService.checkCompletedState(query.state);
      if (completed) {
        return {
          message: 'Furgonetka account connected.',
          connectionId: completed.connectionId,
          connectionName: completed.connectionName,
        };
      }
      throw codedHttpError(HttpStatus.BAD_REQUEST, 'OAUTH_STATE_INVALID', 'Invalid or expired OAuth state parameter');
    }
    if (stateData.adapterKey !== FURGONETKA_ADAPTER_KEY) {
      throw codedHttpError(HttpStatus.BAD_REQUEST, 'OAUTH_STATE_INVALID', 'OAuth state belongs to another platform');
    }
    const connection = await this.oauthService.completeAuthorization(query.code, stateData);
    await this.oauthService.markStateCompleted(query.state, connection.id, connection.name);
    return {
      message: 'Furgonetka account connected.',
      connectionId: connection.id,
      connectionName: connection.name,
    };
  }

  private redirectUri(): string {
    const configured = this.config.get<string>('OL_FURGONETKA_REDIRECT_URI')?.trim();
    if (configured) {
      return configured;
    }
    const webUrl = (this.config.get<string>('WEB_URL') ?? DEFAULT_WEB_URL).replace(/\/+$/, '');
    return `${webUrl}${FURGONETKA_CALLBACK_PATH}`;
  }
}
