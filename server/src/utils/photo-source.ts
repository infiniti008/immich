import { timingSafeEqual } from 'node:crypto';
import sanitize from 'sanitize-filename';

export const UNSOURCED_PHOTO_FOLDER = 'Без источника';
export const PHOTO_SOURCE_ID = /^[a-z\d][a-z\d-]{0,62}$/;

export interface PhotoSourceConfig {
  folders: Record<string, string>;
  addresses?: Record<string, string[]>;
  addressTemplate?: string;
  proxyToken?: string;
  direct?: boolean;
}

export interface PhotoSourceSettings {
  name: string;
  folder: string;
  previousFolders: string[];
  registered?: true;
  removed?: true;
}

export interface PhotoSourceHeaders {
  sourceId?: string;
  path?: string;
  proxyToken?: string;
}

export function isPhotoSourceFolder(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && sanitize(value) === value;
}

const MAX_PHOTO_PATH_DEPTH = 16;
// Leaves room within the filesystem path limit for the library root and the filename
const MAX_PHOTO_PATH_BYTES = 1024;

// A folder path relative to the user's library: "/" separated, every segment a valid folder name
export function isPhotoSourcePath(value: unknown): value is string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_PHOTO_PATH_BYTES) {
    return false;
  }

  const segments = value.split('/');
  return segments.length <= MAX_PHOTO_PATH_DEPTH && segments.every((segment) => isPhotoSourceFolder(segment));
}

// The header is percent-encoded UTF-8, as HTTP headers cannot carry names outside Latin-1
export function parsePhotoPathHeader(value: string) {
  // Raw UTF-8 arrives decoded as Latin-1 and would become a garbled folder name
  if (/[^ -~]/.test(value)) {
    return;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return;
  }

  const path = decoded.normalize('NFC');
  return isPhotoSourcePath(path) ? path : undefined;
}

export function photoFolderKey(name: string) {
  return name.normalize('NFC').toLowerCase();
}

export function isTrustedPhotoSourceRequest(config: PhotoSourceConfig, { proxyToken }: PhotoSourceHeaders = {}) {
  return !!(
    config.direct ||
    (proxyToken &&
      config.proxyToken &&
      Buffer.byteLength(proxyToken) === Buffer.byteLength(config.proxyToken) &&
      timingSafeEqual(Buffer.from(proxyToken), Buffer.from(config.proxyToken)))
  );
}

export function getTrustedPhotoSourceId(config: PhotoSourceConfig, headers: PhotoSourceHeaders = {}) {
  const { sourceId } = headers;
  if (sourceId && PHOTO_SOURCE_ID.test(sourceId) && isTrustedPhotoSourceRequest(config, headers)) {
    return sourceId;
  }
}

export function getPhotoSourceFolder(
  config: PhotoSourceConfig,
  settings: Record<string, PhotoSourceSettings>,
  sourceId: string,
) {
  const entry = Object.hasOwn(settings, sourceId) ? settings[sourceId] : undefined;
  if (!entry?.removed && (entry?.registered || Object.hasOwn(config.folders, sourceId))) {
    return entry?.folder ?? config.folders[sourceId];
  }
}
