/**
 * Shipment Label Controller
 *
 * `POST /shipments/:shipmentId/label/replace` - the order page's "Change size". The bench has the same action
 * through its work (`POST /bench/work/:workId/label/replace`); both call {@link IBenchLabelService}, so the
 * validation, the refusal union, the outcome union and the lock are one thing. This door is for admin and
 * operator only: a packer reaches a label through the work it is packing, never by a shipment id.
 *
 * @module apps/api/src/bench/shipment-door
 */
import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  BENCH_LABEL_SERVICE_TOKEN,
  type IBenchLabelService,
} from '../application/interfaces/bench-label.service.interface';
import {
  BenchLabelShipmentNotFoundError,
  LabelShipmentNotFoundError,
} from '../application/services/bench-label.service';
import { benchPackerUnidentified } from '../http/bench-errors';
import { BenchReplaceLabelResponseDto } from '../http/dto/bench-documents-response.dto';
import { ReplaceLabelDto, toReplaceLabelParcel } from '../http/dto/replace-label.dto';

@ApiBearerAuth()
@ApiTags('shipments')
@Controller('shipments')
export class ShipmentLabelController {
  constructor(@Inject(BENCH_LABEL_SERVICE_TOKEN) private readonly labels: IBenchLabelService) {}

  @Post(':shipmentId/label/replace')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Replace the label on this shipment',
    description:
      'Voids the shipment’s live label and buys a new one with the given parcel data. The recipient is never ' +
      'sent; it is derived from the shipment’s own order. Same answers as the bench route: 409 with a `reason` ' +
      '(nothing changed) for cannot-cancel, adapter-unresolved, already-handed-over, no-label, ' +
      'recipient-unavailable, parcel-size-unknown, replace-in-progress; 201 `replaced`; 201 ' +
      '`cancelled-not-replaced` with `voidState` confirmed or in-doubt.',
  })
  @ApiResponse({ status: 201, type: BenchReplaceLabelResponseDto })
  @ApiResponse({ status: 400, description: 'Body is not exactly one parcel shape' })
  @ApiResponse({ status: 404, description: 'No such shipment, or it has no label to replace' })
  @ApiResponse({ status: 409, description: 'Refused; body carries `reason`' })
  async replaceLabel(
    @Param('shipmentId') shipmentId: string,
    @Body() dto: ReplaceLabelDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BenchReplaceLabelResponseDto> {
    // The replacement records who spent the money; unreachable without a principal.
    if (!user?.id) {
      throw benchPackerUnidentified('A label replacement must name the person who asked for it');
    }
    const parcel = toReplaceLabelParcel(dto);

    let result;
    try {
      result = await this.labels.replaceLabelForShipment({ shipmentId, parcel, actorUserId: user.id });
    } catch (error) {
      if (error instanceof LabelShipmentNotFoundError || error instanceof BenchLabelShipmentNotFoundError) {
        throw codedHttpError(HttpStatus.NOT_FOUND, 'SHIPMENT_NOT_FOUND', `No such shipment: ${shipmentId}`);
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
