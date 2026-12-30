/**
 * Runtime configuration
 *
 * Settings the web container passes to an already built panel through
 * `/config.js` (#1497), so one published image serves every installation. A
 * blank value means "not set here" and leaves the build-time `VITE_*` value.
 *
 * @module shared/config
 */
declare global {
  interface Window {
    __OPENLINKER_CONFIG__?: { apiBaseUrl?: string; defaultUiLocale?: string };
  }
}

export function runtimeSetting(key: 'apiBaseUrl' | 'defaultUiLocale'): string | undefined {
  return window.__OPENLINKER_CONFIG__?.[key]?.trim() || undefined;
}
