import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import handlebar from 'handlebars';
import { DateTime } from 'luxon';
import path from 'node:path';
import sanitize from 'sanitize-filename';
import { StorageCore } from 'src/cores/storage.core.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { ConfigTemplateStorageOptionDto } from 'src/dtos/config.dto.js';
import {
  PhotoFolderMoveDto,
  PhotoFolderMovePreviewDto,
  PhotoFolderMoveQueryDto,
  PhotoFolderQueryDto,
  PhotoFoldersDto,
  PhotoSourceMoveDto,
  PhotoSourceMovePreviewDto,
  PhotoSourceMoveResultDto,
} from 'src/dtos/photo-source.dto.js';
import {
  AssetFileType,
  AssetMetadataKey,
  AssetPathType,
  AssetType,
  DatabaseLock,
  JobName,
  JobStatus,
  QueueName,
  StorageFolder,
  SystemMetadataKey,
} from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf, StorageAsset } from 'src/types.js';
import { getAssetFile } from 'src/utils/asset.util.js';
import { getFilenameExtension, getLivePhotoMotionFilename } from 'src/utils/file.js';
import { UNSOURCED_PHOTO_FOLDER, getPhotoSourceFolder, isPhotoSourcePath } from 'src/utils/photo-source.js';

const PHOTO_SOURCE_MOVE_BATCH_SIZE = 12;
// Rendered in place of a folder name to find which path segment the template uses for the photo source
const PHOTO_SOURCE_PROBE = 'immich-photo-source-probe';

type PhotoSourceTag = { sourceId?: string | null; folder: string };

const storageTokens = {
  secondOptions: ['s', 'ss', 'SSS'],
  minuteOptions: ['m', 'mm'],
  dayOptions: ['d', 'dd'],
  weekOptions: ['W', 'WW'],
  hourOptions: ['h', 'hh', 'H', 'HH'],
  yearOptions: ['y', 'yy'],
  monthOptions: ['M', 'MM', 'MMM', 'MMMM'],
};

const storagePresets = [
  '{{y}}/{{y}}-{{MM}}-{{dd}}/{{filename}}',
  '{{y}}/{{MM}}-{{dd}}/{{filename}}',
  '{{y}}/{{MMMM}}-{{dd}}/{{filename}}',
  '{{y}}/{{MM}}/{{filename}}',
  '{{y}}/{{#if album}}{{album}}{{else}}Other/{{MM}}{{/if}}/{{filename}}',
  '{{#if album}}{{album-startDate-y}}/{{album}}{{else}}{{y}}/Other/{{MM}}{{/if}}/{{filename}}',
  '{{y}}/{{MMM}}/{{filename}}',
  '{{y}}/{{MMMM}}/{{filename}}',
  '{{y}}/{{MM}}/{{dd}}/{{filename}}',
  '{{y}}/{{MMMM}}/{{dd}}/{{filename}}',
  '{{y}}/{{y}}-{{MM}}/{{y}}-{{MM}}-{{dd}}/{{filename}}',
  '{{y}}-{{MM}}-{{dd}}/{{filename}}',
  '{{y}}-{{MMM}}-{{dd}}/{{filename}}',
  '{{y}}-{{MMMM}}-{{dd}}/{{filename}}',
  '{{y}}/{{y}}-{{MM}}/{{filename}}',
  '{{y}}/{{y}}-{{WW}}/{{filename}}',
  '{{y}}/{{y}}-{{MM}}-{{dd}}/{{assetId}}',
  '{{y}}/{{y}}-{{MM}}/{{assetId}}',
  '{{y}}/{{y}}-{{WW}}/{{assetId}}',
  '{{album}}/{{filename}}',
  '{{make}}/{{model}}/{{lensModel}}/{{filename}}',
];

export interface MoveAssetMetadata {
  storageLabel: string | null;
  filename: string;
}

interface RenderMetadata {
  asset: StorageAsset;
  filename: string;
  extension: string;
  albumName: string | null;
  albumStartDate: Date | null;
  albumEndDate: Date | null;
  make: string | null;
  model: string | null;
  lensModel: string | null;
  storageSource: string;
}

