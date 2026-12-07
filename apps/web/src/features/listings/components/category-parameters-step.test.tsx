/**
 * CategoryParametersStep - missing-field marks (#4456)
 *
 * An empty required parameter that stops the offer is marked where it sits:
 * the control turns invalid, the field says it is required, and the Required
 * heading counts the empty ones. Rule-filled and adapter-written parameters,
 * the EAN slot and conditional parameters are never marked.
 *
 * @module features/listings/components
 */
import type { ReactElement, ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '../../../test/test-utils';
import type { CategoryParameter } from '../api/listings.types';
import { CategoryParametersStep } from './category-parameters-step';

function param(id: string, name: string, extra: Partial<CategoryParameter> = {}): CategoryParameter {
  return { id, name, type: 'string', required: true, section: 'product', restrictions: {}, ...extra } as CategoryParameter;
}

function Harness({ children }: { children: ReactNode }): ReactElement {
  const form = useForm({ defaultValues: { parameters: {} } });
  return <FormProvider {...form}>{children}</FormProvider>;
}

const MARK = { exemptIds: new Set(['11323']), reason: 'Erli needs these for the category "Powerbanki".' };

describe('CategoryParametersStep missing marks (#4456)', () => {
  it('marks every empty required parameter and counts them on the heading', () => {
    renderWithProviders(
      <Harness>
        <CategoryParametersStep
          formNamespace="parameters"
          markMissing={MARK}
          parameters={[
            param('11323', 'Stan'),
            param('1', 'Marka'),
            param('2', 'Kod producenta'),
            param('3', 'EAN (GTIN)'),
            param('4', 'Rozmiar', { dependsOn: { parameterId: '1' } } as Partial<CategoryParameter>),
          ]}
        />
      </Harness>,
    );
    expect(screen.getByLabelText('Marka')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Kod producenta')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Stan')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText('EAN (GTIN)')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: '2 missing' })).toBeInTheDocument();
    expect(screen.getAllByText('Required to publish')).toHaveLength(2);
  });

  it('clears the mark as soon as the field gets a value', () => {
    renderWithProviders(
      <Harness>
        <CategoryParametersStep formNamespace="parameters" markMissing={MARK} parameters={[param('1', 'Marka')]} />
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText('Marka'), { target: { value: 'Silver Monkey' } });
    expect(screen.getByLabelText('Marka')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('button', { name: /missing/ })).not.toBeInTheDocument();
  });

  it('marks nothing without markMissing', () => {
    renderWithProviders(
      <Harness>
        <CategoryParametersStep formNamespace="parameters" parameters={[param('1', 'Marka')]} />
      </Harness>,
    );
    expect(screen.getByLabelText('Marka')).not.toHaveAttribute('aria-invalid');
  });
});
