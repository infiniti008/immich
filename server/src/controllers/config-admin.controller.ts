import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { AdminConfigDto } from 'src/dtos/config.dto.js';
import {
  PhotoFolderMoveDto,
  PhotoFolderMovePreviewDto,
  PhotoFolderMoveQueryDto,
  PhotoFolderQueryDto,
  PhotoFoldersDto,
  PhotoSourceDto,
  PhotoSourceMoveDto,
  PhotoSourceMovePreviewDto,
  PhotoSourceMoveResultDto,
  PhotoSourceUpdateDto,
  PhotoSourcesDto,
} from 'src/dtos/photo-source.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { SystemConfigService } from 'src/services/system-config.service.js';

@ApiTags(ApiTag.ConfigAdmin)
@Controller('admin/config')
export class ConfigAdminController {
  constructor(
    private service: SystemConfigService,
    private storageTemplateService: StorageTemplateService,
  ) {}

  @Get()
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'Get the admin configuration',
    description: 'Retrieve admin configuration.',
    history: new HistoryBuilder().added('v3.2.0').alpha('v3.2.0'),
  })
  getAdminConfig(): Promise<AdminConfigDto> {
    return this.service.getAdminConfig();
  }

  @Get('defaults')
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'Get the system configuration defaults',
    description: 'Retrieve the default value of every system configuration property.',
    history: new HistoryBuilder().added('v3.2.0').alpha('v3.2.0'),
  })
  getAdminConfigDefaults(): AdminConfigDto {
    return this.service.getAdminConfigDefaults();
  }

  @Put()
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Update the system configuration',
    description: 'Update the system configuration with a new system configuration.',
    history: new HistoryBuilder().added('v3.2.0').alpha('v3.2.0'),
  })
  updateAdminConfig(@Body() dto: AdminConfigDto): Promise<AdminConfigDto> {
    return this.service.updateAdminConfig(dto);
  }

  @Get('photo-sources')
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'List photo sources',
    description: 'List configured upload sources and the folders assigned to them.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getPhotoSources(): Promise<PhotoSourcesDto> {
    return this.service.getPhotoSources();
  }

  @Post('photo-sources')
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Register a photo source',
    description: 'Reserve a folder and provide a connection address before the first upload.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  createPhotoSource(@Body() dto: PhotoSourceUpdateDto): Promise<PhotoSourceDto> {
    return this.service.createPhotoSource(dto);
  }

  @Get('photo-sources/:sourceId/move')
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'Preview a photo source move',
    description: 'List the tagged originals that can be moved to the current source folder.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getPhotoSourceMovePreview(@Param('sourceId') sourceId: string): Promise<PhotoSourceMovePreviewDto> {
    return this.storageTemplateService.getPhotoSourceMovePreview(sourceId);
  }

  @Post('photo-sources/:sourceId/move')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Move a group of tagged originals',
    description: 'Move the next group into the current source folder. Continue with the returned cursor.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  movePhotoSourceBatch(
    @Param('sourceId') sourceId: string,
    @Body() dto: PhotoSourceMoveDto,
  ): Promise<PhotoSourceMoveResultDto> {
    return this.storageTemplateService.movePhotoSourceBatch(sourceId, dto);
  }

  @Get('photo-folders')
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'List photo folders',
    description: 'List the folders that tagged originals are stored in, with the number of files in each.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getPhotoFolders(@Auth() auth: AuthDto, @Query() query: PhotoFolderQueryDto): Promise<PhotoFoldersDto> {
    return this.storageTemplateService.getPhotoFolders(auth, query);
  }

  @Get('photo-folders/move')
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'Preview a photo folder move',
    description: 'List the folders inside the given one and where their files would go.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getPhotoFolderMovePreview(
    @Auth() auth: AuthDto,
    @Query() query: PhotoFolderMoveQueryDto,
  ): Promise<PhotoFolderMovePreviewDto> {
    return this.storageTemplateService.getPhotoFolderMovePreview(auth, query);
  }

  @Post('photo-folders/move')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Move a group of files between photo folders',
    description:
      'Move the next group of files from one folder, with its subfolders, to another. Continue with the returned cursor.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  movePhotoFolderBatch(@Auth() auth: AuthDto, @Body() dto: PhotoFolderMoveDto): Promise<PhotoSourceMoveResultDto> {
    return this.storageTemplateService.movePhotoFolderBatch(auth, dto);
  }

  @Put('photo-sources/:sourceId')
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Update a photo source',
    description: 'Update the source name and the folder for future uploads without moving existing files.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  updatePhotoSource(
    @Param('sourceId') sourceId: string,
    @Body() dto: PhotoSourceUpdateDto,
  ): Promise<PhotoSourceUpdateDto> {
    return this.service.updatePhotoSource(sourceId, dto);
  }

  @Delete('photo-sources/:sourceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Delete a photo source',
    description: 'Stop routing uploads for this source. Stored files are not moved or deleted.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  deletePhotoSource(@Param('sourceId') sourceId: string): Promise<void> {
    return this.service.deletePhotoSource(sourceId);
  }
}
