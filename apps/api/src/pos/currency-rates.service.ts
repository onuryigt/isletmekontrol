import { createHash } from 'node:crypto';

import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, type Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { visibleBranches } from '../finance/finance-common';
import { tmsg } from '../i18n/msg';
import { currencyCode } from '../sales/currency';
import { assertCurrencyOpen, hasMoneyRecords } from '../sales/currency-lock';
import { actorName } from '../stock/stock-common';
import { CentralBankRates } from './central-bank-rates';
import type { PutCurrencyRatesDto } from './currency-rates.controller';
import { PosEventsService } from './events.service';
import { FOREIGN_CODES } from './foreign-cash';
import { lockLists, repriceLists } from './price-lists/foreign-list';

type RateLike = { code: string; rate: unknown; marginBp?: number | null };
const BANK = 'Merkez Bankası';
const text = (rows: RateLike[]) => rows.map((r) => `${r.code} ${Number(r.rate)}${r.marginBp == null ? '' : ` (${BANK} ${r.marginBp / 100}%)`}`).join(', ') || null;
const withMargin = (rate: number, marginBp: number) => Number((rate * (1 + marginBp / 10_000)).toFixed(4));
/** Bundan büyük günlük sıçrama yanlış okunmuş liste olabilir; kendiliğinden yazılmaz. */
const MAX_JUMP = 0.2;
const jumped = (was: number, rate: number) => Math.abs(rate - was) > was * MAX_JUMP;

/** Kur listesinin sürümü: aynı ana birim, döviz ve kurlar aynı değeri verir. */
const revisionOf = (currency: string, rows: RateLike[]) => createHash('sha256').update(`${currency}: ${text(rows) ?? ''}`).digest('hex').slice(0, 16);

