import { HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { ReturnPhotosController } from './return-photos.controller';

describe('ReturnPhotosController.getPhoto', () => {
  it('should answer 404 RETURN_PHOTO_NOT_FOUND without a lookup when the photo id is not a uuid', async () => {
    const photos = { getPhoto: jest.fn() };
    const controller = new ReturnPhotosController(photos as never);

    const error = await controller
      .getPhoto('ol_return_1', 'not-a-uuid', {} as Response)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(404);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'RETURN_PHOTO_NOT_FOUND',
    });
    expect(photos.getPhoto).not.toHaveBeenCalled();
  });
});
