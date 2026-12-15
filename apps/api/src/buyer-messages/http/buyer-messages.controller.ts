/**
 * Buyer Messages Controller (#3608, epic #3521)
 *
 * The inbox across orders, one thread (opened = fetched from the channel and
 * marked read), replies with files, and the per-order contact view the order
 * page renders. What each channel allows comes from the service's capability
 * read; this controller never branches on a platform.
 *
 * Message bodies and previews are buyer PII, so every read is limited to the
 * roles that already read the order list's buyer note (admin, operator,
 * viewer); writes need admin or operator.
 *
 * @module apps/api/src/buyer-messages/http
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  BUYER_MESSAGES_SERVICE_TOKEN,
  BuyerMessageRefusedError,
  BuyerMessageThreadNotFoundError,
  BuyerMessagesAccessMissingError,
  type BuyerContactCapabilities,
  type BuyerReplyFile,
  type IBuyerMessagesService,
} from '@openlinker/core/buyer-messages';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CodedHttpException } from '../../common/errors/coded-http.exception';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  BuyerInboxQueryDto,
  BuyerReplyBodyDto,
  OrderCustomerNoteBodyDto,
  OrderMessageTypeBodyDto,
} from './dto/buyer-messages-query.dto';

/** The widest per-file limit any channel declares (Allegro, 5 MB); the channel enforces its own. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 5;

interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@ApiTags('buyer-messages')
@ApiBearerAuth()
@Controller('buyer-messages')
export class BuyerMessagesController {
  constructor(
    @Inject(BUYER_MESSAGES_SERVICE_TOKEN)
    private readonly service: IBuyerMessagesService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('inbox')
  @ApiOperation({
    summary: 'Buyer-message inbox across orders',
    description:
      'Conversations only (D27): checkout notes stay on the order page. Each row carries its connection; ' +
      '`connections` lists what every order-source channel can do, for the channel filter.',
  })
  async inbox(@Query() q: BuyerInboxQueryDto): Promise<Record<string, unknown>> {
    const [page, connections] = await Promise.all([
      this.service.inbox({
        filter: q.filter ?? 'all',
        connectionId: q.connectionId,
        limit: q.limit ?? 50,
        offset: q.offset ?? 0,
      }),
      this.service.allCapabilities(),
    ]);
    return { ...page, connections };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('connections')
  @ApiOperation({
    summary: 'What each order-source channel lets OpenLinker do with buyer messages',
  })
  connections(): Promise<BuyerContactCapabilities[]> {
    return this.service.allCapabilities();
  }

  @Roles('admin', 'operator')
  @Post('connections/:connectionId/check')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Check the channel for new messages now' })
  async check(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<{ queued: true }> {
    await this.service.requestCheck(connectionId);
    return { queued: true };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('orders/:internalOrderId')
  @ApiOperation({
    summary: "The order page's contact card",
    description:
      'Threads on the order, the channel capabilities, and, where the channel offers them, its customer notes, ' +
      'message types and return comments. A part the channel did not answer is listed in `failedParts`, never ' +
      'returned as empty.',
  })
  orderContact(@Param('internalOrderId') internalOrderId: string): Promise<unknown> {
    return this.service.orderContact(internalOrderId);
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('threads/:threadId')
  @ApiOperation({
    summary: 'Open a thread',
    description:
      'Fetches the messages from the channel (they are never stored when OL_STORE_PII=false) and marks the ' +
      'thread read in OpenLinker and, where the channel allows, in the channel.',
  })
  @ApiResponse({ status: 409, description: 'The connection has no access to buyer messages.' })
  async openThread(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<unknown> {
    return this.mapErrors(() => this.service.openThread(threadId, user?.id ?? null));
  }

  @Roles('admin', 'operator')
  @Post('threads/:threadId/reply')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { limits: { fileSize: MAX_FILE_BYTES } }))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({ summary: 'Reply in a thread, with files where the channel takes them' })
  @ApiResponse({
    status: 422,
    description: "BUYER_MESSAGE_REFUSED: the channel refused the reply; `providerMessage` is the channel's own text.",
  })
  async reply(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @Body() body: BuyerReplyBodyDto,
    @UploadedFiles() files: UploadedFile[] | undefined,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<unknown> {
    const outcome = await this.mapErrors(() =>
      this.service.reply(threadId, { text: body.text, files: this.toFiles(files) }, user.id)
    );
    // The thread plus whether the channel emailed the buyer (false: only in their account).
    return { ...outcome.thread, buyerEmailed: outcome.buyerEmailed };
  }

  @Roles('admin', 'operator')
  @Post('orders/:internalOrderId/message-types')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { limits: { fileSize: MAX_FILE_BYTES } }))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({
    summary: 'Send one of the message types the channel offers for this order (Amazon)',
  })
  async sendMessageType(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: OrderMessageTypeBodyDto,
    @UploadedFiles() files: UploadedFile[] | undefined
  ): Promise<{ sent: true }> {
    await this.mapErrors(() =>
      this.service.sendOrderMessageType(internalOrderId, {
        typeId: body.typeId,
        text: body.text ?? null,
        files: this.toFiles(files),
        coverage:
          body.coverageStartDate && body.coverageEndDate
            ? { startDate: body.coverageStartDate, endDate: body.coverageEndDate }
            : null,
      })
    );
    return { sent: true };
  }

  @Roles('admin', 'operator')
  @Put('orders/:internalOrderId/customer-note')
  @ApiOperation({ summary: 'Write the note the buyer sees on the order (WooCommerce, Shoper)' })
  async customerNote(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: OrderCustomerNoteBodyDto
  ): Promise<{ saved: true }> {
    await this.mapErrors(() => this.service.writeOrderCustomerNote(internalOrderId, body.text));
    return { saved: true };
  }

  private toFiles(files: UploadedFile[] | undefined): BuyerReplyFile[] {
    return (files ?? []).map((f) => ({
      fileName: f.originalname,
      mimeType: f.mimetype,
      content: new Uint8Array(f.buffer),
    }));
  }

  private async mapErrors<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof BuyerMessageRefusedError) {
        throw new CodedHttpException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'BUYER_MESSAGE_REFUSED',
          error.message,
          undefined,
          { providerMessage: error.channelReason }
        );
      }
      if (error instanceof BuyerMessagesAccessMissingError) {
        throw new CodedHttpException(
          HttpStatus.CONFLICT,
          'BUYER_MESSAGES_ACCESS_MISSING',
          error.message,
          { connectionId: error.connectionId }
        );
      }
      if (error instanceof BuyerMessageThreadNotFoundError) {
        throw new CodedHttpException(
          HttpStatus.NOT_FOUND,
          'BUYER_MESSAGE_THREAD_NOT_FOUND',
          error.message,
          { threadId: error.threadId }
        );
      }
      throw error;
    }
  }
}
