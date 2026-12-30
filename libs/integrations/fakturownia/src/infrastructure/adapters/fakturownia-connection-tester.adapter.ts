/**
 * Fakturownia Connection Tester
 *
 * One authenticated read, `GET /account.json`. Fakturownia answers 401 for a
 * wrong token AND for a subdomain that does not exist (live check 2026-12-29),
 * so the message names both. Whether the account is connected to KSeF cannot be
 * read before a document is sent, so that is reported as unchecked.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';
import type { IFakturowniaAdapterFactory } from '../../application/interfaces/fakturownia-adapter.factory.interface';
import { FakturowniaApiError } from '../../domain/exceptions/fakturownia-api.error';
import { FakturowniaRefusedError } from '../../domain/exceptions/fakturownia-refused.error';

export class FakturowniaConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(FakturowniaConnectionTesterAdapter.name);

  constructor(
    private readonly factory: IFakturowniaAdapterFactory,
    private readonly http: HttpTransportFactoryPort
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const client = await this.factory.createHttpClient(
        connection,
        credentialsResolver,
        this.logger,
        this.http.forConnection(connection)
      );
      await client.get('/account.json');
      return withPermissionReport(
        {
          success: true,
          status: 200,
          message: 'Connection reachable and token accepted',
          latencyMs: Date.now() - startedAt,
        },
        buildPermissionReport([], connection.enabledCapabilities, () => true, [
          { kind: 'key-permissions' },
          { kind: 'document-lane', label: 'KSeF' },
        ])
      );
    } catch (error) {
      return { success: false, latencyMs: Date.now() - startedAt, ...this.toFailure(error) };
    }
  }

  private toFailure(
    error: unknown
  ): Pick<ConnectionTestResult, 'message' | 'status' | 'outcome'> {
    if (error instanceof FakturowniaRefusedError) {
      return { outcome: 'misconfigured', message: error.message };
    }
    if (error instanceof FakturowniaApiError) {
      return {
        ...(error.statusCode !== null ? { status: error.statusCode } : {}),
        ...(error.statusCode === 401 ? { outcome: 'unauthorized' as const } : {}),
        message: error.reason ?? error.message,
      };
    }
    // Credential store failures can carry internals: logged, not shown.
    this.logger.warn(
      `Fakturownia probe failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { message: 'Fakturownia probe failed' };
  }
}
