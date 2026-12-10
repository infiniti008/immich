import { createZodDto } from 'nestjs-zod';
import z from 'zod';

const SwitchableAccountSchema = z
  .object({ id: z.uuidv4(), name: z.string(), email: z.string() })
  .meta({ id: 'SwitchableAccountDto' });

const SwitchOptionsSchema = z
  .object({ accounts: z.array(SwitchableAccountSchema), returnTo: SwitchableAccountSchema.nullable() })
  .meta({ id: 'SwitchOptionsDto' });

const SwitchAccountSchema = z.object({ userId: z.uuidv4() }).meta({ id: 'SwitchAccountDto' });

const FamilyAccountSchema = SwitchableAccountSchema.extend({ family: z.boolean() }).meta({ id: 'FamilyAccountDto' });

const FamilyAccountsSchema = z.object({ accounts: z.array(FamilyAccountSchema) }).meta({ id: 'FamilyAccountsDto' });

const FamilyAccountsUpdateSchema = z.object({ userIds: z.array(z.uuidv4()) }).meta({ id: 'FamilyAccountsUpdateDto' });

export class SwitchableAccountDto extends createZodDto(SwitchableAccountSchema) {}
export class SwitchOptionsDto extends createZodDto(SwitchOptionsSchema) {}
export class SwitchAccountDto extends createZodDto(SwitchAccountSchema) {}
export class FamilyAccountsDto extends createZodDto(FamilyAccountsSchema) {}
export class FamilyAccountsUpdateDto extends createZodDto(FamilyAccountsUpdateSchema) {}
