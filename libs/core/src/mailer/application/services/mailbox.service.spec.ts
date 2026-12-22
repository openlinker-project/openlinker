import { CredentialNotFoundException } from '@openlinker/core/integrations';
import type { ConfigService } from '@nestjs/config';
import { Mailbox } from '../../domain/entities/mailbox.entity';
import type { MailboxRepositoryPort } from '../../domain/ports/mailbox-repository.port';
import { MAILER_SMTP_CREDENTIALS_REF } from '../../domain/types/mailer-credentials.types';
import { formatFrom, MailboxService } from './mailbox.service';

const mailbox = (overrides: Partial<Mailbox> = {}): Mailbox =>
  Object.assign(
    new Mailbox(
      'mb-1',
      'shop@a.example',
      'Shop A',
      null,
      'smtp.gmail.com',
      587,
      false,
      'shop@a.example',
      'mailbox:mb-1',
      false,
      null,
      null,
      new Date(),
      new Date()
    ),
    overrides
  );

describe('MailboxService (#4472)', () => {
  let repository: jest.Mocked<MailboxRepositoryPort>;
  let credentials: { getByRef: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
  let config: { get: jest.Mock };
  let service: MailboxService;

  beforeEach(() => {
    repository = {
      list: jest.fn(),
      findById: jest.fn(),
      findAccount: jest.fn(),
      create: jest.fn().mockImplementation((id: string) => Promise.resolve(mailbox({ id }))),
      update: jest.fn(),
      delete: jest.fn(),
      setAccount: jest.fn(),
      recordTest: jest.fn(),
      setCredentialsRef: jest.fn(),
      hasAny: jest.fn(),
    };
    credentials = {
      getByRef: jest.fn().mockResolvedValue({ credentialsJson: { password: 'stored' } }),
      create: jest.fn(),
      update: jest.fn().mockRejectedValue(new CredentialNotFoundException('x')),
      delete: jest.fn(),
    };
    config = { get: jest.fn().mockReturnValue('env-password') };
    service = new MailboxService(repository, credentials as never, config as unknown as ConfigService);
  });

  it('should store the password under the mailbox own ref and never return it', async () => {
    const view = await service.create(
      {
        fromAddress: 'shop@a.example',
        fromName: 'Shop A',
        replyTo: null,
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'shop@a.example',
      },
      'app-pass'
    );

    const ref = (credentials.create.mock.calls[0] as [{ ref: string; credentialsJson: unknown }])[0];
    expect(ref.ref).toBe(`mailbox:${view.id}`);
    expect(ref.credentialsJson).toEqual({ password: 'app-pass' });
    expect(JSON.stringify(view)).not.toContain('app-pass');
    expect(view.passwordConfigured).toBe(true);
  });

  it('should move a migrated mailbox to its own ref on its first password, leaving the others on the old one', async () => {
    // Two mailboxes the migration made share the legacy ref.
    const store = new Map<string, string>([[MAILER_SMTP_CREDENTIALS_REF, 'shared']]);
    credentials.getByRef.mockImplementation((ref: string) =>
      store.has(ref)
        ? Promise.resolve({ credentialsJson: { password: store.get(ref) } })
        : Promise.reject(new CredentialNotFoundException(ref))
    );
    credentials.update.mockImplementation((ref: string, patch: { credentialsJson: { password: string } }) => {
      if (!store.has(ref)) return Promise.reject(new CredentialNotFoundException(ref));
      store.set(ref, patch.credentialsJson.password);
      return Promise.resolve();
    });
    credentials.create.mockImplementation((input: { ref: string; credentialsJson: { password: string } }) => {
      store.set(input.ref, input.credentialsJson.password);
      return Promise.resolve();
    });
    const rows = new Map([
      ['mb-1', mailbox({ id: 'mb-1', credentialsRef: MAILER_SMTP_CREDENTIALS_REF })],
      ['mb-2', mailbox({ id: 'mb-2', credentialsRef: MAILER_SMTP_CREDENTIALS_REF })],
    ]);
    repository.findById.mockImplementation((id: string) => Promise.resolve(rows.get(id) ?? null));
    repository.update.mockImplementation((id: string) => Promise.resolve(rows.get(id) ?? null));
    repository.setCredentialsRef.mockImplementation((id: string, ref: string) => {
      rows.set(id, mailbox({ id, credentialsRef: ref }));
      return Promise.resolve();
    });

    // The repoint fails once: the old password still works, and a retry finishes the move.
    repository.setCredentialsRef.mockRejectedValueOnce(new Error('db'));
    await expect(service.update('mb-1', {}, 'own-pass')).rejects.toThrow('db');
    expect((await service.resolveTransport('mb-1'))?.smtpPassword).toBe('shared');

    await service.update('mb-1', {}, 'own-pass');

    expect(repository.setCredentialsRef).toHaveBeenCalledWith('mb-1', 'mailbox:mb-1');
    expect((await service.resolveTransport('mb-1'))?.smtpPassword).toBe('own-pass');
    expect((await service.resolveTransport('mb-2'))?.smtpPassword).toBe('shared');
  });

  it('should keep the env password fallback only for the mailbox migrated from the old settings', async () => {
    credentials.getByRef.mockRejectedValue(new CredentialNotFoundException('x'));
    repository.findById.mockResolvedValueOnce(mailbox({ credentialsRef: MAILER_SMTP_CREDENTIALS_REF }));
    repository.findById.mockResolvedValueOnce(mailbox());

    expect((await service.resolveTransport('legacy'))?.smtpPassword).toBe('env-password');
    expect((await service.resolveTransport('mb-1'))?.smtpPassword).toBeNull();
  });

  it('should refuse to choose a mailbox that does not exist for account emails', async () => {
    repository.findById.mockResolvedValue(null);

    await expect(service.setAccountMailbox('gone')).rejects.toThrow('Mailbox not found');
    expect(repository.setAccount).not.toHaveBeenCalled();
  });

  it('should quote the display name and drop characters that could split the header', () => {
    expect(formatFrom('Shop "A"\r\nBcc: x', 'shop@a.example')).toBe('"Shop ABcc: x" <shop@a.example>');
    expect(formatFrom('', 'shop@a.example')).toBe('shop@a.example');
  });
});
