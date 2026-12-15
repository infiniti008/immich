import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetResponseDto } from 'src/dtos/asset-response.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FolderMoveDto,
  FolderMoveQueryDto,
  PhotoFolderMovePreviewDto,
  PhotoSourceMoveResultDto,
} from 'src/dtos/photo-source.dto.js';
import { FolderPathDto, FolderViewDto } from 'src/dtos/view.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { ViewService } from 'src/services/view.service.js';

@ApiTags(ApiTag.Views)
@Controller('view')
export class ViewController {
  constructor(
    private service: ViewService,
    private storageTemplateService: StorageTemplateService,
  ) {}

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

  @Get('folder/move')
  @Authenticated({ permission: Permission.AssetUpdate })
  @Endpoint({
    summary: 'Preview moving a folder',
    description: 'List the folders inside the given one of your own and where their files would go.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getFolderMovePreview(@Auth() auth: AuthDto, @Query() dto: FolderMoveQueryDto): Promise<PhotoFolderMovePreviewDto> {
    return this.storageTemplateService.getOwnPhotoFolderMovePreview(auth, { from: dto.from, to: dto.to });
  }

  @Post('folder/move')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AssetUpdate })
  @Endpoint({
    summary: 'Move a group of files between folders',
    description:
      'Move the next group of files of one of your own folders, with its subfolders, to another. Continue with the returned cursor.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  moveFolderBatch(@Auth() auth: AuthDto, @Body() dto: FolderMoveDto): Promise<PhotoSourceMoveResultDto> {
    return this.storageTemplateService.moveOwnPhotoFolderBatch(auth, {
      from: dto.from,
      to: dto.to,
      before: dto.before,
      afterId: dto.afterId,
    });
  }
}
