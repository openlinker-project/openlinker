/**
 * Login Form
 *
 * A stand-alone account sign-in, drawn with the login page's own `SignInForm`
 * so it looks exactly like `/login`. Used where a session has to be started in
 * place, without leaving the screen (the pack bench's lock screen). It has no
 * password-reset link: that flow leaves the page.
 *
 * @module features/auth/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useId, type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { Input } from '../../../shared/ui/input';
import { useLogin } from '../hooks/use-login';
import {
  loginStageSchema,
  type AuthErrorKey,
  type AuthStageFormSubmission,
  type AuthStageFormValues,
} from './login-stage/auth-card.schema';
import { PasswordInput } from './login-stage/password-input';
import { SignInForm } from './login-stage/sign-in-form';

const EMPTY: AuthStageFormValues = { username: '', email: '', password: '', confirm: '' };

interface LoginFormProps {
  /** Field labels when the caller words them its own way (the bench's "Login"). */
  labels?: { readonly username: string; readonly password: string };
}

export function LoginForm({ labels }: LoginFormProps): ReactElement {
  const login = useLogin();
  const ui = useMessages('login').ui;
  const copy = useMessages('auth').login;
  const form = useForm<AuthStageFormValues, unknown, AuthStageFormSubmission>({
    defaultValues: EMPTY,
    resolver: zodResolver(loginStageSchema),
    reValidateMode: 'onSubmit',
  });
  const { errors } = form.formState;
  const usernameId = useId();
  const passwordId = useId();
  const errorText = (field: 'username' | 'password'): string | undefined => {
    const key = errors[field]?.message as AuthErrorKey | undefined;
    return key ? ui.v[key] ?? key : undefined;
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await login.mutateAsync({ username: values.username.trim(), password: values.password });
    } catch {
      return;
    }
  });

  return (
    <SignInForm
      usernameId={usernameId}
      passwordId={passwordId}
      usernameLabel={labels?.username ?? ui.usernameOrEmail}
      passwordLabel={labels?.password ?? ui.password}
      usernameError={errorText('username')}
      passwordError={errorText('password')}
      renderUsername={(fp) => (
        <Input {...form.register('username')} {...fp} autoComplete="username" />
      )}
      renderPassword={(fp) => (
        <PasswordInput
          {...form.register('password')}
          {...fp}
          labels={{ show: ui.show, hide: ui.hide, showPw: ui.showPw, hidePw: ui.hidePw }}
          autoComplete="current-password"
        />
      )}
      submitLabel={copy.submit}
      pendingLabel={copy.submitting}
      pending={login.isPending}
      failureTitle={ui.loginFailedTitle}
      failureMessage={login.error ? describeApiError(login.error, 'auth') : null}
      onSubmit={(event) => void onSubmit(event)}
    />
  );
}
