import { describe, expect, it } from 'vitest';
import { describeFileTypes, findFileProblem, formatBytes } from './reply-files';

const limits = { maxCount: 2, maxBytes: 1000, mimeTypes: ['application/pdf', 'image/png'] };
const file = (name: string, type: string, size: number): File => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('findFileProblem', () => {
  it('should accept files within the channel limits', () => {
    expect(findFileProblem([file('a.pdf', 'application/pdf', 10)], limits)).toBeNull();
  });
  it('should name a file of a type the channel does not take', () => {
    expect(findFileProblem([file('a.heic', 'image/heic', 10)], limits)).toEqual({
      kind: 'rejected',
      file: 'a.heic',
    });
  });
  it('should name a file over the size limit', () => {
    expect(findFileProblem([file('b.pdf', 'application/pdf', 5000)], limits)).toEqual({
      kind: 'rejected',
      file: 'b.pdf',
    });
  });
  it('should refuse more files than the channel takes', () => {
    const f = file('a.pdf', 'application/pdf', 1);
    expect(findFileProblem([f, f, f], limits)).toEqual({ kind: 'too-many' });
  });
  it('should refuse any file when the channel takes none', () => {
    expect(findFileProblem([file('a.pdf', 'application/pdf', 1)], null)).toEqual({
      kind: 'rejected',
      file: 'a.pdf',
    });
  });
});

describe('describeFileTypes / formatBytes', () => {
  it('should show short type names and readable sizes', () => {
    expect(describeFileTypes(['application/pdf', 'image/jpeg'])).toBe('PDF, JPEG');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(2048)).toBe('2 KB');
  });
});
