import { beforeEach, describe, expect, it } from 'vitest';

import {
  getBenchSoundMode,
  SUCCESS_SOUND_KINDS,
  setBenchSoundMode,
} from './bench-scan-sound';
import { DEFAULT_BENCH_SETTINGS, readBenchSettings, writeBenchSettings } from './bench-settings';

describe('bench settings (#4359)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('should read the defaults when nothing is stored', () => {
    expect(readBenchSettings()).toEqual(DEFAULT_BENCH_SETTINGS);
  });

  it('should round-trip the print mode and the auto-print switches', () => {
    writeBenchSettings({ printMode: 'kiosk', autoPrint: { label: true, document: false, slip: true } });

    expect(readBenchSettings()).toEqual({
      printMode: 'kiosk',
      autoPrint: { label: true, document: false, slip: true },
    });
  });

  it('should read garbage as the defaults rather than throwing', () => {
    window.localStorage.setItem('ol.bench.settings.v2', '{nope');

    expect(readBenchSettings()).toEqual(DEFAULT_BENCH_SETTINGS);
  });

  it('should migrate the old mute flag to the off sound mode', () => {
    window.localStorage.setItem('ol.bench.audioMuted', 'true');

    expect(getBenchSoundMode()).toBe('off');
  });

  it('should default to errors-only and persist a chosen mode', () => {
    expect(getBenchSoundMode()).toBe('errors');
    setBenchSoundMode('all');

    expect(getBenchSoundMode()).toBe('all');
  });

  it('should treat the counted-scan and closed-box sounds as non-refusals', () => {
    expect(SUCCESS_SOUND_KINDS).toEqual(expect.arrayContaining(['ok', 'closed', 'confirm']));
  });
});
