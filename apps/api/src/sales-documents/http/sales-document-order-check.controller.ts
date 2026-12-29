/**
 * Sales-Document Order Check Controller (#4489)
 *
 * `GET /sales-documents/order-check`: what real orders get under the CURRENT
 * rules, and why - each order's routing facts, the trace and the document
 * already issued, plus what the waiting orders will get. A READ: nothing is
 * issued, routed or written.
 *
 * Its own controller rather than a widening of `GET /orders` (the issue's
 * assumption): the filters are routing facts, and the answer is a routing
 * explanation, neither of which belongs on the generic order list. It reads
 * the orders store through `ISalesDocumentViewService`, never a repository
 * port across a context boundary.
 *
 * Open to every role that can read orders (`GET /orders/:id/sales-document`
 * is the precedent): the data is the operator's own orders, not settings.
 *
 * @module apps/api/src/sales-documents/http
 */
import { Controller, Get, HttpCode, HttpStatus, Inject, Query, type HttpException } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ISalesDocumentViewService,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  type SalesDocumentOrderCheckCursor,
} from '@openlinker/core/orders';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { SalesDocumentOrderCheckQueryDto } from './dto/sales-document-order-check-query.dto';
import { SalesDocumentOrderCheckPageDto } from './dto/sales-document-order-check-response.dto';

function malformedCursor(): HttpException {
  return codedHttpError(HttpStatus.BAD_REQUEST, 'CURSOR_MALFORMED', 'Malformed cursor');
}

export function encodeOrderCheckCursor(cursor: SalesDocumentOrderCheckCursor): string {
  return Buffer.from(JSON.stringify({ at: cursor.at, id: cursor.id }), 'utf8').toString('base64url');
}

/** The exact UTC instant the repository writes, microseconds included (`...T12:00:00.123456Z`). */
const CURSOR_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** An unreadable cursor is the caller's error, never a silent restart from page one. */
export function decodeOrderCheckCursor(raw: string | undefined): SalesDocumentOrderCheckCursor | undefined {
  if (raw === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw malformedCursor();
  }
  const record = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const at = record['at'];
  if (
    typeof at !== 'string' ||
    !CURSOR_AT_PATTERN.test(at) ||
    Number.isNaN(Date.parse(at)) ||
    typeof record['id'] !== 'string' ||
    record['id'] === ''
  ) {
    throw malformedCursor();
  }
  return { at, id: record['id'] };
}

@Roles('admin', 'operator', 'viewer')
@ApiBearerAuth()
@ApiTags('sales-documents')
@Controller('sales-documents')
export class SalesDocumentOrderCheckController {
  constructor(
    @Inject(SALES_DOCUMENT_VIEW_SERVICE_TOKEN)
    private readonly salesDocumentView: ISalesDocumentViewService,
  ) {}

  @Get('order-check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'What real orders get under the current sales-document rules, and why',
    description:
      'A keyset page of orders from the discovery window (newest first) with the facts routing reads, ' +
      "the current rules' trace and the document already issued, plus a summary over the same " +
      'filters with `tab` ignored: waiting and issued counts and, for WAITING orders only, how many ' +
      'each outcome gets. Waiting = no invoice or receipt record and not cancelled. Read-only.',
  })
  @ApiResponse({ status: 200, type: SalesDocumentOrderCheckPageDto })
  @ApiResponse({ status: 400, description: 'Invalid filter or malformed cursor' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async checkOrders(@Query() query: SalesDocumentOrderCheckQueryDto): Promise<SalesDocumentOrderCheckPageDto> {
    const page = await this.salesDocumentView.checkOrders(
      {
        tab: query.tab,
        country: query.country,
        connectionId: query.connectionId,
        sourceUnknown: query.sourceUnknown,
        q: query.q,
        tax: query.tax,
        wants: query.wants,
        amountFrom: query.amountFrom === undefined ? undefined : Number(query.amountFrom),
        amountBelow: query.amountBelow === undefined ? undefined : Number(query.amountBelow),
        currency: query.currency,
        payment: query.payment,
      },
      { limit: query.limit ?? 30, cursor: decodeOrderCheckCursor(query.cursor) },
    );
    return SalesDocumentOrderCheckPageDto.fromDomain(
      page,
      page.nextCursor === null ? null : encodeOrderCheckCursor(page.nextCursor),
    );
  }
}
