import { BadRequestException, Body, ConflictException, Controller, Get, Header, Put } from '@nestjs/common';
import { IsIn, IsInt, IsString, Length, Matches, Min, ValidateIf, isEmail } from 'class-validator';
import { PrismaService } from '../db/prisma.service';
import { readMailConfig, sealMailConfig, type SupportMailConfig } from '../support/support-mail-config';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

class MailSettingsDto {
  @IsInt() @Min(0) revision!: number;
  @IsString() @Length(0,254) teamEmail!: string;
  @IsString() @Length(0,201) replyAddress!: string;
  @IsIn(['none', 'webhook']) driver!: 'none' | 'webhook';
  @ValidateIf((_, v) => v !== undefined) @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,256}$/, { message: 'Anahtar 32–256 karakterden oluşmalı.' }) secret?: string;
  @IsString() @Length(8,200) reason!: string;
}

function describe({ revision, config, unreadable = false }: { revision: number; config: SupportMailConfig; unreadable?: boolean }) {
  const { teamEmail, replyAddress, driver, secret } = config;
  return { revision, unreadable, managed: revision > 0, teamEmail, replyAddress, driver, secretConfigured: !!secret };
}

export function validateMailSettings(input: MailSettingsDto, current: SupportMailConfig): SupportMailConfig {
  const { teamEmail, driver } = input;
  const address = (s: string) => isEmail(s, { allow_utf8_local_part: false }) && !/[\s,;<>"\\]/.test(s);
  if (teamEmail && !address(teamEmail)) throw new BadRequestException('Tek bir geçerli ekip e-postası girin.');
  if (input.reason.trim().length < 8) throw new BadRequestException('Değişiklik nedenini girin.');
  for (const secret of [input.secret, current.secret]) {
    if (secret && [input.reason, teamEmail, input.replyAddress].some(field => field.includes(secret)))
      throw new BadRequestException('Gizli anahtarı diğer alanlara yazmayın.');
  }
  if (driver === 'none') return { teamEmail, driver, replyAddress: '', secret: '' };
  const replyAddress = input.replyAddress;
  // Her adrese +, UUID (32) ve gizli bölüm (20) eklenir. Yerel kısım en fazla 64 karakter.
  if (!address(replyAddress) || replyAddress.includes('+') || replyAddress.split('@')[0].length > 11)
    throw new BadRequestException('Yanıt adresinde @ öncesi en fazla 11 karakter olmalı. + işareti kullanmayın.');
  const secret = input.secret ?? current.secret;
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) throw new BadRequestException('Yeni bir gelen posta anahtarı girin.');
  return { teamEmail, driver, replyAddress, secret };
}

@Controller('platform/support-mail-settings')
export class PlatformSupportMailController {
  constructor(private readonly db: PrismaService) {}

  @PlatformOnly('ADMIN') @Get() @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run(actor, async tx => {
      const result = await readMailConfig(tx);
      await platformAudit(tx, actor.userId, { action: 'support.mail_viewed' });
      return describe(result);
    });
  }

  @PlatformOnly('ADMIN') @Put() @Header('Cache-Control', 'no-store')
  save(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: MailSettingsDto) {
    return this.db.run(actor, async tx => {
      const previous = await readMailConfig(tx, true);
      if (dto.revision !== previous.revision) throw new ConflictException('Başka bir yönetici ayarları değiştirdi. Sayfayı yenileyin.');
      const config = validateMailSettings(dto, previous.config);
      const revision = previous.revision + 1;
      await tx.$executeRaw`UPDATE platform_support_mail SET revision = ${revision}, sealed = ${sealMailConfig(config)} WHERE id = 1`;
      await platformAudit(tx, actor.userId, { action: 'support.mail_saved', reason: dto.reason.trim(), meta: {
        revision, recovered: previous.unreadable, driver: config.driver, teamEnabled: !!config.teamEmail,
        teamChanged: config.teamEmail !== previous.config.teamEmail,
        replyChanged: config.replyAddress !== previous.config.replyAddress,
        secretChanged: config.secret !== previous.config.secret,
      } });
      return describe({ config, revision });
    });
  }
}
