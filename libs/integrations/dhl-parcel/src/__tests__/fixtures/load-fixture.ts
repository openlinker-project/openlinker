/**
 * Sandbox Fixture Loader
 *
 * Reads a recorded DHL24 sandbox response (2026-12-07) from this directory.
 * Base64 label / protocol payloads were cut to their first 64 characters
 * (still a valid `%PDF` / `^XA` prefix) to keep the fixtures small, and the
 * pickup-point list to its first three points.
 *
 * @module libs/integrations/dhl-parcel/src/__tests__/fixtures
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadFixture(name: string): string {
  return readFileSync(join(__dirname, name), 'utf8');
}
