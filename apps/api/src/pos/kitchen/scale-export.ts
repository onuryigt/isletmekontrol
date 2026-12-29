/**
 * Terazi ürün dosyası: şubede satılan kilogramlık ürünlerin kodu, adı ve kg
 * fiyatı. Dosyadaki kod, terazinin bastığı etiketi (`PP CCCCC WWWWW K`)
 * okutunca kasada aynı ürünü bulur; bunu sağlamayan ürün dosyaya girmez,
 * nedeniyle ayrı listelenir. Eşleşme kuralı `resolveWeighedBarcode` ile aynıdır.
 */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, Injectable, Logger, NotFoundException, Post, Query, Res, ServiceUnavailableException } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import { type Lang, requestLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { MAIL_SENDER, type MailSender, sendsRealMail } from '../../mail/mail';
import { autoFooter, layout, para } from '../../mail/templates';
import { currencyCode, moneyUnit } from '../../sales/currency';
import { byItem } from '../catalog-rows';
import { effectivePrice } from '../catalog.service';
import { branchListPrices } from '../price-lists/price-lists';
import { localizedTableFile } from '../export-lang';
import { applyDuePrices } from '../price-schedule';

const PERM = 'POS_MANAGE';
const PREFIXES = ['27', '28', '29'] as const;
export type ScalePrefix = (typeof PREFIXES)[number];

export class ScaleExportQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx', 'json']) format?: 'csv' | 'xlsx' | 'json';
  /** Terazinin etikete bastığı önek: 27 ve 29 gram, 28 tutar. */
  @IsOptional() @IsIn(PREFIXES) prefix?: ScalePrefix;
}

export class ScaleMailDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  @IsOptional() @IsIn(PREFIXES) prefix?: ScalePrefix;
}

export interface ScaleCandidate {
  id: string;
  name: string;
  code: string | null;
  barcode: string | null;
  createdAt: Date;
}
export type ScaleSkip = 'NO_CODE' | 'CODE_TAKEN' | 'OPEN_PRICE';

/** Ürünü etikette bulan 5 haneli kodlar: 1–5 haneli kodu, sonra `önek + 5 hane` ile başlayan barkodu. */
export function scaleCodes(i: Pick<ScaleCandidate, 'code' | 'barcode'>, prefix: ScalePrefix): string[] {
  const own = i.code && /^\d{1,5}$/.test(i.code) ? i.code.padStart(5, '0') : null;
  // "007" kasada aranmaz: yalnız "7" ya da "00007" eşleşir.
  const code = own && (i.code === own || i.code === String(Number(own))) ? own : null;
  const head = i.barcode && new RegExp(`^${prefix}\\d{5}`).test(i.barcode) ? i.barcode.slice(2, 7) : null;
  return [...new Set([code, head].filter((c): c is string => !!c))];
}

/** Her kodu kasada bulan ürün: uyanların en eskisi (`all`: işletmenin arşivde olmayan bütün kg ürünleri). */
export function scaleOwners(all: ScaleCandidate[], prefix: ScalePrefix): Map<string, ScaleCandidate> {
  const owners = new Map<string, ScaleCandidate>();
  for (const i of [...all].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))) {
    for (const code of scaleCodes(i, prefix)) if (!owners.has(code)) owners.set(code, i);
  }
  return owners;
}

