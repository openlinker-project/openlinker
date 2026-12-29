import { describe, expect, it } from 'vitest';

import {
  isAppShellMounted,
  isBenchShellMounted,
  registerAppShell,
  registerBenchShell,
} from './shell-handover';

describe('shell handover from the pack bench (#4340)', () => {
  it('should report the bench as mounted only between register and its cleanup', () => {
    expect(isBenchShellMounted()).toBe(false);

    const unregister = registerBenchShell();
    expect(isBenchShellMounted()).toBe(true);

    unregister();
    expect(isBenchShellMounted()).toBe(false);
  });

  it('should stay mounted while a second registration is still live, as under StrictMode', () => {
    const first = registerBenchShell();
    const second = registerBenchShell();

    first();
    expect(isBenchShellMounted()).toBe(true);

    second();
    expect(isBenchShellMounted()).toBe(false);
  });
});

describe('shell handover from the app to the pack bench (#4340)', () => {
  it('should report the app shell as mounted only between register and its cleanup', () => {
    expect(isAppShellMounted()).toBe(false);

    const unregister = registerAppShell();
    expect(isAppShellMounted()).toBe(true);
    expect(isBenchShellMounted()).toBe(false);

    unregister();
    expect(isAppShellMounted()).toBe(false);
  });
});
