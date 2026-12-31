import { fakturowniaBaseUrl, parseFakturowniaSubdomain } from '../fakturownia-subdomain.policy';

describe('parseFakturowniaSubdomain', () => {
  it.each([
    ['my-company', 'my-company'],
    ['  My-Company ', 'my-company'],
    ['my-company.fakturownia.pl', 'my-company'],
    ['https://my-company.fakturownia.pl/invoices?x=1', 'my-company'],
  ])('should reduce %s to the subdomain', (input, expected) => {
    expect(parseFakturowniaSubdomain(input)).toBe(expected);
  });

  it.each([
    '',
    'https://evil.example.com',
    'evil.example.com/my-company.fakturownia.pl',
    'my-company.fakturownia.pl.evil.com',
    'https://my-company.fakturownia.pl@evil.com',
    'a.b.fakturownia.pl',
    'my company',
    'x@evil',
    '-abc',
    '127.0.0.1',
    undefined,
    7,
  ])('should refuse %s', (input) => {
    expect(parseFakturowniaSubdomain(input)).toBeNull();
  });

  it('should build only a fakturownia.pl host', () => {
    expect(fakturowniaBaseUrl('my-company')).toBe('https://my-company.fakturownia.pl');
  });
});
