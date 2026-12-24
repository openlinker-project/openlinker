/**
 * Mailbox form (#4472)
 *
 * The add/edit panel's draft and its projection onto the API body. For a
 * preset provider the server, port and TLS mode come from the preset and the
 * login is the address itself; "Other server" sends what the operator typed.
 * An empty password on an edit means "keep the saved one", so it is omitted.
 *
 * @module apps/web/src/features/mailboxes/lib
 */
import { z } from 'zod';
import type { CreateMailboxInput, MailboxView } from '../api/mailboxes.types';
import {
  MAILBOX_PROVIDER_VALUES,
  inferMailboxProvider,
  isImplicitTlsPort,
  presetOf,
  type MailboxProvider,
} from './mailbox-provider';

export interface MailboxFormValues {
  fromAddress: string;
  fromName: string;
  provider: MailboxProvider;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  password: string;
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export interface MailboxFormCopy {
  required: string;
  invalidAddress: string;
  invalidPort: string;
}

/** `passwordRequired` is false only when editing a mailbox that already has one. */
export function buildMailboxFormSchema(
  copy: MailboxFormCopy,
  options: { passwordRequired: boolean },
): z.ZodType<MailboxFormValues, MailboxFormValues> {
  return z
    .object({
      fromAddress: z.string().trim().refine((value) => EMAIL.test(value), copy.invalidAddress),
      fromName: z.string().trim().min(1, copy.required),
      provider: z.enum(MAILBOX_PROVIDER_VALUES),
      smtpHost: z.string(),
      smtpPort: z.string(),
      smtpUser: z.string(),
      password: z.string(),
    })
    .superRefine((value, ctx) => {
      if (options.passwordRequired && value.password.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['password'], message: copy.required });
      }
      if (value.provider !== 'other') return;
      if (value.smtpHost.trim().length === 0) {
        ctx.addIssue({ code: 'custom', path: ['smtpHost'], message: copy.required });
      }
      const port = Number(value.smtpPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        ctx.addIssue({ code: 'custom', path: ['smtpPort'], message: copy.invalidPort });
      }
      if (value.smtpUser.trim().length === 0) {
        ctx.addIssue({ code: 'custom', path: ['smtpUser'], message: copy.required });
      }
    });
}

/** The panel's starting draft: blank for a new mailbox, the saved one for an edit. */
export function toMailboxFormValues(mailbox: MailboxView | null): MailboxFormValues {
  if (mailbox === null) {
    return { fromAddress: '', fromName: '', provider: 'gmail', smtpHost: '', smtpPort: '587', smtpUser: '', password: '' };
  }
  return {
    fromAddress: mailbox.fromAddress,
    fromName: mailbox.fromName,
    provider: inferMailboxProvider(mailbox.smtpHost),
    smtpHost: mailbox.smtpHost,
    smtpPort: String(mailbox.smtpPort),
    smtpUser: mailbox.smtpUser,
    password: '',
  };
}

/** The API body; `password` is left out when empty (an edit keeping the saved one). */
export function toMailboxInput(values: MailboxFormValues): Omit<CreateMailboxInput, 'password'> & { password?: string } {
  const fromAddress = values.fromAddress.trim();
  const preset = presetOf(values.provider);
  const port = preset ? preset.port : Number(values.smtpPort);
  return {
    fromAddress,
    fromName: values.fromName.trim(),
    smtpHost: preset ? preset.host : values.smtpHost.trim(),
    smtpPort: port,
    smtpSecure: preset ? preset.secure : isImplicitTlsPort(port),
    smtpUser: preset ? fromAddress : values.smtpUser.trim(),
    ...(values.password.length > 0 ? { password: values.password } : {}),
  };
}