@Injectable()
export class StorageTemplateService extends BaseService {
  private _template: {
    compiled: HandlebarsTemplateDelegate<any>;
    raw: string;
    needsAlbum: boolean;
    needsAlbumMetadata: boolean;
    needsStorageSource: boolean;
  } | null = null;

  private get template() {
    if (!this._template) {
      throw new Error('Template not initialized');
    }
    return this._template;
  }

  @OnEvent({ name: 'ConfigInit' })
  onConfigInit({ newConfig }: ArgOf<'ConfigInit'>) {
    const template = newConfig.storageTemplate.template;
    if (this._template && template === this.template.raw) {
      return;
    }

    this.logger.debug(`Compiling new storage template: ${template}`);
    this._template = this.compile(template);
  }

  @OnEvent({ name: 'ConfigUpdate', server: true })
  onConfigUpdate({ newConfig }: ArgOf<'ConfigUpdate'>) {
    this.onConfigInit({ newConfig });
  }

  @OnEvent({ name: 'ConfigValidate' })
  onConfigValidate({ newConfig }: ArgOf<'ConfigValidate'>) {
    try {
      const { compiled } = this.compile(newConfig.storageTemplate.template);
      this.render(compiled, {
        asset: {
          fileCreatedAt: new Date(),
          originalPath: '/upload/test/IMG_123.jpg',
          type: AssetType.Image,
          id: 'd587e44b-f8c0-4832-9ba3-43268bbf5d4e',
        } as StorageAsset,
        filename: 'IMG_123',
        extension: 'jpg',
        albumName: 'album',
        albumStartDate: new Date(),
        albumEndDate: new Date(),
        make: 'FUJIFILM',
        model: 'X-T50',
        lensModel: 'XF27mm F2.8 R WR',
        storageSource: 'Camera backup',
      });
    } catch (error) {
      this.logger.warn(`Storage template validation failed: ${JSON.stringify(error)}`);
      throw new Error('Invalid storage template', { cause: error });
    }
  }

  getStorageTemplateOptions(): ConfigTemplateStorageOptionDto {
    return { ...storageTokens, presetOptions: storagePresets };
  }

  private async getPhotoSourceMoveTarget(sourceId: string) {
    const { photoSource } = this.configRepository.getEnv();
    const settings = (await this.systemMetadataRepository.get(SystemMetadataKey.PhotoSources)) ?? {};
    const destination = photoSource && getPhotoSourceFolder(photoSource, settings, sourceId);
    if (!destination) {
      throw new NotFoundException('Photo source not found');
    }

    return { destination, libraryPrefix: await this.getPhotoSourceLibraryPrefix() };
  }

  private async getPhotoSourceLibraryPrefix() {
    const { storageTemplate } = await this.getConfig({ withCache: false });
    if (!storageTemplate.enabled || !storageTemplate.template.includes('storageSource')) {
      throw new BadRequestException('The storage template is not using the photo source');
    }

    return StorageCore.getBaseFolder(StorageFolder.Library) + path.sep;
  }

  // Folder names repeat between accounts, so listing and moving never cross from one owner to another
  private async getPhotoFolderOwnerId(auth: AuthDto, email?: string) {
    if (!email) {
      return auth.user.id;
    }

    const user = await this.userRepository.getByEmail(email);
    if (!user) {
      throw new BadRequestException(`There is no user with the email "${email}"`);
    }

    return user.id;
  }

  async getPhotoFolders(auth: AuthDto, { user }: PhotoFolderQueryDto): Promise<PhotoFoldersDto> {
    const ownerId = await this.getPhotoFolderOwnerId(auth, user);
    const libraryPrefix = StorageCore.getBaseFolder(StorageFolder.Library) + path.sep;
    return { folders: await this.assetRepository.getPhotoFolders(ownerId, libraryPrefix) };
  }

