/**
 * Bench page layout (#4344)
 *
 * The page body is the floating-column station: queue left, stage in the
 * middle. Covers the column set per layout, the `L` rail toggle and its
 * persistence, and that the queue drawer opens over the stage on a tablet.
 *
 * @module apps/web/src/pages/bench
 */
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { createNoopSessionAdapter } from '../../shared/auth/noop-session-adapter';

import { getMessages } from '../../shared/i18n';
import { BenchPage } from './bench-page';

const tour = vi.hoisted(() => ({ stopPaths: [] as string[] }));
vi.mock('../../features/release-center', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTour: (): unknown => ({ isActive: tour.stopPaths.length > 0, stopPaths: tour.stopPaths, start: vi.fn(), close: vi.fn() }),
}));

function stubWidth(width: number): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: (() => {
          const max = /max-width:\s*([\d.]+)px/.exec(query);
          const min = /min-width:\s*([\d.]+)px/.exec(query);
          if (max) return width <= Number(max[1]);
          if (min) return width >= Number(min[1]);
          return false;
        })(),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList
  );
}

function routingStatus(sourcing: 'default' | 'resolved'): never {
  const row = (question: string, state: string): unknown => ({
    question,
    state,
    answer: { kind: 'nobody-to-route' },
    why: { kind: 'default', code: 'a2-single-origin-nothing-to-choose' },
    source: state === 'default' ? 'default' : 'operator-config',
    inactiveClaimantConnectionIds: [],
  });
  return {
    rows: [row('availability', 'default'), row('sourcing', sourcing)],
    attention: { counted: [], routine: [], affectedOrderCount: 0 },
    presets: [],
    applied: null,
  } as never;
}

function mount(sourcing: 'default' | 'resolved' = 'resolved') {
  const apiClient = createMockApiClient({
    fulfillmentAuthority: { getStatus: vi.fn().mockResolvedValue(routingStatus(sourcing)) } as never,
    bench: {
      listWork: vi.fn().mockResolvedValue({
        works: [],
        executorName: 'Warehouse packing',
        routing: { ready: true, reason: null },
        total: 0,
      }),
    },
  });
  return renderWithProviders(<BenchPage />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
}

describe('BenchPage (#4344)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('should render the queue column beside the stage on a desk layout', async () => {
    stubWidth(1440);
    mount();
    await screen.findByTestId('bench-station');

    expect(screen.getByTestId('bench-station')).toHaveClass('bench-station--desk');
    expect(screen.getByTestId('bench-grid')).not.toHaveClass('is-onecol');
    expect(screen.getByRole('complementary', { name: 'Queue' })).toBeInTheDocument();
  });

  it('should render one column and no queue column on a tablet', async () => {
    stubWidth(800);
    mount();
    await screen.findByTestId('bench-station');

    expect(screen.getByTestId('bench-grid')).toHaveClass('is-onecol');
    expect(screen.queryByRole('complementary', { name: 'Queue' })).not.toBeInTheDocument();
  });

  it('should fold the queue to a rail on L and remember it', async () => {
    stubWidth(1440);
    mount();
    await screen.findByTestId('bench-station');
    const user = userEvent.setup();

    await user.keyboard('l');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(screen.getByTestId('bench-queue-rail')).toBeInTheDocument();
    expect(screen.getByTestId('bench-grid')).toHaveClass('is-rail-off');
    expect(window.localStorage.getItem('ol.bench.queueRail')).toBe('1');
  });

  it('should ignore an L that is part of a scanner burst', async () => {
    stubWidth(1440);
    mount();
    await screen.findByTestId('bench-station');
    const user = userEvent.setup({ delay: null });

    await user.keyboard('l5');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(screen.queryByTestId('bench-queue-rail')).not.toBeInTheDocument();
  });
});

