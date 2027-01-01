import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import type { PrismaService, Tx } from '../db/prisma.service';
import { walletTotals } from '../loyalty/loyalty-pool';
import { tierIndex, tierSetAt, tiersApply, tierSpends } from '../loyalty/loyalty-tiers';
import { memberOfRef, REF_MEMBER_ID, SALE_MEMBER_ID, SALE_MEMBER_JOIN } from '../loyalty/sale-member';
import { appUrl } from '../mail/mail';
import { isModuleEnabled } from '../modules/module-state';
import { dayIn } from '../workforce/dates';
import { tierOf } from './loyalty-products';
import { moneyText } from './money';
import { t } from '../i18n/dictionary';
import { accountLanguage, type Lang } from '../i18n/language';

/** Doğrulama bağlantısı 7 gün geçerli; aynı üyeye en erken 60 saniyede bir yeniden gönderilir. */
export const VERIFY_TTL_SEC = 7 * 86_400;
export const VERIFY_COOLDOWN_MS = 60_000;

const key = () => {
  const k = process.env.JWT_SECRET;
  if (!k || k.length < 32) throw new Error('E-posta doğrulaması için sunucu anahtarı gerekli.');
  return k;
};

/** Adresin kısa özeti: jeton adresi taşımaz, ama adres değişince eski bağlantı geçersizleşir. */
export const emailDigest = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24);

const sign = (body: string) => createHmac('sha256', key()).update('sadakat-eposta:' + body).digest('base64url');

export function emailToken(accountId: string, memberId: string, email: string, now = Date.now()) {
  const body = [accountId, memberId, emailDigest(email), Math.floor(now / 1000) + VERIFY_TTL_SEC].join('.');
  return body + '.' + sign(body);
}

export function readEmailToken(raw = '', now = Date.now()) {
  const invalid = () => new ForbiddenException('Doğrulama bağlantısı geçersiz ya da süresi dolmuş.');
  if (raw.length > 220) throw invalid();
  const parts = raw.split('.');
  if (parts.length !== 5) throw invalid();
  const body = parts.slice(0, 4).join('.');
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(parts[4]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid();
  const [accountId, memberId, digest, exp] = parts;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < now) throw invalid();
  return { accountId, memberId, digest };
}

/** Kampanya iletisi gönderilebilir mi: izin var ve (doğrulama zorunluysa) adres doğrulanmış. */
export const campaignReady = (w: { consentAt: Date | string | null; verifiedAt: Date | string | null } | null | undefined, verifyEmail: boolean) =>
  !!w?.consentAt && (!verifyEmail || !!w.verifiedAt);

// ---------------------------------------------------------------------------
// Kural tabanlı uyarılar
// ---------------------------------------------------------------------------

export const FLAG_RULES = {
  RAPID_REDEEM: 'Bir saat içinde üç ya da daha çok harcama',
  MANY_EARN: 'Aynı gün dört ya da daha çok kazanım',
  NIGHT: 'Gece 01:00–05:00 arasında işlem',
  BIG_ADJUST: 'Eşik üstü elle düzeltme',
  REJECTED: 'Aynı gün üç ya da daha çok reddedilen kullanım',
  FREQUENT_CANCEL: '30 gün içinde üç ya da daha çok iptal veya iade',
} as const;
export type FlagRule = keyof typeof FLAG_RULES;

export interface Flag {
  memberId: string;
  rule: FlagRule;
  windowKey: string;
  count: number;
  firstAt: Date;
  lastAt: Date;
}

/** `tz`: hareketin şubesinin saat dilimi; gün ve gece kuralları o saatle işler. */
type TxRow = { id: string; memberId: string; kind: string; points: number; createdAt: Date; tz?: string };

/** Üyenin iptal ya da iade edilen işlemi. `key` aynı adisyonun olaylarını birleştirir. */
export interface CancelRow { memberId: string; key: string; at: Date; tz?: string }

