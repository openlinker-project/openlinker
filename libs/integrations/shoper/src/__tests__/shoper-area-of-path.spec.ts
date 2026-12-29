import { shoperAreaOfPath } from '../shoper.constants';
import { ShoperApiError } from '../domain/exceptions/shoper-api.error';

describe('shoperAreaOfPath', () => {
  it('should name the panel area when the path is a probed resource', () => {
    expect(shoperAreaOfPath('/payments')).toEqual({ label: 'Płatności', code: 'payments' });
    expect(shoperAreaOfPath('/users/12?limit=1')).toEqual({ label: 'Klienci', code: 'users' });
  });

  it('should name the shared area when the resource is an alias of another', () => {
    expect(shoperAreaOfPath('/order-products')?.code).toBe('orders');
    expect(shoperAreaOfPath('/product-safety-producers')?.code).toBe('products');
  });

  it('should return null when the path maps to no area', () => {
    expect(shoperAreaOfPath('/application-config')).toBeNull();
  });
});

describe('ShoperApiError with a missing area', () => {
  it('should lead the message with the missing permission when the area is known', () => {
    const error = new ShoperApiError(403, 'insufficient_scope', undefined, { label: 'Płatności', code: 'payments' });
    expect(error.message).toBe('Missing permission: Płatności (payments). Shoper API returned HTTP 403: insufficient_scope');
  });
});
