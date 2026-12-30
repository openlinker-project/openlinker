import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { StructuredConfigSectionProps } from '../../shared/plugins';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../test/test-utils';
import { WfirmaStructuredSection } from './components/wfirma-structured-section';
import { wfirmaConnectionConfig } from './wfirma-connection-config';

const { applyToConfig, readConfigToForm, schemaShape } = wfirmaConnectionConfig;
const ACCOUNT = { id: '1', accountNumber: 'PL61', bankName: 'Santander' };
const CONFIG = { companyId: '55', defaultPaymentMethod: 'cash', bankAccount: ACCOUNT };

describe('wfirmaConnectionConfig', () => {
  it('should bring a full config back unchanged', () => {
    expect(applyToConfig({}, readConfigToForm(CONFIG) as Record<string, unknown>)).toEqual(CONFIG);
  });

  it('should save a cleared field as null and leave the other keys alone', () => {
    expect(
      applyToConfig({ ...CONFIG, custom: 1 }, { wfirmaBankAccount: '', wfirmaPaymentMethod: '' }),
    ).toEqual({ companyId: '55', custom: 1, bankAccount: null, defaultPaymentMethod: null });
  });

  it.each(['', '55a', '0'])('should refuse the company ID "%s"', (wfirmaCompanyId) => {
    expect(z.object(schemaShape).safeParse({ wfirmaCompanyId }).success).toBe(false);
  });
});

describe('WfirmaStructuredSection', () => {
  afterEach(cleanup);

  function Section({ sync }: { sync: (field: string, value: string) => void }): ReactElement {
    const form = useForm({ defaultValues: readConfigToForm(CONFIG) as Record<string, string> });
    const props = {
      connection: { ...sampleConnection, config: CONFIG },
      form,
      configIsParseable: true,
      syncStructuredToJson: (field: string, value: string) => {
        sync(field, value);
        form.setValue(field, value);
      },
    } as unknown as StructuredConfigSectionProps;
    return <WfirmaStructuredSection {...props} />;
  }

  it('should drop the bank account when the company changes', async () => {
    const sync = vi.fn();
    renderWithProviders(<Section sync={sync} />, {
      apiClient: createMockApiClient({
        connections: { getBankAccounts: vi.fn().mockResolvedValue([ACCOUNT]) },
      }),
    });
    expect(await screen.findByLabelText('Bank account for transfer invoices')).toHaveValue('1');
    fireEvent.change(screen.getByLabelText('Company ID in wFirma'), { target: { value: '56' } });
    expect(sync).toHaveBeenCalledWith('wfirmaBankAccount', '');
    expect(await screen.findByText(/Save the new company ID first/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Bank account for transfer invoices')).not.toBeInTheDocument();
  });
});
