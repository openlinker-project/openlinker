/**
 * Bench Label Controller (#3654)
 *
 * `POST bench/work/:workId/label/replace` - the one place a packer may cause a
 * label to be bought, and only as the replacement of the label already on this
 * box.
 *
 * ## Why `packer` may call it (ADR-071: no new principal)
 *
 * Narrower than any `/shipments/*` route it replaces the need for:
 * - the body is parcel data only (global `ValidationPipe`: whitelist +
 *   forbidNonWhitelisted, so an address or shipment id is a 400);
 * - the recipient is derived server-side from the order, like auto-dispatch;
 * - the route is work-scoped and takes no shipment id;
 * - it cannot issue an invoice or fiscal document (`bench-never-issues.spec.ts`).
 *
 * Status mapping: 404 = not a parcel of this bench / no shipment on it;
 * 409 = a named refusal with nothing changed; 201 = `replaced` or
 * `cancelled-not-replaced` (the old label is void, or with `voidState:
 * 'in-doubt'` may be; the body says which).
 *
 * @module apps/api/src/bench/http
 */
import {
  Body,
  Controller,
  Inject,
  Param,
  Post,
  HttpStatus, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FulfillmentWorkNotFoundError } from '@openlinker/core/fulfillment';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  BENCH_LABEL_SERVICE_TOKEN,
  type IBenchLabelService,
} from '../application/interfaces/bench-label.service.interface';
import { BenchLabelShipmentNotFoundError } from '../application/services/bench-label.service';
import { BenchParcelNotAtThisBenchError } from '../application/services/bench-parcel.service';
import {
  BenchGenerateLabelResponseDto,
  BenchReplaceLabelResponseDto,
} from './dto/bench-documents-response.dto';
import { ReplaceLabelDto, toReplaceLabelParcel } from './dto/replace-label.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { benchPackerUnidentified, benchParcelNotFound } from './bench-errors';
import { BenchAccessGuard } from './bench-access.guard';
import { HideOriginInterceptor } from './hide-origin.interceptor';

@ApiBearerAuth()
@ApiTags('bench')
@Controller('bench')
@UseGuards(BenchAccessGuard)
@UseInterceptors(HideOriginInterceptor)
export class BenchLabelController {
  constructor(
    @Inject(BENCH_LABEL_SERVICE_TOKEN) private readonly labels: IBenchLabelService
  ) {}

  @Post('work/:workId/label')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Generate the label for this box',
    description:
      'Buys the label for a parcel that has none, for a work whose holder has automatic labels ' +
      'OFF (#2729, D46). The body is empty: the parcel comes from the connection’s configured ' +
      'defaults and the recipient from the order, through the same decision automatic dispatch ' +
      'makes. Refused 409 (reason in body, nothing bought): auto-dispatch-on, already-has-label ' +
      '(use `label/replace`), no-weight, no-address, no-dimensions, no-template, ' +
      'order-unreadable, ' +
      'holder-unresolved, no-label-processor, no-delivery-method, work-not-eligible, ' +
      'shipment-claimed-by-sibling-work, carrier-refused, carrier-unavailable ' +
      '(try again), outcome-unknown (the label may exist), generate-in-progress. Not a close ' +
      'verb: the box is shut by the last verification, never by this route.',
  })
  @ApiResponse({ status: 201, type: BenchGenerateLabelResponseDto })
  @ApiResponse({ status: 404, description: 'No such parcel at this bench' })
  @ApiResponse({ status: 409, description: 'Refused; body carries `reason`' })
  async generateLabel(
    @Param('workId') workId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BenchGenerateLabelResponseDto> {
    // Records who bought a paid label; unreachable without a principal (#2890 F1).
    if (!user?.id) {
      throw benchPackerUnidentified('A label purchase must name the packer');
    }

    let result;
    try {
      result = await this.labels.generateLabel({ workId, actorUserId: user.id });
    } catch (error) {
      if (
        error instanceof FulfillmentWorkNotFoundError ||
        error instanceof BenchParcelNotAtThisBenchError
      ) {
        throw benchParcelNotFound();
      }
      throw error;
    }

    if (result.outcome === 'refused') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'BENCH_LABEL_GENERATE_REFUSED',
        result.reason,
        { reason: result.reason },
        { reason: result.reason }
      );
    }
    return { shipmentId: result.shipmentId };
  }

  @Post('work/:workId/label/replace')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Replace the label on this box',
    description:
      'Voids the work’s current label and buys a new one with the given parcel data. The ' +
      'recipient is never sent; it is derived from the order. Refused 409 (reason in body, ' +
      'nothing changed): cannot-cancel, adapter-unresolved, already-handed-over, ' +
      'parcel-completed, no-label, recipient-unavailable, parcel-size-unknown, ' +
      'replace-in-progress. A re-buy that fails after the void answers 201 ' +
      '`cancelled-not-replaced` (`voidState: confirmed`); a cancel whose outcome is unknown ' +
      'answers the same with `voidState: in-doubt` and buys nothing.',
  })
  @ApiResponse({ status: 201, type: BenchReplaceLabelResponseDto })
  @ApiResponse({ status: 400, description: 'Body is not exactly one parcel shape' })
  @ApiResponse({ status: 404, description: 'No such parcel at this bench, or it has no shipment' })
  @ApiResponse({ status: 409, description: 'Refused; body carries `reason`' })
  async replaceLabel(
    @Param('workId') workId: string,
    @Body() dto: ReplaceLabelDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BenchReplaceLabelResponseDto> {
    // Records who replaced a paid label; unreachable without a principal (#2890 F1).
    if (!user?.id) {
      throw benchPackerUnidentified('A label replacement must name the packer');
    }
    const parcel = toReplaceLabelParcel(dto);

    let result;
    try {
      result = await this.labels.replaceLabel({ workId, parcel, actorUserId: user.id });
    } catch (error) {
      if (
        error instanceof FulfillmentWorkNotFoundError ||
        error instanceof BenchParcelNotAtThisBenchError ||
        error instanceof BenchLabelShipmentNotFoundError
      ) {
        throw benchParcelNotFound();
      }
      throw error;
    }

    if (result.outcome === 'refused') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'BENCH_LABEL_REPLACE_REFUSED',
        result.reason,
        { reason: result.reason },
        { reason: result.reason }
      );
    }
    return {
      outcome: result.outcome,
      cancelledShipmentId: result.cancelledShipmentId,
      newShipmentId: result.outcome === 'replaced' ? result.newShipmentId : null,
      cancelledAfterDispatch: result.cancelledAfterDispatch,
      voidState: result.outcome === 'replaced' ? 'confirmed' : result.voidState,
      keptTemplate: result.keptTemplate,
    };
  }
}