const lockRates = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('pos-kur:' || ${businessId}::text, 0))`;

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
  assertCurrencyOpen(next, currency);
  if (await hasMoneyRecords(tx, businessId)) {
    throw new ConflictException({ statusCode: 409, code: 'CURRENCY_IN_USE',
      message: tmsg('Para birimi ilk satış ya da para kaydından sonra değişmez; eski tutarlar başka birimde görünürdü. Başka birimle çalışmak için yeni bir işletme açın.') });
  }
  await tx.posCurrencyRate.updateMany({ where: { businessId, active: true }, data: { active: false } });
  await lockLists(tx, businessId);
  await tx.posPriceListPrice.updateMany({ where: { list: { businessId }, foreignPrice: { not: null } }, data: { foreignPrice: null } });
  await tx.posPriceList.updateMany({ where: { businessId, currency: { not: null } }, data: { currency: null } });
  const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
  if (ids.length) onCommit(() => events.publish(ids, { type: 'menu' }));
}

@Injectable()
export class CurrencyRatesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService, private readonly bank: CentralBankRates) {}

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
    const daily = new Map(this.bank.seen()?.rates.map((r) => [r.code, r.rate]));
    // Çok değiştiği için kendiliğinden yazılmayan kur: yönetici görüp kendisi kaydeder.
    const held = (r: (typeof rates)[number]) => {
      const today = r.marginBp === null ? undefined : daily.get(r.code);
      const rate = today === undefined ? null : withMargin(today, r.marginBp!);
      return rate !== null && jumped(Number(r.rate), rate) ? rate : null;
    };
    return { currency, revision: revisionOf(currency, rates), codes: FOREIGN_CODES.filter((c) => c !== currency), canEdit: access.coversBusiness('POS_MANAGE', businessId), acceptsAuto: true,
      rates: rates.map((r) => ({ code: r.code, rate: Number(r.rate), marginBp: r.marginBp, heldRate: held(r), updatedByName: r.updatedByName, updatedAt: r.updatedAt })) };
  }

  async centralBank(access: Access, businessId: string) {
    const { currency } = await this.get(access, businessId);
    if (currency !== 'TRY') throw new BadRequestException(tmsg('Merkez Bankası kuru yalnız Türk lirasıyla çalışan işletmede kullanılır.'));
    return this.bank.today();
  }

  /** Payı girilmiş kurları günün listesine getirir; değişen işletme sayısını döndürür. */
  async refreshDue(): Promise<number> {
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT pos_auto_rate_account_ids AS id FROM pos_auto_rate_account_ids()`);
    if (!accounts.length) return 0;
    const sheet = await this.bank.today().catch(() => null);
    if (!sheet) { Logger.warn('Merkez Bankası kurları okunamadı; kasadaki kurlar değişmedi.'); return 0; }
    const daily = new Map(sheet.rates.map((r) => [r.code, r.rate]));
    let count = 0;
    for (const { id: accountId } of accounts) {
      const businesses = await this.db.run({ accountId }, (tx) => tx.posCurrencyRate.findMany({ where: { active: true, marginBp: { not: null } }, distinct: ['businessId'], select: { businessId: true } }));
      for (const { businessId } of businesses) {
        const branches = await this.db.run({ accountId }, (tx) => this.refresh(tx, accountId, businessId, daily)).catch(() => { Logger.error('Kasa döviz kuru yeniden denenecek.'); return null; });
        if (!branches) continue;
        count++;
        if (branches.length) this.events.publish(branches, { type: 'menu' });
      }
    }
    return count;
  }

  /** Değişen kur yoksa `null`; varsa haber verilecek şubeler. */
  private async refresh(tx: Tx, accountId: string, businessId: string, daily: Map<string, number>) {
    await lockRates(tx, businessId);
    const business = await tx.business.findUnique({ where: { id: businessId }, select: { currency: true, archivedAt: true } });
    if (!business || business.archivedAt || currencyCode(business.currency) !== 'TRY') return null;
    const old = await tx.posCurrencyRate.findMany({ where: { businessId, active: true }, orderBy: { code: 'asc' } });
    const next = old.map((r) => {
      const today = r.marginBp === null ? undefined : daily.get(r.code);
      if (today === undefined) return r;
      const rate = withMargin(today, r.marginBp!), was = Number(r.rate);
      if (!jumped(was, rate)) return { ...r, rate };
      Logger.warn(`${r.code} kuru bir günde beşte birden fazla değişmiş görünüyor; kendiliğinden yazılmadı.`);
      return r;
    });
    const moved = next.filter((r, i) => Number(r.rate) !== Number(old[i].rate));
    if (!moved.length) return null;
    for (const { id, rate } of moved) await tx.posCurrencyRate.update({ where: { id }, data: { rate, updatedByName: BANK } });
    await lockLists(tx, businessId);
    await repriceLists(tx, businessId, { before: old.filter((o) => o.active) });
    await audit(tx, { accountId, userId: null }, { action: 'pos.currency_rates_updated', entityType: 'Business', entityId: businessId, meta: { businessId, ...changed({ rates: text(old) }, { rates: text(next) }) } });
    return (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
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
      await lockLists(tx, businessId);
      // Kuru kalkan listenin fiyatı eski kurda donardı.
      const stuck = await tx.posPriceList.findMany({ where: { businessId, AND: [{ currency: { not: null } }, { currency: { notIn: rates.map((r) => r.code) } }] }, select: { name: true }, orderBy: { name: 'asc' } });
      if (stuck.length) {
        const lists = stuck.map((l) => l.name);
        throw new ConflictException({ statusCode: 409, code: 'POS_CURRENCY_IN_PRICE_LIST', lists, message: tmsg('Kapatmak istediğiniz dövizle yazılan fiyat listesi var: {listeler}. Önce listenin para birimini değiştirin.', { listeler: lists.join(', ') }) });
      }
      const saved: RateLike[] = [];
      for (const { code, rate, marginBp: given } of rates) {
        const row = old.find((o) => o.code === code);
        const same = !!row?.active && Number(row.rate) === rate;
        // Payı bilmeyen eski ekran kuru değiştirdiyse kur artık elledir.
        const marginBp = given !== undefined ? given : same ? row.marginBp : null;
        if (marginBp !== null && currencyCode(business.currency) !== 'TRY') throw new BadRequestException(tmsg('Merkez Bankası kuru yalnız Türk lirasıyla çalışan işletmede kullanılır.'));
        saved.push({ code, rate, marginBp });
        if (!row) await tx.posCurrencyRate.create({ data: { accountId: access.accountId, businessId, code, rate, marginBp, updatedByName } });
        else if (!same || row.marginBp !== marginBp) await tx.posCurrencyRate.update({ where: { id: row.id }, data: { rate, marginBp, active: true, updatedByName } });
      }
      const closed = old.filter((o) => o.active && !rates.some((r) => r.code === o.code)).map((o) => o.id);
      if (closed.length) await tx.posCurrencyRate.updateMany({ where: { id: { in: closed } }, data: { active: false, updatedByName } });
      await repriceLists(tx, businessId, { before: old.filter((o) => o.active) });
      const next = saved.sort((a, b) => a.code.localeCompare(b.code));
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
