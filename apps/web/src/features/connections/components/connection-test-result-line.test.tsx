import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { getMessages } from '../../../shared/i18n';
import { ConnectionTestResultLine, type ConnectionTestLineState } from './connection-test-result-line';
import type { ConnectionTestResult } from '../api/connections.types';

const PASSED: ConnectionTestResult = { success: true, status: 200, message: 'OK', latencyMs: 120, outcome: 'ok' };

function renderLine(state: ConnectionTestLineState, onRecheck = vi.fn()): void {
  renderWithProviders(<ConnectionTestResultLine state={state} platformName="Shoper" onRecheck={onRecheck} />);
}

describe('ConnectionTestResultLine', () => {
  afterEach(cleanup);
  const copy = (): ReturnType<typeof getMessages<'connections'>>['connectionTestResult'] =>
    getMessages('connections').connectionTestResult;

  it('should say it is checking when the test is in flight', () => {
    renderLine({ kind: 'checking' });
    expect(screen.getByTestId('connection-test-line')).toHaveTextContent(copy().checking);
  });

  it('should name the count of missing permissions and open them all from the error mark when some are withheld', () => {
    const onRecheck = vi.fn();
    renderLine(
      {
        kind: 'result',
        result: {
          ...PASSED,
          success: false,
          outcome: 'missing-permissions',
          permissions: {
            missing: [
              { code: 'payments', label: 'Płatności', access: 'read', capability: 'OrderSource' },
              { code: 'users', label: 'Klienci', access: 'read', capability: 'OrderSource' },
            ],
            optional: [],
            unchecked: [{ kind: 'write-access' }],
          },
        },
      },
      onRecheck,
    );
    const line = screen.getByTestId('connection-test-line');
    expect(line.className).toContain('is-bad');
    const errorMark = line.querySelector('.icon-tip--error');
    expect(errorMark).not.toBeNull();
    fireEvent.click(errorMark as Element);
    expect(screen.getByText('Płatności')).toBeInTheDocument();
    expect(screen.getByText('Klienci')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copy().recheck }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
    expect(line.querySelector('.icon-tip--info')).not.toBeNull();
  });

  it("should use the platform's own sentence for a failure when it has one", () => {
    const failed: ConnectionTestResult = { ...PASSED, success: false, outcome: 'misconfigured', message: 'raw detail' };
    renderWithProviders(
      <ConnectionTestResultLine
        state={{ kind: 'result', result: failed }}
        platformName="Shoper"
        describeFailure={() => 'Copy the shop ID again.'}
        onRecheck={vi.fn()}
      />,
    );
    const line = screen.getByTestId('connection-test-line');
    expect(line).toHaveTextContent('Copy the shop ID again.');
    expect(line).not.toHaveTextContent('raw detail');
  });

  it("should add the platform's advice to the count of missing permissions", () => {
    const result: ConnectionTestResult = {
      ...PASSED,
      success: false,
      outcome: 'missing-permissions',
      permissions: { missing: [{ code: 'users', label: 'users', access: 'read' }], optional: [], unchecked: [] },
    };
    renderWithProviders(
      <ConnectionTestResultLine
        state={{ kind: 'result', result }}
        platformName="Shoper"
        describeFailure={() => 'Create a new key.'}
        onRecheck={vi.fn()}
      />,
    );
    expect(screen.getByTestId('connection-test-line')).toHaveTextContent('Create a new key.');
  });

  it('should confirm every permission is granted when the report has nothing missing', () => {
    renderLine({ kind: 'result', result: { ...PASSED, permissions: { missing: [], optional: [], unchecked: [] } } });
    expect(screen.getByTestId('connection-test-line')).toHaveTextContent(copy().okAll);
  });

  it('should keep the plain latency sentence when the tester does not check permissions', () => {
    renderLine({ kind: 'result', result: PASSED });
    expect(screen.getByTestId('connection-test-line').className).toContain('is-ok');
    expect(screen.getByTestId('connection-test-line').querySelector('.icon-tip--info')).toBeNull();
  });

  it('should show the outcome sentence when the credentials are refused', () => {
    renderLine({
      kind: 'result',
      result: { success: false, status: 401, message: 'Unauthorized', latencyMs: 80, outcome: 'unauthorized' },
    });
    const line = screen.getByTestId('connection-test-line');
    expect(line.className).toContain('is-bad');
    expect(line).toHaveTextContent(getMessages('connections').testOutcome.unauthorized);
  });
});
