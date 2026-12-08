import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isEqual } from 'lodash-es';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import { OnEvent } from 'src/decorators.js';
import {
  AdminConfigDto,
  PublicConfigDto,
  UserConfigDto,
  defaults,
  mapAdminConfig,
  mapPublicConfig,
  mapUserConfig,
} from 'src/dtos/config.dto.js';
import { PhotoSourceDto, PhotoSourceUpdateDto, PhotoSourcesDto } from 'src/dtos/photo-source.dto.js';
import { BootstrapEventPriority, DatabaseLock, StorageFolder, SystemMetadataKey } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import { clearConfigCache } from 'src/utils/config.js';
import { toPlainObject } from 'src/utils/object.js';
import {
  UNSOURCED_PHOTO_FOLDER,
  getPhotoSourceFolder,
  photoFolderKey,
  type PhotoSourceConfig,
  type PhotoSourceSettings,
} from 'src/utils/photo-source.js';

@Injectable()
export class SystemConfigService extends BaseService {
  @OnEvent({ name: 'AppBootstrap', priority: BootstrapEventPriority.SystemConfig })
  async onBootstrap() {
    const config = await this.getConfig({ withCache: false });
    await this.eventRepository.emit('ConfigInit', { newConfig: config });
  }

  @OnEvent({ name: 'AppShutdown' })
  onShutdown() {
    this.machineLearningRepository.teardown();
  }

  async getAdminConfig(): Promise<AdminConfigDto> {
    const config = await this.getConfig({ withCache: false });
    return mapAdminConfig(config);
  }

  getAdminConfigDefaults(): AdminConfigDto {
    return mapAdminConfig(defaults);
  }

  async getPhotoSources(): Promise<PhotoSourcesDto> {
    const { photoSource } = this.configRepository.getEnv();
    if (!photoSource) {
      return { sources: [], canCreate: false, direct: false };
    }

    const [settings, history] = await Promise.all([
      this.systemMetadataRepository.get(SystemMetadataKey.PhotoSources),
      this.assetRepository.getPhotoSourceHistory(StorageCore.getBaseFolder(StorageFolder.Library) + path.sep),
    ]);

    const sourceIds = new Set([
      ...Object.keys(photoSource.folders),
      ...Object.entries(settings ?? {})
        .filter(([, entry]) => entry.registered)
        .map(([id]) => id),
    ]);
    for (const [id, entry] of Object.entries(settings ?? {})) {
      if (entry.removed) {
        sourceIds.delete(id);
      }
    }

    return {
      direct: Boolean(photoSource.direct),
      canCreate: Boolean(photoSource.direct || photoSource.addressTemplate),
      sources: [...sourceIds].map((id) => {
        const entry = settings?.[id];
        const folder = entry?.folder ?? photoSource.folders[id];
        const uploads = history.filter((record) => record.sourceId === id);
        const previousFolders = new Set([...(entry?.previousFolders ?? []), ...uploads.map(({ folder }) => folder)]);
        previousFolders.delete(folder);

        return {
          id,
          name: entry?.name ?? folder,
          folder,
          addresses: this.getPhotoSourceAddresses(photoSource, id, entry),
          lastUploadAt: uploads[0]?.lastUploadAt.toISOString() ?? null,
          previousFolders: [...previousFolders],
          foldersToMove: uploads
            .filter((record) => record.folder !== folder && Number(record.movableCount) > 0)
            .map(({ folder, movableCount }) => ({ folder, count: Number(movableCount) })),
        };
      }),
    };
  }

  private getPhotoSourceAddresses(config: PhotoSourceConfig, id: string, entry?: PhotoSourceSettings): string[] {
    if (config.direct) {
      return [];
    }

    if (entry?.registered && config.addressTemplate) {
      return [config.addressTemplate.replace('{source}', () => id)];
    }

    return config.addresses && Object.hasOwn(config.addresses, id) ? config.addresses[id] : [];
  }

  async createPhotoSource(dto: PhotoSourceUpdateDto): Promise<PhotoSourceDto> {
    // Folder names look the same in either Unicode form, but would be different directories
    dto = { ...dto, folder: dto.folder.normalize('NFC') };
    const { photoSource } = this.configRepository.getEnv();
    if (!photoSource || (!photoSource.direct && !photoSource.addressTemplate)) {
      throw new BadRequestException('The connection address template is not configured');
    }

    return this.databaseRepository.withLock(DatabaseLock.PhotoSources, async () => {
      const settings = (await this.systemMetadataRepository.get(SystemMetadataKey.PhotoSources)) ?? {};
      await this.validatePhotoSourceFolder(photoSource, settings, dto.folder);
      // In direct mode the ID is typed on the device by hand, so keep it short. Proxies expect the long form.
      const id = `src-${randomBytes(photoSource.direct ? 3 : 8).toString('hex')}`;
      if (getPhotoSourceFolder(photoSource, settings, id)) {
        throw new BadRequestException('Source ID already exists. Try again.');
      }

      const entry: PhotoSourceSettings = { ...dto, registered: true, previousFolders: [] };
      await this.systemMetadataRepository.set(SystemMetadataKey.PhotoSources, { ...settings, [id]: entry });

      return {
        id,
        ...dto,
        addresses: this.getPhotoSourceAddresses(photoSource, id, entry),
        lastUploadAt: null,
        previousFolders: [],
        foldersToMove: [],
      };
    });
  }

