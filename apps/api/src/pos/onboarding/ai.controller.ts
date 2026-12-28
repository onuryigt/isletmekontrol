import { NotificationsService } from '../../notifications/notifications.service';
import {
  BadRequestException, ConflictException, ForbiddenException, Body, Controller, Get, Header, HttpCode, HttpException,
  Inject, Param, ParseUUIDPipe, Post, ServiceUnavailableException,
} from '@nestjs/common';
import { ArrayMaxSize, Equals, IsArray, IsIn, IsInt, IsUUID, Min, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { RATE_LIMITER, RateLimit, type RateLimiter } from '../../common/rate-limit';
import { creditPeriod } from '../../ai/credits';
import { finishSetup, reserveSetup, setupBalance } from '../../ai/setup-wallet';
import { effectiveAccountState } from '../../billing/account-state';
import { BILLING_PRICING } from '../../billing/branch-limit';
import type { PricingConfig } from '../../billing/pricing';
import { aiAccessReason } from './ai-access';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { textModelCode, isCustom } from '../../platform/ai-model';
import { platformAiConnection, platformAiKey, platformAiOffers, type AiProvider } from '../../platform/ai-settings.controller';
import { adminScope } from '../delivery/settings';
import { isPracticeAi, practiceMenu, extractMenu, maxDataUrl, readPhoto, stylePhoto, styles } from './ai';
import { descriptionForSetup, suggestBusiness } from './business-intake';
import { type AreaDraft, suggestAreas, tableText } from './table-intake';
import { SETUP_STEPS, type SetupStep } from '../setup/steps';
import { practiceGuide, guideBranch, safeQuestion } from './ai-guide';
import { readiness } from './readiness.controller';

const imageModels = ['gpt-image-1.5:low', 'gpt-image-1.5:medium', 'gpt-image-1.5:high'];
type Feature = 'guide' | 'extract' | 'style';

class RequestDto {
  @IsOptional() @IsInt() @Min(1) providerRevision?:number;
  @Equals(true) consent!: boolean;
  @IsUUID() requestId!: string;
  @IsInt() @Min(1) expectedCredits!: number;
}
class GuideDto extends RequestDto {
  @IsString() @MaxLength(64) @Matches(textModelCode) model!: string;
  @IsOptional() @IsString() @MaxLength(400) question?: string;
  /** Kurulum sihirbazında kişinin bulunduğu adım; öneri oradan başlar. */
  @IsOptional() @IsIn(SETUP_STEPS) step?: SetupStep;
}
class BusinessDto extends RequestDto {
  @IsString() @MaxLength(64) @Matches(textModelCode) model!: string;
  @IsString() @MaxLength(400) description!: string;
}
class ExtractDto extends RequestDto {
  @IsString() @MaxLength(64) @Matches(textModelCode) model!: string;
  @IsOptional() @IsString() @MaxLength(30000) text?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) @MaxLength(maxDataUrl, { each: true }) images?: string[];
}
class StyleDto extends RequestDto {
  @IsIn(imageModels) model!: string;
  @IsString() @MaxLength(maxDataUrl) image!: string;
  @IsString() @MaxLength(100) name!: string;
  @IsIn(Object.keys(styles)) style!: keyof typeof styles;
}

const branch = () => Param('branchId', new ParseUUIDPipe());
@Controller('pos/onboarding/:branchId/ai')
@RequirePermission('POS_MANAGE')
export class OnboardingAiController {
  constructor(
    private db: PrismaService,
    @Inject(RATE_LIMITER) private limits: RateLimiter,
    @Inject(BILLING_PRICING) private pricing: Pick<PricingConfig, 'aiMonthlyCredits'>,
    private readonly notifications: NotificationsService,
  ) {}

