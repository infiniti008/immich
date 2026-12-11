import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { AssetVisibilitySchema } from 'src/enum.js';

// only the timeline and the locked folder have a folder view; the service rejects the rest
const visibility = AssetVisibilitySchema.optional();

const FolderViewSchema = z.object({ visibility }).meta({ id: 'FolderViewDto' });
const FolderPathSchema = z.object({ path: z.string(), visibility }).meta({ id: 'FolderPathDto' });

export class FolderViewDto extends createZodDto(FolderViewSchema) {}
export class FolderPathDto extends createZodDto(FolderPathSchema) {}