  private async getPhotoFolderMoveTarget({ from, to }: { from: string; to: string }) {
    const target = { from: from.normalize('NFC'), to: to.normalize('NFC') };
    if (!this.configRepository.getEnv().photoSource) {
      throw new BadRequestException('Photo source routing is not configured');
    }

    if (target.from === target.to || target.to.startsWith(`${target.from}/`)) {
      throw new BadRequestException('The destination must differ from the folder and lie outside of it');
    }

    return { ...target, libraryPrefix: await this.getPhotoSourceLibraryPrefix() };
  }

  async getPhotoFolderMovePreview(auth: AuthDto, query: PhotoFolderMoveQueryDto): Promise<PhotoFolderMovePreviewDto> {
    const { from, to, libraryPrefix } = await this.getPhotoFolderMoveTarget(query);
    const ownerId = await this.getPhotoFolderOwnerId(auth, query.user);
    const before = new Date();
    const folders = await this.assetRepository.getPhotoFolderMovePreview(ownerId, from, libraryPrefix, before);
    const targets = folders.map(({ folder, count }) => ({ folder, target: to + folder.slice(from.length), count }));
    const invalid = targets.find(({ target }) => !isPhotoSourcePath(target));
    if (invalid) {
      throw new BadRequestException(`"${invalid.target}" is too deep or too long to be a photo folder`);
    }

    return { from, to, before: before.toISOString(), folders: targets };
  }

  // A person moving their own folder may only touch what the session can see: files of the locked folder need the PIN
  private async requireUnlockedForFolder(auth: AuthDto, from: string) {
    if (auth.session?.hasElevatedPermission) {
      return;
    }

    const libraryPrefix = await this.getPhotoSourceLibraryPrefix();
    if (await this.assetRepository.hasLockedPhotoFolderAssets(auth.user.id, from.normalize('NFC'), libraryPrefix)) {
      throw new BadRequestException('This folder holds files of the locked folder: enter the PIN to move it');
    }
  }

  async getOwnPhotoFolderMovePreview(
    auth: AuthDto,
    query: { from: string; to: string },
  ): Promise<PhotoFolderMovePreviewDto> {
    await this.requireUnlockedForFolder(auth, query.from);
    return this.getPhotoFolderMovePreview(auth, query);
  }

  async moveOwnPhotoFolderBatch(
    auth: AuthDto,
    dto: { from: string; to: string; before: string; afterId?: string },
  ): Promise<PhotoSourceMoveResultDto> {
    await this.requireUnlockedForFolder(auth, dto.from);
    return this.movePhotoFolderBatch(auth, dto);
  }

  async movePhotoFolderBatch(auth: AuthDto, dto: PhotoFolderMoveDto): Promise<PhotoSourceMoveResultDto> {
    return this.databaseRepository.withLock(DatabaseLock.PhotoSources, async () => {
      const { from, to, libraryPrefix } = await this.getPhotoFolderMoveTarget(dto);
      const before = new Date(dto.before);
      if (before.getTime() > Date.now()) {
        throw new BadRequestException('The move preview is no longer valid. Preview the move again.');
      }

      const ownerId = await this.getPhotoFolderOwnerId(auth, dto.user);
      const candidates = await this.assetRepository.getPhotoFolderMoveBatch(
        ownerId,
        from,
        libraryPrefix,
        before,
        dto.afterId,
        PHOTO_SOURCE_MOVE_BATCH_SIZE + 1,
      );
      const batch = candidates.slice(0, PHOTO_SOURCE_MOVE_BATCH_SIZE);
      let moved = 0;
      let failed = 0;
      for (const { id } of batch) {
        try {
          const inside = (folder: string) => folder === from || folder.startsWith(`${from}/`);
          if (
            await this.relocatePhotoSourceAsset(id, ({ folder }) => {
              if (!inside(folder)) {
                return;
              }

              const target = to + folder.slice(from.length);
              if (!isPhotoSourcePath(target)) {
                throw new BadRequestException(`"${target}" is too deep or too long to be a photo folder`);
              }

              return target;
            })
          ) {
            moved++;
          }
        } catch (error) {
          this.logger.warn(`Could not relocate photo folder asset ${id}: ${error}`);
          failed++;
        }
      }

      return { moved, failed, nextId: candidates.length > batch.length ? batch.at(-1)!.id : null };
    });
  }

