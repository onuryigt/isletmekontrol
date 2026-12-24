/**
 * Kuyruktaki menü ve fiyat değişikliklerini etkilenen şubenin yöneticilerine
 * bildirir: iş başına ve kişi başına tek özet. Birden çok şubeyi yöneten kişi de
 * bir bildirim alır, yalnız kendi şubelerindeki değişikliği görür; değiştiren
 * kişi almaz. Arada geri alınan değişiklik (100 → 110 → 100) bildirilmez.
 *
 * Aynı turda zamanı gelen ileri tarihli fiyatlar da uygulanır: hiçbir kasa
 * menüyü okumasa da fiyat ve bildirimi vaktinde çıkar.
 *
 * Kuyruğa yalnız kurulumda (üretim kipi) kendiliğinden bakılır; testler `run()` çağırır.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { type Lang, t } from '../i18n/dictionary';
import { branchBlocks } from '../modules/branch-policy';
import { NotificationsService } from '../notifications/notifications.service';
import { currencyCode } from '../sales/currency';
import { PosEventsService } from './events.service';
import { membersWithAccess } from './members';
import type { ChangeEntry } from './menu-changes';
import { applyDuePrices } from './price-schedule';

const MINUTE = 60_000;
/** Kuyruğa bakma aralığı (ms). */
const TICK_MS = 15_000;
/** Tek tek düzenleyen kişi bu kadar durunca özet gider. */
export const QUIET_MS = 2 * MINUTE;
/** Hiç durmasa da özet en geç bu kadar bekler. */
export const MAX_WAIT_MS = 10 * MINUTE;
/** Sunucu uzun süre kapalı kaldıysa eski değişiklik artık haber değildir. */
const STALE_MS = 24 * 60 * MINUTE;
/** Tek turda en çok bu kadar iş; kalanı sonraki turda. */
const BATCH = 200;
const LISTED = 5;
const LIST_CHARS = 320;

interface Work {
  scheduled: boolean;
  actorId: string | null;
  actorName: string | null;
  reason: string | null;
  /** Yazım anı (mikrosaniye). */
  at: number;
  branchIds: string[];
  changes: ChangeEntry[];
}
type Change = { itemId: string; channel: string | null; before: number | null; after: number | null };
/** Aynı değişikliği gören şubeler. */
export interface BranchGroup {
  branchIds: string[];
  changes: Change[];
}

/** Satırları şubelere indirger: ilk ve son hâl kalır, başa dönen değişiklik düşer, aynı değişikliği gören şubeler birlikte durur. */
export function foldChanges(rows: Pick<Work, 'at' | 'branchIds' | 'changes'>[]): BranchGroup[] {
  const rowsOf = new Map<string, number[]>();
  rows.forEach((r, i) => r.branchIds.forEach((b) => rowsOf.set(b, [...(rowsOf.get(b) ?? []), i])));
  const groups = new Map<string, { branchIds: string[]; rows: number[] }>();
  for (const [branch, list] of rowsOf) {
    const g = groups.get(list.join());
    if (g) g.branchIds.push(branch);
    else groups.set(list.join(), { branchIds: [branch], rows: list });
  }
  return [...groups.values()].flatMap((g) => {
    const last = new Map<string, Change>();
    // Sıra numarası tek yazımın içindedir; ayrı yazımlar anlarıyla sıralanır.
    const sorted = g.rows.flatMap((i) => rows[i].changes.map((c) => ({ at: rows[i].at, c }))).sort((a, b) => a.at - b.at || a.c[0] - b.c[0]);
    for (const { c: [, itemId, channel, before, after] } of sorted) {
      const key = `${itemId}:${channel ?? ''}`;
      const seen = last.get(key);
      if (seen) seen.after = after;
      else last.set(key, { itemId, channel, before, after });
    }
    const changes = [...last.values()].filter((c) => c.before !== c.after);
    return changes.length ? [{ branchIds: g.branchIds, changes }] : [];
  });
}