describe('BenchPage routing gate', () => {
  beforeEach(() => {
    stubWidth(1440);
  });

  it('should show the not-set-up card instead of the station, and read no bench data, when routing is off', async () => {
    const listWork = vi.fn();
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient({
        fulfillmentAuthority: { getStatus: vi.fn().mockResolvedValue(routingStatus('default')) } as never,
        bench: { listWork } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByTestId('bench-work-empty-not-set-up')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-station')).not.toBeInTheDocument();
    expect(listWork).not.toHaveBeenCalled();
  });

  it('should render nothing while the routing answer is still pending', () => {
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient({
        fulfillmentAuthority: { getStatus: vi.fn().mockReturnValue(new Promise(() => {})) } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(screen.queryByTestId('bench-station')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bench-routing-off')).not.toBeInTheDocument();
  });

  it('should fall through to the station when the status could not be read', async () => {
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient({
        fulfillmentAuthority: { getStatus: vi.fn().mockRejectedValue(new Error('down')) } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByTestId('bench-station')).toBeInTheDocument();
  });

  it('should render the station when routing is on', async () => {
    mount('resolved');

    expect(await screen.findByTestId('bench-station')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-routing-off')).not.toBeInTheDocument();
  });
});

describe('BenchPage routing gate for a packer', () => {
  const packer = {
    id: 'p',
    username: 'Packer',
    email: null,
    role: 'packer' as const,
    permissions: ['bench:write'] as never,
    analyticsConsent: true,
  };

  function mountPacker(routing: { ready: boolean; reason: string | null }) {
    const getStatus = vi.fn();
    const listWork = vi.fn().mockResolvedValue({
      works: [],
      executorName: null,
      routing,
      total: 0,
    });
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient({
        fulfillmentAuthority: { getStatus } as never,
        bench: { listWork } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(packer),
    });
    return { getStatus, listWork };
  }

  it('should show the not-set-up card from the work list when routing is off, and read no status', async () => {
    stubWidth(1440);
    const { getStatus, listWork } = mountPacker({ ready: false, reason: 'routing-off' });

    expect(await screen.findByTestId('bench-work-empty-not-set-up')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-station')).not.toBeInTheDocument();
    expect(getStatus).not.toHaveBeenCalled();
    expect(listWork).toHaveBeenCalledTimes(1);
  });

  it('should render the station when the work list says routing is ready', async () => {
    stubWidth(1440);
    mountPacker({ ready: true, reason: null });

    expect(await screen.findByTestId('bench-station')).toBeInTheDocument();
  });
});

describe('BenchPage access (#4360)', () => {
  it('should tell a viewer plainly the bench is not for them and read nothing', async () => {
    const listWork = vi.fn().mockResolvedValue({ works: [], executorName: null, routing: { ready: true, reason: null }, total: 0 });
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient({ bench: { listWork } }),
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'v',
        username: 'Viewer',
        email: null,
        role: 'viewer',
        permissions: ['bench:read'] as never,
        analyticsConsent: true,
      }),
    });

    expect(await screen.findByTestId('bench-no-access')).toBeInTheDocument();
    expect(screen.getByText(getMessages('bench').stage.noAccess.body)).toBeInTheDocument();
    expect(listWork).not.toHaveBeenCalled();
  });

  it('should show the bench sign-in, not a refusal, when the session is signed out', async () => {
    renderWithProviders(<BenchPage />, {
      apiClient: createMockApiClient(),
      sessionAdapter: createNoopSessionAdapter(),
    });

    expect(await screen.findByTestId('bench-locked')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-no-access')).not.toBeInTheDocument();
  });

  it('should show a viewer the read-only preview while a guide walks the bench (#4340)', async () => {
    // A phone: the note sits above the bench here (on a desk the layout puts it in the bar).
    stubWidth(390);
    tour.stopPaths = ['/bench'];
    const apiClient = createMockApiClient({});
    renderWithProviders(<BenchPage />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'user_2',
        username: 'viewer',
        email: 'viewer@example.com',
        role: 'viewer',
        permissions: ['bench:read'],
        analyticsConsent: true,
      }),
    });
    const preview = await screen.findByTestId('bench-tour-preview');
    tour.stopPaths = [];
    expect(screen.getByText('Bench preview')).toBeInTheDocument();
    expect(preview.querySelector('.bench-station')).toHaveAttribute('inert');
    for (const target of ['bench-queue', 'bench-parcel', 'bench-box']) {
      expect(preview.querySelector(`[data-tour="${target}"]`)).not.toBeNull();
    }
    expect(screen.queryByTestId('bench-no-access')).not.toBeInTheDocument();
  });
});
