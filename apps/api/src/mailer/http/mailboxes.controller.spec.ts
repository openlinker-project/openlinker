/**
 * Mailboxes Controller - Unit Tests (#4472)
 *
 * Asserts the delete refusal carries a code and the usage, a test send records
 * its error on the mailbox, an unknown id answers a coded 404, and a non-admin
 * list leaves out the SMTP server, login and raw test error.
 *
 * @module apps/api/src/mailer/http
 */
import 'reflect-metadata';
import type { HttpException } from '@nestjs/common';
import type { Response } from 'express';
import type { IAutomationRulesService } from '@openlinker/core/automation';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import {
  MailboxNotFoundException,
  type IMailboxService,
  type MailboxView,
} from '@openlinker/core/mailer';
import type { MailerPort } from '@openlinker/core/users';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { IUserManagementService } from '../../users/user-management.service.interface';
import { MailboxesController } from './mailboxes.controller';

const view = (overrides: Partial<MailboxView> = {}): MailboxView => ({
  id: 'mb-1',
  fromAddress: 'shop@a.example',
  fromName: 'Shop A',
  replyTo: null,
  smtpHost: 'smtp.gmail.com',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: 'shop@a.example',
  isAccount: false,
  passwordConfigured: true,
  lastTestAt: null,
  lastTestError: null,
  ...overrides,
});

async function caught(run: () => Promise<unknown>): Promise<HttpException> {
  try {
    await run();
  } catch (error) {
    return error as HttpException;
  }
  throw new Error('expected a refusal');
}

describe('MailboxesController (#4472)', () => {
  let mailboxes: jest.Mocked<IMailboxService>;
  let connections: { list: jest.Mock };
  let rules: { listRules: jest.Mock };
  let mailer: jest.Mocked<MailerPort>;
  let users: { getEmail: jest.Mock };
  let controller: MailboxesController;
  const admin = { id: 'admin-1', role: 'admin' } as AuthenticatedUser;
  const res = { setHeader: jest.fn() } as unknown as Response;

  beforeEach(() => {
    mailboxes = {
      list: jest.fn().mockResolvedValue([view({ lastTestError: '535 bad login for shop@a.example' })]),
      get: jest.fn().mockResolvedValue(view()),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      setAccountMailbox: jest.fn(),
      recordTest: jest.fn(),
      resolveTransport: jest.fn(),
      resolveAccountTransport: jest.fn(),
      hasAny: jest.fn(),
    };
    connections = { list: jest.fn().mockResolvedValue([]) };
    rules = { listRules: jest.fn().mockResolvedValue([]) };
    mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    users = { getEmail: jest.fn().mockResolvedValue('admin@shop.example') };
    controller = new MailboxesController(
      mailboxes,
      connections as unknown as ConnectionPort,
      rules as unknown as IAutomationRulesService,
      mailer,
      users as unknown as IUserManagementService
    );
  });

  it('should refuse to delete a mailbox in use with a coded 409 that lists the usage', async () => {
    connections.list.mockResolvedValue([
      { id: 'conn-1', name: 'Shop A', config: { buyerEmails: { mailboxId: 'mb-1' } } },
    ]);

    const error = await caught(() => controller.remove('mb-1', admin));

    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toMatchObject({
      code: 'MAILBOX_IN_USE',
      usage: { account: false, connections: [{ id: 'conn-1', name: 'Shop A' }], rules: [] },
    });
    expect(mailboxes.delete).not.toHaveBeenCalled();
  });

  it('should delete an unused mailbox', async () => {
    await controller.remove('mb-1', admin);

    expect(mailboxes.delete).toHaveBeenCalledWith('mb-1', 'admin-1');
  });

  it('should answer a coded 404 for an unknown mailbox', async () => {
    mailboxes.get.mockRejectedValue(new MailboxNotFoundException('mb-x'));

    const error = await caught(() => controller.remove('mb-x', admin));

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toMatchObject({ code: 'MAILBOX_NOT_FOUND' });
  });

  it('should record a failed test send on the mailbox, without the addresses in it', async () => {
    mailer.sendEmail.mockRejectedValue(new Error('535 login refused for shop@a.example'));

    const result = await controller.test('mb-1', admin);

    expect(result.status).toBe('failed');
    expect(mailboxes.recordTest).toHaveBeenCalledWith('mb-1', expect.stringContaining('535 login refused'));
    expect(mailboxes.recordTest.mock.calls[0][1]).not.toContain('shop@a.example');
  });

  it('should record a successful test send as no error', async () => {
    const result = await controller.test('mb-1', admin);

    expect(result.status).toBe('sent');
    expect(mailboxes.recordTest).toHaveBeenCalledWith('mb-1', null);
  });

  it('should refuse a test send with a coded 400 when the caller has no email address', async () => {
    users.getEmail.mockResolvedValue(null);

    const error = await caught(() => controller.test('mb-1', admin));

    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ code: 'MAILBOX_TEST_NO_RECIPIENT' });
  });

  it('should show the SMTP details only to an admin', async () => {
    const forAdmin = await controller.list(res, admin);
    const forViewer = await controller.list(res, { id: 'v-1', role: 'viewer' } as AuthenticatedUser);

    expect(forAdmin.mailboxes[0]).toMatchObject({ smtpHost: 'smtp.gmail.com', smtpUser: 'shop@a.example' });
    expect(forViewer.mailboxes[0]).toMatchObject({ smtpHost: '', smtpUser: '' });
    expect(forViewer.mailboxes[0]?.lastTestError).not.toContain('535');
    expect(forViewer.mailboxes[0]?.lastTestError).not.toBeNull();
  });
});
