import { afterEach, describe, expect, it, vi } from 'vitest';

import { printBlob } from './print-blob';

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll('iframe').forEach((frame) => {
    frame.remove();
  });
});

describe('printBlob', () => {
  it('should report false when the browser cannot make an object URL', () => {
    vi.stubGlobal('URL', { createObjectURL: undefined });
    expect(printBlob(new Blob(['x']))).toBe(false);
    vi.unstubAllGlobals();
  });

  it('should attach a hidden frame pointing at the blob and report true', () => {
    const create = vi.fn(() => 'blob:print-1');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    expect(printBlob(new Blob(['x']))).toBe(true);
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('aria-hidden')).toBe('true');
    expect(frame?.getAttribute('src')).toBe('blob:print-1');
    vi.unstubAllGlobals();
  });
});
