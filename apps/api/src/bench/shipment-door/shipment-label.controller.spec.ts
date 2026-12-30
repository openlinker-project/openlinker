/**
 * ShipmentLabelController - POST shipments/:shipmentId/label/replace
 */
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { IBenchLabelService } from '../application/interfaces/bench-label.service.interface';
import { LabelShipmentNotFoundError } from '../application/services/bench-label.service';
import type { ReplaceLabelDto } from '../http/dto/replace-label.dto';
import { ShipmentLabelController } from './shipment-label.controller';

const user = { id: 'user-1' } as AuthenticatedUser;

describe('ShipmentLabelController', () => {
  let labels: jest.Mocked<IBenchLabelService>;
  let controller: ShipmentLabelController;

  beforeEach(() => {
    labels = {
      replaceLabel: jest.fn(),
      replaceLabelForShipment: jest.fn(),
      generateLabel: jest.fn(),
    } as jest.Mocked<IBenchLabelService>;
    controller = new ShipmentLabelController(labels);
  });

  it('should name admin and operator on the route, and never packer', () => {
    const roles = new Reflector().get<string[]>(ROLES_KEY, ShipmentLabelController.prototype.replaceLabel);
    expect([...roles].sort()).toEqual(['admin', 'operator']);
  });

  it('should refuse a request with no identified user', async () => {
    await expect(
      controller.replaceLabel('s-1', { template: 'small' } as ReplaceLabelDto, undefined as unknown as AuthenticatedUser)
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(labels.replaceLabelForShipment).not.toHaveBeenCalled();
  });

  it('should refuse a mixed or incomplete parcel shape with 400 before calling the service', async () => {
    for (const dto of [{}, { template: 'a', weightGrams: 5 }, { lengthMm: 1, weightGrams: 5 }] as ReplaceLabelDto[]) {
      await expect(controller.replaceLabel('s-1', dto, user)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(labels.replaceLabelForShipment).not.toHaveBeenCalled();
  });

  it('should pass the shipment id, the parcel and the token user, never body identity', async () => {
    labels.replaceLabelForShipment.mockResolvedValue({
      outcome: 'replaced', cancelledShipmentId: 'a', newShipmentId: 'b', cancelledAfterDispatch: false, keptTemplate: null,
    });
    const res = await controller.replaceLabel('s-1', { template: 'small' } as ReplaceLabelDto, user);
    expect(labels.replaceLabelForShipment).toHaveBeenCalledWith({
      shipmentId: 's-1', parcel: { kind: 'template', template: 'small' }, actorUserId: 'user-1',
    });
    expect(res).toEqual({
      outcome: 'replaced', cancelledShipmentId: 'a', newShipmentId: 'b', cancelledAfterDispatch: false, voidState: 'confirmed', keptTemplate: null,
    });
  });

  it('should answer an in-doubt void as a 2xx result, never an error', async () => {
    labels.replaceLabelForShipment.mockResolvedValue({
      outcome: 'cancelled-not-replaced', cancelledShipmentId: 'a', cancelledAfterDispatch: false, voidState: 'in-doubt', keptTemplate: null,
    });
    await expect(controller.replaceLabel('s-1', { template: 'small' } as ReplaceLabelDto, user)).resolves.toMatchObject({
      outcome: 'cancelled-not-replaced', newShipmentId: null, voidState: 'in-doubt',
    });
  });

  it('should answer 409 with the reason for a refusal', async () => {
    labels.replaceLabelForShipment.mockResolvedValue({ outcome: 'refused', reason: 'already-handed-over' });
    const error = await controller.replaceLabel('s-1', { weightGrams: 5 } as ReplaceLabelDto, user).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({ reason: 'already-handed-over' });
  });

  it('should answer 404 when the shipment does not exist', async () => {
    labels.replaceLabelForShipment.mockRejectedValue(new LabelShipmentNotFoundError('s-1'));
    await expect(controller.replaceLabel('s-1', { weightGrams: 5 } as ReplaceLabelDto, user)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
