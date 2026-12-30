/**
 * Mirakl Public URL Policy
 *
 * Whether the operator's servers can fetch a media URL OpenLinker puts on a
 * product card. Mirakl downloads a card's images itself, after the card is
 * sent, so an image on the seller's own machine or network (a local shop at
 * `http://localhost:8080`, a `192.168.x.x` NAS) is refused minutes later as
 * invalid data. This is a reachability rule, not an SSRF guard: a public name
 * that resolves to a private address is not detected.
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */

const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.test'];

/** True when `url` is http(s) and its host can be reached from the internet. */
export function isMiraklPublicMediaUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === '' || host === 'localhost') {
    return false;
  }
  if (host.includes(':')) {
    return isPublicIpv6(host);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return isPublicIpv4(host);
  }
  // A single-label name resolves only inside the seller's network.
  return host.includes('.') && !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function isPublicIpv4(host: string): boolean {
  const [a, b] = host.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isPublicIpv6(host: string): boolean {
  return !(
    host === '::' ||
    host === '::1' ||
    host.startsWith('::ffff:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80')
  );
}