  async getPhotoSourceMovePreview(sourceId: string): Promise<PhotoSourceMovePreviewDto> {
    const { destination, libraryPrefix } = await this.getPhotoSourceMoveTarget(sourceId);
    const before = new Date();
    const folders = await this.assetRepository.getPhotoSourceMovePreview(sourceId, destination, libraryPrefix, before);
    return { destination, before: before.toISOString(), folders };
  }

  async movePhotoSourceBatch(sourceId: string, dto: PhotoSourceMoveDto): Promise<PhotoSourceMoveResultDto> {
    return this.databaseRepository.withLock(DatabaseLock.PhotoSources, async () => {
      const { destination, libraryPrefix } = await this.getPhotoSourceMoveTarget(sourceId);
      const before = new Date(dto.before);
      if (destination !== dto.destination || before.getTime() > Date.now()) {
        throw new BadRequestException('The move preview is no longer valid. Preview the move again.');
      }

      const candidates = await this.assetRepository.getPhotoSourceMoveBatch(
        sourceId,
        destination,
        libraryPrefix,
        before,
        dto.afterId,
        PHOTO_SOURCE_MOVE_BATCH_SIZE + 1,
      );
      const batch = candidates.slice(0, PHOTO_SOURCE_MOVE_BATCH_SIZE);
      let moved = 0;
      let failed = 0;
      for (const { id } of batch) {
        try {
          if (
            await this.relocatePhotoSourceAsset(id, (tag) =>
              tag.sourceId === sourceId && tag.folder !== destination ? destination : undefined,
            )
          ) {
            moved++;
          }
        } catch (error) {
          this.logger.warn(`Could not relocate photo source asset ${id}: ${error}`);
          failed++;
        }
      }

      return { moved, failed, nextId: candidates.length > batch.length ? batch.at(-1)!.id : null };
    });
  }

  // The resolver names the folder an asset must move to, given its current tag, or nothing to leave it in place
  private async relocatePhotoSourceAsset(id: string, resolveFolder: (tag: PhotoSourceTag) => string | undefined) {
    return this.databaseRepository.withLock(DatabaseLock.StorageTemplateMigration, async () => {
      const asset = await this.assetJobRepository.getForStorageTemplateJob(id);
      const source = await this.assetRepository.getMetadataByKey(id, AssetMetadataKey.PhotoSource);
      const folder =
        source && typeof source.value.folder === 'string' ? resolveFolder(source.value as PhotoSourceTag) : undefined;
      if (!asset || !source || asset.isExternal || !folder) {
        return false;
      }

      const user = await this.userRepository.get(asset.ownerId, {});
      const storageLabel = user?.storageLabel ?? null;
      const filename = asset.originalFileName || asset.id;
      const motion = asset.livePhotoVideoId
        ? await this.assetJobRepository.getForStorageTemplateJob(asset.livePhotoVideoId, { includeHidden: true })
        : undefined;
      if (asset.livePhotoVideoId && (!motion || motion.isExternal)) {
        throw new Error('The Live Photo companion is missing or is an external asset');
      }

      if (!asset.fileSizeInByte) {
        throw new Error('No recorded file size');
      }

      // The tag of the still decides where both parts belong, so it is written only after both originals have
      // moved, but before their sidecars: a failing sidecar must not leave a moved original with the old tag.
      // The companion goes first: if it fails, the still stays put and the move can be retried.
      const companion = motion && !StorageCore.isAndroidMotionPath(motion.originalPath) ? motion : undefined;
      if (companion) {
        const motionFilename = getLivePhotoMotionFilename(filename, companion.originalPath);
        await this.relocateStorageFiles(companion, { storageLabel, filename: motionFilename }, asset, folder);
      }

      await this.relocateStorageFiles(asset, { storageLabel, filename }, asset, folder, async () => {
        if (companion) {
          const motionSource = await this.assetRepository.getMetadataByKey(companion.id, AssetMetadataKey.PhotoSource);
          if (motionSource) {
            await this.assetRepository.upsertMetadata(companion.id, [
              { key: AssetMetadataKey.PhotoSource, value: { ...motionSource.value, folder } },
            ]);
          }
        }

        await this.assetRepository.upsertMetadata(id, [
          { key: AssetMetadataKey.PhotoSource, value: { ...source.value, folder } },
        ]);
      });
      return true;
    });
  }

