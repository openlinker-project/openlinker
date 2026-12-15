import { describe, expect, it } from 'vitest';
import { buildMailboxFormSchema, toMailboxFormValues, toMailboxInput, type MailboxFormValues } from './mailbox-form';

const COPY = { required: 'required', invalidAddress: 'address', invalidPort: 'port' };
const base: MailboxFormValues = {
  fromAddress: ' obsluga@ogrod24.pl ',
  fromName: 'Ogród24',
  provider: 'gmail',
  smtpHost: '',
  smtpPort: '587',
  smtpUser: '',
  password: 'abcd efgh',
};

describe('toMailboxInput', () => {
  it('should fill a preset server and log in with the address itself', () => {
    expect(toMailboxInput(base)).toEqual({
      fromAddress: 'obsluga@ogrod24.pl',
      fromName: 'Ogród24',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'obsluga@ogrod24.pl',
      password: 'abcd efgh',
    });
    expect(toMailboxInput({ ...base, provider: 'ovh' })).toMatchObject({ smtpHost: 'ssl0.ovh.net', smtpPort: 465, smtpSecure: true });
  });

  it('should send what was typed for another server, with TLS from port 465', () => {
    expect(
      toMailboxInput({ ...base, provider: 'other', smtpHost: ' mail.ogrod24.pl ', smtpPort: '465', smtpUser: 'obsluga' }),
    ).toMatchObject({ smtpHost: 'mail.ogrod24.pl', smtpPort: 465, smtpSecure: true, smtpUser: 'obsluga' });
  });

  it('should leave the password out when it was not typed, so an edit keeps the saved one', () => {
    expect(toMailboxInput({ ...base, password: '' })).not.toHaveProperty('password');
  });
});

describe('toMailboxFormValues', () => {
  it('should open an edit on the provider its host belongs to', () => {
    const values = toMailboxFormValues({
      id: 'mb', fromAddress: 'a@b.pl', fromName: 'A', replyTo: null, smtpHost: 'smtp.office365.com', smtpPort: 587,
      smtpSecure: false, smtpUser: 'a@b.pl', passwordConfigured: true, lastTestAt: null, lastTestError: null,
      usage: { account: false, connections: [], rules: [] },
    });
    expect(values.provider).toBe('microsoft');
    expect(values.password).toBe('');
  });
});

describe('buildMailboxFormSchema', () => {
  it('should require server, port and login only for another server', () => {
    const schema = buildMailboxFormSchema(COPY, { passwordRequired: true });
    expect(schema.safeParse(base).success).toBe(true);
    expect(schema.safeParse({ ...base, provider: 'other', smtpPort: '99999' }).success).toBe(false);
  });

  it('should require a password for a new mailbox only', () => {
    expect(buildMailboxFormSchema(COPY, { passwordRequired: true }).safeParse({ ...base, password: '' }).success).toBe(false);
    expect(buildMailboxFormSchema(COPY, { passwordRequired: false }).safeParse({ ...base, password: '' }).success).toBe(true);
  });
});
