/**
 * Mirakl Public URL Policy: unit tests
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import { isMiraklPublicMediaUrl } from '../mirakl-public-url.policy';

describe('isMiraklPublicMediaUrl', () => {
  it.each([
    'https://cdn.example.com/img/1.jpg',
    'http://shop.example.pl/img/p/1.jpg',
    'https://8.8.8.8/a.png',
    'https://[2001:db8::1]/a.png',
  ])('should accept %s', (url) => {
    expect(isMiraklPublicMediaUrl(url)).toBe(true);
  });

  it.each([
    'http://localhost:8080/img/p/1.jpg',
    'http://shop.localhost/1.jpg',
    'http://127.0.0.1/1.jpg',
    'http://10.0.0.5/1.jpg',
    'http://172.20.0.3/1.jpg',
    'http://192.168.1.20/1.jpg',
    'http://169.254.169.254/1.jpg',
    'http://100.64.0.1/1.jpg',
    'http://[::1]/1.jpg',
    'http://[fd00::1]/1.jpg',
    'http://prestashop/img/1.jpg',
    'http://nas.local/1.jpg',
    'ftp://cdn.example.com/1.jpg',
    'data:image/png;base64,AAAA',
    'not a url',
  ])('should refuse %s', (url) => {
    expect(isMiraklPublicMediaUrl(url)).toBe(false);
  });
});