  private async relocateStorageFiles(
    asset: StorageAsset,
    metadata: MoveAssetMetadata,
    still: StorageAsset,
    folder: string,
    onOriginalMoved?: () => Promise<void>,
  ) {
    if (!asset.fileSizeInByte) {
      throw new Error('No recorded file size');
    }

    const destination = await this.renderTemplatePath(asset, metadata, still, folder);
    const probe = await this.renderTemplatePath(asset, metadata, still, PHOTO_SOURCE_PROBE);
    const ownerRoot = StorageCore.getLibraryFolder({ id: asset.ownerId, storageLabel: metadata.storageLabel });
    const segments = (target: string) => path.relative(ownerRoot, target).split(path.sep);
    const index = probe ? segments(probe).slice(0, -1).indexOf(PHOTO_SOURCE_PROBE) : -1;
    if (
      !destination ||
      index === -1 ||
      segments(destination)
        .slice(index, index + folder.split('/').length)
        .join('/') !== folder
    ) {
      throw new Error('The storage template did not select the requested folder');
    }

    await this.moveStorageFiles(asset, destination, asset.fileSizeInByte, true, onOriginalMoved);
  }

  @OnEvent({ name: 'AssetMetadataExtracted' })
  async onAssetMetadataExtracted({ source, assetId }: ArgOf<'AssetMetadataExtracted'>) {
    await this.jobRepository.queue({ name: JobName.StorageTemplateMigrationSingle, data: { source, id: assetId } });
  }

  @OnJob({ name: JobName.StorageTemplateMigrationSingle, queue: QueueName.StorageTemplateMigration })
  async handleMigrationSingle({ id }: JobOf<JobName.StorageTemplateMigrationSingle>): Promise<JobStatus> {
    const config = await this.getConfig({ withCache: true });
    const isStorageTemplateEnabled = config.storageTemplate.enabled;
    if (!isStorageTemplateEnabled) {
      return JobStatus.Skipped;
    }

    const asset = await this.assetJobRepository.getForStorageTemplateJob(id);
    if (!asset) {
      return JobStatus.Failed;
    }

    const user = await this.userRepository.get(asset.ownerId, {});
    const storageLabel = user?.storageLabel || null;
    const filename = asset.originalFileName || asset.id;
    await this.moveAsset(asset, { storageLabel, filename });

    // move motion part of live photo
    if (asset.livePhotoVideoId) {
      const livePhotoVideo = await this.assetJobRepository.getForStorageTemplateJob(asset.livePhotoVideoId, {
        includeHidden: true,
      });
      if (!livePhotoVideo) {
        return JobStatus.Failed;
      }
      const motionFilename = getLivePhotoMotionFilename(filename, livePhotoVideo.originalPath);
      await this.moveAsset(livePhotoVideo, { storageLabel, filename: motionFilename }, asset);
    }
    return JobStatus.Success;
  }

