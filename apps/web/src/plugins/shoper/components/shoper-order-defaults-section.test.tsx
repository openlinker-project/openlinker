/**
 * ShoperOrderDefaultsSection tests (#3702)
 *
 * Pins what a regression would hide: the capability gate (no controls that can
 * only error), the id a pick writes (the shop's own number, never the label),
 * the lock on unparseable JSON, and a stored id the shop no longer lists.
 *
 * @module plugins/shoper/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../../features/connections';
import { ShoperOrderDefaultsSection } from './shoper-order-defaults-section';

const useMappingOptionsMock = vi.hoisted(() => vi.fn());
vi.mock('../../../features/mappings', () => ({ useMappingOptions: useMappingOptionsMock }));

function connection(enabledCapabilities: string[]): Connection {
  return {
    ...sampleConnection,
    id: 'shoper_1',
    platformType: 'shoper',
    enabledCapabilities,
  } as Connection;
}

function givenOptions(overrides: Record<string, unknown> = {}): void {
  useMappingOptionsMock.mockReturnValue({
    isLoading: false,
    errors: {},
    refetch: vi.fn(),
    options: {
      prestashopCarriers: [
        { value: '8', label: 'InPost Paczkomaty' },
        { value: '9', label: 'Kurier DPD' },
      ],
      prestashopPaymentModules: [{ value: '1', label: 'Przelew tradycyjny' }],
      prestashopOrderStatuses: [{ value: '3', label: 'Nowe' }],
      ...overrides,
    },
  });
}

function Harness({
  caps = ['ProductMaster', 'OrderProcessorManager'],
  configIsParseable = true,
  sync = vi.fn(),
  defaults = {},
}: {
  caps?: string[];
  configIsParseable?: boolean;
  sync?: (field: string, value: string) => void;
  defaults?: Record<string, string>;
}): ReactElement {
  const form = useForm<any>({
    defaultValues: {
      shoperShippingId: '',
      shoperPaymentId: '',
      shoperStatusId: '',
      shoperParcelShippingId: '',
      shoperCancelledStatusId: '',
      shoperInProgressStatusId: '',
      ...defaults,
    },
  });
  return (
    <ShoperOrderDefaultsSection
      connection={connection(caps)}
      form={form}
      configIsParseable={configIsParseable}
      syncStructuredToJson={sync}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ShoperOrderDefaultsSection', () => {
  it('should explain itself instead of rendering controls when orders are not received', () => {
    givenOptions();
    renderWithProviders(<Harness caps={['ProductMaster']} />);

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(/only when the Order destination role is on/i)).toBeTruthy();
    expect(useMappingOptionsMock).toHaveBeenCalledWith('', expect.any(Set));
    // Roles are turned on in the connection overview, so the note leads there.
    expect(screen.getByRole('link', { name: 'Turn the role on in the overview' }).getAttribute('href')).toBe(
      '/connections/shoper_1',
    );
  });

  it('should list the shop\'s own names for delivery, payment and status', () => {
    givenOptions();
    renderWithProviders(<Harness />);

    // Three order defaults, then the three writeback ids (two of them status lists).
    expect(screen.getAllByRole('combobox')).toHaveLength(6);
    expect(screen.getAllByRole('option', { name: 'InPost Paczkomaty' })).toHaveLength(2);
    expect(screen.getByRole('option', { name: 'Przelew tradycyjny' })).toBeTruthy();
    expect(screen.getAllByRole('option', { name: 'Nowe' })).toHaveLength(3);
  });

  it('should fetch only the three destination lists', () => {
    givenOptions();
    renderWithProviders(<Harness />);

    const keys = useMappingOptionsMock.mock.calls[0][1] as Set<string>;
    expect([...keys].sort()).toEqual([
      'prestashopCarriers',
      'prestashopOrderStatuses',
      'prestashopPaymentModules',
    ]);
  });

  it('should write the shop\'s id, not the label, when a name is picked', () => {
    givenOptions();
    const sync = vi.fn();
    renderWithProviders(<Harness sync={sync} />);

    fireEvent.change(screen.getByLabelText(/default delivery method/i), { target: { value: '9' } });

    expect(sync).toHaveBeenCalledWith('shoperShippingId', '9');
  });

  it('should disable every control while the raw JSON is unparseable', () => {
    givenOptions();
    renderWithProviders(<Harness configIsParseable={false} />);

    for (const select of screen.getAllByRole('combobox')) {
      expect((select as HTMLSelectElement).disabled).toBe(true);
    }
  });

  it('should keep a stored id the shop no longer lists visible instead of showing it as unset', () => {
    givenOptions();
    renderWithProviders(<Harness defaults={{ shoperPaymentId: '77' }} />);

    expect(screen.getByRole('option', { name: /Saved id 77/ })).toBeTruthy();
  });

  it('should say why the fields are locked, open the fold and keep the saved value readable when the shop cannot be read', () => {
    const refetch = vi.fn();
    useMappingOptionsMock.mockReturnValue({
      isLoading: false,
      errors: { prestashopCarriers: new Error('boom') },
      refetch,
      options: {
        prestashopCarriers: [],
        prestashopPaymentModules: [],
        prestashopOrderStatuses: [],
      },
    });
    renderWithProviders(<Harness defaults={{ shoperShippingId: '8' }} />);

    expect(screen.getByText('The lists could not be loaded from Shoper')).toBeTruthy();
    expect(screen.getByRole('button', { name: /order defaults/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('option', { name: /Saved id 8/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('should stay collapsed with a set-count summary when the lists load', () => {
    givenOptions();
    renderWithProviders(<Harness defaults={{ shoperPaymentId: '1' }} />);

    const head = screen.getByRole('button', { name: /order defaults/i });
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.textContent).toContain('1 of 6 set');
  });

  it('should open the fold and explain the lock when the raw JSON is unparseable', () => {
    givenOptions();
    renderWithProviders(<Harness configIsParseable={false} />);

    expect(screen.getByRole('button', { name: /order defaults/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/locked by an error in the JSON configuration/)).toBeTruthy();
  });
});
