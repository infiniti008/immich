import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { isPhotoSourceFolder, isPhotoSourcePath } from 'src/utils/photo-source.js';

const PhotoSourceUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    folder: z.string().trim().refine(isPhotoSourceFolder, 'Must be a single valid folder name'),
  })
  .meta({ id: 'PhotoSourceUpdateDto' });

const PhotoSourceFolderCountSchema = z.object({ folder: z.string(), count: z.number().int() });

const PhotoSourceSchema = PhotoSourceUpdateSchema.extend({
  id: z.string(),
  addresses: z.array(z.string()),
  lastUploadAt: z.iso.datetime().nullable(),
  previousFolders: z.array(z.string()),
  foldersToMove: z.array(PhotoSourceFolderCountSchema),
}).meta({ id: 'PhotoSourceDto' });

const PhotoSourcesSchema = z
  .object({ sources: z.array(PhotoSourceSchema), canCreate: z.boolean(), direct: z.boolean() })
  .meta({ id: 'PhotoSourcesDto' });

const PhotoSourceMovePreviewSchema = z
  .object({
    destination: z.string(),
    before: z.iso.datetime(),
    folders: z.array(PhotoSourceFolderCountSchema),
  })
  .meta({ id: 'PhotoSourceMovePreviewDto' });

const PhotoSourceMoveSchema = z
  .object({
    destination: PhotoSourceUpdateSchema.shape.folder,
    before: z.iso.datetime(),
    afterId: z.uuidv4().optional(),
  })
  .meta({ id: 'PhotoSourceMoveDto' });

const PhotoSourceMoveResultSchema = z
  .object({
    moved: z.number().int(),
    failed: z.number().int(),
    nextId: z.uuidv4().nullable(),
  })
  .meta({ id: 'PhotoSourceMoveResultDto' });

const PhotoFolderPathSchema = z.string().refine(isPhotoSourcePath, 'Must be a valid folder path');

const PhotoFolderMoveQuerySchema = z
  .object({ from: PhotoFolderPathSchema, to: PhotoFolderPathSchema })
  .meta({ id: 'PhotoFolderMoveQueryDto' });

const PhotoFolderMovePreviewSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    before: z.iso.datetime(),
    folders: z.array(z.object({ folder: z.string(), target: z.string(), count: z.number().int() })),
  })
  .meta({ id: 'PhotoFolderMovePreviewDto' });

const PhotoFolderMoveSchema = z
  .object({
    from: PhotoFolderPathSchema,
    to: PhotoFolderPathSchema,
    before: z.iso.datetime(),
    afterId: z.uuidv4().optional(),
  })
  .meta({ id: 'PhotoFolderMoveDto' });

const PhotoFoldersSchema = z.object({ folders: z.array(PhotoSourceFolderCountSchema) }).meta({ id: 'PhotoFoldersDto' });

export class PhotoFolderMoveQueryDto extends createZodDto(PhotoFolderMoveQuerySchema) {}
export class PhotoFolderMovePreviewDto extends createZodDto(PhotoFolderMovePreviewSchema) {}
export class PhotoFolderMoveDto extends createZodDto(PhotoFolderMoveSchema) {}
export class PhotoFoldersDto extends createZodDto(PhotoFoldersSchema) {}
export class PhotoSourceDto extends createZodDto(PhotoSourceSchema) {}
export class PhotoSourceUpdateDto extends createZodDto(PhotoSourceUpdateSchema) {}
export class PhotoSourcesDto extends createZodDto(PhotoSourcesSchema) {}
export class PhotoSourceMovePreviewDto extends createZodDto(PhotoSourceMovePreviewSchema) {}
export class PhotoSourceMoveDto extends createZodDto(PhotoSourceMoveSchema) {}
export class PhotoSourceMoveResultDto extends createZodDto(PhotoSourceMoveResultSchema) {}
