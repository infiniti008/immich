import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetResponseDto } from 'src/dtos/asset-response.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { FolderPathDto, FolderViewDto } from 'src/dtos/view.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { ViewService } from 'src/services/view.service.js';

@ApiTags(ApiTag.Views)
@Controller('view')
export class ViewController {
  constructor(private service: ViewService) {}

  @Get('folder/unique-paths')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve unique paths',
    description: 'Retrieve a list of unique folder paths from asset original paths.',
    history: new HistoryBuilder().added('v1').beta('v1').stable('v2'),
  })
  getUniqueOriginalPaths(@Auth() auth: AuthDto, @Query() dto: FolderViewDto): Promise<string[]> {
    return this.service.getUniqueOriginalPaths(auth, dto.visibility);
  }

  @Get('folder')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve assets by original path',
    description: 'Retrieve assets that are children of a specific folder.',
    history: new HistoryBuilder().added('v1').beta('v1').stable('v2'),
  })
  getAssetsByOriginalPath(@Auth() auth: AuthDto, @Query() dto: FolderPathDto): Promise<AssetResponseDto[]> {
    return this.service.getAssetsByOriginalPath(auth, dto.path, dto.visibility);
  }

  @Get('folder/asset-ids')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve all asset ids in a folder',
    description: 'Retrieve the ids of all assets in a folder and its subfolders.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getFolderAssetIds(@Auth() auth: AuthDto, @Query() dto: FolderPathDto): Promise<string[]> {
    return this.service.getAssetIds(auth, dto.path, dto.visibility);
  }
}
