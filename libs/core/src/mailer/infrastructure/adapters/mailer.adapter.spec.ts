/**
 * Mailer adapter unit tests: the console + SMTP adapter contracts and the
 * DB-backed router adapter that resolves the effective transport per send
 * (#1643). Moved with the adapters into core by #3552.
 */
import { Logger } from '@openlinker/shared/logging';
import type { IMailerSettingsService } from '../../application/services/mailer-settings.service.interface';
import type { IMailboxService } from '../../application/services/mailbox.service.interface';
import { MailboxNotFoundException } from '../../domain/exceptions/mailbox-not-found.exception';
import type { ResolvedMailboxTransport } from '../../domain/types/mailbox.types';
import { ConsoleMailerAdapter } from './console-mailer.adapter';
import { SmtpMailerAdapter, type SmtpTransport } from './smtp-mailer.adapter';
import { DbBackedMailerAdapter } from './db-backed-mailer.adapter';
import { redactRecipient } from './mail-log-redaction';

const sendMailMock = jest.fn().mockResolvedValue({});
const createTransportMock = jest.fn((..._args: unknown[]) => ({ sendMail: sendMailMock }));
jest.mock('nodemailer', () => ({
  createTransport: (...args: unknown[]) => createTransportMock(...args),
}));

describe('SmtpMailerAdapter', () => {
  it('forwards the message to the underlying transport with the From address', async () => {
    const transport: jest.Mocked<SmtpTransport> = { sendMail: jest.fn().mockResolvedValue({}) };
    const adapter = new SmtpMailerAdapter(transport, 'no-reply@openlinker.local');

    await adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' });

    expect(transport.sendMail).toHaveBeenCalledWith({
      from: 'no-reply@openlinker.local',
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Body',
      html: undefined,
    });
  });

  it('forwards an HTML body alongside the plain-text fallback when present', async () => {
    const transport: jest.Mocked<SmtpTransport> = { sendMail: jest.fn().mockResolvedValue({}) };
    const adapter = new SmtpMailerAdapter(transport, 'no-reply@openlinker.local');

    await adapter.sendEmail({
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Body',
      html: '<p>Body</p>',
    });

    expect(transport.sendMail).toHaveBeenCalledWith({
      from: 'no-reply@openlinker.local',
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Body',
      html: '<p>Body</p>',
    });
  });
});

describe('SmtpMailerAdapter attachments (#3550)', () => {
  it('forwards attachments to the transport', async () => {
    const transport: jest.Mocked<SmtpTransport> = { sendMail: jest.fn().mockResolvedValue({}) };
    const adapter = new SmtpMailerAdapter(transport, 'no-reply@openlinker.local');
    const pdf = new Uint8Array([1, 2, 3]);

    await adapter.sendEmail({
      to: 'a@b.com',
      subject: 'Invoice',
      text: 'Attached',
      attachments: [{ filename: 'invoice.pdf', content: pdf, contentType: 'application/pdf' }],
    });

    expect(transport.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [{ filename: 'invoice.pdf', content: pdf, contentType: 'application/pdf' }],
      }),
    );
  });

  it('should not add an attachments key when there is nothing to attach', async () => {
    const transport: jest.Mocked<SmtpTransport> = { sendMail: jest.fn().mockResolvedValue({}) };
    const adapter = new SmtpMailerAdapter(transport, 'no-reply@openlinker.local');

    await adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body', attachments: [] });

    expect(transport.sendMail.mock.calls[0][0]).not.toHaveProperty('attachments');
  });
});

describe('ConsoleMailerAdapter', () => {
  it('resolves without throwing (logs only)', async () => {
    const adapter = new ConsoleMailerAdapter();
    await expect(
      adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' })
    ).resolves.toBeUndefined();
  });

  it('resolves without throwing when an HTML body is present (ignored gracefully)', async () => {
    const adapter = new ConsoleMailerAdapter();
    await expect(
      adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body', html: '<p>Body</p>' }),
    ).resolves.toBeUndefined();
  });
});

