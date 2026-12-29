/**
 * ReturnPhotoService (#4624 E3): the limits ADR-092 sets.
 */
import { ReturnPhotoService } from '../return-photo.service';
import { RETURN_PHOTO_MAX_BYTES, RETURN_PHOTO_MAX_PER_LINE } from '../../../domain/types/return-photo.types';

describe('ReturnPhotoService (#4624 E3)', () => {
  const saved = {
    id: 'p1',
    returnId: 'ol_return_1',
    returnLineId: 'line-1',
    contentType: 'image/jpeg' as const,
    byteSize: 3,
    actorUserId: null,
    createdAt: new Date(),
  };
  let photos: { insertIfRoom: jest.Mock; listForReturn: jest.Mock; findContent: jest.Mock };
  let returns: { findLine: jest.Mock };
  let service: ReturnPhotoService;

  beforeEach(() => {
    photos = {
      insertIfRoom: jest.fn().mockResolvedValue(saved),
      listForReturn: jest.fn().mockResolvedValue([saved]),
      findContent: jest.fn(),
    };
    returns = { findLine: jest.fn().mockResolvedValue({ line: { returnId: 'ol_return_1' } }) };
    service = new ReturnPhotoService(photos as never, returns as never);
  });

  const add = (overrides: Record<string, unknown> = {}): Promise<unknown> =>
    service.addPhoto({
      returnId: 'ol_return_1',
      lineId: 'line-1',
      contentType: 'image/jpeg',
      content: Buffer.from('abc'),
      ...overrides,
    });

  it('should store a photo within the line limit', async () => {
    await expect(add()).resolves.toEqual(saved);
    expect(photos.insertIfRoom).toHaveBeenCalledWith(
      expect.objectContaining({ returnLineId: 'line-1', contentType: 'image/jpeg' }),
      RETURN_PHOTO_MAX_PER_LINE
    );
  });

  it.each([
    ['unsupported-type', { contentType: 'image/gif' }],
    ['empty', { content: Buffer.alloc(0) }],
    ['too-large', { content: Buffer.alloc(RETURN_PHOTO_MAX_BYTES + 1) }],
  ])('should refuse a photo as %s before touching storage', async (reason, overrides) => {
    await expect(add(overrides)).rejects.toMatchObject({ reason });
    expect(photos.insertIfRoom).not.toHaveBeenCalled();
  });

  it('should refuse a sixth photo on the line', async () => {
    photos.insertIfRoom.mockResolvedValue(null);
    await expect(add()).rejects.toMatchObject({ reason: 'too-many' });
  });

  it('should refuse a line of another return, and hide another return photo', async () => {
    returns.findLine.mockResolvedValue({ line: { returnId: 'ol_return_2' } });
    await expect(add()).rejects.toMatchObject({ name: 'ReturnLineNotFoundError' });

    photos.findContent.mockResolvedValue({ photo: { ...saved, returnId: 'ol_return_2' }, content: Buffer.from('x') });
    await expect(service.getPhoto('ol_return_1', 'p1')).resolves.toBeNull();
  });
});
