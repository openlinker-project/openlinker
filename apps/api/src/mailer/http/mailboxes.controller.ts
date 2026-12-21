/**
 * Mailboxes Controller (#4472)
 *
 * The one list of mailboxes OpenLinker sends from, the choice of mailbox for
 * OpenLinker's own account emails, a test send, and a delete that is refused
 * while anything still sends from the mailbox.
 *
 * @module apps/api/src/mailer/http
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AUTOMATION_RULES_SERVICE_TOKEN, type IAutomationRulesService } from '@openlinker/core/automation';
import { CONNECTION_PORT_TOKEN, type ConnectionPort } from '@openlinker/core/identifier-mapping';
import {
  MAILBOX_SERVICE_TOKEN,
  MailboxNotFoundException,
  type IMailboxService,
  type MailboxView,
} from '@openlinker/core/mailer';
import { scrubEmailAddresses } from '@openlinker/core/sales-documents';
import { MAILER_TOKEN, type MailerPort } from '@openlinker/core/users';
import { AuthenticatedUser } from '../../auth/auth.types';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  USER_MANAGEMENT_SERVICE_TOKEN,
  type IUserManagementService,
} from '../../users/user-management.service.interface';
import { isMailboxUsed, mailboxUsage, type MailboxUsage } from '../application/mailbox-usage';
import {
  CreateMailboxDto,
  MailboxListResponseDto,
  MailboxResponseDto,
  MailboxTestResponseDto,
  SetAccountMailboxDto,
  UpdateMailboxDto,
} from './dto/mailbox.dto';

@ApiBearerAuth()
@ApiTags('mailboxes')
@Controller('mailer')
export class MailboxesController {
  constructor(
    @Inject(MAILBOX_SERVICE_TOKEN) private readonly mailboxes: IMailboxService,
    @Inject(CONNECTION_PORT_TOKEN) private readonly connections: ConnectionPort,
    @Inject(AUTOMATION_RULES_SERVICE_TOKEN) private readonly rules: IAutomationRulesService,
    @Inject(MAILER_TOKEN) private readonly mailer: MailerPort,
    @Inject(USER_MANAGEMENT_SERVICE_TOKEN) private readonly users: IUserManagementService
  ) {}

  // Operators edit automation rules, whose send-email step picks a mailbox per
  // connection, so they need the list too; a viewer sees the page read-only.
  // Only an admin sees the SMTP server, login and the server's raw test error,
  // as with the old admin-only `GET /mailer-settings`.
  @Roles('admin', 'operator', 'viewer')
  @Get('mailboxes')
  @ApiOperation({ summary: 'List the mailboxes and what sends from each (never returns passwords)' })
  @ApiResponse({ status: 200, type: MailboxListResponseDto })
  async list(
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MailboxListResponseDto> {
    res.setHeader('Cache-Control', 'no-store');
    const [views, usageOf] = await Promise.all([this.mailboxes.list(), this.usageReader()]);
    const admin = user?.role === 'admin';
    return {
      accountMailboxId: views.find((v) => v.isAccount)?.id ?? null,
      mailboxes: views.map((v) => {
        const dto = MailboxResponseDto.from(v, usageOf(v));
        if (admin) return dto;
        return {
          ...dto,
          smtpHost: '',
          smtpUser: '',
          lastTestError: dto.lastTestError === null ? null : 'The last test email failed.',
        };
      }),
    };
  }

  @Roles('admin')
  @Post('mailboxes')
  @ApiOperation({ summary: 'Add a mailbox' })
  @ApiResponse({ status: 201, type: MailboxResponseDto })
  async create(
    @Body() dto: CreateMailboxDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MailboxResponseDto> {
    const { password, ...fields } = dto;
    const view = await this.mailboxes.create({ ...fields, replyTo: fields.replyTo || null }, password, user?.id);
    return this.respond(view);
  }

  @Roles('admin')
  @Patch('mailboxes/:id')
  @ApiOperation({ summary: 'Edit a mailbox; a missing password keeps the stored one' })
  @ApiResponse({ status: 200, type: MailboxResponseDto })
  @ApiResponse({ status: 404, description: 'No such mailbox' })
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateMailboxDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MailboxResponseDto> {
    const { password, ...fields } = dto;
    const patch = fields.replyTo === '' ? { ...fields, replyTo: null } : fields;
    const view = await this.notFound(() => this.mailboxes.update(id, patch, password, user?.id));
    return this.respond(view);
  }

  @Roles('admin')
  @Delete('mailboxes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a mailbox; refused while anything sends from it' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 409, description: 'Still in use; the body lists what uses it' })
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<void> {
    const view = await this.notFound(() => this.mailboxes.get(id));
    const usage = (await this.usageReader())(view);
    if (isMailboxUsed(usage)) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'MAILBOX_IN_USE',
        'This mailbox is still in use. Choose another mailbox there first.',
        { mailboxId: id },
        { usage }
      );
    }
    await this.mailboxes.delete(id, user?.id);
  }

  @Roles('admin')
  @Post('mailboxes/:id/test')
  @ApiOperation({ summary: 'Send a test email from the mailbox to the calling user' })
  @ApiResponse({ status: 201, type: MailboxTestResponseDto })
  async test(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MailboxTestResponseDto> {
    const view = await this.notFound(() => this.mailboxes.get(id));
    const to = user?.id ? await this.users.getEmail(user.id) : null;
    if (!to) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'MAILBOX_TEST_NO_RECIPIENT',
        'Your account has no email address to send the test to.'
      );
    }
    let error: string | null = null;
    try {
      await this.mailer.sendEmail({
        to,
        mailboxId: id,
        subject: 'OpenLinker: test email',
        text: `This test email was sent from ${view.fromAddress} by OpenLinker. The mailbox works.`,
      });
    } catch (caught) {
      error = scrubEmailAddresses(caught instanceof Error ? caught.message : String(caught));
    }
    await this.mailboxes.recordTest(id, error);
    return {
      status: error === null ? 'sent' : 'failed',
      to,
      message: error,
      mailbox: await this.respond(await this.mailboxes.get(id)),
    };
  }

  @Roles('admin')
  @Put('account-mailbox')
  @ApiOperation({ summary: 'Choose the mailbox that sends OpenLinker account emails' })
  @ApiResponse({ status: 200, description: '{ accountMailboxId }' })
  async setAccount(
    @Body() dto: SetAccountMailboxDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<{ accountMailboxId: string | null }> {
    await this.notFound(() => this.mailboxes.setAccountMailbox(dto.mailboxId, user?.id));
    return { accountMailboxId: dto.mailboxId };
  }

  private async respond(view: MailboxView): Promise<MailboxResponseDto> {
    return MailboxResponseDto.from(view, (await this.usageReader())(view));
  }

  /** Reads connections and rules once, so a list of N mailboxes costs two reads. */
  private async usageReader(): Promise<(view: MailboxView) => MailboxUsage> {
    const [connections, rules] = await Promise.all([
      this.connections.list(),
      this.rules.listRules(),
    ]);
    return (view) => mailboxUsage(view.id, view.isAccount, connections, rules);
  }

  private async notFound<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof MailboxNotFoundException) {
        throw codedHttpError(HttpStatus.NOT_FOUND, 'MAILBOX_NOT_FOUND', error.message);
      }
      throw error;
    }
  }
}
