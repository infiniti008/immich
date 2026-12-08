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
  proxyToken?: string;
}

export function isPhotoSourceFolder(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && sanitize(value) === value;
}

export function photoFolderKey(name: string) {
  return name.normalize('NFC').toLowerCase();
}

export function getTrustedPhotoSourceId(config: PhotoSourceConfig, headers: PhotoSourceHeaders = {}) {
  const { sourceId, proxyToken } = headers;
  if (!sourceId || !PHOTO_SOURCE_ID.test(sourceId)) {
    return;
  }

  if (config.direct) {
    return sourceId;
  }

  if (
    proxyToken &&
    config.proxyToken &&
    Buffer.byteLength(proxyToken) === Buffer.byteLength(config.proxyToken) &&
    timingSafeEqual(Buffer.from(proxyToken), Buffer.from(config.proxyToken))
  ) {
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
