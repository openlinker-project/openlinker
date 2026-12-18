/**
 * SalesDocumentsSubNav tests (#4437)
 */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { SalesDocumentsSubNav } from './sales-documents-sub-nav';

describe('SalesDocumentsSubNav', () => {
  it('should link the four places of sales documents', () => {
    renderWithProviders(<SalesDocumentsSubNav current="rules" />);
    const nav = screen.getByRole('navigation', { name: 'Sales documents' });
    expect(nav).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rules' })).toHaveAttribute('href', '/settings/sales-documents');
    expect(screen.getByRole('link', { name: 'Countries' })).toHaveAttribute(
      'href',
      '/settings/sales-documents/countries'
    );
    expect(screen.getByRole('link', { name: 'Connections' })).toHaveAttribute(
      'href',
      '/settings/sales-documents/connections'
    );
    expect(screen.getByRole('link', { name: 'Gifts' })).toHaveAttribute('href', '/settings/sales-documents/gifts');
  });

  it('should mark only the current place as the current page', () => {
    renderWithProviders(<SalesDocumentsSubNav current="countries" />);
    expect(screen.getByRole('link', { name: 'Countries' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Rules' })).not.toHaveAttribute('aria-current');
  });

  it('should send the rules tab to the country the market page last showed', () => {
    window.sessionStorage.setItem('ol.salesDocuments.marketCountry', 'DE');
    renderWithProviders(<SalesDocumentsSubNav current="connections" />);
    expect(screen.getByRole('link', { name: 'Rules' })).toHaveAttribute(
      'href',
      '/settings/sales-documents?country=DE'
    );
    window.sessionStorage.clear();
  });
});