  private async accessReason(tx: Tx, access: Access, id: string) {
    const scope = await adminScope(tx, access, id);
    const account = await tx.account.findUniqueOrThrow({
      where: { id: access.accountId },
      select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, deletionScheduledFor: true },
    });
    return aiAccessReason(access, { id: scope.branchId, businessId: scope.businessId },
      ['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account).status));
  }

  private async execute<T>(access: Access, id: string, feature: Feature, dto: GuideDto | BusinessDto | ExtractDto | StyleDto,
    pages: number, work: (key: string, provider: AiProvider, baseUrl?:string) => Promise<T>, practice?: () => Promise<T>) {
    const branchId = id.toLowerCase();
    const requestId = dto.requestId.toLowerCase();
    const connection = await this.db.run(access, async tx => {
      const reason = await this.accessReason(tx, access, branchId);
      if (reason) throw new ForbiddenException(reason);
      const demo = isPracticeAi();
      if (demo && !practice) throw new ForbiddenException('Yerel denemede bu özellik kapalı.');
      const offer = (await platformAiOffers(tx)).find(o => o.feature === feature && o.id === dto.model);
      if (!offer || (feature==='style' && !imageModels.includes(dto.model))) {
        throw new BadRequestException('Geçerli bir model seçin.');
      }
      const provider = offer.provider ?? 'openai';
      if (feature === 'style' && provider !== 'openai') throw new BadRequestException('Görsel modeli desteklenmiyor.');
      if (offer.providerRevision !== dto.providerRevision || (provider.startsWith('custom') && !offer.providerRevision))
        throw new ConflictException('Sağlayıcı ayarları değişti. Modeli yeniden kontrol edip onaylayın.');
      const custom = isCustom(provider);
      const route = !demo && custom ? await platformAiConnection(tx,branchId,provider) : undefined;
      const key = demo ? null : custom ? route?.key : await platformAiKey(tx, branchId, provider);
      if (!demo && !key) throw new ServiceUnavailableException('Seçilen yapay zekâ sağlayıcısı etkin değil.');
      const credits = offer.credits * pages;
      if (credits !== dto.expectedCredits) throw new ConflictException('Kredi tutarı değişti. Güncel tutarı kontrol edin.');
      const bucket = 'onboarding:' + access.accountId + ':' + branchId + ':' + feature;
      const quota = this.limits.hit(bucket, { extract: 60, style: 30, guide: 20 }[feature], 3600000);
      if (!quota.allowed) throw new HttpException({ message: 'Şubenin saatlik işlem sınırına ulaşıldı.', retryAfterSec: quota.retryAfterSec }, 429);
      const name = custom ? offer.providerName : {openai:'OpenAI',claude:'Claude',gemini:'Gemini'}[provider];
      if (!name) throw new ConflictException('Sağlayıcı adı eksik. Ayarları yeniden kontrol edin.');
      await reserveSetup(tx, access, this.pricing.aiMonthlyCredits, {
        branchId, requestId, feature, model: dto.model, credits,
        origin: demo ? {provider:'practice',name:'Yerel deneme'} : {provider,name,revision:offer.providerRevision},
      });
      return key ? {key,provider,baseUrl:route?.baseUrl} : null;
    });
    // Commit the hold before external work. A settlement failure cannot safely be treated as a provider failure.
    let result: T;
    try {
      if (connection) result = await work(connection.key,connection.provider,connection.baseUrl);
      else if (practice) result = await practice();
      else throw new ServiceUnavailableException();
    } catch (err) {
      await this.db.run(access, tx => finishSetup(tx, access, requestId, false, this.notifications));
      throw err;
    }
    await this.db.run(access, tx => finishSetup(tx, access, requestId, true, this.notifications));
    return result;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async status(@CurrentAccess() access: Access, @branch() id: string) {
    return this.db.run(access, async tx => {
      const reason = await this.accessReason(tx, access, id.toLowerCase());
      const demo = isPracticeAi();
      if (reason) return { enabled: false, demo, reason, balance: 0, low: false, period: creditPeriod(new Date()),
        memberRemaining: null, reserved: 0, models: [] };
      const enabled = demo || Boolean(await platformAiKey(tx, id.toLowerCase()));
      const wallet = await setupBalance(tx, access, this.pricing.aiMonthlyCredits);
      return { enabled, demo, reason: enabled ? null : 'Yapay zekâ sağlayıcısı etkin değil.', ...wallet,
        models: (await platformAiOffers(tx)).filter(o => !demo || o.feature !== 'style') };
    });
  }

  @Post('guide')
  @HttpCode(200)
  @RateLimit({ name: 'branch-guide', limit: 4, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async guide(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: GuideDto) {
    const question = safeQuestion(dto.question);
    const checks = async () => (await this.db.run(access, tx => readiness(tx, access, id))).checks;
    return this.execute(access, id, 'guide', dto, 1,
      async (key,provider,baseUrl) => guideBranch(key, await checks(), question, dto.model,provider,baseUrl,dto.step),
      async () => practiceGuide(await checks(), dto.step));
  }

  // A second kind of setup guidance. Same model, price, shared quota and ledger as the guide.
  @Post('business')
  @HttpCode(200)
  @RateLimit({ name: 'business-intake', limit: 4, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async business(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: BusinessDto) {
    const text = descriptionForSetup(dto.description);
    return this.execute(access, id, 'guide', dto, 1,
      (key, provider, baseUrl) => suggestBusiness(key, text, dto.model, provider, baseUrl),
      async () => ({ name: 'Örnek Kafe', sector: 'Kafe', services: ['tables' as const] }));
  }

  /** "Bahçede 8, salonda 12" yazısından masa taslağı. Masa eklemez; ekleme `/pos/setup/:branchId/tables` ile yapılır. */
  @Post('tables')
  @HttpCode(200)
  @RateLimit({ name: 'table-intake', limit: 4, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async tables(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: BusinessDto): Promise<{ areas: AreaDraft[] }> {
    const text = tableText(dto.description);
    return this.execute(access, id, 'guide', dto, 1,
      (key, provider, baseUrl) => suggestAreas(key, text, dto.model, provider, baseUrl),
      async () => ({ areas: [{ name: 'Salon', count: 12, check: false }, { name: 'Bahçe', count: 8, check: false }] }));
  }

  @Post('extract')
  @HttpCode(200)
  // Görsel menü bağlantısı ikişer sayfalık parçalarla okunur; 30 sayfa 15 istektir. Harcamayı kredi sınırlar.
  @RateLimit({ name: 'menu-extract', limit: 15, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async extract(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: ExtractDto) {
    const text = dto.text?.trim() ?? '';
    const images = dto.images ?? [];
    if (!text && !images.length) throw new BadRequestException('Menü metni veya fotoğrafı ekleyin.');
    images.forEach(readPhoto);
    return this.execute(access, id, 'extract', dto, Math.max(1, images.length), (key,provider,baseUrl) => extractMenu(key, text, images, dto.model,provider,baseUrl), async () => practiceMenu());
  }

  @Post('style')
  @HttpCode(200)
  @RateLimit({ name: 'menu-style', limit: 6, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  async style(@CurrentAccess() access: Access, @branch() id: string, @Body() dto: StyleDto) {
    if (!dto.name.trim()) throw new BadRequestException('Ürün adı gerekli.');
    const photo = readPhoto(dto.image);
    return this.execute(access, id, 'style', dto, 1, key => stylePhoto(key, photo, dto.name.trim(), dto.style, dto.model.split(':')[1]));
  }
}