const TZ = 'Europe/Istanbul';
const clocks = new Map<string, Intl.DateTimeFormat>();
function hourIn(d: Date, timeZone = TZ) {
  let clock = clocks.get(timeZone);
  if (!clock) clocks.set(timeZone, (clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' })));
  return Number(clock.format(d));
}

export const CANCEL_DAYS = 30;
const CANCEL_COUNT = 3;

/**
 * 30 gün içinde üç ayrı adisyonu iptal ya da iade edilen üye. Adisyon ilk olayıyla
 * bir kez sayılır. Üye başına tek uyarı çıkar: aralıktaki son taşma. Yeni bir iptal
 * uyarıyı (yeni günüyle) yeniden açar, incelenmiş gün kapalı kalır.
 */
export function detectCancels(rows: CancelRow[], from: Date): Flag[] {
  const byMember = new Map<string, Map<string, CancelRow>>();
  for (const r of [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const mine = byMember.get(r.memberId) ?? new Map<string, CancelRow>();
    if (!mine.has(r.key)) mine.set(r.key, r);
    byMember.set(r.memberId, mine);
  }
  return [...byMember].flatMap(([memberId, mine]): Flag[] => {
    const list = [...mine.values()];
    for (let i = list.length - 1; i >= CANCEL_COUNT - 1 && list[i].at >= from; i--) {
      const win = list.slice(0, i + 1).filter((r) => list[i].at.getTime() - r.at.getTime() <= CANCEL_DAYS * 86_400_000);
      if (win.length >= CANCEL_COUNT) return [{ memberId, rule: 'FREQUENT_CANCEL', windowKey: dayIn(list[i].at, list[i].tz ?? TZ), count: win.length, firstAt: win[0].at, lastAt: list[i].at }];
    }
    return [];
  });
}

/**
 * Hareketlerden uyarı üretir (saf işlev; testlerde doğrudan sınanır). Her uyarı
 * üye × kural × dönem (gün ya da hareket) başına tektir; inceleme kararı bu
 * anahtara yazılır.
 */
export function detectFlags(rows: TxRow[], rejections: { memberId: string; createdAt: Date; tz?: string }[], adjustLimit: number): Flag[] {
  const flags: Flag[] = [];
  const byMemberDay = new Map<string, TxRow[]>();
  for (const r of rows) {
    const k = r.memberId + '|' + dayIn(r.createdAt, r.tz ?? TZ);
    byMemberDay.set(k, [...(byMemberDay.get(k) ?? []), r]);
    if (r.kind === 'ADJUST' && Math.abs(r.points) >= adjustLimit) {
      flags.push({ memberId: r.memberId, rule: 'BIG_ADJUST', windowKey: r.id, count: 1, firstAt: r.createdAt, lastAt: r.createdAt });
    }
  }
  for (const [k, list] of byMemberDay) {
    const [memberId, day] = k.split('|');
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const redeems = sorted.filter((r) => r.kind === 'REDEEM');
    let best: TxRow[] = [];
    for (let i = 0; i < redeems.length; i++) {
      const win = redeems.filter((r) => r.createdAt.getTime() >= redeems[i].createdAt.getTime() && r.createdAt.getTime() - redeems[i].createdAt.getTime() <= 3_600_000);
      if (win.length > best.length) best = win;
    }
    if (best.length >= 3) flags.push({ memberId, rule: 'RAPID_REDEEM', windowKey: day, count: best.length, firstAt: best[0].createdAt, lastAt: best[best.length - 1].createdAt });
    const earns = sorted.filter((r) => r.kind === 'EARN');
    if (earns.length >= 4) flags.push({ memberId, rule: 'MANY_EARN', windowKey: day, count: earns.length, firstAt: earns[0].createdAt, lastAt: earns[earns.length - 1].createdAt });
    const night = sorted.filter((r) => (r.kind === 'EARN' || r.kind === 'REDEEM') && hourIn(r.createdAt, r.tz) >= 1 && hourIn(r.createdAt, r.tz) < 5);
    if (night.length) flags.push({ memberId, rule: 'NIGHT', windowKey: day, count: night.length, firstAt: night[0].createdAt, lastAt: night[night.length - 1].createdAt });
  }
  const rejected = new Map<string, Date[]>();
  for (const r of rejections) {
    const k = r.memberId + '|' + dayIn(r.createdAt, r.tz ?? TZ);
    rejected.set(k, [...(rejected.get(k) ?? []), r.createdAt]);
  }
  for (const [k, list] of rejected) {
    if (list.length < 3) continue;
    const [memberId, day] = k.split('|');
    const sorted = list.sort((a, b) => a.getTime() - b.getTime());
    flags.push({ memberId, rule: 'REJECTED', windowKey: day, count: list.length, firstAt: sorted[0], lastAt: sorted[sorted.length - 1] });
  }
  return flags.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
}

/** Eşik verilmemişse büyük düzeltme sayılan değer: damgada 10, puanda 500 TL. */
export const defaultAdjustLimit = (type: string | null | undefined) => (type === 'STAMP' ? 10 : 50_000);

/** Üyelerin iptal ve iadeleri: iade ve iptal fişleri, iptal edilen adisyonlar, silinen sadakat ödemeleri. Taşınıp boşalan adisyon iptal sayılmaz. */
async function cancelsFor(tx: Tx, businessId: string, branchIds: string[], range: { gte: Date; lt: Date }): Promise<(CancelRow & { branchId: string })[]> {
  if (!branchIds.length) return [];
  const from = new Date(range.gte.getTime() - CANCEL_DAYS * 86_400_000);
  return tx.$queryRaw<(CancelRow & { branchId: string })[]>(Prisma.sql`
    SELECT x.member_id AS "memberId", x.key::text AS key, x.at, x.branch_id AS "branchId" FROM (
      SELECT ${SALE_MEMBER_ID} AS member_id, COALESCE(t.id, s.id) AS key, s.sold_at AS at, s.branch_id
      FROM sales s ${SALE_MEMBER_JOIN}
      WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND s.sold_at >= ${from} AND s.sold_at < ${range.lt}
        AND ((s.type = 'RETURN' AND s.status = 'COMPLETED') OR (s.status = 'CANCELLED' AND src.kind <> 'POS'))
      UNION ALL
      SELECT COALESCE((t.loyalty_snapshot->>'memberId')::uuid, ${REF_MEMBER_ID}), t.id, t.closed_at, t.branch_id
      FROM pos_tickets t
      ${memberOfRef(Prisma.sql`t`, Prisma.sql`t.customer_ref`, Prisma.sql`t.opened_at`)}
      WHERE t.branch_id = ANY(${branchIds}::uuid[]) AND t.status = 'CANCELLED' AND t.cancelled_by_name IS NOT NULL AND t.closed_at >= ${from} AND t.closed_at < ${range.lt}
      UNION ALL
      SELECT l.member_id, t.id, p.voided_at, t.branch_id
      FROM loyalty_transactions l
      JOIN pos_ticket_payments p ON p.account_id = l.account_id AND p.loyalty_tx_id = l.id AND p.status = 'VOIDED' AND p.voided_at >= ${from} AND p.voided_at < ${range.lt}
      JOIN pos_tickets t ON t.account_id = p.account_id AND t.id = p.ticket_id
      WHERE l.business_id = ${businessId}::uuid AND l.kind = 'REDEEM' AND l.reversed_at IS NOT NULL AND l.created_at >= ${from} AND l.created_at < ${range.lt}
    ) x
    WHERE x.member_id IS NOT NULL
    ORDER BY x.at DESC LIMIT 20000`);
}

export async function flagsFor(tx: Tx, businessId: string, range: { gte: Date; lt: Date }, program: { type: string; adjustApprovalLimit: number | null } | null, lang: Lang = 'tr') {
  const branches = await tx.branch.findMany({ where: { businessId }, select: { id: true, timezone: true, business: { select: { timezone: true } } } });
  const own = branches[0]?.business.timezone ?? TZ;
  const zone = new Map(branches.map((b) => [b.id, b.timezone ?? own]));
  /** Şubenin saati; şubesiz harekette işletmenin saati. */
  const zoned = <T extends { branchId: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, tz: zone.get(r.branchId ?? '') ?? own }));
  const rows = await tx.loyaltyTransaction.findMany({
    where: { businessId, reversedAt: null, createdAt: { gte: range.gte, lt: range.lt }, kind: { in: ['EARN', 'REDEEM', 'ADJUST'] } },
    select: { id: true, memberId: true, kind: true, points: true, createdAt: true, branchId: true },
    take: 50_000,
  });
  const rejections = await tx.posLoyaltyRejection.findMany({
    where: { member: { businessId }, createdAt: { gte: range.gte, lt: range.lt } },
    select: { memberId: true, createdAt: true, branchId: true },
    take: 20_000,
  });
  const cancels = await cancelsFor(tx, businessId, branches.map((b) => b.id), range);
  const flags = [
    ...detectFlags(zoned(rows), zoned(rejections), program?.adjustApprovalLimit ?? defaultAdjustLimit(program?.type)),
    ...detectCancels(zoned(cancels), range.gte),
  ].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  const ids = [...new Set(flags.map((f) => f.memberId))];
  const [members, reviews] = ids.length ? await Promise.all([
    tx.loyaltyMember.findMany({ where: { id: { in: ids }, businessId }, select: { id: true, name: true, code: true, frozenAt: true, deletedAt: true } }),
    tx.loyaltyFraudReview.findMany({ where: { businessId, memberId: { in: ids } } }),
  ]) : [[], []];
  const memberOf = new Map(members.map((m) => [m.id, m]));
  const reviewOf = new Map(reviews.map((r) => [r.memberId + '|' + r.rule + '|' + r.windowKey, r]));
  return flags.flatMap((f) => {
    const m = memberOf.get(f.memberId);
    if (!m || m.deletedAt) return [];
    const r = reviewOf.get(f.memberId + '|' + f.rule + '|' + f.windowKey);
    return [{
      ...f, ruleLabel: t(lang, FLAG_RULES[f.rule]), memberName: m.name, memberCode: m.code, frozen: !!m.frozenAt,
      review: r ? { status: r.status, note: r.note, by: r.reviewedByName, at: r.createdAt } : null,
    }];
  });
}

// ---------------------------------------------------------------------------
// İçgörüler
// ---------------------------------------------------------------------------

const DORMANT_DAYS = 60;

export async function insightsFor(tx: Tx, businessId: string, program: { type: string; adjustApprovalLimit: number | null } | null, verifyEmail: boolean, now = new Date()) {
  const stamp = program?.type === 'STAMP';
  // Bekleyen bakiye, kendi programı olan şubelerdeki bakiyeyi de içerir.
  const wallets = await walletTotals(tx, businessId);
  const rows = await tx.loyaltyMember.findMany({
    where: { businessId, deletedAt: null },
    select: { id: true, accountId: true, earnedTotal: true, balance: true, lastVisitAt: true, createdAt: true, archivedAt: true, frozenAt: true, visitCount: true, posWallet: { select: { consentAt: true, verifiedAt: true, email: true } } },
    take: 100_000,
  });
  const members = wallets.size ? rows.map((m) => ({ ...m, balance: m.balance + (wallets.get(m.id) ?? 0) })) : rows;
  const live = members.filter((m) => !m.archivedAt);
  // İşletmenin yazdığı kademe varsa dağılım onunla, yoksa bugünkü sabit kademelerle.
  const custom = program && live.length && tiersApply(program.type) ? await tierSetAt(tx, { businessId }, now) : null;
  const spends = custom ? await tierSpends(tx, { accountId: live[0].accountId, businessId }, null, custom.resetMonths, now) : null;
  const labels = custom ? custom.tiers.map((x) => x.name) : ['Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas'];
  const tiers = labels.map((name) => ({ name, members: 0, balance: 0 }));
  for (const m of live) {
    const t = custom ? tiers[tierIndex(custom.tiers, spends!.get(m.id) ?? 0)] : tiers.find((x) => x.name === tierOf(m.earnedTotal, stamp).name)!;
    t.members += 1;
    t.balance += m.balance;
  }
  const dormantCut = now.getTime() - DORMANT_DAYS * 86_400_000;
  const dormant = live.filter((m) => m.balance > 0 && (m.lastVisitAt ?? m.createdAt).getTime() < dormantCut);
  const oneVisit = live.filter((m) => m.visitCount === 1).length;
  const withEmail = live.filter((m) => m.posWallet?.email).length;
  const verified = live.filter((m) => m.posWallet?.email && m.posWallet.verifiedAt).length;
  const ready = live.filter((m) => campaignReady(m.posWallet, verifyEmail)).length;
  const [pendingAdjust, newMembers30] = await Promise.all([
    tx.loyaltyAdjustRequest.count({ where: { businessId, status: 'PENDING' } }),
    tx.loyaltyMember.count({ where: { businessId, deletedAt: null, createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } }),
  ]);
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
  const unit = (n: number) => (stamp ? n.toLocaleString('tr-TR') + ' damga' : moneyText(n, currency) + ' puan');
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
  const notes: { tone: 'info' | 'warning' | 'success'; text: string }[] = [];
  if (!live.length) notes.push({ tone: 'info', text: 'Henüz üye yok. Kasada müşterinin telefonunu girin ya da katılım QR kodunu masalara koyun.' });
  if (dormant.length) notes.push({ tone: 'warning', text: `${dormant.length} üye ${DORMANT_DAYS} günden uzun süredir gelmedi; toplam ${unit(dormant.reduce((a, m) => a + m.balance, 0))} bekliyor. Geri çağırma kampanyası için iyi bir liste.` });
  if (live.length >= 5 && pct(oneVisit, live.length) >= 50) notes.push({ tone: 'warning', text: `Üyelerin %${pct(oneVisit, live.length)} kadarı yalnız bir kez geldi. İkinci ziyarete küçük bir ödül eklemeyi düşünün.` });
  if (withEmail) notes.push({ tone: verified === withEmail ? 'success' : 'info', text: `E-posta bırakan ${withEmail} üyeden ${verified} tanesi adresini doğruladı; ${ready} üyeye kampanya iletisi gönderilebilir.` });
  if (pendingAdjust) notes.push({ tone: 'warning', text: `${pendingAdjust} bakiye düzeltmesi ikinci yönetici onayını bekliyor.` });
  if (live.length && tiers[0].members === live.length && live.length >= 10) notes.push({ tone: 'info', text: 'Bütün üyeler ilk kademede. Kademe atlamayı kolaylaştıran bir kampanya bağlılığı artırır.' });
  return {
    totals: {
      members: live.length, archived: members.length - live.length, frozen: live.filter((m) => m.frozenAt).length,
      withBalance: live.filter((m) => m.balance !== 0).length, balance: live.reduce((a, m) => a + m.balance, 0),
      newMembers30, withEmail, verified, campaignReady: ready, pendingAdjust,
    },
    tiers,
    dormant: { days: DORMANT_DAYS, members: dormant.length, balance: dormant.reduce((a, m) => a + m.balance, 0) },
    notes,
  };
}

// ---------------------------------------------------------------------------
// Ortak: yetki ve e-posta doğrulaması
// ---------------------------------------------------------------------------

/** Yetki, modül ve işletme denetimiyle kasa sadakat işlemi (kasa sadakat denetleyicileri ortak kullanır). */
export function runLoyalty<T>(db: PrismaService, access: Access, businessId: string, work: (tx: Tx) => Promise<T>, timeoutMs?: number) {
  if (!access.coversBusiness('LOYALTY_MANAGE', businessId)) throw new ForbiddenException('İşletmenin sadakat yetkisi gerekli.');
  return db.run(access, async (tx) => {
    if (!await isModuleEnabled(tx, 'POS') || !await isModuleEnabled(tx, 'LOYALTY')) throw new ForbiddenException('Satış ekranı ve sadakat açık olmalı.');
    if (!await tx.business.findFirst({ where: { id: businessId, archivedAt: null } })) throw new NotFoundException('İşletme bulunamadı.');
    return work(tx);
  }, { timeoutMs });
}

/** Doğrulama zorunlu mu (kasa sadakat kurulumundaki anahtar). */
export async function verifyEmailRequired(tx: Tx, businessId: string) {
  const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { loyaltyRules: true } });
  return !!(policy?.loyaltyRules as { verifyEmail?: boolean } | null)?.verifyEmail;
}