@Injectable()
export class PosScaleExportService {
  private readonly logger = new Logger('ScaleExport');

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  file(lang: Lang, format: 'csv' | 'xlsx', out: Awaited<ReturnType<PosScaleExportService['list']>>) {
    // Başlık sözlükteki hâliyle çevrilir, birim çeviriden sonra yazılır.
    const head = t(lang, 'Kg fiyatı (TL)');
    const price = out.currency === 'TRY' ? head : head.replace(/\([^)]*\)$/, `(${moneyUnit(out.currency)})`);
    return localizedTableFile(lang, format, `terazi-${out.prefix}`, 'Terazi', [
      { header: 'Kod', value: (r) => r.code, width: 10 },
      { header: 'Ürün', value: (r) => r.name, width: 40 },
      { header: price, value: (r) => r.pricePerKg / 100, width: 14 },
    ], out.items, {});
  }

  /** Dosyayı yalnız isteyenin kendi adresine gönderir; adres seçilmez. */
  async send(access: Access, dto: ScaleMailDto, lang: Lang) {
    const format = dto.format ?? 'csv';
    const out = await this.list(access, { ...dto, format });
    if (!out.mailTo) throw new ConflictException({ statusCode: 409, code: 'MAIL_DISABLED', message: tmsg('E-posta gönderimi bu kurulumda kapalı. Dosyayı indirin.') });
    if (!out.items.length) throw new BadRequestException(tmsg('Dosyaya girecek ürün yok.'));
    const file = this.file(lang, format, out);
    const subject = t(lang, 'Terazi dosyası: {sube}', { sube: out.branchName });
    const lines = [
      t(lang, '{adet} ürünün kodu, adı ve kg fiyatı ektedir. Dosyayı terazinin programına yükleyin.', { adet: out.items.length }),
      ...(out.skipped.length ? [t(lang, '{adet} ürün dosyaya giremedi; nedenlerini paneldeki terazi dosyası penceresinde görürsünüz.', { adet: out.skipped.length })] : []),
    ];
    const html = layout({ heading: subject, preheader: lines[0], body: lines.map(para).join(''), footer: autoFooter(lang), lang });
    try {
      await this.mail.send({
        to: out.mailTo,
        subject,
        text: lines.join('\n\n'),
        html,
        attachments: [{ filename: file.filename, contentType: file.mime, content: Buffer.from(file.body) }],
      });
    } catch (e) {
      // Adres günlüğe yazılmaz.
      this.logger.warn(`Terazi dosyası gönderilemedi: ${(e as Error).name}`);
      throw new ServiceUnavailableException({ statusCode: 503, code: 'MAIL_FAILED', message: tmsg('E-posta gönderilemedi. Yeniden deneyin ya da dosyayı indirin.') });
    }
    return { to: out.mailTo, items: out.items.length };
  }

  list(access: Access, q: ScaleExportQueryDto) {
    const prefix = q.prefix ?? '27';
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findFirst({ where: { id: q.branchId, archivedAt: null }, select: { id: true, name: true, businessId: true, business: { select: { currency: true } } } });
      if (!branch) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
      await applyDuePrices(tx, access.accountId, branch.businessId);
      const all = await tx.posMenuItem.findMany({
        where: { businessId: branch.businessId, archivedAt: null, saleUnit: 'KG' },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, code: true, barcode: true, createdAt: true, price: true, active: true, archivedAt: true, openPrice: true },
      });
      const pricesOf = byItem(await tx.posMenuItemPrice.findMany({ where: { branchId: branch.id, itemId: { in: all.map((i) => i.id) } }, select: { itemId: true, branchId: true, price: true, available: true } }));
      const listed = await branchListPrices(tx, branch.id);
      const owners = scaleOwners(all, prefix);
      const items: { itemId: string; code: string; name: string; pricePerKg: number }[] = [];
      const skipped: { itemId: string; name: string; reason: ScaleSkip; takenBy: string | null }[] = [];
      for (const i of all) {
        const e = effectivePrice(i, pricesOf(i.id)[0]);
        if (!e.available) continue;
        const codes = scaleCodes(i, prefix);
        const code = codes.find((c) => owners.get(c)!.id === i.id);
        if (i.openPrice) skipped.push({ itemId: i.id, name: i.name, reason: 'OPEN_PRICE', takenBy: null });
        else if (!codes.length) skipped.push({ itemId: i.id, name: i.name, reason: 'NO_CODE', takenBy: null });
        else if (!code) skipped.push({ itemId: i.id, name: i.name, reason: 'CODE_TAKEN', takenBy: owners.get(codes[0])!.name });
        else items.push({ itemId: i.id, code, name: i.name, pricePerKg: listed.get(i.id) ?? e.price });
      }
      if (q.format !== 'json') await audit(tx, access, { action: 'pos.price_list_exported', entityType: 'Branch', entityId: branch.id, meta: { kind: 'scale', items: items.length, skipped: skipped.length, prefix, format: q.format ?? 'csv' } });
      const mailTo = sendsRealMail(this.mail) && access.userId ? (await tx.user.findUnique({ where: { id: access.userId }, select: { email: true } }))?.email ?? null : null;
      return { currency: currencyCode(branch.business.currency), mailTo, branchId: branch.id, branchName: branch.name, prefix, items, skipped };
    });
  }
}

@Controller('pos')
export class PosScaleExportController {
  constructor(private readonly scale: PosScaleExportService) {}

  @Get('menu/scale-export')
  @RequirePermission('POS_MANAGE')
  async export(@CurrentAccess() access: Access, @Query() q: ScaleExportQueryDto, @Res() res: Response) {
    const out = await this.scale.list(access, q);
    res.setHeader('Cache-Control', 'no-store');
    if (q.format === 'json') {
      res.json(out);
      return;
    }
    const file = this.scale.file(await requestLanguage(), q.format ?? 'csv', out);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Skipped-Items', String(out.skipped.length));
    res.send(file.body);
  }

  @Post('menu/scale-export/mail')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  async send(@CurrentAccess() access: Access, @Body() dto: ScaleMailDto) {
    return this.scale.send(access, dto, await requestLanguage());
  }
}