  @OnJob({ name: JobName.StorageTemplateMigration, queue: QueueName.StorageTemplateMigration })
  async handleMigration(): Promise<JobStatus> {
    this.logger.log('Starting storage template migration');
    const { storageTemplate } = await this.getConfig({ withCache: true });
    const { enabled } = storageTemplate;
    if (!enabled) {
      this.logger.log('Storage template migration disabled, skipping');
      return JobStatus.Skipped;
    }

    await this.moveRepository.cleanMoveHistory();

    const assets = this.assetJobRepository.streamForStorageTemplateJob();
    const users = await this.userRepository.getList();

    for await (const asset of assets) {
      const user = users.find((user) => user.id === asset.ownerId);
      const storageLabel = user?.storageLabel || null;
      const filename = asset.originalFileName || asset.id;
      await this.moveAsset(asset, { storageLabel, filename });

      if (!asset.livePhotoVideoId) {
        continue;
      }

      // move motion part of live photo
      const livePhotoVideo = await this.assetJobRepository.getForStorageTemplateJob(asset.livePhotoVideoId, {
        includeHidden: true,
      });
      if (!livePhotoVideo) {
        continue;
      }

      const motionFilename = getLivePhotoMotionFilename(filename, livePhotoVideo.originalPath);
      await this.moveAsset(livePhotoVideo, { storageLabel, filename: motionFilename }, asset);
    }

    this.logger.debug('Cleaning up empty directories...');
    const libraryFolder = StorageCore.getBaseFolder(StorageFolder.Library);
    await this.storageRepository.removeEmptyDirs(libraryFolder);

    this.logger.log('Finished storage template migration');

    return JobStatus.Success;
  }

  @OnEvent({ name: 'AssetDelete' })
  async handleMoveHistoryCleanup({ assetId }: ArgOf<'AssetDelete'>) {
    this.logger.debug(`Cleaning up move history for asset ${assetId}`);
    await this.moveRepository.cleanMoveHistorySingle(assetId);
  }

  async moveAsset(candidate: StorageAsset, metadata: MoveAssetMetadata, stillCandidate?: StorageAsset) {
    if (candidate.isExternal || StorageCore.isAndroidMotionPath(candidate.originalPath)) {
      // External assets are not affected by storage template
      // TODO: shouldn't this only apply to external assets?
      return;
    }

    return this.databaseRepository.withLock(DatabaseLock.StorageTemplateMigration, async () => {
      // The row may be stale by now: re-read it, as the files could have been moved while waiting for the lock
      const current = await this.assetJobRepository.getForStorageTemplateJob(candidate.id, { includeHidden: true });
      const asset = current ?? candidate;
      // A Live Photo companion is described by its still, which may be just as stale
      const still =
        stillCandidate &&
        ((await this.assetJobRepository.getForStorageTemplateJob(stillCandidate.id, { includeHidden: true })) ??
          stillCandidate);
      const assetForMetadata = still ?? asset;
      // The name and date the path is rendered from must be as current as the path itself
      const name = assetForMetadata.originalFileName || assetForMetadata.id;
      const filename = still ? getLivePhotoMotionFilename(name, asset.originalPath) : name;
      const { id, originalPath, fileSizeInByte } = asset;
      const oldPath = originalPath;
      let storageSource = UNSOURCED_PHOTO_FOLDER;
      if (this.template.needsStorageSource) {
        const source = await this.assetRepository.getMetadataByKey(assetForMetadata.id, AssetMetadataKey.PhotoSource);
        const folder = source?.value.folder;
        if (isPhotoSourcePath(folder)) {
          storageSource = folder;
        } else if (
          this.configRepository.getEnv().photoSource &&
          path.resolve(oldPath).startsWith(path.resolve(StorageCore.getBaseFolder(StorageFolder.Library)) + path.sep)
        ) {
          // Don't relocate already organized originals from before source routing was enabled.
          return;
        }
      }

      const newPath = await this.getTemplatePath(asset, { ...metadata, filename }, assetForMetadata, storageSource);

      if (!fileSizeInByte) {
        this.logger.error(`Asset ${id} missing exif info, skipping storage template migration`);
        return;
      }

      try {
        await this.moveStorageFiles(asset, newPath, fileSizeInByte);
      } catch (error: any) {
        this.logger.error(`Problem applying storage template`, error?.stack, { id, oldPath, newPath });
      }
    });
  }