describe('mailer log redaction (#3550)', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  const logged = (): string =>
    (logSpy.mock.calls as unknown[][]).map((call) => String(call[0])).join('\n');

  it('should keep only the domain of a recipient', () => {
    expect(redactRecipient('jan.kowalski@example.pl')).toBe('[redacted]@example.pl');
    expect(redactRecipient('not-an-address')).toBe('[redacted]');
  });

  it('should never log the buyer mailbox from the SMTP adapter', async () => {
    const transport: jest.Mocked<SmtpTransport> = { sendMail: jest.fn().mockResolvedValue({}) };
    const adapter = new SmtpMailerAdapter(transport, 'no-reply@openlinker.local');

    await adapter.sendEmail({ to: 'buyer@example.pl', subject: 'Invoice FV/1', text: 'Body' });

    expect(logged()).toContain('[redacted]@example.pl');
    expect(logged()).not.toContain('buyer@example.pl');
  });

  it('should never log a mailbox from the console adapter, in the recipient or the body', async () => {
    await new ConsoleMailerAdapter().sendEmail({
      to: 'buyer@example.pl',
      subject: 'For buyer@example.pl',
      text: 'Reply to buyer@example.pl',
    });

    expect(logged()).toContain('[redacted]@example.pl');
    expect(logged()).not.toContain('buyer@example.pl');
  });
});

