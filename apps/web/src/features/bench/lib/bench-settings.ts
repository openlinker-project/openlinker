/**
 * This bench's own settings (#4359, ADR-071)
 *
 * How paper comes out and what prints by itself, stored in THIS browser only: a
 * bench is a device, and the settings are not something a server should hold or an
 * account should carry to another terminal. The sound mode lives beside the sounds
 * (`bench-scan-sound.ts`). Storage is optional - a refusing or absent storage reads
 * the defaults and writes nothing, never an error.
 *
 * @module apps/web/src/features/bench/lib
 */
import { useCallback, useEffect, useState } from 'react';

export type BenchPrintMode = 'dialog' | 'kiosk';

export interface BenchSettings {
  /** `dialog`: the browser's print dialog. `kiosk`: Chrome with `--kiosk-printing`, no dialog. */
  readonly printMode: BenchPrintMode;
  /** What prints by itself once the box closes. */
  readonly autoPrint: {
    readonly label: boolean;
    readonly document: boolean;
    readonly slip: boolean;
  };
}

export const DEFAULT_BENCH_SETTINGS: BenchSettings = {
  printMode: 'dialog',
  autoPrint: { label: false, document: false, slip: false },
};

const STORAGE_KEY = 'ol.bench.settings.v2';
const CHANGE_EVENT = 'ol-bench-settings-changed';

export function readBenchSettings(): BenchSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_BENCH_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<BenchSettings> | null;
    const auto = (parsed?.autoPrint ?? {}) as Partial<BenchSettings['autoPrint']>;
    return {
      printMode: parsed?.printMode === 'kiosk' ? 'kiosk' : 'dialog',
      autoPrint: {
        label: auto.label === true,
        document: auto.document === true,
        slip: auto.slip === true,
      },
    };
  } catch {
    return DEFAULT_BENCH_SETTINGS;
  }
}

export function writeBenchSettings(settings: BenchSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Kept for this page view only; the next reload reads the defaults.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The settings and a setter; every mounted reader updates together. */
export function useBenchSettings(): readonly [BenchSettings, (next: BenchSettings) => void] {
  const [settings, setSettings] = useState<BenchSettings>(readBenchSettings);
  useEffect(() => {
    const sync = (): void => {
      setSettings(readBenchSettings());
    };
    window.addEventListener(CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
    };
  }, []);
  const update = useCallback((next: BenchSettings) => {
    writeBenchSettings(next);
  }, []);
  return [settings, update] as const;
}