  private async moveStorageFiles(
    asset: StorageAsset,
    newPath: string,
    sizeInBytes: number,
    verify = false,
    onOriginalMoved?: () => Promise<void>,
  ) {
    const { id, originalPath, checksum } = asset;
    const sidecarPath = getAssetFile(asset.files, AssetFileType.Sidecar, { isEdited: false })?.path;
    const newSidecar = `${newPath}.xmp`;
    if (
      verify &&
      sidecarPath &&
      sidecarPath !== newSidecar &&
      (await this.storageRepository.checkFileExists(newSidecar))
    ) {
      const pending = await this.moveRepository.getByEntity(id, AssetFileType.Sidecar);
      if (pending?.newPath !== newSidecar) {
        throw new Error('The destination sidecar already exists');
      }
    }

    await this.storageCore.moveFile({
      entityId: id,
      pathType: AssetPathType.Original,
      oldPath: originalPath,
      newPath,
      assetInfo: { sizeInBytes, checksum },
    });

    if (
      verify &&
      (!(await this.storageRepository.checkFileExists(newPath)) ||
        (originalPath !== newPath && (await this.moveRepository.getByEntity(id, AssetPathType.Original))))
    ) {
      throw new Error('The original could not be moved');
    }
    await onOriginalMoved?.();
    if (!sidecarPath) {
      return;
    }

    await this.storageCore.moveFile({
      entityId: id,
      pathType: AssetFileType.Sidecar,
      oldPath: sidecarPath,
      newPath: newSidecar,
    });
    if (
      verify &&
      (!(await this.storageRepository.checkFileExists(newSidecar)) ||
        (sidecarPath !== newSidecar && (await this.moveRepository.getByEntity(id, AssetFileType.Sidecar))))
    ) {
      throw new Error('The sidecar could not be moved');
    }
  }

  private async getTemplatePath(
    asset: StorageAsset,
    metadata: MoveAssetMetadata,
    assetForMetadata: StorageAsset,
    storageSource: string,
  ): Promise<string> {
    try {
      const destination = await this.renderTemplatePath(asset, metadata, assetForMetadata, storageSource);
      return destination ?? asset.originalPath;
    } catch (error: any) {
      this.logger.error(`Unable to get template path for ${metadata.filename}: ${error}`);
      return asset.originalPath;
    }
  }

  // Returns undefined if the template points outside of the library folder, throws if it cannot be rendered
  private async renderTemplatePath(
    asset: StorageAsset,
    metadata: MoveAssetMetadata,
    assetForMetadata: StorageAsset,
    storageSource: string,
  ): Promise<string | undefined> {
    const { storageLabel, filename } = metadata;
    const filenameWithoutExtension = path.basename(filename, getFilenameExtension(filename));

    const source = asset.originalPath;
    let extension = getFilenameExtension(source).split('.').pop() as string;
    const sanitized = sanitize(path.basename(filenameWithoutExtension, `.${extension}`));
    extension = extension?.toLowerCase();
    const rootPath = StorageCore.getLibraryFolder({ id: asset.ownerId, storageLabel });

    switch (extension) {
      case 'jpeg':
      case 'jpe': {
        extension = 'jpg';
        break;
      }
      case 'tif': {
        extension = 'tiff';
        break;
      }
      case '3gpp': {
        extension = '3gp';
        break;
      }
      case 'mpeg':
      case 'mpe': {
        extension = 'mpg';
        break;
      }
      case 'm2ts':
      case 'm2t': {
        extension = 'mts';
        break;
      }
    }

    let albumName = null;
    let albumStartDate = null;
    let albumEndDate = null;
    if (this.template.needsAlbum) {
      // For motion videos, use the still photo's album information since motion videos
      // don't have album metadata attached directly
      const albums = await this.albumRepository.getByAssetId(assetForMetadata.ownerId, assetForMetadata.id);
      const album = albums?.[0];
      if (album) {
        albumName = album.albumName || null;

        if (this.template.needsAlbumMetadata) {
          const [metadata] = await this.albumRepository.getMetadataForIds([album.id]);
          albumStartDate = metadata?.startDate || null;
          albumEndDate = metadata?.endDate || null;
        }
      }
    }

    // For motion videos that are part of live photos, use the still photo's date
    // to ensure both parts end up in the same folder
    const storagePath = this.render(this.template.compiled, {
      asset: assetForMetadata,
      filename: sanitized,
      extension,
      albumName,
      albumStartDate,
      albumEndDate,
      make: assetForMetadata.make,
      model: assetForMetadata.model,
      lensModel: assetForMetadata.lensModel,
      storageSource,
    });
    const fullPath = path.normalize(path.join(rootPath, storagePath));
    let destination = `${fullPath}.${extension}`;

    const relativePath = path.relative(rootPath, fullPath);
    if (
      !relativePath ||
      relativePath === '..' ||
      relativePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativePath)
    ) {
      this.logger.warn(`Skipped attempt to access an invalid path: ${fullPath}. Path should be inside ${rootPath}`);
      return;
    }

