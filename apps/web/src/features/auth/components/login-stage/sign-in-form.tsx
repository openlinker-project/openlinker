/**
 * Sign-In Form
 *
 * The username + password form of the login page's card, and of every other
 * place an account signs in (the pack bench's lock screen). One component, so
 * a sign-in looks and behaves the same wherever it appears.
 *
 * Presentational: the caller owns the form state and renders the two controls
 * through the `AuthField` render props, because the login card shares one form
 * between its tabs while a stand-alone sign-in owns its own.
 *
 * @module features/auth/components/login-stage
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { FormEvent, ReactElement, ReactNode } from 'react';
import { Alert } from '../../../../shared/ui/alert';
import { Button } from '../../../../shared/ui/button';
import { AuthField, type AuthFieldControlProps } from './auth-field';
import { LOGIN_STAGE_EASE, LOGIN_STAGE_SPRING } from './login-stage-motion';
import { handleLoginFormTab } from './login-focus-order';

export interface SignInFormProps {
  usernameId: string;
  passwordId: string;
  usernameLabel: string;
  passwordLabel: string;
  usernameError?: string;
  passwordError?: string;
  /** Beside the password label: the login page's forgot-password link. */
  passwordAside?: ReactNode;
  renderUsername: (control: AuthFieldControlProps) => ReactElement;
  renderPassword: (control: AuthFieldControlProps) => ReactElement;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  failureTitle: string;
  failureMessage: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function SignInForm({
  usernameId,
  passwordId,
  usernameLabel,
  passwordLabel,
  usernameError,
  passwordError,
  passwordAside,
  renderUsername,
  renderPassword,
  submitLabel,
  pendingLabel,
  pending,
  failureTitle,
  failureMessage,
  onSubmit,
}: SignInFormProps): ReactElement {
  return (
    <>
      <form
        className="auth-card__form"
        onSubmit={onSubmit}
        onKeyDown={handleLoginFormTab}
        noValidate
      >
        <AuthField id={usernameId} label={usernameLabel} error={usernameError}>
          {renderUsername}
        </AuthField>
        <AuthField
          id={passwordId}
          label={passwordLabel}
          aside={passwordAside}
          error={passwordError}
        >
          {renderPassword}
        </AuthField>
        <AuthSubmit pending={pending} idle={submitLabel} busy={pendingLabel} />
      </form>
      <FailureAlert title={failureTitle} message={failureMessage} />
    </>
  );
}

/** The card's full-width submit, with the spinner while it is pending. */
export function AuthSubmit({
  pending,
  idle,
  busy,
}: {
  pending: boolean;
  idle: string;
  busy: string;
}): ReactElement {
  const reduce = useReducedMotion();
  return (
    <motion.div
      whileTap={reduce ? undefined : { scale: 0.985 }}
      transition={LOGIN_STAGE_SPRING}
      tabIndex={-1}
    >
      <Button type="submit" className="auth-card__submit" disabled={pending}>
        {pending ? (
          <>
            <span className="auth-card__spinner" aria-hidden="true" />
            {busy}
          </>
        ) : (
          idle
        )}
      </Button>
    </motion.div>
  );
}

/**
 * Sign-in keeps a 16px slot under the form even when empty (the card's height for that view);
 * sign-up has no such slot, so its empty slot collapses.
 */
export function FailureAlert({
  title,
  message,
  collapsed = false,
}: {
  title: string;
  message: string | null;
  collapsed?: boolean;
}): ReactElement {
  return (
    <div
      className={
        collapsed
          ? 'auth-card__alert-slot auth-card__alert-slot--collapsed'
          : 'auth-card__alert-slot'
      }
    >
      <AnimatePresence initial={false}>
        {message ? (
          <motion.div
            key="failure"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: LOGIN_STAGE_EASE }}
          >
            <Alert tone="error" title={title}>
              {message}
            </Alert>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
