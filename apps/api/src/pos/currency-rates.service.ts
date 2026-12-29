import { createHash } from 'node:crypto';

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, type Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { visibleBranches } from '../finance/finance-common';
import { tmsg } from '../i18n/msg';
import { currencyCode } from '../sales/currency';
import { actorName } from '../stock/stock-common';
import type { PutCurrencyRatesDto } from './currency-rates.controller';
import { PosEventsService } from './events.service';
import { FOREIGN_CODES } from './foreign-cash';

const text = (rows: { code: string; rate: unknown }[]) => rows.map((r) => `${r.code} ${Number(r.rate)}`).join(', ') || null;

/** Kur listesinin sürümü: aynı ana birim, döviz ve kurlar aynı değeri verir. */
const revisionOf = (currency: string, rows: { code: string; rate: unknown }[]) => createHash('sha256').update(`${currency}: ${text(rows) ?? ''}`).digest('hex').slice(0, 16);

const lockRates = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('pos-kur:' || ${businessId}::text, 0))`;

/** Açık hesabın fiyatları ve açık kasanın sayımı eski birimdedir; birim değişirse 90 lira 90 avro sayılırdı. */
async function assertNothingOpen(tx: Tx, businessId: string) {
  const openTickets = await tx.posTicket.count({ where: { businessId, status: 'OPEN' } });
  const openDrawers = await tx.posDrawerSession.count({ where: { closedAt: null, branchId: { in: (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id) } } });
  if (!openTickets && !openDrawers) return;
  throw new ConflictException({
    statusCode: 409, code: 'CURRENCY_IN_USE', openTickets, openDrawers,
    message: tmsg('Para birimi açık hesap ya da açık kasa varken değişmez. Önce hesapları ve kasaları kapatın. Açık hesap: {hesap}, açık kasa: {kasa}.', { hesap: openTickets, kasa: openDrawers }),
  });
}

/**
 * İşletmenin para birimi değişiyorsa eski kurlar kapanır: 1 EUR = 44 TL, 44 dolar sayılmamalı.
 * İşletme satırı yazılmadan önce çağrılır; süren kur kaydı bitene kadar bekler. Kayıt kesinleşince
 * açık kasalar menüyü yeniden okur: birim ve kurlar o yanıttadır.
 */
export async function closeRatesOnCurrencyChange(tx: Tx, businessId: string, next: string | undefined, events: PosEventsService) {
  if (!next) return;
  await lockRates(tx, businessId);
  // Yeni adisyon işletme satırını yabancı anahtarla, kasa açılışı ve fişsiz kayıtlar açıkça paylaşımlı kilitler: süren biter, yenisi bekler.
  await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR UPDATE`;
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
  if (currencyCode(currency) === currencyCode(next)) return;
  await assertNothingOpen(tx, businessId);
  await tx.posCurrencyRate.updateMany({ where: { businessId, active: true }, data: { active: false } });
  const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
  if (ids.length) onCommit(() => events.publish(ids, { type: 'menu' }));
}

@Injectable()
export class CurrencyRatesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  get(access: Access, businessId: string) {
    return this.db.run(access, (tx) => this.view(tx, access, businessId));
  }

  private async view(tx: Tx, access: Access, businessId: string) {
    const business = await tx.business.findUnique({ where: { id: businessId }, select: { currency: true } });
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await visibleBranches(tx, access, ['POS_MANAGE'], { businessId })).length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    const currency = currencyCode(business.currency);
    const rows = await tx.posCurrencyRate.findMany({ where: { businessId, active: true }, orderBy: { code: 'asc' } });
    const rates = rows.filter((r) => r.code !== currency);
    return { currency, revision: revisionOf(currency, rates), codes: FOREIGN_CODES.filter((c) => c !== currency), canEdit: access.coversBusiness('POS_MANAGE', businessId),
      rates: rates.map((r) => ({ code: r.code, rate: Number(r.rate), updatedByName: r.updatedByName, updatedAt: r.updatedAt })) };
  }

  async put(access: Access, { businessId, rates, expectedRevision }: PutCurrencyRatesDto) {
    const { view, ids } = await this.db.run(access, async (tx) => {
      await lockRates(tx, businessId);
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { currency: true } });
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
      if (expectedRevision !== undefined) {
        const current = await this.view(tx, access, businessId);
        if (current.revision !== expectedRevision) throw new ConflictException({ statusCode: 409, code: 'POS_CURRENCY_RATES_STALE', message: tmsg('Kurlar bu arada değişti. Güncel listeyi görüp yeniden kaydedin.'), current });
      }
      if (rates.some((r) => r.code === currencyCode(business.currency))) throw new BadRequestException(tmsg('İşletmenin kendi para birimi döviz olarak eklenmez.'));
      const old = await tx.posCurrencyRate.findMany({ where: { businessId }, orderBy: { code: 'asc' } });
      const updatedByName = await actorName(tx, access);
      for (const { code, rate } of rates) {
        const row = old.find((o) => o.code === code);
        if (!row) await tx.posCurrencyRate.create({ data: { accountId: access.accountId, businessId, code, rate, updatedByName } });
        else if (!row.active || Number(row.rate) !== rate) await tx.posCurrencyRate.update({ where: { id: row.id }, data: { rate, active: true, updatedByName } });
      }
      const closed = old.filter((o) => o.active && !rates.some((r) => r.code === o.code)).map((o) => o.id);
      if (closed.length) await tx.posCurrencyRate.updateMany({ where: { id: { in: closed } }, data: { active: false, updatedByName } });
      const next = [...rates].sort((a, b) => a.code.localeCompare(b.code));
      await audit(tx, access, { action: 'pos.currency_rates_updated', entityType: 'Business', entityId: businessId,
        meta: { businessId, ...changed({ rates: text(old.filter((o) => o.active)) }, { rates: text(next) }) } });
      const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
      return { view: await this.view(tx, access, businessId), ids };
    });
    // Kayıt kesinleşmeden haber verilirse kasa eski kuru yeniden okurdu.
    if (ids.length) this.events.publish(ids, { type: 'menu' });
    return view;
  }
}
