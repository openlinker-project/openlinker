/**
 * CatalogueStreamSection tests (#4710)
 *
 * @module features/connections/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { ShopProductLinkOverview } from '../api/connections.types';
import { readCatalogueStream, type CatalogueStreamSetting } from '../lib/catalogue-stream';
import { CatalogueStreamSection } from './catalogue-stream-section';
import { mergeStructuredIntoConfig } from './edit-connection.schema';

const OFF: CatalogueStreamSetting = { enabled: false, status: 'published' };

function Harness({
  setting = OFF,
  master = 'conn_master',
  configIsParseable = true,
  sync = vi.fn(),
}: {
  setting?: CatalogueStreamSetting;
  master?: string;
  configIsParseable?: boolean;
  sync?: (value: unknown) => void;
}): ReactElement {
  const form = useForm<any>({
    defaultValues: { catalogueStream: setting, masterCatalogConnectionId: master },
  });
  return (
    <CatalogueStreamSection
      connectionId="conn_1"
      form={form}
      configIsParseable={configIsParseable}
      syncCatalogueStreamToJson={() => sync(form.getValues('catalogueStream'))}
    />
  );
}

function render(ui: ReactElement, links?: ShopProductLinkOverview): void {
  renderWithProviders(ui, {
    sessionAdapter: createAuthenticatedSessionAdapter(),
    apiClient: createMockApiClient(
      links ? { connections: { getShopProductLinks: vi.fn().mockResolvedValue(links) } } : {}
    ),
  });
}

const CHECKED: ShopProductLinkOverview = {
  blocker: null,
  check: {
    checkId: 'check_1',
    phase: 'ready',
    readCount: 12,
    startedAt: '2026-12-30T10:00:00.000Z',
    finishedAt: '2026-12-30T10:05:00.000Z',
    failedAt: null,
  },
  counts: { suggested: 0, unclear: 0, unmatched: 0, linked: 12 },
};

const toggle = (): HTMLElement =>
  screen.getByRole('checkbox', { name: 'Send the products of the catalog to this shop' });

describe('CatalogueStreamSection', () => {
  afterEach(cleanup);

  it('should ask for the state of new products only while it is on', () => {
    const sync = vi.fn();
    render(<Harness sync={sync} />);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();

    fireEvent.click(toggle());
    expect(sync).toHaveBeenLastCalledWith({ enabled: true, status: 'published' });

    fireEvent.click(screen.getByRole('radio', { name: 'Draft' }));
    expect(sync).toHaveBeenLastCalledWith({ enabled: true, status: 'draft' });
  });

  it('should not turn on without a linked catalog', () => {
    render(<Harness master="" />);

    expect(toggle()).toBeDisabled();
    expect(screen.getByText('Choose the product catalog connection first.')).toBeInTheDocument();
  });

  it('should still turn off after the catalog was unlinked', () => {
    render(<Harness master="" setting={{ ...OFF, enabled: true }} />);

    expect(toggle()).toBeEnabled();
  });

  it('should warn before it adds products the shop already has', async () => {
    render(<Harness />, { ...CHECKED, counts: { ...CHECKED.counts, suggested: 3 } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(toggle());

    expect(await screen.findByText(/^3 products/)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/connections/conn_1?tab=products');
  });

  it('should warn while the answer is not known: no check yet, or one that runs', async () => {
    for (const check of [null, { ...CHECKED.check!, phase: 'reading' as const }]) {
      render(<Harness setting={{ ...OFF, enabled: true }} />, { ...CHECKED, check });
      expect(await screen.findByText(/^If this shop already has products/)).toBeInTheDocument();
      cleanup();
    }
  });

  it('should not warn when every match is linked', async () => {
    const read = vi.fn().mockResolvedValue(CHECKED);
    renderWithProviders(<Harness setting={{ ...OFF, enabled: true }} />, {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({ connections: { getShopProductLinks: read } }),
    });

    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('should be disabled while the raw JSON does not parse', () => {
    render(<Harness configIsParseable={false} setting={{ ...OFF, enabled: true }} />);

    expect(toggle()).toBeDisabled();
  });
});

describe('catalogueStream in the config', () => {
  it('should read anything unclear as off and published', () => {
    expect(readCatalogueStream({ catalogueStream: { enabled: true, status: 'draft' } })).toEqual({
      enabled: true,
      status: 'draft',
    });
    expect(readCatalogueStream({ catalogueStream: { enabled: 'true', status: 'x' } })).toEqual(OFF);
    expect(readCatalogueStream({ catalogueStream: 'on' })).toEqual(OFF);
    expect(readCatalogueStream(null)).toEqual(OFF);
  });

  it('should be written whole and leave the other settings alone', () => {
    expect(mergeStructuredIntoConfig({ other: 1 }, { catalogueStream: OFF })).toEqual({
      other: 1,
      catalogueStream: OFF,
    });
  });
});
