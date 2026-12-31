/**
 * BaselinkerStructuredSection tests (#4709)
 *
 * @module plugins/baselinker/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { BaselinkerApi } from '../../../features/baselinker';
import type { Connection } from '../../../features/connections';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { baselinkerConnectionConfig } from '../baselinker-connection-config';
import { BASELINKER_CATALOGUES } from '../baselinker.mocks';
import { BaselinkerStructuredSection } from './baselinker-structured-section';

afterEach(cleanup);

function Harness({
  config,
  sync,
}: {
  config: Record<string, unknown>;
  sync: (field: string, value: string) => void;
}): ReactElement {
  const form = useForm<any>({ defaultValues: baselinkerConnectionConfig.readConfigToForm(config) });
  return (
    <BaselinkerStructuredSection
      connection={
        { ...sampleConnection, id: 'conn-base', platformType: 'baselinker', config } as Connection
      }
      form={form}
      configIsParseable
      syncStructuredToJson={sync}
    />
  );
}

type ListCatalogues = BaselinkerApi['listCatalogues'];

function renderSection(
  options: {
    config?: Record<string, unknown>;
    listCatalogues?: Mock<ListCatalogues>;
    asAdmin?: boolean;
  } = {}
): { sync: Mock<(field: string, value: string) => void>; listCatalogues: Mock<ListCatalogues> } {
  const sync = vi.fn<(field: string, value: string) => void>();
  const listCatalogues =
    options.listCatalogues ?? vi.fn<ListCatalogues>().mockResolvedValue(BASELINKER_CATALOGUES);
  renderWithProviders(
    <Harness
      config={options.config ?? { inventoryId: 307, priceGroupId: 106, language: 'pl' }}
      sync={sync}
    />,
    {
      apiClient: createMockApiClient({ baselinker: { listCatalogues } }),
      // The noop session holds no permissions, so the editable form needs an admin.
      ...(options.asAdmin ?? true ? { sessionAdapter: createAuthenticatedSessionAdapter() } : {}),
    }
  );
  return { sync, listCatalogues };
}

describe('BaselinkerStructuredSection', () => {
  it('should name the catalogue without letting it be changed', async () => {
    const { listCatalogues } = renderSection();

    expect(await screen.findByDisplayValue('Main')).toBeDisabled();
    expect(listCatalogues).toHaveBeenCalledWith('conn-base');
  });

  it('should sync a picked price group and language to their own fields', async () => {
    const { sync } = renderSection();

    await screen.findByRole('option', { name: 'Wholesale (EUR)' });
    fireEvent.change(screen.getByLabelText('Price group'), { target: { value: '105' } });
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'en' } });

    expect(sync).toHaveBeenCalledWith('baselinkerPriceGroupId', '105');
    expect(sync).toHaveBeenCalledWith('baselinkerLanguage', 'en');
  });

  it('should offer the sum of every warehouse beside each warehouse, and sync the pick', async () => {
    const { sync } = renderSection({
      config: { inventoryId: 307, priceGroupId: 106, warehouseId: 'bl_207' },
    });

    await screen.findByRole('option', { name: 'Main warehouse' });
    const warehouse = screen.getByLabelText('Stock from');
    expect(warehouse).toHaveValue('bl_207');
    fireEvent.change(warehouse, { target: { value: '' } });

    expect(sync).toHaveBeenCalledWith('baselinkerWarehouseId', '');
    expect(screen.getByRole('option', { name: 'All warehouses, added up' })).toBeInTheDocument();
  });

  it('should edit the choices in variant names, and the separator only when there are any', async () => {
    const { sync } = renderSection();

    fireEvent.change(await screen.findByLabelText('Choices in the variant name'), {
      target: { value: 'Colour' },
    });

    expect(sync).toHaveBeenCalledWith('baselinkerVariantAxes', 'Colour');
    expect(screen.queryByLabelText('Separator in the variant name')).toBeNull();
  });

  it('should show the stored separator beside the stored choices', async () => {
    const { sync } = renderSection({
      config: {
        inventoryId: 307,
        priceGroupId: 106,
        variantAxes: ['Colour', 'Size'],
        variantSeparator: ' - ',
      },
    });

    const separator = await screen.findByLabelText('Separator in the variant name');
    expect(separator).toHaveValue(' - ');
    fireEvent.change(separator, { target: { value: '/' } });
    expect(sync).toHaveBeenCalledWith('baselinkerVariantSeparator', '/');
  });

  it('should keep a price group Base no longer lists and name it as such', async () => {
    renderSection({ config: { inventoryId: 307, priceGroupId: 999, language: 'pl' } });

    expect(
      await screen.findByRole('option', { name: '999 (not in this catalogue)' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Price group')).toHaveValue('999');
  });

  it('should fall back to typed values when Base cannot be read', async () => {
    const { sync } = renderSection({
      listCatalogues: vi.fn<ListCatalogues>().mockRejectedValue(new Error('offline')),
    });

    expect(await screen.findByText(/lists could not be read from Base/)).toBeInTheDocument();
    const priceGroup = screen.getByRole('textbox', { name: 'Price group' });
    fireEvent.change(priceGroup, { target: { value: '107' } });
    expect(sync).toHaveBeenCalledWith('baselinkerPriceGroupId', '107');
  });

  it('should warn when the account does not have the stored catalogue', async () => {
    renderSection({ config: { inventoryId: 999, priceGroupId: 106 } });

    expect(await screen.findByText(/Base does not list this catalogue/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('Catalogue 999')).toBeInTheDocument();
  });

  it('should not read Base for a session that cannot edit connections', () => {
    const { listCatalogues } = renderSection({ asAdmin: false });

    expect(screen.getByDisplayValue('Catalogue 307')).toBeInTheDocument();
    expect(listCatalogues).not.toHaveBeenCalled();
  });
});
