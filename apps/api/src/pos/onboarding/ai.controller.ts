import {
  BadRequestException, Body, Controller, Get, Header, HttpCode, HttpException,
  Inject, Param, ParseUUIDPipe, Post, ServiceUnavailableException,
} from '@nestjs/common';
import { ArrayMaxSize, Equals, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { RATE_LIMITER, RateLimit, type RateLimiter } from '../../common/rate-limit';
import { PrismaService } from '../../db/prisma.service';
import { platformAiKey } from '../../platform/ai-settings.controller';
import { adminScope } from '../delivery/settings';
import { extractMenu, maxDataUrl, readPhoto, stylePhoto, styles } from './ai';
import { guideBranch, safeQuestion } from './ai-guide';
import { readiness } from './readiness.controller';

class GuideDto {
  @Equals(true) consent!: boolean;
  @IsOptional() @IsString() @MaxLength(400) question?: string;
}
class ExtractDto {
  @Equals(true) consent!: boolean;
  @IsOptional() @IsString() @MaxLength(30000) text?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) @MaxLength(maxDataUrl, { each: true }) images?: string[];
}
class StyleDto {
  @Equals(true) consent!: boolean;
  @IsString() @MaxLength(maxDataUrl) image!: string;
  @IsString() @MaxLength(100) name!: string;
  @IsIn(Object.keys(styles)) style!: keyof typeof styles;
}

const branch = () => Param('branchId', new ParseUUIDPipe());
@Controller('pos/onboarding/:branchId/ai')
@RequirePermission('POS_MANAGE')
export class OnboardingAiController {
  constructor(private db: PrismaService, @Inject(RATE_LIMITER) private limits: RateLimiter) {}

  private async key(access: Access, branchId: string) {
    // Complete the branch authorization transaction before starting external work.
    return this.db.run(access, async tx => platformAiKey(tx,(await adminScope(tx,access,branchId)).branchId));
  }

  private async authorize(access: Access, branchId: string, kind: 'extract' | 'style' | 'guide') {
    const key = await this.key(access, branchId);
    if (!key) throw new ServiceUnavailableException('Bu şubede yapay zekâ ile kurulum kapalı.');
    const bucket = 'onboarding:' + access.accountId + ':' + branchId.toLowerCase() + ':' + kind;
    const quota = this.limits.hit(bucket, { extract: 12, style: 30, guide: 20 }[kind], 3600000);
    if (!quota.allowed) throw new HttpException({ message: 'Şubenin saatlik işlem sınırına ulaşıldı.', retryAfterSec: quota.retryAfterSec }, 429);
    return key;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async status(@CurrentAccess() access: Access, @branch() id: string) {
    return { enabled: Boolean(await this.key(access, id)) };
  }

  @Post('guide')
  @HttpCode(200)
  @RateLimit({ name: 'branch-guide', limit: 4, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async guide(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: GuideDto) {
    const question = safeQuestion(dto.question);
    const key = await this.authorize(access, id, 'guide');
    const { checks } = await this.db.run(access, tx => readiness(tx, access, id));
    return guideBranch(key, checks, question);
  }

  @Post('extract')
  @HttpCode(200)
  @RateLimit({ name: 'menu-extract', limit: 4, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async extract(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: ExtractDto) {
    const text = dto.text?.trim() ?? '';
    const images = dto.images ?? [];
    if (!text && !images.length) throw new BadRequestException('Menü metni veya fotoğrafı ekleyin.');
    images.forEach(readPhoto);
    return extractMenu(await this.authorize(access, id, 'extract'), text, images);
  }

  @Post('style')
  @HttpCode(200)
  @RateLimit({ name: 'menu-style', limit: 6, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async style(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: StyleDto) {
    if (!dto.name.trim()) throw new BadRequestException('Ürün adı gerekli.');
    const photo = readPhoto(dto.image);
    return stylePhoto(await this.authorize(access, id, 'style'), photo, dto.name.trim(), dto.style);
  }
}
