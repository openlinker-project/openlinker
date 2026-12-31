import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { rememberSetupReturn, type EmbeddedSetup } from '../lib/embedded-setup';
import type { OAuthCallbackResult } from './use-oauth-reauth-return';
import { useSetupReturn } from './use-setup-return';

const setup = (shared = false): EmbeddedSetup => ({
  salesSpaceId: 'f1',
  shared,
  setupItemId: 'i2',
  roles: ['sales'],
  place: 'sales',
  afterwards: null,
  onCreated: () => undefined,
});
function Callback({ result }: { result: OAuthCallbackResult }): ReactElement {
  return <>{useSetupReturn('st', result) ? 'returning' : 'own page'}</>;
}
function Queue(): ReactElement {
  const { search, state } = useLocation();
  return <output>{`${search} ${JSON.stringify(state)}`}</output>;
}
const finish = (result: OAuthCallbackResult): void => {
  render(
    <MemoryRouter initialEntries={['/callback']}>
      <Routes>
        <Route path="/callback" element={<Callback result={result} />} />
        <Route path="/connections" element={<Queue />} />
      </Routes>
    </MemoryRouter>
  );
};

describe('useSetupReturn', () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  it.each<[string, OAuthCallbackResult, string]>([
    ['went through', { status: 'success', connectionId: 'c1' }, '{}'],
    [
      'was cancelled',
      { status: 'cancelled' },
      '{"setupLoginFailed":"Sign-in cancelled. Nothing changed."}',
    ],
    [
      'had expired',
      { status: 'error', code: 'OAUTH_STATE_INVALID', message: 'Expired' },
      '{"setupLoginFailed":"Expired"}',
    ],
  ])('should go back to its place in the queue when the login %s', async (_, result, state) => {
    rememberSetupReturn(setup(), 'st');
    finish(result);
    expect(await screen.findByText(`?space=f1&connect=i2 ${state}`)).toBeInTheDocument();
    expect(sessionStorage).toHaveLength(0);
  });

  it('should say which contract the page still has to share', async () => {
    rememberSetupReturn(setup(true), 'st');
    finish({ status: 'success', connectionId: 'c1' });
    expect(
      await screen.findByText('?space=f1&connect=i2 {"setupShared":"c1"}')
    ).toBeInTheDocument();
  });

  it('should leave a login that did not start in the queue to the page', () => {
    rememberSetupReturn(setup(), 'another');
    finish({ status: 'success', connectionId: 'c1' });
    expect(screen.getByText('own page')).toBeInTheDocument();
  });
});
