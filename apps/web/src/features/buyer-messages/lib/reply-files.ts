/**
 * Reply files (#3609): check picked files against the limits the channel
 * declares, before anything is sent, so a file the channel would refuse is
 * named while it can still be removed.
 *
 * @module apps/web/src/features/buyer-messages/lib
 */
export type FileProblem = { kind: 'too-many' } | { kind: 'rejected'; file: string };

export interface FileLimits {
  maxCount: number;
  maxBytes: number;
  mimeTypes: string[];
}

export function findFileProblem(files: File[], limits: FileLimits | null): FileProblem | null {
  if (files.length === 0) return null;
  if (!limits) return { kind: 'rejected', file: files[0].name };
  if (files.length > limits.maxCount) return { kind: 'too-many' };
  const bad = files.find((f) => f.size > limits.maxBytes || !limits.mimeTypes.includes(f.type));
  return bad ? { kind: 'rejected', file: bad.name } : null;
}

/** `application/pdf` -> `PDF`, `image/jpeg` -> `JPEG`: what the operator recognises on a file name. */
export function describeFileTypes(mimeTypes: string[]): string {
  return Array.from(new Set(mimeTypes.map((m) => (m.split('/')[1] ?? m).toUpperCase()))).join(', ');
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
