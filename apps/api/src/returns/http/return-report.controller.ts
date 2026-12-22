/**
 * Return Report Controller (#4624 E7)
 *
 * `GET /returns/report?days=30|90` - why goods come back: units per reason, the
 * most returned products with their own return rate, and how long receiving and
 * refunding take. Return facts come from the returns context; units sold come
 * from the orders' own sales read, so the rate is returned over sold units of
 * the same products in the same window.
 *
 * @module apps/api/src/returns/http
 */
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService } from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { RETURNS_SERVICE_TOKEN, type IReturnsService } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReturnReportQueryDto, ReturnReportResponseDto } from '../dto/return-report.dto';

const TOP_PRODUCTS = 3;
/** Products read for units sold; a shop selling more distinct products than this in 90 days gets the rate for those. */
const SOLD_PRODUCTS_LIMIT = 1000;

@ApiBearerAuth()
@ApiTags('returns')
@Controller('returns')
export class ReturnReportController {
  private readonly logger = new Logger(ReturnReportController.name);

  constructor(
    @Inject(RETURNS_SERVICE_TOKEN) private readonly returns: IReturnsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN) private readonly products: IProductsService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('report')
  @ApiOperation({ summary: 'Why goods come back, over the last 30 or 90 days (#4624)' })
  @ApiResponse({ status: 200, type: ReturnReportResponseDto })
  async report(@Query() query: ReturnReportQueryDto): Promise<ReturnReportResponseDto> {
    const days = query.days === '90' ? 90 : 30;
    const now = new Date();
    const since = new Date(now.getTime() - days * 86_400_000);
    const [report, sold] = await Promise.all([
      this.returns.reasonsReport(since, TOP_PRODUCTS),
      this.unitsSold(since, now),
    ]);
    const products = new Map(
      (await this.products.getProductsByIds(report.topProducts.map((p) => p.productId))).map((p) => [p.id, p])
    );
    const soldTotal = sold === null ? null : [...sold.values()].reduce((a, b) => a + b, 0);
    const share = (units: number): number => (report.units === 0 ? 0 : Math.round((units / report.units) * 1000) / 10);
    const rate = (returned: number, soldUnits: number | null | undefined): number | null =>
      soldUnits === null || soldUnits === undefined || soldUnits === 0 ? null : Math.round((returned / soldUnits) * 1000) / 10;
    return {
      days,
      returnCount: report.returnCount,
      units: report.units,
      returnRate: rate(report.units, soldTotal),
      byReason: report.byReason.map((r) => ({ reason: r.reason, units: r.units, share: share(r.units) })),
      topProducts: report.topProducts.map((p) => {
        const product = products.get(p.productId);
        return {
          productId: p.productId,
          name: product?.name ?? p.name,
          imageUrl: product && (product.images?.length ?? 0) > 0 ? `/products/${product.id}/images/0` : null,
          units: p.units,
          returnRate: sold === null ? null : rate(p.units, sold.get(p.productId)),
          reason: p.reason,
        };
      }),
      openToReceiveHours: report.openToReceiveHours,
      receiveToRefundHours: report.receiveToRefundHours,
    };
  }

  /** Units sold per product in the window; null when the sales read fails, so no rate is invented. */
  private async unitsSold(from: Date, to: Date): Promise<Map<string, number> | null> {
    try {
      const top = await this.orderRecords.getTopProducts({ from, to, sortBy: 'units', limit: SOLD_PRODUCTS_LIMIT, offset: 0 });
      return new Map(top.items.map((i) => [i.productId, i.units]));
    } catch (error) {
      this.logger.warn(`Return report: units sold unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
