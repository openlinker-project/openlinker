/**
 * useSalesDocumentsGuide tests (#4437)
 */
import type { ReactElement } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { useSalesDocumentsGuide } from './use-sales-documents-guide';

function Probe(): ReactElement {
  const guide = useSalesDocumentsGuide();
  return (
    <ol>
      {guide.sections.map((s) => (
        <li key={s.id} data-testid="section">
          {`${s.number} ${s.id}: ${s.items.map((i) => i.id).join(',')}`}
        </li>
      ))}
    </ol>
  );
}

describe('useSalesDocumentsGuide', () => {
  afterEach(cleanup);

  it('should run the sections and the table entries in the mockup order', () => {
    renderWithProviders(<Probe />);
    expect(screen.getAllByTestId('section').map((el) => el.textContent)).toEqual([
      '01 g-order: g-rules,g-default,g-world,g-hold',
      '02 g-held-s: g-held,g-nosetting,g-waiting',
      '03 g-rules-s: g-and,g-unknown,g-overlap,g-draft,g-from,g-template',
      '04 g-when: g-paid,g-manual,g-batch,g-conn',
      '05 g-table-s: g-table,g-lines,g-nochannel',
    ]);
  });
});