@Injectable()
export class MenuChangeNoticesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('MenuChanges');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService, private readonly events: PosEventsService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV !== 'production') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (e) {
      this.logger.error(`Menü değişikliği bildirimi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Zamanı gelen fiyatları uygular, bekleyen işleri bildirir; giden bildirim sayısını döner. `accountId`: yalnız o hesap (testler). */
  async run(opts: { now?: Date; accountId?: string } = {}): Promise<number> {
    const now = opts.now ?? new Date();
    const mine = (r: { accountId: string }) => !opts.accountId || r.accountId === opts.accountId;
    const limit = opts.accountId ? 100_000 : BATCH;
    const due = await this.db.run({}, (tx) => tx.$queryRaw<{ accountId: string; businessId: string }[]>(Prisma.sql`
      SELECT account_id::text AS "accountId", business_id::text AS "businessId" FROM pos_due_price_businesses(${now}::timestamp, ${limit}::integer)`));
    for (const d of due.filter(mine)) await this.guard('İleri tarihli fiyat uygulanamadı', d, () => this.applyPrices(d.accountId, d.businessId, now));

    const works = await this.db.run({}, (tx) => tx.$queryRaw<{ accountId: string; businessId: string; batch: string }[]>(Prisma.sql`
      SELECT account_id::text AS "accountId", business_id::text AS "businessId", batch
      FROM pos_menu_changes_due(${new Date(+now - QUIET_MS)}::timestamp, ${new Date(+now - MAX_WAIT_MS)}::timestamp, ${limit}::integer)`));
    let sent = 0;
    for (const w of works.filter(mine)) sent += (await this.guard('Menü değişikliği bildirilemedi', w, () => this.db.run({ accountId: w.accountId }, (tx) => this.announce(tx, w, now), { timeoutMs: 60_000 }))) ?? 0;
    return sent;
  }

  /** Bir işletmedeki hata ötekilerin bildirimini durdurmaz. */
  private async guard<T>(what: string, w: { businessId: string }, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (e) {
      this.logger.error(`${what} (${w.businessId}): ${(e as Error).message}`);
      return undefined;
    }
  }

  private async applyPrices(accountId: string, businessId: string, now: Date) {
    const branches = await this.db.run({ accountId }, async (tx) => {
      const applied = await applyDuePrices(tx, accountId, businessId, now);
      return applied ? tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true } }) : [];
    }, { timeoutMs: 60_000 });
    if (branches.length) this.events.publish(branches.map((b) => b.id), { type: 'menu' });
  }

  private async announce(tx: Tx, w: { accountId: string; businessId: string; batch: string }, now: Date): Promise<number> {
    // Satırlar alınırken silinir: iki sunucu aynı anda çalışsa da bir kez bildirilir; hata olursa işlemle birlikte geri gelir.
    const rows = await tx.$queryRaw<Work[]>(Prisma.sql`
      DELETE FROM pos_menu_changes WHERE account_id = ${w.accountId}::uuid AND business_id = ${w.businessId}::uuid AND batch = ${w.batch}
      RETURNING scheduled, actor_id::text AS "actorId", actor_name AS "actorName", reason, (extract(epoch FROM created_at) * 1000000)::float8 AS at, branch_ids::text[] AS "branchIds", changes`);
    rows.sort((a, b) => a.at - b.at);
    if (!rows.length || rows.every((r) => r.at / 1000 < +now - STALE_MS)) return 0;
    const account = await tx.account.findUnique({ where: { id: w.accountId } });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, now).status)) return 0;
    const business = await tx.business.findFirst({ where: { id: w.businessId, archivedAt: null }, select: { name: true, currency: true } });
    if (!business) return 0;
    const shut = new Set((await branchBlocks(tx, w.accountId)).filter((b) => b.blocked.includes('POS')).map((b) => b.branchId));
    const branches = new Map((await tx.branch.findMany({ where: { businessId: w.businessId, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } })).filter((b) => !shut.has(b.id)).map((b) => [b.id, b]));
    const groups = foldChanges(rows).map((g) => ({ ...g, branchIds: g.branchIds.filter((b) => branches.has(b)) })).filter((g) => g.branchIds.length);
    if (!groups.length) return 0;

    // Aynı şubeleri gören kişilere aynı metin gider. Kapalı modül yetkiyi de düşürür (membersWithAccess).
    const audiences = new Map<string, { branchIds: string[]; people: string[] }>();
    for (const m of await membersWithAccess(tx, w.accountId)) {
      if (rows.some((r) => r.actorId === m.membershipId)) continue;
      const seen = [...branches.values()].filter((b) => groups.some((g) => g.branchIds.includes(b.id)) && m.access.coversBranch('POS_MANAGE', b)).map((b) => b.id);
      if (!seen.length) continue;
      const a = audiences.get(seen.join());
      if (a) a.people.push(m.membershipId);
      else audiences.set(seen.join(), { branchIds: seen, people: [m.membershipId] });
    }
    if (!audiences.size) return 0;

    const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode(business.currency) });
    const price = (v: number) => money.format(v / 100);
    let sent = 0;
    for (const { branchIds, people } of audiences.values()) {
      const items = new Map<string, Change[]>();
      for (const g of groups) if (g.branchIds.some((b) => branchIds.includes(b))) for (const c of g.changes) items.set(c.itemId, [...(items.get(c.itemId) ?? []), c]);
      const kindOf = (list: Change[]) => (list.every((c) => c.before === null) ? 'added' : list.every((c) => c.after === null) ? 'removed' : 'price');
      const count = { added: 0, removed: 0, price: 0 };
      for (const list of items.values()) count[kindOf(list)] += 1;
      const first = [...items.keys()].slice(0, LISTED);
      const names = new Map((await tx.posMenuItem.findMany({ where: { id: { in: first } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
      const line = (lang: Lang, id: string) => {
        const list = items.get(id)!;
        const same = new Set(list.map((c) => `${c.before}>${c.after}`)).size === 1;
        const [c] = list;
        const name = names.get(id)!;
        if (!same) return t(lang, '{ürün} (şubeye ya da kanala göre değişir)', { ürün: name });
        if (c.after === null) return name;
        return c.before === null ? `${name} ${price(c.after)}` : `${name} ${price(c.before)} → ${price(c.after)}`;
      };
      const list = (lang: Lang) => {
        const out: string[] = [];
        for (const id of first) {
          if (!names.has(id)) continue;
          const text = line(lang, id);
          if (out.length && out.join(', ').length + text.length > LIST_CHARS) break;
          out.push(text);
        }
        const rest = items.size - out.length;
        return out.length ? `${out.join(', ')}${rest ? ` +${rest}` : ''}.` : '';
      };
      const place = branchIds.length === 1 ? branches.get(branchIds[0])!.name : business.name;
      // Başka şubenin işi (nedeni, değiştireni) bu kişiye gösterilmez.
      const seen = rows.filter((r) => r.branchIds.some((b) => branchIds.includes(b)));
      const only = items.size === count.price ? 'price' : items.size === count.added ? 'added' : items.size === count.removed ? 'removed' : null;
      const who = [...new Set(seen.map((r) => r.actorName).filter((x): x is string => !!x))].join(', ');
      const reason = [...new Set(seen.map((r) => r.reason).filter((x): x is string => !!x))].slice(0, 2).join(', ');
      sent += await this.notifications.notifyLocalized(tx, w.accountId, {
        kind: only === 'price' ? 'CATALOG_PRICES_CHANGED' : 'CATALOG_MENU_CHANGED',
        title: (lang) => {
          const v = { n: items.size, yer: place };
          if (only === 'price') return t(lang, 'Fiyat değişti: {n} ürün · {yer}', v);
          if (only === 'added') return t(lang, 'Satışa açıldı: {n} ürün · {yer}', v);
          if (only === 'removed') return t(lang, 'Satıştan kalktı: {n} ürün · {yer}', v);
          return t(lang, 'Menü değişti: {n} ürün · {yer}', v);
        },
        body: (lang) =>
          [
            list(lang),
            only ? '' : t(lang, 'Fiyatı değişen {fiyat}, satışa açılan {yeni}, satıştan kalkan {kalkan}.', { fiyat: count.price, yeni: count.added, kalkan: count.removed }),
            seen.some((r) => r.scheduled) ? t(lang, 'İleri tarihli değişiklik uygulandı.') : '',
            who ? t(lang, 'Değiştiren: {kişi}.', { kişi: who }) : '',
            reason ? t(lang, 'Neden: {neden}', { neden: reason }) : '',
          ].filter(Boolean).join(' '),
        ...(branchIds.length === 1 ? { entityType: 'BRANCH' as const, entityId: branchIds[0] } : {}),
        link: `/panel/satis-ekrani/katalog?isletme=${w.businessId}`,
        branchId: branchIds.length === 1 ? branchIds[0] : null,
        recipients: people,
      });
    }
    return sent;
  }
}
