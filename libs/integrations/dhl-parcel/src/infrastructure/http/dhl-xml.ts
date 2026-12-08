/**
 * DHL SOAP XML Helpers
 *
 * Hand-built envelope (no `soap` dependency, the DPD InfoServices precedent):
 * only the method element carries the `ns:` prefix, children are unprefixed,
 * which is the shape DHL24 accepts. Pure string functions so the envelope is
 * unit-testable without a transport.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/http
 */

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** `<name>value</name>`, or nothing when the value is absent. Strings are escaped. */
export function el(name: string, value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  const text = typeof value === 'string' ? escapeXml(value) : String(value);
  return `<${name}>${text}</${name}>`;
}

/** `<name>...children</name>` for already-built child XML. */
export function wrap(name: string, children: string): string {
  return `<${name}>${children}</${name}>`;
}

export function buildDhlEnvelope(namespace: string, method: string, innerXml: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="${escapeXml(namespace)}">` +
    `<soapenv:Body><ns:${method}>${innerXml}</ns:${method}></soapenv:Body>` +
    '</soapenv:Envelope>'
  );
}
