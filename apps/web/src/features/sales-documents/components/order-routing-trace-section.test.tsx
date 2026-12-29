/**
 * OrderRoutingTraceSection tests (#4437 S7)
 *
 * The order page's line under the document card: by hand (with and without the right to issue), in
 * the next batch, on its own once paid; the "Why this document" disclosure; the two held states and
 * their fixes; an issued one.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  issueModesFromConnections,
  renderWithProviders,
} from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type { SalesDocumentIssuedRef, SalesDocumentRoutingTrace } from '../api/sales-document-channel.types';
import { OrderRoutingTraceSection } from './order-routing-trace-section';
import { CONNECTIONS, KASA, RULE_ALLEGRO, RULE_ERLI, sessionAs } from './per-channel-test-fixtures';
import { FACTS, ROUTED, hitAllegro } from './routing-trace-test-fixtures';

function kasaWith(triggerModel: string, time?: string): Connection[] {
  const kasa: Connection = {
    ...KASA,
    config: {
      salesDocument: {
        triggerModels: { invoice: triggerModel },
        ...(time ? { batchSchedules: { invoice: { frequency: 'daily', time } } } : {}),
      },
    },
  };
  return [...CONNECTIONS.filter((c) => c.id !== 'kasa'), kasa];
}

function setup({
  connections = CONNECTIONS,
  role = 'admin',
  trace = ROUTED,
  issued = null,
  redacted = false,
}: {
  connections?: Connection[];
  /** List the connections the way the API answers a read role: config `{}`. */
  redacted?: boolean;
  role?: 'admin' | 'operator' | 'viewer';
  trace?: SalesDocumentRoutingTrace;
  issued?: SalesDocumentIssuedRef | null;
} = {}): void {
  const apiClient = createMockApiClient({
    connections: {
      list: vi
        .fn()
        .mockResolvedValue(redacted ? connections.map((c) => ({ ...c, config: {} })) : connections),
    },
    salesDocumentRules: {
      listRules: vi.fn().mockResolvedValue([RULE_ALLEGRO, RULE_ERLI]),
      listIssueModes: vi.fn().mockResolvedValue(issueModesFromConnections(connections)),
    },
  });
  renderWithProviders(<OrderRoutingTraceSection facts={FACTS} trace={trace} issued={issued} />, {
    apiClient,
    sessionAdapter: sessionAs(role),
  });
}

describe('OrderRoutingTraceSection', () => {
  it('should say the document waits for the Issue button when the connection issues by hand', async () => {
    setup();
    expect(await screen.findByText('It waits for you to issue it by hand.')).toBeInTheDocument();
    expect(screen.getByText('to issue')).toBeInTheDocument();
    expect(document.querySelector('.sd-doccard__who .sd-logo--prov')).not.toBeNull();
  });

  it('should say who may issue when the reader cannot', async () => {
    setup({ role: 'viewer' });
    expect(await screen.findByText('An operator or an administrator issues it.')).toBeInTheDocument();
  });

  it('should name the batch time when the connection issues in batches', async () => {
    setup({ connections: kasaWith('batched', '23:00') });
    expect(await screen.findByText('in the 23:00 batch')).toBeInTheDocument();
  });

  it('should say the document issues on its own when the connection issues once paid', async () => {
    setup({ connections: kasaWith('auto-on-paid') });
    expect(await screen.findByText('issues on its own')).toBeInTheDocument();
  });

  it.each(['viewer', 'operator'] as const)(
    'should tell a %s the document issues on its own, as an admin is told, though its config is redacted',
    async (role) => {
      setup({ connections: kasaWith('auto-on-paid'), role, redacted: true });
      expect(await screen.findByText('issues on its own')).toBeInTheDocument();
      expect(screen.queryByText('to issue')).toBeNull();
    }
  );

  it('should open the routing trace from "Why this document"', async () => {
    setup();
    const why = await screen.findByRole('button', { name: 'Why this document' });
    expect(why).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(why);
    expect(why).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('list', { name: 'Order details' })).toBeInTheDocument();
  });

  it('should ask "Why held" and say nothing about issuing when routing could not decide', async () => {
    setup({
      trace: { decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' }, tier: 'held-two', restOfWorldSkipped: true, rules: [] },
    });
    expect(await screen.findByRole('button', { name: 'Why held' })).toBeInTheDocument();
    expect(screen.queryByText('Will issue')).not.toBeInTheDocument();
  });

  it('should list the colliding rules and open the composer on one with the other highlighted', async () => {
    setup({
      trace: {
        decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' },
        tier: 'held-two',
        restOfWorldSkipped: true,
        rules: [hitAllegro, { ...hitAllegro, ruleId: 'a2' }],
      },
    });
    expect(await screen.findByText('Order held')).toBeInTheDocument();
    expect(screen.getByText('Rules overlap')).toBeInTheDocument();
    expect(screen.getByText('2 rules match at once, so none chooses the document. Change one of them.')).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.sd-order-trace .sd-clash li')).toHaveLength(2)
    );
    expect(screen.getByRole('link', { name: 'Fix the rule' })).toHaveAttribute(
      'href',
      '/settings/sales-documents?country=PL&rule=a1&hl=a2'
    );
  });

  it('should open the country\'s last row when the order is held because it is set to hold', async () => {
    setup({
      trace: { decision: { kind: 'unresolved', reason: 'country-set-to-hold' }, tier: 'held-none', restOfWorldSkipped: true, rules: [] },
    });
    expect(await screen.findByText('Nothing set')).toBeInTheDocument();
    expect(screen.getByText('No rule matches, and the rest of the orders from Poland are set to “hold”.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the rest of the orders from Poland' })).toHaveAttribute(
      'href',
      '/settings/sales-documents?country=PL&lastRow=1'
    );
  });

  it('should name the rest of the world when that is what holds the order', async () => {
    setup({
      trace: { decision: { kind: 'unresolved', reason: 'country-set-to-hold' }, tier: 'held-none', restOfWorldSkipped: false, rules: [] },
    });
    expect(await screen.findByText('No rule matches, and the rest of the world is set to hold.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the rest of the world' })).toBeInTheDocument();
  });

  it('should not offer a fix to a reader who cannot change the rules', async () => {
    setup({
      role: 'viewer',
      trace: { decision: { kind: 'unresolved', reason: 'country-set-to-hold' }, tier: 'held-none', restOfWorldSkipped: true, rules: [] },
    });
    expect(await screen.findByText('Order held')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('should drop the who-and-when line once the document is issued', async () => {
    setup({ issued: { number: 'FV 7/2026', kind: 'invoice', connectionId: 'kasa' } });
    expect(await screen.findByRole('button', { name: 'Why this document' })).toBeInTheDocument();
    expect(screen.queryByText('Will issue')).not.toBeInTheDocument();
  });
});
