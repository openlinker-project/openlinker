/**
 * Buyer Messages Controller (#3608, epic #3521)
 *
 * The inbox across orders, one thread (fetched from the channel; marking it
 * read is a separate POST, so a GET never changes state), replies with files,
 * and the per-order contact view the order page renders. What each channel allows comes from the service's capability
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
  BuyerMessageActionNotOfferedError,
  BuyerMessageOrderNotFoundError,
  BuyerMessageOrderUnreachableError,
  BuyerMessageRefusedError,
  BuyerMessageThreadNotFoundError,
  BuyerMessagesAccessMissingError,
  type BuyerReplyFile,
  type IBuyerMessagesService,
} from '@openlinker/core/buyer-messages';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CodedHttpException } from '../../common/errors/coded-http.exception';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  USER_MANAGEMENT_SERVICE_TOKEN,
  type IUserManagementService,
} from '../../users/user-management.service.interface';
import {
  BuyerInboxQueryDto,
  BuyerReplyBodyDto,
  OrderCustomerNoteBodyDto,
  OrderEmailBodyDto,
  OrderMessageTypeBodyDto,
} from './dto/buyer-messages-query.dto';
import {
  BuyerContactCapabilitiesDto,
  BuyerInboxResponseDto,
  BuyerReplyResponseDto,
  OpenedBuyerThreadResponseDto,
  OrderBuyerContactResponseDto,
  OrderEmailDto,
  toCapabilitiesDto,
  toInboxDto,
  toOpenedThreadDto,
  toOrderContactDto,
  toOrderEmailDto,
  toReplyDto,
} from './dto/buyer-messages-response.dto';

/** The widest per-file limit any channel declares (Allegro, 5 MB); the channel enforces its own. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 5;
/**
 * The file types any channel takes a reply file in (the union of what the
 * adapters declare). A file outside it is refused here with a 400, before a
 * half-done upload to the channel; each channel still checks its own list.
 */
export const BUYER_REPLY_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'image/png',
  'image/gif',
  'image/bmp',
  'image/tiff',
  'image/jpeg',
];

/** Multer's `fileFilter`: refuse a file no channel takes before anything is sent. */
export function buyerReplyFileFilter(
  _req: unknown,
  file: { mimetype: string },
  done: (error: Error | null, accept: boolean) => void
): void {
  if (BUYER_REPLY_MIME_TYPES.includes(file.mimetype)) {
    done(null, true);
    return;
  }
  done(
    new CodedHttpException(
      HttpStatus.BAD_REQUEST,
      'BUYER_MESSAGE_FILE_TYPE_NOT_ALLOWED',
      `File type ${file.mimetype} is not allowed`,
      { mimeType: file.mimetype }
    ),
    false
  );
}

