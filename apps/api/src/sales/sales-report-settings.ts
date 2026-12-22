/**
 * u-rapor-satis: satış raporu eşikleri ve ödeme kesinti oranları.
 *
 * Hesap başına tek kayıt. Okumak satış raporu izniyle, değiştirmek satış
 * yönetimi izniyle olur; her değişiklik işlem geçmişine yazılır.
 *
 *  - Ödeme kesinti oranı: ödeme yöntemi (rapordaki etiket) başına POS
 *    sağlayıcısının kestiği yüzde. Kasa özeti ve zaman kırılımında net
 *    tahsilat bununla hesaplanır.
 *  - İndirim eşiği: personel başına dönemdeki indirim oranı ya da tutarı;
 *    aşan personel indirim raporunda ve uyarılarda işaretlenir.
 *  - Olağandışı ikram eşiği (kat, en az tutar) ve personel-saat başı ciro
 *    alt eşiği: raporların varsayılanı ve abonelik uyarılarının ölçüsü.
 *  - Çalışma saati farkı eşiği (kapatma turu, 51; dakika): planlanan vardiya
 *    ile gerçekleşen çalışma arasındaki fark bu kadarı aşan kişiler rapor
 *    aboneliğinin uyarılar bölümüne yazılır. Boş: uyarı yok.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import { labelKeyOf } from './normalized';
import { tmsg } from '../i18n/msg';

export interface PaymentFee {
  label: string;
  rateBp: number;
}

export interface SalesThresholds {
  paymentFees: PaymentFee[];
  discountStaffRateBp: number | null;
  discountStaffAmount: number | null;
  treatFactorBp: number | null;
  treatMin: number | null;
  staffHourMin: number | null;
  /** Planlanan–gerçekleşen çalışma farkı eşiği (dakika, mutlak değer). */
  workHoursDiffMin: number | null;
}

export const EMPTY_THRESHOLDS: SalesThresholds = { paymentFees: [], discountStaffRateBp: null, discountStaffAmount: null, treatFactorBp: null, treatMin: null, staffHourMin: null, workHoursDiffMin: null };

const MAX_FEES = 60;
const MAX_KURUS = 2_000_000_000;

function readFees(raw: unknown): PaymentFee[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is { label: string; rateBp: number } => !!x && typeof (x as PaymentFee).label === 'string' && Number.isInteger((x as PaymentFee).rateBp))
    .map((x) => ({ label: x.label, rateBp: x.rateBp }));
}

/** Hesabın eşikleri; kayıt yoksa hepsi boş. */
export async function loadThresholds(tx: Tx, accountId: string): Promise<SalesThresholds> {
  const row = await tx.salesReportSettings.findUnique({ where: { accountId } });
  if (!row) return { ...EMPTY_THRESHOLDS };
  return {
    paymentFees: readFees(row.paymentFees),
    discountStaffRateBp: row.discountStaffRateBp,
    discountStaffAmount: row.discountStaffAmount,
    treatFactorBp: row.treatFactorBp,
    treatMin: row.treatMin,
    staffHourMin: row.staffHourMin,
    workHoursDiffMin: row.workHoursDiffMin,
  };
}

/** Eşleştirme anahtarı: Türkçe küçük harf, tek boşluk; "KREDI" ile "Kredi" aynı (ı/i farkı yok sayılır). */
export const feeKey = (label: string) => labelKeyOf(label)?.replace(/ı/g, 'i') ?? null;

/** Ödeme etiketinin kesinti oranı (onbinde bir); büyük/küçük harf ve boşluk farkı yok sayılır. */
export function feeOf(fees: PaymentFee[], label: string): number | null {
  const key = feeKey(label);
  const hit = fees.find((f) => feeKey(f.label) === key);
  return hit ? hit.rateBp : null;
}

/** Kesinti tutarı ve net tahsilat (kuruş). Oran yoksa kesinti bilinmiyor (null), net tutarın kendisi. */
export function netCollection(amount: number, rateBp: number | null): { fee: number | null; net: number } {
  if (rateBp === null) return { fee: null, net: amount };
  const fee = Math.round((amount * rateBp) / 10_000);
  return { fee, net: amount - fee };
}

/**
 * Personel başına indirim eşiği: oran (indirim / indirim öncesi tutar) ya da
 * dönem tutarı eşiği aşıldıysa nedeni döner; aşılmadıysa null. `unit`: tutarın yazı birimi.
 */
