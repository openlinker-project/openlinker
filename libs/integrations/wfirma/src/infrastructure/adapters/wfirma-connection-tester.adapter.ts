/**
 * wFirma Connection Tester
 *
 * Two reads: the chosen company, then one invoice. The first proves the keys
 * and the company, the second the permission to work with invoices. Whether the
 * company sends to KSeF cannot be read before a document is issued, so that is
 * reported as unchecked.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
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
import type { IWfirmaAdapterFactory } from '../../application/interfaces/wfirma-adapter.factory.interface';
import { WfirmaApiError } from '../../domain/exceptions/wfirma-api.error';
import { WfirmaRefusedError } from '../../domain/exceptions/wfirma-refused.error';
import { wfirmaRecords, wfirmaText, type WfirmaScalar } from '../../domain/types/wfirma-api.types';

export class WfirmaConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(WfirmaConnectionTesterAdapter.name);

  constructor(
    private readonly factory: IWfirmaAdapterFactory,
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
      const answer = await client.call(`companies/get/${client.companyId}`);
      const company = wfirmaRecords<{ id?: WfirmaScalar }>(answer.companies, 'company')[0];
      if (wfirmaText(company?.id) !== client.companyId) {
        throw new WfirmaRefusedError(
          'wFirma did not return the company with this ID. Check the company ID on the connection.',
          'connection-setup'
        );
      }
      await client.call('invoices/find', { invoices: { parameters: { limit: 1 } } });
      return withPermissionReport(
        {
          success: true,
          status: 200,
          message: 'Keys and company accepted',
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
    if (error instanceof WfirmaRefusedError) {
      return { outcome: 'misconfigured', message: error.message };
    }
    if (error instanceof WfirmaApiError) {
      return {
        ...(error.httpStatus !== undefined ? { status: error.httpStatus } : {}),
        ...(error.code === 'AUTH' ? { outcome: 'unauthorized' as const } : {}),
        message:
          error.code === 'NOT FOUND'
            ? 'wFirma did not find the company with this ID. Check the company ID on the connection.'
            : (error.reason ?? error.message),
      };
    }
    // Credential store failures can carry internals: logged, not shown.
    this.logger.warn(
      `wFirma probe failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { message: 'wFirma probe failed' };
  }
}
