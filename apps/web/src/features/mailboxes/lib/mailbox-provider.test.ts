import { describe, expect, it } from 'vitest';
import {
  describeMailboxServer,
  inferMailboxProvider,
  isImplicitTlsPort,
  presetOf,
  readLoginRefusalCode,
} from './mailbox-provider';

describe('inferMailboxProvider', () => {
  it('should recognise every preset host whatever its case and whitespace', () => {
    expect(inferMailboxProvider('smtp.gmail.com')).toBe('gmail');
    expect(inferMailboxProvider(' SMTP.Gmail.com ')).toBe('gmail');
  });

  it('should read any other host as another server', () => {
    expect(inferMailboxProvider('mail.ogrod24.pl')).toBe('other');
    expect(inferMailboxProvider('smtp.office365.com')).toBe('other');
    expect(inferMailboxProvider('')).toBe('other');
  });
});

describe('presetOf', () => {
  it('should give Gmail its server and nothing for another server', () => {
    expect(presetOf('gmail')).toMatchObject({ host: 'smtp.gmail.com', port: 587, secure: false });
    expect(presetOf('other')).toBeNull();
  });
});

describe('describeMailboxServer', () => {
  it('should name Gmail and spell out any other server with its port', () => {
    expect(describeMailboxServer({ smtpHost: 'smtp.gmail.com', smtpPort: 587 }, 'port')).toBe('Gmail');
    expect(describeMailboxServer({ smtpHost: 'smtp.kwiatowy.pl', smtpPort: 587 }, 'port')).toBe(
      'smtp.kwiatowy.pl, port 587',
    );
  });
});

describe('isImplicitTlsPort', () => {
  it('should be true for 465 only', () => {
    expect(isImplicitTlsPort(465)).toBe(true);
    expect(isImplicitTlsPort(587)).toBe(false);
  });
});

describe('readLoginRefusalCode', () => {
  it('should pull the code from a refused login', () => {
    expect(readLoginRefusalCode('535 5.7.8 Username and Password not accepted')).toBe('535 5.7.8');
    expect(readLoginRefusalCode('534-5.7.9 Application-specific password required')).toBe('534-5.7.9');
    expect(
      readLoginRefusalCode('Invalid login: 535-5.7.8 Username and Password not accepted.'),
    ).toBe('535-5.7.8');
  });

  it('should be null for any other failure or none', () => {
    expect(readLoginRefusalCode('connect ETIMEDOUT 1.2.3.4:587')).toBeNull();
    expect(readLoginRefusalCode('550 mailbox unavailable')).toBeNull();
    expect(readLoginRefusalCode('connect ECONNREFUSED 10.0.0.5:535')).toBeNull();
    expect(readLoginRefusalCode(null)).toBeNull();
  });
});
