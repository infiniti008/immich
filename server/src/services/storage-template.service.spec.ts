import { Stats } from 'node:fs';
import { SystemConfig, defaults } from 'src/dtos/config.dto.js';
import { AssetFileType, AssetMetadataKey, AssetPathType, AssetType, JobStatus, SystemMetadataKey } from 'src/enum.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { AlbumFactory } from 'test/factories/album.factory.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { userStub } from 'test/fixtures/user.stub.js';
import { getForAlbum, getForStorageTemplate } from 'test/mappers.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { ServiceMocks, makeStream, newTestService } from 'test/utils.js';

const motionAsset = AssetFactory.from({ type: AssetType.Video }).exif().build();
const stillAsset = AssetFactory.from({ livePhotoVideoId: motionAsset.id }).exif().build();

describe(StorageTemplateService.name, () => {
  let sut: StorageTemplateService;
  let mocks: ServiceMocks;

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  beforeEach(() => {
    ({ sut, mocks } = newTestService(StorageTemplateService));

    mocks.systemMetadata.get.mockResolvedValue({ storageTemplate: { enabled: true } });
    // the re-read inside moveAsset falls back to the passed asset
    mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(void 0);

    sut.onConfigInit({ newConfig: defaults });
  });

  describe('onConfigValidate', () => {
    it('should allow valid templates', () => {
      expect(() =>
        sut.onConfigValidate({
          newConfig: {
            storageTemplate: {
              template:
                '{{y}}{{M}}{{W}}{{d}}{{h}}{{m}}{{s}}{{filename}}{{ext}}{{filetype}}{{filetypefull}}{{assetId}}{{#if album}}{{album}}{{else}}other{{/if}}',
            },
          } as SystemConfig,
          oldConfig: {} as SystemConfig,
        }),
      ).not.toThrow();
    });

    it('should fail for an invalid template', () => {
      expect(() =>
        sut.onConfigValidate({
          newConfig: {
            storageTemplate: {
              template: '{{foo}}',
            },
          } as SystemConfig,
          oldConfig: {} as SystemConfig,
        }),
      ).toThrow(/Invalid storage template.*/);
    });
  });

  describe('movePhotoSourceBatch', () => {
    const user = UserFactory.create();
    const motion = AssetFactory.from({ type: AssetType.Video }).owner(user).build();
    const still = AssetFactory.from({
      livePhotoVideoId: motion.id,
      originalPath: `/data/library/${user.id}/Old/photo.jpg`,
    })
      .owner(user)
      .exif()
      .build();
    const dto = { destination: 'Trip', before: new Date(0).toISOString() };

    const setup = (template: string) => {
      const config = structuredClone(defaults);
      config.storageTemplate.template = template;
      sut.onConfigInit({ newConfig: config });
      mocks.config.getEnv.mockReturnValue(
        mockEnvData({ photoSource: { folders: { phone: 'Trip' }, proxyToken: 'token' } }),
      );
      mocks.systemMetadata.get.mockImplementation((key) =>
        Promise.resolve(
          key === SystemMetadataKey.SystemConfig ? { storageTemplate: { enabled: true, template } } : null,
        ),
      );
      mocks.user.get.mockResolvedValue(user);
      mocks.asset.getPhotoSourceMoveBatch.mockResolvedValue([{ id: still.id }]);
      mocks.asset.getMetadataByKey.mockResolvedValue({
        key: AssetMetadataKey.PhotoSource,
        value: { sourceId: 'phone', folder: 'Old' },
        updatedAt: new Date(),
      });
    };

    it('should leave the still in place when the Live Photo companion cannot be moved', async () => {
      setup('{{storageSource}}/{{filename}}');
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === still.id ? still : motion)),
      );

      await expect(sut.movePhotoSourceBatch('phone', dto)).resolves.toMatchObject({ moved: 0, failed: 1 });
      expect(mocks.move.create).not.toHaveBeenCalled();
      expect(mocks.asset.upsertMetadata).not.toHaveBeenCalled();
    });

    it('should tag a moved original even when its sidecar cannot be moved', async () => {
      setup('{{storageSource}}/{{filename}}');
      const asset = {
        ...getForStorageTemplate({ ...still, livePhotoVideoId: null }),
        files: [{ id: 'sidecar', type: AssetFileType.Sidecar, path: `${still.originalPath}.xmp`, isEdited: false }],
      };
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(asset as never);
      // the original arrives, the sidecar does not
      const arrived = new Set<string>();
      mocks.storage.rename.mockImplementation((_, to) => {
        if (!to.endsWith('.xmp')) {
          arrived.add(to);
        }
        return Promise.resolve();
      });
      mocks.storage.checkFileExists.mockImplementation((path) => Promise.resolve(arrived.has(path)));
      mocks.move.create.mockImplementation((move) => Promise.resolve({ id: 'move', ...move } as never));

      await expect(sut.movePhotoSourceBatch('phone', dto)).resolves.toMatchObject({ failed: 1 });
      expect(mocks.asset.upsertMetadata).toHaveBeenCalledWith(still.id, [
        { key: AssetMetadataKey.PhotoSource, value: { sourceId: 'phone', folder: 'Trip' } },
      ]);
    });

    it('should reject a folder name that only matches an unrelated path segment', async () => {
      setup('Trip/{{filename}}-{{storageSource}}');
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(
        getForStorageTemplate({ ...still, livePhotoVideoId: null }),
      );

      await expect(sut.movePhotoSourceBatch('phone', dto)).resolves.toMatchObject({ moved: 0, failed: 1 });
      expect(mocks.asset.upsertMetadata).not.toHaveBeenCalled();
    });
  });

  describe('movePhotoFolderBatch', () => {
    const user = UserFactory.create();
    const still = AssetFactory.from({ originalPath: `/data/library/${user.id}/Илья/2019/photo.jpg` })
      .owner(user)
      .exif()
      .build();
    const auth = AuthFactory.create(user);
    const dto = { from: 'Илья', to: 'Слава - Старые Фото/Илья', before: new Date(0).toISOString() };

    const setup = (folder: string) => {
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{storageSource}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });
      mocks.config.getEnv.mockReturnValue(mockEnvData({ photoSource: { folders: {}, direct: true } }));
      mocks.systemMetadata.get.mockImplementation((key) =>
        Promise.resolve(
          key === SystemMetadataKey.SystemConfig
            ? { storageTemplate: { enabled: true, template: '{{storageSource}}/{{filename}}' } }
            : null,
        ),
      );
      mocks.user.get.mockResolvedValue(user);
      mocks.asset.getPhotoFolderMoveBatch.mockResolvedValue([{ id: still.id }]);
      mocks.asset.getMetadataByKey.mockResolvedValue({
        key: AssetMetadataKey.PhotoSource,
        value: { sourceId: null, folder },
        updatedAt: new Date(),
      });
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(still));
      const arrived = new Set<string>();
      mocks.storage.rename.mockImplementation((_, to) => {
        arrived.add(to);
        return Promise.resolve();
      });
      mocks.storage.checkFileExists.mockImplementation((path) => Promise.resolve(arrived.has(path)));
      mocks.move.create.mockImplementation((move) => Promise.resolve({ id: 'move', ...move } as never));
    };

    it('should move a nested file to the same subfolder under the new folder', async () => {
      setup('Илья/2019');

      await expect(sut.movePhotoFolderBatch(auth, dto)).resolves.toMatchObject({ moved: 1, failed: 0, nextId: null });
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        still.originalPath,
        `/data/library/${user.id}/Слава - Старые Фото/Илья/2019/${still.originalFileName}`,
      );
      expect(mocks.asset.upsertMetadata).toHaveBeenCalledWith(still.id, [
        { key: AssetMetadataKey.PhotoSource, value: { sourceId: null, folder: 'Слава - Старые Фото/Илья/2019' } },
      ]);
    });

    it('should leave a file alone when only its folder name starts like the moved one', async () => {
      setup('Илья 2');

      await expect(sut.movePhotoFolderBatch(auth, dto)).resolves.toMatchObject({ moved: 0, failed: 0 });
      expect(mocks.storage.rename).not.toHaveBeenCalled();
      expect(mocks.asset.upsertMetadata).not.toHaveBeenCalled();
    });

    it('should reject a destination inside the folder being moved', async () => {
      setup('Илья');

      await expect(sut.movePhotoFolderBatch(auth, { ...dto, to: 'Илья/Копия' })).rejects.toThrow('outside of it');
      await expect(sut.movePhotoFolderBatch(auth, { ...dto, to: 'Илья' })).rejects.toThrow('outside of it');
      expect(mocks.asset.getPhotoFolderMoveBatch).not.toHaveBeenCalled();
    });

    it('should reject a move when the storage template does not use the photo folder', async () => {
      setup('Илья');
      mocks.systemMetadata.get.mockResolvedValue({
        storageTemplate: { enabled: true, template: '{{y}}/{{filename}}' },
      });

      await expect(sut.movePhotoFolderBatch(auth, dto)).rejects.toThrow('not using the photo source');
    });

    it('should reject a move whose target folder would be too deep', async () => {
      setup('Илья');
      const deep = Array.from({ length: 16 }, (_, i) => `d${i}`).join('/');
      mocks.asset.getPhotoFolderMovePreview.mockResolvedValue([{ folder: 'Илья/x', count: 1 }]);

      await expect(sut.getPhotoFolderMovePreview(auth, { ...dto, to: deep })).rejects.toThrow('too deep');

      setup('Илья/x');
      await expect(sut.movePhotoFolderBatch(auth, { ...dto, to: deep })).resolves.toMatchObject({
        moved: 0,
        failed: 1,
      });
      expect(mocks.storage.rename).not.toHaveBeenCalled();
    });

    it('should return a cursor when more files remain', async () => {
      setup('Илья/2019');
      const next = AssetFactory.create();
      mocks.asset.getPhotoFolderMoveBatch.mockResolvedValue([
        { id: still.id },
        ...Array.from({ length: 12 }, () => ({ id: next.id })),
      ]);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(undefined);

      const result = await sut.movePhotoFolderBatch(auth, dto);

      expect(result.nextId).toBe(next.id);
      expect(mocks.asset.getPhotoFolderMoveBatch).toHaveBeenCalledWith(
        user.id,
        'Илья',
        expect.any(String),
        expect.any(Date),
        undefined,
        13,
      );
    });

    it('should move a Live Photo companion and give it the folder of the still', async () => {
      setup('Илья/2019');
      const motion = AssetFactory.from({
        type: AssetType.Video,
        originalPath: `/data/library/${user.id}/Илья/clip.mov`,
      })
        .owner(user)
        .exif()
        .build();
      const live = { ...still, livePhotoVideoId: motion.id };
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === live.id ? live : motion)),
      );
      mocks.asset.getMetadataByKey.mockImplementation((id) =>
        Promise.resolve({
          key: AssetMetadataKey.PhotoSource,
          value: { sourceId: null, folder: id === live.id ? 'Илья/2019' : 'Илья' },
          updatedAt: new Date(),
        }),
      );

      await expect(sut.movePhotoFolderBatch(auth, dto)).resolves.toMatchObject({ moved: 1, failed: 0 });
      expect(mocks.asset.upsertMetadata).toHaveBeenCalledWith(motion.id, [
        { key: AssetMetadataKey.PhotoSource, value: { sourceId: null, folder: 'Слава - Старые Фото/Илья/2019' } },
      ]);
    });

    it('should list folders even when the storage template does not use them', async () => {
      mocks.asset.getPhotoFolders.mockResolvedValue([{ folder: 'Илья', count: 3 }]);

      await expect(sut.getPhotoFolders(auth, {})).resolves.toEqual({ folders: [{ folder: 'Илья', count: 3 }] });
    });

    it('should show where every folder inside would go', async () => {
      setup('Илья');
      mocks.asset.getPhotoFolderMovePreview.mockResolvedValue([
        { folder: 'Илья', count: 3 },
        { folder: 'Илья/2019', count: 5 },
      ]);

      await expect(sut.getPhotoFolderMovePreview(auth, dto)).resolves.toMatchObject({
        folders: [
          { folder: 'Илья', target: 'Слава - Старые Фото/Илья', count: 3 },
          { folder: 'Илья/2019', target: 'Слава - Старые Фото/Илья/2019', count: 5 },
        ],
      });
    });

    it('should stay inside the account of the caller unless another one is named', async () => {
      const other = UserFactory.create();
      mocks.asset.getPhotoFolders.mockResolvedValue([]);
      mocks.user.getByEmail.mockResolvedValue(other);

      await sut.getPhotoFolders(auth, {});
      await sut.getPhotoFolders(auth, { user: other.email });

      expect(mocks.asset.getPhotoFolders).toHaveBeenNthCalledWith(1, user.id, expect.any(String));
      expect(mocks.asset.getPhotoFolders).toHaveBeenNthCalledWith(2, other.id, expect.any(String));
    });

    it('should not move anything for an unknown account', async () => {
      setup('Илья');

      await expect(sut.movePhotoFolderBatch(auth, { ...dto, user: 'nobody@immich.test' })).rejects.toThrow('no user');
      expect(mocks.asset.getPhotoFolderMoveBatch).not.toHaveBeenCalled();
    });
  });

  const setupOwnFolderMove = () => {
    const config = structuredClone(defaults);
    config.storageTemplate.template = '{{storageSource}}/{{filename}}';
    sut.onConfigInit({ newConfig: config });
    mocks.config.getEnv.mockReturnValue(mockEnvData({ photoSource: { folders: {}, direct: true } }));
    mocks.systemMetadata.get.mockImplementation((key) =>
      Promise.resolve(
        key === SystemMetadataKey.SystemConfig
          ? { storageTemplate: { enabled: true, template: '{{storageSource}}/{{filename}}' } }
          : null,
      ),
    );
    mocks.asset.getPhotoFolderMoveBatch.mockResolvedValue([]);
    mocks.asset.getPhotoFolderMovePreview.mockResolvedValue([]);
  };

  describe('moveOwnPhotoFolderBatch', () => {
    const user = UserFactory.create();
    const dto = { from: 'Илья', to: 'Слава - Старые Фото/Илья', before: new Date(0).toISOString() };

    it('should refuse a folder with locked files when the PIN was not entered', async () => {
      setupOwnFolderMove();
      mocks.asset.hasLockedPhotoFolderAssets.mockResolvedValue(true);
      const auth = AuthFactory.from(user).session().build();

      await expect(sut.moveOwnPhotoFolderBatch(auth, dto)).rejects.toThrow('enter the PIN');
      await expect(sut.getOwnPhotoFolderMovePreview(auth, dto)).rejects.toThrow('enter the PIN');
      expect(mocks.asset.getPhotoFolderMoveBatch).not.toHaveBeenCalled();
      expect(mocks.asset.hasLockedPhotoFolderAssets).toHaveBeenCalledWith(user.id, 'Илья', expect.any(String));
    });

    it('should move a folder without locked files when the PIN was not entered', async () => {
      setupOwnFolderMove();
      mocks.asset.hasLockedPhotoFolderAssets.mockResolvedValue(false);
      const auth = AuthFactory.from(user).session().build();

      await expect(sut.moveOwnPhotoFolderBatch(auth, dto)).resolves.toMatchObject({ moved: 0, failed: 0 });
    });

    it('should move a folder with locked files once the PIN was entered', async () => {
      setupOwnFolderMove();
      const auth = AuthFactory.from(user).session({ hasElevatedPermission: true }).build();

      await expect(sut.moveOwnPhotoFolderBatch(auth, dto)).resolves.toMatchObject({ moved: 0, failed: 0 });
      expect(mocks.asset.hasLockedPhotoFolderAssets).not.toHaveBeenCalled();
    });
  });

  describe('getStorageTemplateOptions', () => {
    it('should send back the datetime variables', () => {
      expect(sut.getStorageTemplateOptions()).toEqual({
        dayOptions: ['d', 'dd'],
        hourOptions: ['h', 'hh', 'H', 'HH'],
        minuteOptions: ['m', 'mm'],
        monthOptions: ['M', 'MM', 'MMM', 'MMMM'],
        presetOptions: [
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
        ],
        secondOptions: ['s', 'ss', 'SSS'],
        weekOptions: ['W', 'WW'],
        yearOptions: ['y', 'yy'],
      });
    });
  });

  describe('handleMigrationSingle', () => {
    it('should skip when storage template is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({ storageTemplate: { enabled: false } });

      await expect(sut.handleMigrationSingle({ id: testAsset.id })).resolves.toBe(JobStatus.Skipped);

      expect(mocks.asset.getByIds).not.toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).not.toHaveBeenCalled();
      expect(mocks.storage.rename).not.toHaveBeenCalled();
      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.asset.update).not.toHaveBeenCalled();
      expect(mocks.move.create).not.toHaveBeenCalled();
      expect(mocks.move.update).not.toHaveBeenCalled();
      expect(mocks.storage.stat).not.toHaveBeenCalled();
    });

    it('should migrate single moving picture', async () => {
      const motionAsset = AssetFactory.from({
        type: AssetType.Video,

        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();
      const stillAsset = AssetFactory.from({
        livePhotoVideoId: motionAsset.id,

        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();

      mocks.user.get.mockResolvedValue(userStub.user1);
      const newMotionPicturePath = `/data/library/${motionAsset.ownerId}/2022/2022-06-19/${stillAsset.originalFileName.slice(0, -4)}.mp4`;
      const newStillPicturePath = `/data/library/${stillAsset.ownerId}/2022/2022-06-19/${stillAsset.originalFileName}`;

      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === stillAsset.id ? stillAsset : motionAsset)),
      );

      mocks.move.create.mockResolvedValueOnce({
        id: '123',
        entityId: stillAsset.id,
        pathType: AssetPathType.Original,
        oldPath: stillAsset.originalPath,
        newPath: newStillPicturePath,
      });

      mocks.move.create.mockResolvedValueOnce({
        id: '124',
        entityId: motionAsset.id,
        pathType: AssetPathType.Original,
        oldPath: motionAsset.originalPath,
        newPath: newMotionPicturePath,
      });

      await expect(sut.handleMigrationSingle({ id: stillAsset.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: stillAsset.id, originalPath: newStillPicturePath });
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: motionAsset.id, originalPath: newMotionPicturePath });
    });

    it('should migrate live photo motion video alongside the still image using album in path', async () => {
      const motionAsset = AssetFactory.from({
        type: AssetType.Video,
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();
      const stillAsset = AssetFactory.from({
        livePhotoVideoId: motionAsset.id,
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();

      const album = AlbumFactory.from()
        .asset({}, (builder) => builder.exif())
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}/{{#if album}}{{album}}{{else}}other/{{MM}}{{/if}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(userStub.user1);

      const newMotionPicturePath = `/data/library/${motionAsset.ownerId}/2022/${album.albumName}/${stillAsset.originalFileName.slice(0, -4)}.mp4`;
      const newStillPicturePath = `/data/library/${stillAsset.ownerId}/2022/${album.albumName}/${stillAsset.originalFileName}`;

      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === stillAsset.id ? stillAsset : motionAsset)),
      );
      mocks.album.getByAssetId.mockResolvedValue([getForAlbum(album)]);

      mocks.move.create.mockResolvedValueOnce({
        id: '123',
        entityId: stillAsset.id,
        pathType: AssetPathType.Original,
        oldPath: stillAsset.originalPath,
        newPath: newStillPicturePath,
      });

      mocks.move.create.mockResolvedValueOnce({
        id: '124',
        entityId: motionAsset.id,
        pathType: AssetPathType.Original,
        oldPath: motionAsset.originalPath,
        newPath: newMotionPicturePath,
      });

      await expect(sut.handleMigrationSingle({ id: stillAsset.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(2);
      expect(mocks.album.getByAssetId).toHaveBeenCalledWith(stillAsset.ownerId, stillAsset.id);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: stillAsset.id, originalPath: newStillPicturePath });
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: motionAsset.id, originalPath: newMotionPicturePath });
    });

    it('should use handlebar if condition for album', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const album = AlbumFactory.from()
        .asset({}, (builder) => builder.exif())
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}/{{#if album}}{{album}}{{else}}other/{{MM}}{{/if}}/{{filename}}';

      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));
      mocks.album.getByAssetId.mockResolvedValueOnce([getForAlbum(album)]);

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        newPath: expect.stringContaining(
          `/data/library/${user.id}/${asset.fileCreatedAt.getFullYear()}/${album.albumName}/${asset.originalFileName}`,
        ),
        oldPath: asset.originalPath,
        pathType: AssetPathType.Original,
      });
    });

    it('should sanitize the make, model and lensModel variables', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from()
        .owner(user)
        .exif({ make: '../../sibling', model: 'a/b', lensModel: 'XF27mm F2.8' })
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{make}}/{{model}}/{{lensModel}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        newPath: `/data/library/${user.id}/....sibling/ab/XF27mm F2.8/${asset.originalFileName}`,
        oldPath: asset.originalPath,
        pathType: AssetPathType.Original,
      });
    });

    it('should preserve already organized photos without source metadata', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({ originalPath: '/data/library/admin/Old photos/old.jpg' })
        .owner(user)
        .exif()
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{{storageSource}}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));
      mocks.asset.getMetadataByKey.mockResolvedValue(undefined);
      mocks.config.getEnv.mockReturnValue(mockEnvData({ photoSource: { folders: {}, proxyToken: 'token' } }));

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Success);
      expect(mocks.move.create).not.toHaveBeenCalled();
    });

    it('should use the still photo source for both parts of a Live Photo', async () => {
      const user = UserFactory.create();
      const motion = AssetFactory.from({ type: AssetType.Video }).owner(user).exif().build();
      const still = AssetFactory.from({ livePhotoVideoId: motion.id }).owner(user).exif().build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{{storageSource}}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === still.id ? still : motion)),
      );
      mocks.asset.getMetadataByKey.mockResolvedValue({
        key: AssetMetadataKey.PhotoSource,
        value: { sourceId: 'iphone', folder: 'iPhone & Фото' },
        updatedAt: new Date(),
      });

      await expect(sut.handleMigrationSingle({ id: still.id })).resolves.toBe(JobStatus.Success);
      expect(mocks.asset.getMetadataByKey.mock.calls).toEqual([
        [still.id, AssetMetadataKey.PhotoSource],
        [still.id, AssetMetadataKey.PhotoSource],
      ]);
      expect(mocks.move.create).toHaveBeenCalledTimes(2);
      for (const [move] of mocks.move.create.mock.calls) {
        expect(move.newPath).toContain(`/data/library/${user.id}/iPhone & Фото/`);
      }
    });

    it('should organize untagged assets when photo source routing is not configured', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({ originalPath: '/data/library/admin/Old photos/old.jpg' })
        .owner(user)
        .exif()
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{storageSource}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));

      await sut.handleMigrationSingle({ id: asset.id });
      expect(mocks.move.create).toHaveBeenCalledWith(
        expect.objectContaining({ newPath: `/data/library/${user.id}/Без источника/${asset.originalFileName}` }),
      );
    });

    it('should not HTML escape the photo source folder', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{storageSource}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));
      mocks.asset.getMetadataByKey.mockResolvedValue({
        key: AssetMetadataKey.PhotoSource,
        value: { sourceId: 'tablet', folder: "Tom's & Co" },
        updatedAt: new Date(),
      });

      await sut.handleMigrationSingle({ id: asset.id });
      expect(mocks.move.create).toHaveBeenCalledWith(
        expect.objectContaining({ newPath: `/data/library/${user.id}/Tom's & Co/${asset.originalFileName}` }),
      );
    });

    it('should move from the current path rather than a stale one', async () => {
      const user = UserFactory.create();
      const stale = AssetFactory.from({ originalPath: '/data/upload/stale.jpg' }).owner(user).exif().build();
      const current = { ...getForStorageTemplate(stale), originalPath: '/data/upload/current.jpg' };

      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(current);

      await sut.moveAsset(getForStorageTemplate(stale), { storageLabel: null, filename: 'photo.jpg' });
      expect(mocks.move.create).toHaveBeenCalledWith(expect.objectContaining({ oldPath: current.originalPath }));
    });

    it('should render the path from the current row rather than a stale one', async () => {
      const user = UserFactory.create();
      const stale = AssetFactory.from({ originalPath: '/data/upload/a.jpg', originalFileName: 'before.jpg' })
        .owner(user)
        .exif()
        .build();
      const current = { ...getForStorageTemplate(stale), originalFileName: 'after.jpg' };
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(current);

      await sut.moveAsset(getForStorageTemplate(stale), { storageLabel: null, filename: 'before.jpg' });
      expect(mocks.move.create).toHaveBeenCalledWith(
        expect.objectContaining({ newPath: expect.stringContaining('after') }),
      );
    });

    it('should not move an asset to a sibling of the library folder', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '../{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      expect(mocks.move.create).not.toHaveBeenCalled();
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    it('should use handlebar else condition for album', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}/{{#if album}}{{album}}{{else}}other//{{MM}}{{/if}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      const month = (asset.fileCreatedAt.getMonth() + 1).toString().padStart(2, '0');
      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        newPath: expect.stringContaining(
          `/data/library/${user.id}/${asset.fileCreatedAt.getFullYear()}/other/${month}/${asset.originalFileName}`,
        ),
        oldPath: asset.originalPath,
        pathType: AssetPathType.Original,
      });
    });

    it('should handle album startDate', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const album = AlbumFactory.from()
        .asset({}, (builder) => builder.exif())
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template =
        '{{#if album}}{{album-startDate-y}}/{{album-startDate-MM}} - {{album}}{{else}}{{y}}/{{MM}}/{{/if}}/{{filename}}';

      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));
      mocks.album.getByAssetId.mockResolvedValueOnce([getForAlbum(album)]);
      mocks.album.getMetadataForIds.mockResolvedValueOnce([
        {
          startDate: asset.fileCreatedAt,
          endDate: asset.fileCreatedAt,
          albumId: album.id,
          assetCount: 1,
          lastModifiedAssetTimestamp: null,
        },
      ]);

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      const month = (asset.fileCreatedAt.getMonth() + 1).toString().padStart(2, '0');
      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        newPath: expect.stringContaining(
          `/data/library/${user.id}/${asset.fileCreatedAt.getFullYear()}/${month} - ${album.albumName}/${asset.originalFileName}`,
        ),
        oldPath: asset.originalPath,
        pathType: AssetPathType.Original,
      });
    });

    it('should handle else condition from album startDate', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from().owner(user).exif().build();
      const config = structuredClone(defaults);
      config.storageTemplate.template =
        '{{#if album}}{{album-startDate-y}}/{{album-startDate-MM}} - {{album}}{{else}}{{y}}/{{MM}}/{{/if}}/{{filename}}';

      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValueOnce(getForStorageTemplate(asset));

      expect(await sut.handleMigrationSingle({ id: asset.id })).toBe(JobStatus.Success);

      const month = (asset.fileCreatedAt.getMonth() + 1).toString().padStart(2, '0');
      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        newPath: `/data/library/${user.id}/${asset.fileCreatedAt.getFullYear()}/${month}/${asset.originalFileName}`,
        oldPath: asset.originalPath,
        pathType: AssetPathType.Original,
      });
    });

    it('should render storage datetime tokens in server timezone to preserve chronological filename ordering across time zones', async () => {
      const user = UserFactory.create();
      const assetBerlin = AssetFactory.from({
        fileCreatedAt: new Date('2025-12-02T14:00:00.000Z'),
        originalFileName: 'A.jpg',
      })
        .owner(user)
        .exif({ timeZone: 'Europe/Berlin' })
        .build();
      const assetLondon = AssetFactory.from({
        fileCreatedAt: new Date('2025-12-02T14:55:00.000Z'),
        originalFileName: 'B.jpg',
      })
        .owner(user)
        .exif({ timeZone: 'Europe/London' })
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}{{MM}}{{dd}}_{{HH}}{{mm}}{{ss}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      mocks.user.get.mockResolvedValue(user);
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(getForStorageTemplate(id === assetBerlin.id ? assetBerlin : assetLondon)),
      );

      await expect(sut.handleMigrationSingle({ id: assetBerlin.id })).resolves.toBe(JobStatus.Success);
      await expect(sut.handleMigrationSingle({ id: assetLondon.id })).resolves.toBe(JobStatus.Success);

      const formatStorageDateTime = (date: Date) => {
        const year = date.getFullYear().toString();
        const month = (date.getMonth() + 1).toString().padStart(2, '0');
        const day = date.getDate().toString().padStart(2, '0');
        const hour = date.getHours().toString().padStart(2, '0');
        const minute = date.getMinutes().toString().padStart(2, '0');
        const second = date.getSeconds().toString().padStart(2, '0');
        return `${year}${month}${day}_${hour}${minute}${second}`;
      };

      expect(mocks.move.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          entityId: assetBerlin.id,
          newPath: `/data/library/${user.id}/${formatStorageDateTime(assetBerlin.fileCreatedAt)}/A.jpg`,
        }),
      );
      expect(mocks.move.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          entityId: assetLondon.id,
          newPath: `/data/library/${user.id}/${formatStorageDateTime(assetLondon.fileCreatedAt)}/B.jpg`,
        }),
      );
    });

    it('should migrate previously failed move from original path when it still exists', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif()
        .build();

      mocks.user.get.mockResolvedValue(user);

      const previousFailedNewPath = `/data/library/${user.id}/2023/Feb/${asset.originalFileName}`;
      const newPath = `/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`;

      mocks.storage.checkFileExists.mockImplementation((path) => Promise.resolve(path === asset.originalPath));
      mocks.move.getByEntity.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath: previousFailedNewPath,
      });
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));
      mocks.move.update.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath,
      });

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.assetJob.getForStorageTemplateJob).toHaveBeenCalledWith(asset.id);
      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(3);
      expect(mocks.storage.rename).toHaveBeenCalledWith(asset.originalPath, newPath);
      expect(mocks.move.update).toHaveBeenCalledWith('123', {
        id: '123',
        oldPath: asset.originalPath,
        newPath,
      });
      expect(mocks.asset.update).toHaveBeenCalledWith({
        id: asset.id,
        originalPath: newPath,
      });
    });

    it('should migrate previously failed move from previous new path when old path no longer exists, should validate file size still matches before moving', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif({ fileSizeInByte: 5000 })
        .build();

      mocks.user.get.mockResolvedValue(user);

      const previousFailedNewPath = `/data/library/${asset.ownerId}/2022/June/${asset.originalFileName}`;
      const newPath = `/data/library/${asset.ownerId}/2022/2022-06-19/${asset.originalFileName}`;

      mocks.storage.checkFileExists.mockImplementation((path) => Promise.resolve(path === previousFailedNewPath));
      mocks.storage.stat.mockResolvedValue({ size: 5000 } as Stats);
      mocks.crypto.hashFile.mockResolvedValue(asset.checksum);
      mocks.move.getByEntity.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath: previousFailedNewPath,
      });
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));
      mocks.move.update.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: previousFailedNewPath,
        newPath,
      });

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.assetJob.getForStorageTemplateJob).toHaveBeenCalledWith(asset.id);
      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(3);
      expect(mocks.storage.stat).toHaveBeenCalledWith(previousFailedNewPath);
      expect(mocks.storage.rename).toHaveBeenCalledWith(previousFailedNewPath, newPath);
      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.move.update).toHaveBeenCalledWith('123', { id: '123', oldPath: previousFailedNewPath, newPath });
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: asset.id, originalPath: newPath });
    });

    it('should fail move if copying and hash of asset and the new file do not match', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif()
        .build();

      mocks.user.get.mockResolvedValue(user);
      const newPath = `/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`;

      mocks.storage.rename.mockRejectedValue({ code: 'EXDEV' });
      mocks.storage.stat.mockResolvedValue({ size: 5000 } as Stats);
      mocks.crypto.hashFile.mockResolvedValue(Buffer.from('different-hash', 'utf8'));
      mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(asset));
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath,
      });

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Success);

      expect(mocks.assetJob.getForStorageTemplateJob).toHaveBeenCalledWith(asset.id);
      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(1);
      expect(mocks.storage.stat).toHaveBeenCalledWith(newPath);
      expect(mocks.move.create).toHaveBeenCalledWith({
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath,
      });
      expect(mocks.storage.rename).toHaveBeenCalledWith(asset.originalPath, newPath);
      expect(mocks.storage.copyFile).toHaveBeenCalledWith(asset.originalPath, newPath);
      expect(mocks.storage.unlink).toHaveBeenCalledWith(newPath);
      expect(mocks.storage.unlink).toHaveBeenCalledTimes(1);
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    const testAsset = AssetFactory.from().exif({ fileSizeInByte: 12_345 }).build();

    it.each`
      failedPathChecksum                     | failedPathSize                       | reason
      ${testAsset.checksum}                  | ${500}                               | ${'file size'}
      ${Buffer.from('bad checksum', 'utf8')} | ${testAsset.exifInfo.fileSizeInByte} | ${'checksum'}
    `(
      'should fail to migrate previously failed move from previous new path when old path no longer exists if $reason validation fails',
      async ({ failedPathChecksum, failedPathSize }) => {
        mocks.user.get.mockResolvedValue(userStub.user1);
        const previousFailedNewPath = `/data/library/${userStub.user1.id}/2023/Feb/${testAsset.originalFileName}`;
        const newPath = `/data/library/${userStub.user1.id}/2023/2023-02-23/${testAsset.originalFileName}`;

        mocks.storage.checkFileExists.mockImplementation((path) => Promise.resolve(previousFailedNewPath === path));
        mocks.storage.stat.mockResolvedValue({ size: failedPathSize } as Stats);
        mocks.crypto.hashFile.mockResolvedValue(failedPathChecksum);
        mocks.move.getByEntity.mockResolvedValue({
          id: '123',
          entityId: testAsset.id,
          pathType: AssetPathType.Original,
          oldPath: testAsset.originalPath,
          newPath: previousFailedNewPath,
        });
        mocks.assetJob.getForStorageTemplateJob.mockResolvedValue(getForStorageTemplate(testAsset));
        mocks.move.update.mockResolvedValue({
          id: '123',
          entityId: testAsset.id,
          pathType: AssetPathType.Original,
          oldPath: previousFailedNewPath,
          newPath,
        });

        await expect(sut.handleMigrationSingle({ id: testAsset.id })).resolves.toBe(JobStatus.Success);

        expect(mocks.assetJob.getForStorageTemplateJob).toHaveBeenCalledWith(testAsset.id);
        expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(3);
        expect(mocks.storage.stat).toHaveBeenCalledWith(previousFailedNewPath);
        expect(mocks.storage.rename).not.toHaveBeenCalled();
        expect(mocks.storage.copyFile).not.toHaveBeenCalled();
        expect(mocks.move.update).not.toHaveBeenCalled();
        expect(mocks.asset.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('handle template migration', () => {
    it('should handle no assets', async () => {
      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([]));
      mocks.user.getList.mockResolvedValue([]);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
    });

    it('should handle an asset with a duplicate destination', async () => {
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();

      const oldPath = asset.originalPath;
      const newPath = `/data/library/${asset.ownerId}/2022/2022-06-19/${asset.originalFileName}`;
      const newPath2 = newPath.replace('.jpg', '+1.jpg');

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([userStub.user1]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath,
        newPath,
      });

      mocks.storage.checkFileExists.mockResolvedValueOnce(true);
      mocks.storage.checkFileExists.mockResolvedValueOnce(false);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: asset.id, originalPath: newPath2 });
      expect(mocks.user.getList).toHaveBeenCalled();
    });

    it('should skip when an asset already matches the template', async () => {
      const asset = AssetFactory.from({
        originalPath: '/data/library/user-id/2023/2023-02-23/asset-id.jpg',
      })
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([userStub.user1]);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).not.toHaveBeenCalled();
      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).not.toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    it('should skip when an asset is probably a duplicate', async () => {
      const asset = AssetFactory.from({
        originalPath: '/data/library/user-id/2023/2023-02-23/asset-id+1.jpg',
      })
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([userStub.user1]);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).not.toHaveBeenCalled();
      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).not.toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    it('should move an asset', async () => {
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();

      const oldPath = asset.originalPath;
      const newPath = `/data/library/${asset.ownerId}/2022/2022-06-19/${asset.originalFileName}`;
      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([userStub.user1]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(oldPath, newPath);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: asset.id, originalPath: newPath });
    });

    it('should use the user storage label', async () => {
      const user = UserFactory.create({ storageLabel: 'label-1' });
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath: `/data/library/${user.storageLabel}/2023/2023-02-23/${asset.originalFileName}`,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        asset.originalPath,
        expect.stringContaining(`/data/library/${user.storageLabel}/2022/2022-06-19/${asset.originalFileName}`),
      );
      expect(mocks.asset.update).toHaveBeenCalledWith({
        id: asset.id,
        originalPath: expect.stringContaining(
          `/data/library/${user.storageLabel}/2022/2022-06-19/${asset.originalFileName}`,
        ),
      });
    });

    it('should copy the file if rename fails due to EXDEV (rename across filesystems)', async () => {
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
        originalPath: '/path/to/original.jpg',
      })
        .exif({ fileSizeInByte: 5000 })
        .build();

      const oldPath = asset.originalPath;
      const newPath = `/data/library/${asset.ownerId}/2022/2022-06-19/${asset.originalFileName}`;
      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.storage.rename.mockRejectedValue({ code: 'EXDEV' });
      mocks.user.getList.mockResolvedValue([userStub.user1]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath,
        newPath,
      });
      mocks.storage.stat.mockResolvedValueOnce({
        atime: new Date(),
        mtime: new Date(),
      } as Stats);
      mocks.storage.stat.mockResolvedValueOnce({
        size: 5000,
      } as Stats);
      mocks.storage.stat.mockResolvedValueOnce({
        size: 5000,
        atime: new Date(),
        mtime: new Date(),
      } as Stats);
      mocks.crypto.hashFile.mockResolvedValue(asset.checksum);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(oldPath, newPath);
      expect(mocks.storage.copyFile).toHaveBeenCalledWith(oldPath, newPath);
      expect(mocks.storage.stat).toHaveBeenCalledWith(oldPath);
      expect(mocks.storage.stat).toHaveBeenCalledWith(newPath);
      expect(mocks.storage.utimes).toHaveBeenCalledWith(newPath, expect.any(Date), expect.any(Date));
      expect(mocks.storage.unlink).toHaveBeenCalledWith(oldPath);
      expect(mocks.storage.unlink).toHaveBeenCalledTimes(1);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: asset.id, originalPath: newPath });
    });

    it('should not update the database if the move fails due to incorrect newPath filesize', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.storage.rename.mockRejectedValue({ code: 'EXDEV' });
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath: `/data/library/user-id/2022/2022-06-19/${asset.originalFileName}`,
      });
      mocks.storage.stat.mockResolvedValue({
        size: 100,
      } as Stats);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        asset.originalPath,
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`),
      );
      expect(mocks.storage.copyFile).toHaveBeenCalledWith(
        asset.originalPath,
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`),
      );
      expect(mocks.storage.stat).toHaveBeenCalledWith(
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`),
      );
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    it('should not update the database if the move fails', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.storage.rename.mockRejectedValue(new Error('Read only system'));
      mocks.storage.copyFile.mockRejectedValue(new Error('Read only system'));
      mocks.move.create.mockResolvedValue({
        id: 'move-123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath,
        newPath: '',
      });
      mocks.user.getList.mockResolvedValue([user]);

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        asset.originalPath,
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/${asset.originalFileName}`),
      );
      expect(mocks.asset.update).not.toHaveBeenCalled();
    });

    it('should migrate live photo motion video alongside the still image', async () => {
      const motionAsset = AssetFactory.from({
        type: AssetType.Video,
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();
      const stillAsset = AssetFactory.from({
        livePhotoVideoId: motionAsset.id,
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
      })
        .exif()
        .build();
      const album = AlbumFactory.from()
        .asset({}, (builder) => builder.exif())
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}/{{#if album}}{{album}}{{else}}other/{{MM}}{{/if}}/{{filename}}';
      sut.onConfigInit({ newConfig: config });

      const newMotionPicturePath = `/data/library/${motionAsset.ownerId}/2022/${album.albumName}/${stillAsset.originalFileName.slice(0, -4)}.mp4`;
      const newStillPicturePath = `/data/library/${stillAsset.ownerId}/2022/${album.albumName}/${stillAsset.originalFileName}`;

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(stillAsset)]));
      mocks.user.getList.mockResolvedValue([userStub.user1]);
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(id === motionAsset.id ? getForStorageTemplate(motionAsset) : undefined),
      );
      mocks.album.getByAssetId.mockResolvedValue([getForAlbum(album)]);

      mocks.move.create.mockResolvedValueOnce({
        id: '123',
        entityId: stillAsset.id,
        pathType: AssetPathType.Original,
        oldPath: stillAsset.originalPath,
        newPath: newStillPicturePath,
      });

      mocks.move.create.mockResolvedValueOnce({
        id: '124',
        entityId: motionAsset.id,
        pathType: AssetPathType.Original,
        oldPath: motionAsset.originalPath,
        newPath: newMotionPicturePath,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: stillAsset.id, originalPath: newStillPicturePath });
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: motionAsset.id, originalPath: newMotionPicturePath });
    });

    it('should use still photo album info when migrating live photo motion video', async () => {
      const user = userStub.user1;
      const album = AlbumFactory.from()
        .asset({}, (builder) => builder.exif())
        .build();
      const config = structuredClone(defaults);
      config.storageTemplate.template = '{{y}}/{{#if album}}{{album}}{{else}}other{{/if}}/{{filename}}';

      sut.onConfigInit({ newConfig: config });

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(stillAsset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.assetJob.getForStorageTemplateJob.mockImplementation((id) =>
        Promise.resolve(id === motionAsset.id ? getForStorageTemplate(motionAsset) : undefined),
      );
      mocks.album.getByAssetId.mockResolvedValue([getForAlbum(album)]);

      mocks.move.create.mockResolvedValueOnce({
        id: '123',
        entityId: stillAsset.id,
        pathType: AssetPathType.Original,
        oldPath: stillAsset.originalPath,
        newPath: `/data/library/${user.id}/2022/${album.albumName}/${stillAsset.originalFileName}`,
      });

      mocks.move.create.mockResolvedValueOnce({
        id: '124',
        entityId: motionAsset.id,
        pathType: AssetPathType.Original,
        oldPath: motionAsset.originalPath,
        newPath: `/data/library/${user.id}/2022/${album.albumName}/${motionAsset.originalFileName}`,
      });

      await sut.handleMigration();

      expect(mocks.album.getByAssetId).toHaveBeenCalledWith(stillAsset.ownerId, stillAsset.id);
      expect(mocks.album.getByAssetId).toHaveBeenCalledTimes(2);
      expect(mocks.asset.update).toHaveBeenCalledWith({
        id: stillAsset.id,
        originalPath: expect.stringContaining(`/${album.albumName}/`),
      });
      expect(mocks.asset.update).toHaveBeenCalledWith({
        id: motionAsset.id,
        originalPath: expect.stringContaining(`/${album.albumName}/`),
      });
    });
  });

  describe('file rename correctness', () => {
    it('should not create double extensions when filename has lower extension', async () => {
      const user = UserFactory.create({ storageLabel: 'label-1' });
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
        originalPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.heic`,
        originalFileName: 'IMG_7065.HEIC',
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.heic`,
        newPath: `/data/library/${user.id}/2023/2023-02-23/IMG_7065.heic`,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.heic`),
        expect.stringContaining(`/data/library/${user.storageLabel}/2022/2022-06-19/IMG_7065.heic`),
      );
    });

    it('should not create double extensions when filename has uppercase extension', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
        originalPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.HEIC`,
        originalFileName: 'IMG_7065.HEIC',
      })
        .owner(user)
        .exif({ fileSizeInByte: 12_345 })
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.HEIC`,
        newPath: `/data/library/${user.id}/2023/2023-02-23/IMG_7065.heic`,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.HEIC`),
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.heic`),
      );
    });

    it('should normalize the filename to lowercase (JPEG > jpg)', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
        originalPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.JPEG`,
        originalFileName: 'IMG_7065.JPEG',
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.JPEG`,
        newPath: `/data/library/${user.id}/2023/2023-02-23/IMG_7065.jpg`,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.JPEG`),
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.jpg`),
      );
    });

    it('should normalize the filename to lowercase (JPG > jpg)', async () => {
      const user = UserFactory.create();
      const asset = AssetFactory.from({
        fileCreatedAt: new Date('2022-06-19T23:41:36.910Z'),
        originalPath: '/data/library/user-id/2022/2022-06-19/IMG_7065.JPG',
        originalFileName: 'IMG_7065.JPG',
      })
        .owner(user)
        .exif()
        .build();

      mocks.assetJob.streamForStorageTemplateJob.mockReturnValue(makeStream([getForStorageTemplate(asset)]));
      mocks.user.getList.mockResolvedValue([user]);
      mocks.move.create.mockResolvedValue({
        id: '123',
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: `/data/library/${user.id}/2022/2022-06-19/IMG_7065.JPG`,
        newPath: `/data/library/${user.id}/2023/2023-02-23/IMG_7065.jpg`,
      });

      await sut.handleMigration();

      expect(mocks.assetJob.streamForStorageTemplateJob).toHaveBeenCalled();
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.JPG`),
        expect.stringContaining(`/data/library/${user.id}/2022/2022-06-19/IMG_7065.jpg`),
      );
    });
  });
});
