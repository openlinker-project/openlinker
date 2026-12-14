/**
 * Sales-document queue summary controller (#4552)
 *
 * One number for the Start page: documents waiting for a batch run across
 * every connection. Lives apart from `SalesDocumentBatchController` because
 * that controller's routes are per connection (`sales-documents/batches/:id`)
 * and this one is not. Same read roles as the batch screen.
 *
 * @module apps/api/src/sales-documents/http
 */
import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  SALES_DOCUMENT_BATCH_SERVICE_TOKEN,
  type ISalesDocumentBatchService,
} from '@openlinker/core/orders';
import { Roles } from '../../auth/decorators/roles.decorator';
import { SalesDocumentQueueSummaryDto } from './dto/sales-document-batch.dto';

@ApiBearerAuth()
@ApiTags('sales-documents')
@Controller('sales-documents')
export class SalesDocumentQueueSummaryController {
  constructor(
    @Inject(SALES_DOCUMENT_BATCH_SERVICE_TOKEN)
    private readonly batches: ISalesDocumentBatchService,
  ) {}

  @Get('queue-summary')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Documents waiting for a batch run, across every live (non-archived) connection' })
  @ApiResponse({ status: 200, type: SalesDocumentQueueSummaryDto })
  getQueueSummary(): Promise<SalesDocumentQueueSummaryDto> {
    return this.batches.getQueueSummary();
  }
}
