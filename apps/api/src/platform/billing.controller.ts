import { BadRequestException, Body, ConflictException, Controller, Get, Header, Inject, Put } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean, IsEmail, IsInt, IsObject, IsOptional, IsString, IsUrl, Length, Matches,
  Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { INVOICE_PROVIDER, type InvoiceProvider, type InvoiceSeller, sellerFromEnv } from '../billing/invoice-provider';
import { openSeller, sealSeller } from '../billing/market-billing';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../billing/payment-provider';
import { PrismaService, type Tx } from '../db/prisma.service';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { legalInfo } from '../legal/legal';
import { CARD_TERMINAL, type CardTerminal } from '../pos/card-terminal';
import { fiscalEnabled } from '../pos/edocument/drivers';
import { platformAudit } from './platform-audit';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
class SellerFields {
  @Transform(trim) @IsString() @Length(2, 200) name!: string;
  @Transform(trim) @Matches(/^\d{10,11}$/) taxId!: string;
  @Transform(trim) @IsString() @Length(2, 120) taxOffice!: string;
  @Transform(trim) @IsString() @Length(5, 500) address!: string;
  @Transform(trim) @IsString() @Length(2, 120) district!: string;
  @Transform(trim) @IsString() @Length(2, 120) city!: string;
  @IsOptional() @Transform(trim) @Matches(/^\d{5}$/) postalCode?: string | null;
  @Transform(trim) @IsEmail() @MaxLength(254) email!: string;
  @IsOptional() @Transform(trim) @Matches(/^[+\d ()-]{7,25}$/) phone?: string | null;
  @Transform(trim) @MaxLength(255) @IsUrl({ protocols: ['http', 'https'], require_protocol: true, disallow_auth: true })
  website!: string;
  @IsOptional() @Transform(trim) @Matches(/^\d{16}$/) mersisNo?: string | null;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) tradeRegistryNo?: string | null;
}

class BillingUpdate {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @Transform(trim) @IsString() @Length(12, 300) reason!: string;
  @IsBoolean() checkoutOpen!: boolean;
  @ValidateIf((_, value) => value !== null)
  @IsObject() @ValidateNested() @Type(() => SellerFields) seller!: SellerFields | null;
}

async function readConfig(tx: Tx) {
  const [row] = await tx.$queryRaw<{
    revision: number; updatedAt: Date | null; checkoutOpen: boolean; sellerSealed: string | null;
  }[]>`SELECT revision, updated_at AS "updatedAt", checkout_open AS "checkoutOpen", seller_sealed AS "sellerSealed"
    FROM platform_billing_config WHERE singleton`;
  if (!row) throw new ConflictException('Fatura ayarları yüklenemedi. Yönetici oturumunu yenileyin.');
  return row;
}

function interval(raw?: string) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function driver({ key, enabled, testMode }: PaymentProvider | InvoiceProvider) {
  return { provider: key, enabled, testMode };
}

function configuredSeller() {
  try {
    const seller = sellerFromEnv(process.env, { required: true });
    const url = new URL(seller.website);
    if (url.username || url.password || url.search || url.hash) return null;
    return seller;
  } catch {
    return null;
  }
}

@Controller('platform/market/billing')
@PlatformOnly('ADMIN')
export class PlatformBillingController {
  constructor(
    private readonly db: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    @Inject(CARD_TERMINAL) private readonly terminal: CardTerminal,
    @Inject(INVOICE_PROVIDER) private readonly invoice: InvoiceProvider,
  ) {}

  private status(row: Awaited<ReturnType<typeof readConfig>>) {
    const { revision, updatedAt, checkoutOpen, sellerSealed } = row;
    const seller = sellerSealed ? openSeller(sellerSealed) : configuredSeller();
    const source = sellerSealed ? 'panel' : seller ? 'environment' : 'missing';
    return {
      revision, updatedAt, checkoutOpen, source,
      seller: seller && {
        name: seller.name, taxId: seller.taxId, taxOffice: seller.taxOffice,
        address: seller.address, district: seller.district, city: seller.city,
        postalCode: seller.postalCode, email: seller.email, phone: seller.phone,
        website: seller.website, mersisNo: seller.mersisNo, tradeRegistryNo: seller.tradeRegistryNo,
      },
      readiness: {
        legalDraft: legalInfo().draft,
        terminal: this.terminal.driver,
        fiscal: fiscalEnabled() ? 'fake' : 'none',
      },
      payments: driver(this.payment), invoices: driver(this.invoice),
      renewalMinutes: interval(process.env.BILLING_RENEWAL_INTERVAL_MINUTES),
      jobsMinutes: interval(process.env.BILLING_JOBS_INTERVAL_MINUTES),
    };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run({ userId: actor.userId }, async tx => {
      const row = await readConfig(tx);
      await platformAudit(tx, actor.userId, { action: 'market.billing_viewed', meta: { revision: row.revision } });
      return this.status(row);
    });
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  save(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: BillingUpdate) {
    const s = dto.seller;
    if (s && /[?#]/.test(s.website)) throw new BadRequestException('Site adresinde sorgu veya etiket kullanmayın.');
    const seller: InvoiceSeller | null = s && {
      ...s, country: 'Türkiye', postalCode: s.postalCode ?? null, phone: s.phone ?? null,
      mersisNo: s.mersisNo ?? null, tradeRegistryNo: s.tradeRegistryNo ?? null,
    };
    if (!seller && this.invoice.enabled && !this.invoice.testMode && !configuredSeller()) {
      throw new BadRequestException('Canlı fatura entegrasyonu için satıcı bilgileri gerekli.');
    }
    const sealed = seller ? sealSeller(seller) : null;
    return this.db.run({ userId: actor.userId }, async tx => {
      const before = await readConfig(tx);
      const changed = await tx.$executeRaw`UPDATE platform_billing_config
        SET checkout_open=${dto.checkoutOpen}, seller_sealed=${sealed}, revision=revision+1, updated_at=clock_timestamp()
        WHERE singleton AND revision=${dto.revision}`;
      if (changed !== 1) throw new ConflictException('Fatura ayarları değişti. Güncel bilgileri yükleyip tekrar deneyin.');
      await platformAudit(tx, actor.userId, {
        action: 'market.billing_updated', reason: dto.reason, targetType: 'billing',
        meta: {
          revision: dto.revision + 1, checkoutOpen: dto.checkoutOpen, previousCheckoutOpen: before.checkoutOpen,
          hasSellerOverride: !!sealed, hadSellerOverride: !!before.sellerSealed,
        },
      });
      return this.status(await readConfig(tx));
    });
  }
}
