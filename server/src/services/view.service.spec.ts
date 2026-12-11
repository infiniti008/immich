import { mapAsset } from 'src/dtos/asset-response.dto.js';
import { AssetVisibility } from 'src/enum.js';
import { ViewService } from 'src/services/view.service.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { getForAsset } from 'test/mappers.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

const session = (hasElevatedPermission: boolean) => ({
  ...authStub.admin,
  session: { id: 'session', hasElevatedPermission },
});

describe(ViewService.name, () => {
  let sut: ViewService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(ViewService));
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('getUniqueOriginalPaths', () => {
    it('should return unique original paths', async () => {
      const mockPaths = ['path1', 'path2', 'path3'];
      mocks.view.getUniqueOriginalPaths.mockResolvedValue(mockPaths);

      const result = await sut.getUniqueOriginalPaths(authStub.admin);

      expect(result).toEqual(mockPaths);
      expect(mocks.view.getUniqueOriginalPaths).toHaveBeenCalledWith(authStub.admin.user.id, 'timeline');
    });
  });

  describe('getAssetsByOriginalPath', () => {
    it('should return assets by original path', async () => {
      const path = '/asset';

      const asset1 = AssetFactory.create({ originalPath: '/asset/path1' });
      const asset2 = AssetFactory.create({ originalPath: '/asset/path2' });

      const mockAssets = [asset1, asset2];

      const mockAssetReponseDto = mockAssets.map((asset) => mapAsset(getForAsset(asset), { auth: authStub.admin }));

      mocks.view.getAssetsByOriginalPath.mockResolvedValue(mockAssets as any);

      const result = await sut.getAssetsByOriginalPath(authStub.admin, path);
      expect(result).toEqual(mockAssetReponseDto);
      await expect(mocks.view.getAssetsByOriginalPath(authStub.admin.user.id, path)).resolves.toEqual(mockAssets);
    });
  });

  describe('locked folder', () => {
    it('should not show anything without the PIN', async () => {
      const auth = session(false);

      expect(() => sut.getUniqueOriginalPaths(auth, AssetVisibility.Locked)).toThrow('Elevated permission');
      await expect(sut.getAssetsByOriginalPath(auth, 'a', AssetVisibility.Locked)).rejects.toThrow('Elevated');
      await expect(sut.getAssetIds(auth, 'a', AssetVisibility.Locked)).rejects.toThrow('Elevated');
      expect(mocks.view.getUniqueOriginalPaths).not.toHaveBeenCalled();
      expect(mocks.view.getAssetsByOriginalPath).not.toHaveBeenCalled();
      expect(mocks.view.getAssetIdsUnderPath).not.toHaveBeenCalled();
    });

    it('should list locked folders with the PIN', async () => {
      const auth = session(true);
      mocks.view.getUniqueOriginalPaths.mockResolvedValue(['a']);

      await expect(sut.getUniqueOriginalPaths(auth, AssetVisibility.Locked)).resolves.toEqual(['a']);
      expect(mocks.view.getUniqueOriginalPaths).toHaveBeenCalledWith(auth.user.id, AssetVisibility.Locked);
    });

    it('should include archived files when a whole folder is about to be locked', async () => {
      mocks.view.getAssetIdsUnderPath.mockResolvedValue([{ id: 'asset' }]);

      await expect(sut.getAssetIds(session(false), 'a')).resolves.toEqual(['asset']);
      expect(mocks.view.getAssetIdsUnderPath).toHaveBeenCalledWith(authStub.admin.user.id, 'a', [
        AssetVisibility.Timeline,
        AssetVisibility.Archive,
      ]);
    });

    it('should not treat the whole library as a folder', async () => {
      await expect(sut.getAssetIds(session(true), '/')).rejects.toThrow('Choose a folder');
    });
  });
});