    if (source === destination) {
      return source;
    }

    /**
    In case of migrating duplicate filename to a new path, we need to check if it is already migrated
    Due to the mechanism of appending +1, +2, +3, etc to the filename

    Example:
    Source = upload/abc/def/FullSizeRender+7.heic
    Expected Destination = upload/abc/def/FullSizeRender.heic

    The file is already at the correct location, but since there are other FullSizeRender.heic files in the
    destination, it was renamed to FullSizeRender+7.heic.

    The lines below will be used to check if the differences between the source and destination is only the
    +7 suffix, and if so, it will be considered as already migrated.
    */
    if (source.startsWith(fullPath) && source.endsWith(`.${extension}`)) {
      const diff = source.replace(fullPath, '').replace(`.${extension}`, '');
      const hasDuplicationAnnotation = /^\+\d+$/.test(diff);
      if (hasDuplicationAnnotation) {
        return source;
      }
    }

    let duplicateCount = 0;

    while (true) {
      const isExists = await this.storageRepository.checkFileExists(destination);
      if (!isExists) {
        break;
      }

      duplicateCount++;
      destination = `${fullPath}+${duplicateCount}.${extension}`;
    }

    return destination;
  }

  private compile(template: string) {
    return {
      raw: template,
      compiled: handlebar.compile(template, { knownHelpers: undefined, strict: true }),
      needsAlbum: template.includes('album'),
      needsAlbumMetadata: template.includes('album-startDate') || template.includes('album-endDate'),
      needsStorageSource: template.includes('storageSource'),
    };
  }

  private render(template: HandlebarsTemplateDelegate<any>, options: RenderMetadata) {
    const { filename, extension, asset, albumName, albumStartDate, albumEndDate, make, model, lensModel } = options;
    const substitutions: Record<string, string | handlebar.SafeString> = {
      filename,
      ext: extension,
      filetype: asset.type === AssetType.Image ? 'IMG' : 'VID',
      filetypefull: asset.type === AssetType.Image ? 'IMAGE' : 'VIDEO',
      assetId: asset.id,
      assetIdShort: asset.id.slice(-12),
      //just throw into the root if it doesn't belong to an album
      album: (albumName && sanitize(albumName.replaceAll(/\.+/g, ''))) || '',
      make: sanitize(make ?? ''),
      model: sanitize(model ?? ''),
      lensModel: sanitize(lensModel ?? ''),
      // A validated folder name, which must not be HTML escaped with either {{ }} or {{{ }}}
      storageSource: new handlebar.SafeString(options.storageSource),
    };

    const dt = DateTime.fromJSDate(asset.fileCreatedAt);

    for (const token of Object.values(storageTokens).flat()) {
      substitutions[token] = dt.toFormat(token);
      if (!albumName) {
        continue;
      }

      // Album date tokens are rendered in the server time zone to match storage template datetime behavior.
      substitutions['album-startDate-' + token] = albumStartDate
        ? DateTime.fromJSDate(albumStartDate).toFormat(token)
        : '';
      substitutions['album-endDate-' + token] = albumEndDate ? DateTime.fromJSDate(albumEndDate).toFormat(token) : '';
    }

    return template(substitutions).replaceAll(/\/{2,}/gm, '/');
  }
}
