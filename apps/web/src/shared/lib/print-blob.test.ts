import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { printBlob } from './print-blob';

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  // Assigned one method at a time: replacing the whole `URL` global breaks the DOM
  // implementation's own URL parsing when the frame is attached.
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  document.querySelectorAll('iframe').forEach((frame) => {
    frame.remove();
  });
});

describe('printBlob', () => {
  it('should report false when the browser cannot make an object URL', () => {
    URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
    expect(printBlob(new Blob(['x']))).toBe(false);
  });

  it('should attach a hidden frame pointing at the blob and report true', () => {
    URL.createObjectURL = vi.fn(() => 'blob:print-1');
    URL.revokeObjectURL = vi.fn();
    expect(printBlob(new Blob(['x']))).toBe(true);
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('aria-hidden')).toBe('true');
    expect(frame?.getAttribute('src')).toBe('blob:print-1');
  });
});