/** Doğrulama iletisini hazırlar (işlem içinde); gönderim işlem dışında yapılır. */
export async function prepareVerification(tx: Tx, access: Access, businessId: string, memberId: string) {
  const member = await tx.loyaltyMember.findFirst({ where: { id: memberId, businessId, deletedAt: null }, select: { id: true, code: true, posWallet: true } });
  if (!member) throw new NotFoundException('Üye bulunamadı.');
  const wallet = member.posWallet;
  if (!wallet?.email) throw new BadRequestException('Üyenin kayıtlı e-postası yok.');
  if (wallet.verifiedAt) return { status: 'already' as const };
  if (wallet.verifySentAt && Date.now() - wallet.verifySentAt.getTime() < VERIFY_COOLDOWN_MS) {
    return { status: 'cooldown' as const, retryAfterSec: Math.ceil((wallet.verifySentAt.getTime() + VERIFY_COOLDOWN_MS - Date.now()) / 1000) };
  }
  await tx.posMemberWallet.update({ where: { accountId_memberId: { accountId: access.accountId, memberId } }, data: { verifySentAt: new Date() } });
  const business = await tx.business.findUnique({ where: { id: businessId }, select: { name: true } });
  await audit(tx, access, { action: 'loyalty.email_verification_sent', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: member.code } });
  const link = appUrl() + '/sadakat/eposta#' + emailToken(access.accountId, memberId, wallet.email);
  return { status: 'send' as const, to: wallet.email, business: business?.name ?? '', link, lang: await accountLanguage(tx, access.accountId) };
}

/** Üyeye giden doğrulama e-postası; dil işletmenin (hesabın) varsayılan dilidir. Türkçede metin eskisiyle bayt bayt aynı. */
export function verificationMail(p: { to: string; business: string; link: string; lang?: Lang }) {
  const lang: Lang = p.lang ?? 'tr';
  return {
    to: p.to,
    subject: p.business ? t(lang, '{business}: e-posta adresinizi doğrulayın', { business: p.business }) : t(lang, 'Sadakat kartı: e-posta adresinizi doğrulayın'),
    text: [
      t(lang, 'Merhaba,'),
      '',
      t(lang, '{business} sadakat kartınıza bu e-posta adresi eklendi. Adresin size ait olduğunu doğrulamak için bağlantıyı açın:', { business: p.business || t(lang, 'İşletme') }),
      p.link,
      '',
      t(lang, 'Bağlantı 7 gün geçerlidir. Bu isteği siz yapmadıysanız iletiyi yok sayın; adresiniz doğrulanmış sayılmaz ve size kampanya iletisi gönderilmez.'),
    ].join('\n'),
  };
}