const filesInterceptor = (): ReturnType<typeof FilesInterceptor> =>
  FilesInterceptor('files', MAX_FILES, {
    limits: { fileSize: MAX_FILE_BYTES },
    fileFilter: buyerReplyFileFilter,
  });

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
    private readonly service: IBuyerMessagesService,
    @Inject(USER_MANAGEMENT_SERVICE_TOKEN)
    private readonly users: IUserManagementService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('inbox')
  @ApiOperation({
    summary: 'Buyer-message inbox across orders',
    description:
      'Conversations only (D27): checkout notes stay on the order page. Each row carries its connection; ' +
      '`connections` lists what every order-source channel can do, for the channel filter.',
  })
  @ApiResponse({ status: 200, type: BuyerInboxResponseDto })
  async inbox(@Query() q: BuyerInboxQueryDto): Promise<BuyerInboxResponseDto> {
    const [page, connections] = await Promise.all([
      this.service.inbox({
        filter: q.filter ?? 'all',
        connectionId: q.connectionId,
        limit: q.limit ?? 50,
        offset: q.offset ?? 0,
      }),
      this.service.allCapabilities(),
    ]);
    return toInboxDto(page, connections);
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('connections')
  @ApiOperation({
    summary: 'What each order-source channel lets OpenLinker do with buyer messages',
  })
  @ApiResponse({ status: 200, type: [BuyerContactCapabilitiesDto] })
  async connections(): Promise<BuyerContactCapabilitiesDto[]> {
    return (await this.service.allCapabilities()).map(toCapabilitiesDto);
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
      'message types and return comments, or the emails sent to the buyer. A part that could not be read is listed in `failedParts`, never ' +
      'returned as empty.',
  })
  @ApiResponse({ status: 200, type: OrderBuyerContactResponseDto })
  @ApiResponse({ status: 404, description: 'BUYER_MESSAGE_ORDER_NOT_FOUND: no order has this id.' })
  async orderContact(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<OrderBuyerContactResponseDto> {
    const contact = await this.mapErrors(() => this.service.orderContact(internalOrderId));
    const senders = (contact.email?.emails ?? []).map((e) => e.sentByUserId);
    return toOrderContactDto(contact, await this.userNames(senders));
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('threads/:threadId')
  @ApiOperation({
    summary: 'Read a thread',
    description:
      'Fetches the messages from the channel (they are never stored when OL_STORE_PII=false). Changes nothing: ' +
      'marking the thread read is `POST threads/:threadId/read`.',
  })
  @ApiResponse({ status: 200, type: OpenedBuyerThreadResponseDto })
  @ApiResponse({ status: 409, description: 'The connection has no access to buyer messages.' })
  async getThread(
    @Param('threadId', ParseUUIDPipe) threadId: string
  ): Promise<OpenedBuyerThreadResponseDto> {
    return toOpenedThreadDto(await this.mapErrors(() => this.service.getThread(threadId)));
  }

  @Roles('admin', 'operator')
  @Post('threads/:threadId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark a thread read',
    description:
      'Marks the thread read in OpenLinker and, where the channel allows, in the channel, and refreshes the ' +
      "order's unread count.",
  })
  @ApiResponse({ status: 204, description: 'Marked read.' })
  async markRead(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<void> {
    await this.mapErrors(() => this.service.markThreadRead(threadId, user.id));
  }

  @Roles('admin', 'operator')
  @Post('threads/:threadId/reply')
  @UseInterceptors(filesInterceptor())
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({ summary: 'Reply in a thread, with files where the channel takes them' })
  @ApiResponse({ status: 201, type: BuyerReplyResponseDto })
  @ApiResponse({
    status: 422,
    description:
      'BUYER_MESSAGE_REFUSED: `params.reason` says why; `providerMessage` carries the channel\'s own text, ' +
      'only for `channel-refused`.',
  })
  async reply(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @Body() body: BuyerReplyBodyDto,
    @UploadedFiles() files: UploadedFile[] | undefined,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BuyerReplyResponseDto> {
    const outcome = await this.mapErrors(() =>
      this.service.reply(threadId, { text: body.text, files: this.toFiles(files) }, user.id)
    );
    return toReplyDto(outcome);
  }

  @Roles('admin', 'operator')
  @Post('orders/:internalOrderId/message-types')
  @UseInterceptors(filesInterceptor())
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

  @Roles('admin', 'operator')
  @Post('orders/:internalOrderId/email')
  @ApiOperation({
    summary: 'Email the buyer of this order',
    description:
      "For a channel without messages that forwards mail sent to the order's address. The recipient is always the " +
      "address on the order, and the email leaves from the default mailbox of the order's connection.",
  })
  @ApiResponse({ status: 201, type: OrderEmailDto })
  @ApiResponse({
    status: 422,
    description:
      'BUYER_MESSAGE_REFUSED, `params.reason`: `no-buyer-email`, `no-mailbox`, `email-not-sent`, or ' +
      '`email-result-unknown` for a repeat of a request whose first send never reported back.',
  })
  @ApiResponse({ status: 409, description: "CAPABILITY_NOT_SUPPORTED: this channel's order email does not reach the buyer." })
  async sendEmail(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: OrderEmailBodyDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<OrderEmailDto> {
    const email = await this.mapErrors(() =>
      this.service.sendOrderEmail(
        internalOrderId,
        { requestId: body.requestId, subject: body.subject.trim(), text: body.text.trim() },
        user.id
      )
    );
    return toOrderEmailDto(email, await this.userNames([email.sentByUserId]));
  }

  private async userNames(ids: string[]): Promise<ReadonlyMap<string, string>> {
    return ids.length > 0 ? this.users.getDisplayNames(ids) : new Map();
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
          { reason: error.reason },
          error.providerMessage ? { providerMessage: error.providerMessage } : undefined
        );
      }
      if (error instanceof BuyerMessageOrderNotFoundError) {
        throw new CodedHttpException(
          HttpStatus.NOT_FOUND,
          'BUYER_MESSAGE_ORDER_NOT_FOUND',
          error.message,
          { internalOrderId: error.internalOrderId }
        );
      }
      if (error instanceof BuyerMessageOrderUnreachableError) {
        throw new CodedHttpException(
          HttpStatus.CONFLICT,
          'BUYER_MESSAGE_ORDER_UNREACHABLE',
          error.message,
          { internalOrderId: error.internalOrderId }
        );
      }
      if (error instanceof BuyerMessageActionNotOfferedError) {
        throw new CodedHttpException(
          HttpStatus.CONFLICT,
          'CAPABILITY_NOT_SUPPORTED',
          error.message,
          { connectionId: error.connectionId, capability: error.capability }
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
