import { afterEach, describe, expect, it, vi } from 'vitest';

import type { env as Env } from './env';

async function loadEnv(): Promise<typeof Env> {
  vi.resetModules();
  return (await import('./env')).env;
}

describe('env', () => {
  afterEach(() => {
    delete window.__OPENLINKER_CONFIG__;
    vi.unstubAllEnvs();
  });

  it('should use the container values when /config.js provides them', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://built-in.example.com');
    window.__OPENLINKER_CONFIG__ = { apiBaseUrl: 'https://api.example.com', defaultUiLocale: 'pl' };

    const env = await loadEnv();

    expect(env.VITE_API_BASE_URL).toBe('https://api.example.com');
    expect(env.VITE_DEFAULT_UI_LOCALE).toBe('pl');
  });

  it('should keep the build-time values when the container sets nothing', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://built-in.example.com');
    vi.stubEnv('VITE_DEFAULT_UI_LOCALE', 'pl');
    window.__OPENLINKER_CONFIG__ = { apiBaseUrl: '', defaultUiLocale: '' };

    const env = await loadEnv();

    expect(env.VITE_API_BASE_URL).toBe('https://built-in.example.com');
    expect(env.VITE_DEFAULT_UI_LOCALE).toBe('pl');
  });

  it('should refuse to start when the container address is not a URL', async () => {
    window.__OPENLINKER_CONFIG__ = { apiBaseUrl: 'api.example.com' };

    await expect(loadEnv()).rejects.toThrow();
  });
});