  async updatePhotoSource(sourceId: string, dto: PhotoSourceUpdateDto): Promise<PhotoSourceUpdateDto> {
    // Folder names look the same in either Unicode form, but would be different directories
    dto = { ...dto, folder: dto.folder.normalize('NFC') };
    const { photoSource } = this.configRepository.getEnv();
    if (!photoSource) {
      throw new NotFoundException('Photo source not found');
    }

    return this.databaseRepository.withLock(DatabaseLock.PhotoSources, async () => {
      const settings = (await this.systemMetadataRepository.get(SystemMetadataKey.PhotoSources)) ?? {};
      const currentFolder = getPhotoSourceFolder(photoSource, settings, sourceId);
      if (!currentFolder) {
        throw new NotFoundException('Photo source not found');
      }
      await this.validatePhotoSourceFolder(photoSource, settings, dto.folder, sourceId);

      const entry = settings[sourceId];
      const previousFolders = new Set(entry?.previousFolders);
      previousFolders.add(currentFolder);
      previousFolders.delete(dto.folder);

      await this.systemMetadataRepository.set(SystemMetadataKey.PhotoSources, {
        ...settings,
        [sourceId]: { ...entry, ...dto, previousFolders: [...previousFolders] },
      });

      return dto;
    });
  }

  // Files that are already stored keep their folder. Later uploads with this ID are treated as unknown.
  async deletePhotoSource(sourceId: string): Promise<void> {
    const { photoSource } = this.configRepository.getEnv();
    if (!photoSource) {
      throw new NotFoundException('Photo source not found');
    }

    await this.databaseRepository.withLock(DatabaseLock.PhotoSources, async () => {
      const settings = { ...(await this.systemMetadataRepository.get(SystemMetadataKey.PhotoSources)) };
      const folder = getPhotoSourceFolder(photoSource, settings, sourceId);
      if (!folder) {
        throw new NotFoundException('Photo source not found');
      }

      if (Object.hasOwn(photoSource.folders, sourceId)) {
        // Sources from the environment would reappear unless the removal is remembered
        settings[sourceId] = { name: folder, folder, previousFolders: [], removed: true };
      } else {
        delete settings[sourceId];
      }
      await this.systemMetadataRepository.set(SystemMetadataKey.PhotoSources, settings);
    });
  }

  private async validatePhotoSourceFolder(
    config: PhotoSourceConfig,
    settings: Record<string, PhotoSourceSettings>,
    folder: string,
    sourceId?: string,
  ) {
    const history = await this.assetRepository.getPhotoSourceHistory();
    const reserved = [
      UNSOURCED_PHOTO_FOLDER,
      ...Object.entries(config.folders)
        .filter(([id]) => id !== sourceId && !Object.hasOwn(settings, id))
        .map(([, initial]) => initial),
      ...Object.entries(settings)
        .filter(([id, entry]) => id !== sourceId && !entry.removed)
        .flatMap(([, entry]) => [entry.folder, ...entry.previousFolders]),
      // Folders of deleted sources are free to be assigned again
      ...history
        .filter(
          (record) =>
            record.sourceId !== sourceId && record.sourceId && getPhotoSourceFolder(config, settings, record.sourceId),
        )
        .map((record) => record.folder),
    ];
    if (reserved.some((name) => photoFolderKey(name) === photoFolderKey(folder))) {
      throw new BadRequestException('Folder is reserved or belongs to another photo source');
    }
  }

  async getUserConfig(): Promise<UserConfigDto> {
    const config = await this.getConfig({ withCache: false });
    return mapUserConfig(config);
  }

  getUserConfigDefaults(): UserConfigDto {
    return mapUserConfig(defaults);
  }

  async getPublicConfig(): Promise<PublicConfigDto> {
    const config = await this.getConfig({ withCache: false });
    return mapPublicConfig(config);
  }

  getPublicConfigDefaults(): PublicConfigDto {
    return mapPublicConfig(defaults);
  }

  @OnEvent({ name: 'ConfigInit', priority: -100 })
  onConfigInit({ newConfig: { logging, machineLearning } }: ArgOf<'ConfigInit'>) {
    const { logLevel: envLevel } = this.configRepository.getEnv();
    const configLevel = logging.enabled && logging.level;
    const level = envLevel ?? configLevel;
    this.logger.setLogLevel(level);
    this.logger.log(`LogLevel=${level} ${envLevel ? '(set via IMMICH_LOG_LEVEL)' : '(set via system config)'}`);

    this.machineLearningRepository.setup(machineLearning);
  }

  @OnEvent({ name: 'ConfigUpdate', server: true })
  onConfigUpdate({ newConfig }: ArgOf<'ConfigUpdate'>) {
    this.onConfigInit({ newConfig });
    clearConfigCache();
  }

  @OnEvent({ name: 'ConfigValidate' })
  onConfigValidate({ newConfig, oldConfig }: ArgOf<'ConfigValidate'>) {
    const { logLevel } = this.configRepository.getEnv();
    if (logLevel && !isEqual(toPlainObject(newConfig.logging), oldConfig.logging)) {
      throw new Error('Logging cannot be changed while the environment variable IMMICH_LOG_LEVEL is set.');
    }
  }

  async updateAdminConfig(dto: AdminConfigDto): Promise<AdminConfigDto> {
    const { configFile } = this.configRepository.getEnv();
    if (configFile) {
      throw new BadRequestException('Cannot update configuration while IMMICH_CONFIG_FILE is in use');
    }

    const oldConfig = await this.getConfig({ withCache: false });

    try {
      await this.eventRepository.emit('ConfigValidate', { newConfig: toPlainObject(dto), oldConfig });
    } catch (error) {
      this.logger.warn(`Unable to save system config due to a validation error: ${error}`);
      throw new BadRequestException(error instanceof Error ? error.message : error);
    }

    const newConfig = await this.updateConfig(dto);

    await this.eventRepository.emit('ConfigUpdate', { newConfig, oldConfig });

    return mapAdminConfig(newConfig);
  }

  async getCustomCss(): Promise<string> {
    const { theme } = await this.getConfig({ withCache: false });
    return theme.customCss;
  }
}
