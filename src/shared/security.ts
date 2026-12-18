import path from 'node:path';

export const ALLOWED_CSV_EXTENSIONS = new Set(['.csv']);

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeDatasetName(rawName: string): string {
  const base = path.basename(rawName || 'dataset.csv').replace(/[^a-zA-Z0-9._-]/g, '_');
  const trimmed = base.slice(0, 96);
  return trimmed.length > 0 ? trimmed : 'dataset.csv';
}

export function isAllowedCsvFilename(filename: string): boolean {
  const ext = path.extname(filename || '').toLowerCase();
  return ALLOWED_CSV_EXTENSIONS.has(ext);
}

/**
 * Resolves a filename strictly inside baseDir, throwing on any path traversal attempt.
 */
export function resolveSafeUploadPath(baseDir: string, filename: string): string {
  const resolvedBase = path.resolve(baseDir);
  if (!filename || filename.includes('\0') || filename.includes('/') || filename.includes('\\')) {
    throw new Error('Invalid upload filename.');
  }
  const resolvedTarget = path.resolve(resolvedBase, filename);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return resolvedTarget;
}

/**
 * Rejects CSV cells that look like binary payloads or null-byte injections.
 */
export function looksLikeTextCsv(content: string): boolean {
  if (!content || content.trim().length === 0) return false;
  if (content.includes('\0')) return false;
  const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
  return firstLine.includes(',') || firstLine.includes(';') || firstLine.includes('\t');
}

export function parseCorsAllowlist(raw?: string): string[] {
  if (!raw || raw.trim().length === 0) {
    return ['http://localhost:3000', 'http://localhost:5173'];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0 && entry !== '*');
}
