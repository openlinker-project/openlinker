import { fireEvent, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LoginForm } from './LoginForm';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages } from '../../../shared/i18n';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';

describe('LoginForm', () => {
  it('should render identifier and password fields', () => {
    const view = renderWithProviders(<LoginForm />);
    const container = within(view.container);

    expect(container.getByLabelText('Username or email')).toBeInTheDocument();
    expect(container.getByLabelText('Password')).toBeInTheDocument();
    expect(container.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('should show validation errors when submitting empty form', async () => {
    const view = renderWithProviders(<LoginForm />);
    const container = within(view.container);

    fireEvent.click(container.getByRole('button', { name: 'Sign in' }));

    expect(await container.findByText('Enter your username or email.')).toBeInTheDocument();
    expect(container.getByText('Enter your password.')).toBeInTheDocument();
  });

  it('should call login mutation on valid submission', async () => {
    const apiClient = createMockApiClient();
    const view = renderWithProviders(<LoginForm />, { apiClient });
    const container = within(view.container);

    fireEvent.change(container.getByLabelText('Username or email'), {
      target: { value: 'admin' },
    });
    fireEvent.change(container.getByLabelText('Password'), {
      target: { value: 'secret' },
    });
    fireEvent.click(container.getByRole('button', { name: 'Sign in' }));

    await container.findByRole('button', { name: 'Sign in' });

    expect(apiClient.auth.login).toHaveBeenCalledWith({
      username: 'admin',
      password: 'secret',
    });
  });

  it('should display API error on failed login', async () => {
    const apiClient = createMockApiClient({
      auth: {
        login: async () => {
          throw new ApiError('Invalid credentials', 401, { code: 'AUTH_INVALID_CREDENTIALS' });
        },
      },
    });
    const view = renderWithProviders(<LoginForm />, { apiClient });
    const container = within(view.container);

    fireEvent.change(container.getByLabelText('Username or email'), {
      target: { value: 'admin' },
    });
    fireEvent.change(container.getByLabelText('Password'), {
      target: { value: 'wrong' },
    });
    fireEvent.click(container.getByRole('button', { name: 'Sign in' }));

    expect(await container.findByText("Couldn't sign you in")).toBeInTheDocument();
    expect(
      container.getByText(getMessages('errors').codes.AUTH_INVALID_CREDENTIALS)
    ).toBeInTheDocument();
  });

  it('should show pending state while login is in progress', async () => {
    const apiClient = createMockApiClient({
      auth: {
        login: () => new Promise(() => {}),
      },
    });
    const view = renderWithProviders(<LoginForm />, { apiClient });
    const container = within(view.container);

    fireEvent.change(container.getByLabelText('Username or email'), {
      target: { value: 'admin' },
    });
    fireEvent.change(container.getByLabelText('Password'), {
      target: { value: 'secret' },
    });
    fireEvent.click(container.getByRole('button', { name: 'Sign in' }));

    expect(await container.findByText('Signing in...')).toBeInTheDocument();
  });

  it('should use the caller labels and offer no password-reset link', () => {
    const view = renderWithProviders(
      <LoginForm labels={{ username: 'Login', password: 'Secret' }} />
    );
    const container = within(view.container);

    expect(container.getByLabelText('Login')).toBeInTheDocument();
    expect(container.getByLabelText('Secret')).toHaveAttribute('type', 'password');
    expect(container.queryByRole('link', { name: /forgot/i })).toBeNull();
  });
});