export function discountAlert(t: Pick<SalesThresholds, 'discountStaffRateBp' | 'discountStaffAmount'>, discount: number, before: number, unit = 'TL'): string | null {
  const reasons: string[] = [];
  const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`;
  if (t.discountStaffAmount !== null && discount >= t.discountStaffAmount) reasons.push(`Tutar ${tl(discount)} ≥ eşik ${tl(t.discountStaffAmount)}`);
  if (t.discountStaffRateBp !== null && before > 0 && discount * 10_000 >= t.discountStaffRateBp * before) {
    reasons.push(`Oran %${((discount / before) * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} ≥ eşik %${(t.discountStaffRateBp / 100).toLocaleString('tr-TR')}`);
  }
  return reasons.length ? reasons.join(' · ') : null;
}

const toBp = (percent: number) => Math.round(percent * 100);

export class PaymentFeeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  label!: string;

  /** Yüzde (0–20, en çok iki ondalık). */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(20)
  percent!: number;
}

export class SaveSalesThresholdsDto {
  @IsArray()
  @ArrayMaxSize(MAX_FEES)
  @ValidateNested({ each: true })
  @Type(() => PaymentFeeDto)
  paymentFees!: PaymentFeeDto[];

  /** İndirim oranı eşiği (yüzde, 0'dan büyük, en çok 100); boş: yok. */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  discountStaffPercent?: number | null;

  /** Dönem indirim tutarı eşiği (kuruş); boş: yok. */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_KURUS)
  discountStaffAmount?: number | null;

  /** Olağandışı ikram: ortalamanın katı (1–10). */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  treatFactor?: number | null;

  /** Olağandışı ikram: en az tutar (kuruş). */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_KURUS)
  treatMin?: number | null;

  /** Personel-saat başı ciro alt eşiği (kuruş / saat). */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_KURUS)
  staffHourMin?: number | null;

  /**
   * Planlanan–gerçekleşen çalışma farkı eşiği (dakika, 15–6000); boş: uyarı yok.
   * Gönderilmezse (eski istemci) kayıtlı değer korunur.
   */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(6000)
  workHoursDiffMin?: number | null;
}

export function view(t: SalesThresholds, updatedByName: string | null = null, updatedAt: Date | null = null) {
  return {
    paymentFees: t.paymentFees.map((f) => ({ label: f.label, percent: f.rateBp / 100 })),
    discountStaffPercent: t.discountStaffRateBp === null ? null : t.discountStaffRateBp / 100,
    discountStaffAmount: t.discountStaffAmount,
    treatFactor: t.treatFactorBp === null ? null : t.treatFactorBp / 10_000,
    treatMin: t.treatMin,
    staffHourMin: t.staffHourMin,
    workHoursDiffMin: t.workHoursDiffMin,
    updatedByName,
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class SalesReportSettingsService {
  constructor(private readonly db: PrismaService) {}

  get(access: Access) {
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const row = await tx.salesReportSettings.findUnique({ where: { accountId: access.accountId }, select: { updatedByName: true, updatedAt: true } });
      return { ...view(await loadThresholds(tx, access.accountId), row?.updatedByName ?? null, row?.updatedAt ?? null), canManage: access.has('SALES_MANAGE') };
    });
  }

  save(access: Access, dto: SaveSalesThresholdsDto) {
    const seen = new Set<string>();
    const fees: PaymentFee[] = [];
    for (const f of dto.paymentFees) {
      const label = f.label.trim();
      const key = feeKey(label);
      if (!label || !key) throw new BadRequestException('Ödeme yöntemi adını yazın.');
      if (seen.has(key)) throw new BadRequestException(tmsg('"{ad}" iki kez yazılmış.', { ad: label }));
      seen.add(key);
      fees.push({ label, rateBp: toBp(f.percent) });
    }
    const next: SalesThresholds = {
      paymentFees: fees,
      discountStaffRateBp: dto.discountStaffPercent == null ? null : toBp(dto.discountStaffPercent),
      discountStaffAmount: dto.discountStaffAmount ?? null,
      treatFactorBp: dto.treatFactor == null ? null : Math.round(dto.treatFactor * 10_000),
      treatMin: dto.treatMin ?? null,
      staffHourMin: dto.staffHourMin ?? null,
      workHoursDiffMin: dto.workHoursDiffMin ?? null,
    };
    return this.db.run(access, async (tx) => {
      const before = await loadThresholds(tx, access.accountId);
      // Alanı tanımayan istemci kayıtlı eşiği sessizce silmesin.
      if (dto.workHoursDiffMin === undefined) next.workHoursDiffMin = before.workHoursDiffMin;
      const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const data = {
        paymentFees: next.paymentFees as unknown as object,
        discountStaffRateBp: next.discountStaffRateBp,
        discountStaffAmount: next.discountStaffAmount,
        treatFactorBp: next.treatFactorBp,
        treatMin: next.treatMin,
        staffHourMin: next.staffHourMin,
        workHoursDiffMin: next.workHoursDiffMin,
        updatedByName: me?.fullName ?? null,
      };
      const row = await tx.salesReportSettings.upsert({ where: { accountId: access.accountId }, create: { accountId: access.accountId, ...data }, update: data });
      await audit(tx, access, { action: 'sales.report_thresholds_set', entityType: 'ACCOUNT', entityId: access.accountId, meta: { before: view(before), after: view(next) } });
      return { ...view(next, row.updatedByName, row.updatedAt), canManage: true };
    });
  }
}

@Controller('sales-report-settings')
@RequirePermission('SALES_VIEW')
export class SalesReportSettingsController {
  constructor(private readonly svc: SalesReportSettingsService) {}

  @Get()
  get(@CurrentAccess() access: Access) {
    return this.svc.get(access);
  }

  @Put()
  @RequirePermission('SALES_MANAGE')
  save(@CurrentAccess() access: Access, @Body() dto: SaveSalesThresholdsDto) {
    return this.svc.save(access, dto);
  }
}
