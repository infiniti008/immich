import { BadRequestException, Injectable } from '@nestjs/common';
import { trim } from 'lodash-es';
import { AssetResponseDto, mapAsset } from 'src/dtos/asset-response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { AssetVisibility } from 'src/enum.js';
import { BaseService } from 'src/services/base.service.js';
import { requireElevatedPermission } from 'src/utils/access.js';

@Injectable()
export class ViewService extends BaseService {
  getUniqueOriginalPaths(auth: AuthDto, visibility?: AssetVisibility): Promise<string[]> {
    return this.viewRepository.getUniqueOriginalPaths(auth.user.id, this.toFolderVisibility(auth, visibility));
  }

  async getAssetsByOriginalPath(
    auth: AuthDto,
    path: string,
    visibility?: AssetVisibility,
  ): Promise<AssetResponseDto[]> {
    const assets = await this.viewRepository.getAssetsByOriginalPath(
      auth.user.id,
      path,
      this.toFolderVisibility(auth, visibility),
    );
    return assets.map((asset) => mapAsset(asset, { auth }));
  }

  // Everything in a folder and its subfolders, for moving the whole folder into or out of the locked folder
  async getAssetIds(auth: AuthDto, path: string, visibility?: AssetVisibility): Promise<string[]> {
    if (!trim(path, '/')) {
      throw new BadRequestException('Choose a folder');
    }

    // archived files are part of the folder too and must not stay behind when it gets locked
    const visibilities =
      this.toFolderVisibility(auth, visibility) === AssetVisibility.Locked
        ? [AssetVisibility.Locked]
        : [AssetVisibility.Timeline, AssetVisibility.Archive];
    const assets = await this.viewRepository.getAssetIdsUnderPath(auth.user.id, path, visibilities);
    return assets.map(({ id }) => id);
  }

  private toFolderVisibility(auth: AuthDto, visibility = AssetVisibility.Timeline) {
    if (visibility === AssetVisibility.Locked) {
      requireElevatedPermission(auth);
    } else if (visibility !== AssetVisibility.Timeline) {
      throw new BadRequestException('Folders are available for the timeline and the locked folder');
    }

    return visibility;
  }
}
