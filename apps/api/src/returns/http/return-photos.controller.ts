/**
 * Return Photos Controller (#4624 E3)
 *
 * Photos an operator takes while opening a returned parcel. Limits and storage
 * are ADR-092's: five per line, 1.5 MB, JPEG, PNG or WebP, in Postgres.
 * Refusals come from `ReturnPhotoService` and are mapped by the returns filter.
 *
 * @module apps/api/src/returns/http
 */
import {
  Controller,
  Get,
  Inject,
  HttpStatus,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import { Response } from 'express';
import {
  RETURN_PHOTO_MAX_BYTES,
  RETURN_PHOTO_SERVICE_TOKEN,
  type IReturnPhotoService,
  type ReturnLinePhoto,
} from '@openlinker/core/returns';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CodedHttpException } from '../../common/errors/coded-http.exception';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReturnPhotoResponseDto } from '../dto/return-photo.dto';

@ApiBearerAuth()
@ApiTags('returns')
@Controller('returns')
export class ReturnPhotosController {
  constructor(
    @Inject(RETURN_PHOTO_SERVICE_TOKEN)
    private readonly photos: IReturnPhotoService
  ) {}

  @Post(':returnId/lines/:lineId/photos')
  @Roles('admin', 'operator', 'packer')
  // A little above the service limit, so the service - not multer - names the refusal.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: RETURN_PHOTO_MAX_BYTES + 1024 } }))
  @ApiOperation({ summary: 'Add a photo to a return line (#4624)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 201, type: ReturnPhotoResponseDto })
  @ApiResponse({ status: 400, description: '`too-large`, `unsupported-type` or `empty`.' })
  @ApiResponse({ status: 409, description: '`too-many`: the line already holds five photos.' })
  async addPhoto(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReturnPhotoResponseDto> {
    if (file === undefined) {
      throw new CodedHttpException(
        HttpStatus.BAD_REQUEST,
        'RETURN_PHOTO_REFUSED',
        'A photo file is required.',
        {
          reason: 'no-file',
        }
      );
    }
    const photo = await this.photos.addPhoto({
      returnId,
      lineId,
      contentType: file.mimetype,
      content: file.buffer,
      actorUserId: user.id,
    });
    return this.toDto(photo);
  }

  @Get(':returnId/photos')
  @Roles('admin', 'operator', 'viewer', 'packer')
  @ApiOperation({ summary: 'List the photos of a return, without their bytes (#4624)' })
  @ApiResponse({ status: 200, type: [ReturnPhotoResponseDto] })
  async listPhotos(@Param('returnId') returnId: string): Promise<ReturnPhotoResponseDto[]> {
    return (await this.photos.listPhotos(returnId)).map((photo) => this.toDto(photo));
  }

  @Get(':returnId/photos/:photoId')
  @Roles('admin', 'operator', 'viewer', 'packer')
  @ApiOperation({ summary: 'Read one photo of a return (#4624)' })
  @ApiResponse({ status: 200, description: 'The image bytes.' })
  @ApiResponse({ status: 404, description: 'No such photo on this return.' })
  async getPhoto(
    @Param('returnId') returnId: string,
    @Param('photoId') photoId: string,
    @Res() res: Response
  ): Promise<void> {
    // A non-uuid id names no photo; asking Postgres anyway answers 500 on the uuid cast.
    const found = isUUID(photoId) ? await this.photos.getPhoto(returnId, photoId) : null;
    if (found === null) {
      throw new CodedHttpException(
        HttpStatus.NOT_FOUND,
        'RETURN_PHOTO_NOT_FOUND',
        'No such photo on this return.'
      );
    }
    res.setHeader('Content-Type', found.photo.contentType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(found.content);
  }

  private toDto(photo: ReturnLinePhoto): ReturnPhotoResponseDto {
    return {
      id: photo.id,
      returnLineId: photo.returnLineId,
      contentType: photo.contentType,
      byteSize: photo.byteSize,
      createdAt: photo.createdAt.toISOString(),
    };
  }
}
