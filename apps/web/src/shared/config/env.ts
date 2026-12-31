import { z } from 'zod';

import { runtimeSetting } from './runtime-config';

const envSchema = z.object({
  VITE_API_BASE_URL: z.url(),
  VITE_APP_ENV: z.string().min(1),
  // Not validated against the supported list here: an unsupported value must
  // fall back to the same default as an unset one (ADR-081), not fail the
  // whole app at boot.
  VITE_DEFAULT_UI_LOCALE: z.string(),
  VITE_I18N_HIGHLIGHT_MISSING: z.boolean(),
});

export const env = envSchema.parse({
  // The container's value wins, so one built image works at any address (#1497).
  VITE_API_BASE_URL:
    runtimeSetting('apiBaseUrl') ?? import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000',
  // `||`, not `??`: a blank Docker build arg arrives as "", which must fall back
  // to the default rather than fail the min(1) check at app start (#4432).
  VITE_APP_ENV: import.meta.env.VITE_APP_ENV || 'development',
  // Used only when the browser asks for no shipped language (#3890); English is
  // the last resort. `||`, not `??`: a blank build arg or `.env` line arrives as
  // '' and must mean "unset".
  VITE_DEFAULT_UI_LOCALE:
    runtimeSetting('defaultUiLocale') ?? (import.meta.env.VITE_DEFAULT_UI_LOCALE || 'en'),
  // Development-only missing-translation inspector (#4017). Read by main.tsx
  // behind `import.meta.env.DEV`, so it does nothing in a production build.
  VITE_I18N_HIGHLIGHT_MISSING: import.meta.env.VITE_I18N_HIGHLIGHT_MISSING === 'true',
});