describe('DbBackedMailerAdapter', () => {
  const buildSettings = (
    resolved: Awaited<ReturnType<IMailerSettingsService['resolveTransportConfig']>>
  ): jest.Mocked<IMailerSettingsService> => ({
    getSettings: jest.fn(),
    updateSettings: jest.fn(),
    resolveTransportConfig: jest.fn().mockResolvedValue(resolved),
  });

  const noMailboxes = (): IMailboxService =>
    ({
      resolveTransport: jest.fn().mockResolvedValue(null),
      resolveAccountTransport: jest.fn().mockResolvedValue(null),
      hasAny: jest.fn().mockResolvedValue(false),
    }) as unknown as IMailboxService;

  const mailboxTransport: ResolvedMailboxTransport = {
    mailboxId: 'mb-1',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: 'shop@a.example',
    smtpPassword: 'app-pass',
    from: '"Shop A" <shop@a.example>',
    replyTo: null,
  };

  it('sends a message naming a mailbox through that mailbox, with its From (#4472)', async () => {
    const mailboxes = noMailboxes();
    (mailboxes.resolveTransport as jest.Mock).mockResolvedValue(mailboxTransport);
    const adapter = new DbBackedMailerAdapter(
      buildSettings({
        transport: 'console',
        smtpHost: null,
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: null,
        smtpPassword: null,
        fromAddress: 'no-reply@openlinker.local',
      }),
      mailboxes
    );

    await adapter.sendEmail({ to: 'b@x.com', subject: 'S', text: 'T', from: 'x@y.z', mailboxId: 'mb-1' });

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.gmail.com', auth: { user: 'shop@a.example', pass: 'app-pass' } })
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({ from: '"Shop A" <shop@a.example>', to: 'b@x.com' })
    );
  });

  it('refuses a message naming a mailbox that no longer exists instead of falling back (#4472)', async () => {
    const adapter = new DbBackedMailerAdapter(
      buildSettings({
        transport: 'console',
        smtpHost: null,
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: null,
        smtpPassword: null,
        fromAddress: 'no-reply@openlinker.local',
      }),
      noMailboxes()
    );

    await expect(
      adapter.sendEmail({ to: 'b@x.com', subject: 'S', text: 'T', mailboxId: 'gone' })
    ).rejects.toBeInstanceOf(MailboxNotFoundException);
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    sendMailMock.mockClear();
    createTransportMock.mockClear();
  });

  const smtpLegacy = {
    transport: 'smtp' as const,
    smtpHost: 'legacy.example',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: 'legacy',
    smtpPassword: 'legacy-pass',
    fromAddress: 'old@shop.example',
  };

  it('sends an account email through the mailbox chosen for account emails (#4472)', async () => {
    const mailboxes = noMailboxes();
    (mailboxes.resolveAccountTransport as jest.Mock).mockResolvedValue(mailboxTransport);
    const settings = buildSettings(smtpLegacy);
    const adapter = new DbBackedMailerAdapter(settings, mailboxes);

    await adapter.sendEmail({ to: 'admin@x.com', subject: 'Reset', text: 'T' });

    expect(createTransportMock).toHaveBeenCalledWith(expect.objectContaining({ host: 'smtp.gmail.com' }));
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({ from: '"Shop A" <shop@a.example>', to: 'admin@x.com' })
    );
    expect(settings.resolveTransportConfig).not.toHaveBeenCalled();
  });

  it('does not send an account email through the legacy settings once mailboxes exist but none is chosen (#4472)', async () => {
    const mailboxes = noMailboxes();
    (mailboxes.hasAny as jest.Mock).mockResolvedValue(true);
    const settings = buildSettings(smtpLegacy);
    const consoleSpy = jest.spyOn(ConsoleMailerAdapter.prototype, 'sendEmail');
    const adapter = new DbBackedMailerAdapter(settings, mailboxes);

    await adapter.sendEmail({ to: 'admin@x.com', subject: 'Reset', text: 'T' });

    expect(consoleSpy).toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
    expect(settings.resolveTransportConfig).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('still sends through the legacy settings on an install with no mailbox at all (#4472)', async () => {
    const adapter = new DbBackedMailerAdapter(buildSettings(smtpLegacy), noMailboxes());

    await adapter.sendEmail({ to: 'admin@x.com', subject: 'Reset', text: 'T' });

    expect(createTransportMock).toHaveBeenCalledWith(expect.objectContaining({ host: 'legacy.example' }));
  });

  it('sends via the console adapter when the resolved transport is console', async () => {
    const settings = buildSettings({
      transport: 'console',
      smtpHost: null,
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: null,
      smtpPassword: null,
      fromAddress: 'no-reply@openlinker.local',
    });
    const consoleSpy = jest.spyOn(ConsoleMailerAdapter.prototype, 'sendEmail');
    const adapter = new DbBackedMailerAdapter(settings, noMailboxes());

    await adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' });

    expect(consoleSpy).toHaveBeenCalledWith({ to: 'a@b.com', subject: 'Hi', text: 'Body' });
    expect(createTransportMock).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('falls back to console when transport is smtp but no host is resolved (defensive)', async () => {
    const settings = buildSettings({
      transport: 'smtp',
      smtpHost: null,
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: null,
      smtpPassword: null,
      fromAddress: 'no-reply@openlinker.local',
    });
    const adapter = new DbBackedMailerAdapter(settings, noMailboxes());

    await expect(
      adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' })
    ).resolves.toBeUndefined();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it('builds an SMTP transporter from the resolved config and sends through it', async () => {
    const settings = buildSettings({
      transport: 'smtp',
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'user',
      smtpPassword: 'pass',
      fromAddress: 'no-reply@openlinker.local',
    });
    const adapter = new DbBackedMailerAdapter(settings, noMailboxes());

    await adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' });

    expect(createTransportMock).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: { user: 'user', pass: 'pass' },
    });
    expect(sendMailMock).toHaveBeenCalledWith({
      from: 'no-reply@openlinker.local',
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Body',
      html: undefined,
    });
  });

  it('omits auth when no SMTP user is resolved', async () => {
    const settings = buildSettings({
      transport: 'smtp',
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: null,
      smtpPassword: null,
      fromAddress: 'no-reply@openlinker.local',
    });
    const adapter = new DbBackedMailerAdapter(settings, noMailboxes());

    await adapter.sendEmail({ to: 'a@b.com', subject: 'Hi', text: 'Body' });

    expect(createTransportMock).toHaveBeenCalledWith(expect.objectContaining({ auth: undefined }));
  });
});
