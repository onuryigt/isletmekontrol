/**
 * Müşteri uygulaması (k-mobil). Telefona kurulan web uygulaması (`/uye`):
 * üye girişi, kart ve puan, kampanyalar, hikâye ve slider, açılış duyurusu,
 * sipariş geçmişi, üyeden üyeye puan hediyesi, tarayıcı bildirimi ve
 * uygulamadan ödeme (sahte sağlayıcı). Panel tarafı içerik, bildirim
 * kampanyası ve gönderim kaydını yönetir.
 *
 * Uygulama bağlantısı sadakat katılım bağlantısıyla aynı imzalı belirteci
 * kullanır (`hesap.işletme.imza`); üye oturumu `hesap.oturum.gizli` biçimindedir
 * ve sunucuda yalnız gizlinin özeti saklanır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { actorName } from '../finance/finance-common';
import { applyTx, requireLoyalty } from '../loyalty/loyalty.service';
import { newMemberCode } from '../loyalty/loyalty';
import { loadModuleState } from '../modules/module-state';
import { asciiOnly, codeHash, codeMatches, newPhoneCode, smsText } from '../phone/phone-code';
import { SMS_SENDER, SmsSender } from '../phone/sms';
import { joinScope, joinToken } from '../pos/loyalty-join.controller';
import { REFUND_LOCK_MS } from '../pos/refund-rule';
import { normalizeMemberCode, normalizeMobile, phoneRefHash } from '../sales/customer-ref';
import { MOBILE_PAY_PROVIDER, MobilePayProvider, requireMobilePay } from './mobile-pay';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { allowedEndpoint, generatePushKeys, MOBILE_PUSH_SENDER, PushKeys, PushSender } from './web-push';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';

const SESSION_MS = 90 * 86_400_000;
const CODE_TTL_MS = 5 * 60_000;
const CODE_COOLDOWN_MS = 60_000;
const CODES_PER_HOUR = 5;
const MAX_CODE_ATTEMPTS = 5;
/** Hediye sınırları: üye başına günde en çok 3 hediye. */
export const GIFTS_PER_DAY = 3;
/** Kuyruktan bir seferde işlenen üye sayısı. */
export const QUEUE_BATCH = 500;
export type NotifyKind = 'CAMPAIGN' | 'GIFT' | 'AUTO' | 'REPLY' | 'REDEMPTION' | 'ORDER';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE = ['LOYALTY_MANAGE'] as const;

export type ContentKind = 'STORY' | 'SLIDER' | 'POPUP';
export interface ContentInput {
  kind: ContentKind;
  title: string;
  body?: string | null;
  imageUrl?: string | null;
  frames?: { imageUrl: string; caption?: string | null }[] | null;
  linkUrl?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  sortOrder?: number;
  active?: boolean;
}
export interface CampaignInput {
  title: string;
  body: string;
  url?: string | null;
  audience: 'ALL' | 'MIN_BALANCE' | 'INACTIVE';
  audienceValue?: number | null;
}

const sha = (s: string) => createHash('sha256').update(s).digest();
const secretKey = () => {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Uygulama için sunucu anahtarı gerekli.');
  return key;
};

export function parseSession(raw = ''): { accountId: string; id: string; secret: string } {
  const [accountId, id, secret] = raw.split('.');
  if (!accountId || !id || !secret || !UUID.test(accountId) || !UUID.test(id) || secret.length !== 43) throw new UnauthorizedException({ statusCode: 401, code: 'MEMBER_SESSION', message: 'Oturum geçersiz. Yeniden giriş yapın.' });
  return { accountId, id, secret };
}

/** Bildirim açılışını kaydetmek için imzalı belirteç (hizmet çalışanı oturum bilmez). */
export function openToken(accountId: string, deliveryId: string) {
  return `${accountId}.${deliveryId}.${createHmac('sha256', secretKey()).update('mobil-acilma:' + accountId + '.' + deliveryId).digest('base64url')}`;
}
function readOpenToken(raw = '') {
  const [accountId, deliveryId] = raw.split('.');
  if (!accountId || !deliveryId || !UUID.test(accountId) || !UUID.test(deliveryId)) return null;
  const expected = Buffer.from(openToken(accountId, deliveryId));
  return expected.length === Buffer.byteLength(raw) && timingSafeEqual(expected, Buffer.from(raw)) ? { accountId, deliveryId } : null;
}

/** Görsel: https adresi ya da en çok ~400 KB'lık data:image. */
function cleanImage(v: string | null | undefined): string | null {
  const s = v?.trim();
  if (!s) return null;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 550_000) return s;
  if (/^https:\/\/[^\s]+$/.test(s) && s.length <= 2000) return s;
  throw new BadRequestException('Görsel https adresi ya da 400 KB altında bir resim olmalı.');
}
function cleanLink(v: string | null | undefined): string | null {
  const s = v?.trim();
  if (!s) return null;
  if ((/^https:\/\/[^\s]+$/.test(s) || /^\/[^\s/][^\s]*$/.test(s)) && s.length <= 2000) return s;
  throw new BadRequestException('Bağlantı https ile ya da / ile başlamalı.');
}
const day = (v: string | null | undefined) => (v ? new Date(v) : null);

const live = (now: Date) => ({ active: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] });

@Injectable()
export class MobileAppService {
  constructor(
    private readonly db: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(MOBILE_PUSH_SENDER) readonly push: PushSender,
    @Inject(MOBILE_PAY_PROVIDER) readonly pay: MobilePayProvider,
  ) {}

  // ---------- Ortak ----------

  /** Hesap açık, sadakat modülü ve işletmenin programı etkin olmalı. */
  async open(tx: Tx, accountId: string, businessId: string) {
    const account = await tx.account.findUnique({ where: { id: accountId }, select: { status: true, trialEndsAt: true, accessEndsAt: true, deletionScheduledFor: true } });
    const closed = () => new NotFoundException({ statusCode: 404, code: 'APP_CLOSED', message: 'Uygulama şu anda açık değil.' });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account).status)) throw closed();
    const { active } = await loadModuleState(tx, accountId);
    const business = await tx.business.findFirst({ where: { accountId, id: businessId, archivedAt: null }, select: { id: true, name: true } });
    const program = await tx.loyaltyProgram.findFirst({ where: { accountId, businessId, active: true } });
    if (!business || !program || !active.includes('LOYALTY')) throw closed();
    return { business, program };
  }

  /**
   * Bildirim imza anahtarı. Özel anahtar veritabanında depodaki sır şifreleme yardımcısıyla
   * (AES-256-GCM, hesaba bağlı ek doğrulama verisi) şifreli durur; ilk turdan kalan düz kayıt
   * ilk kullanımda şifrelenir.
   */
  private async keys(tx: Tx, accountId: string): Promise<PushKeys> {
    const aad = 'mobil-push:' + accountId;
    let row = await tx.mobilePushKey.findUnique({ where: { accountId } });
    if (!row) {
      const fresh = generatePushKeys();
      await tx.mobilePushKey.createMany({ data: [{ accountId, publicKey: fresh.publicKey, privateKey: sealConnectionSecret(aad, fresh.privateKey) }], skipDuplicates: true });
      row = (await tx.mobilePushKey.findUnique({ where: { accountId } }))!;
    }
    if (!row.privateKey.startsWith('p1.')) {
      await tx.mobilePushKey.update({ where: { accountId }, data: { privateKey: sealConnectionSecret(aad, row.privateKey) } });
      return { publicKey: row.publicKey, privateKey: row.privateKey };
    }
    return { publicKey: row.publicKey, privateKey: openConnectionSecret<string>(aad, row.privateKey) };
  }

  private async newSession(tx: Tx, member: { id: string; accountId: string; businessId: string }, method: 'JOIN' | 'SMS') {
    const secret = randomBytes(32).toString('base64url');
    const id = randomUUID();
    await tx.mobileMemberSession.create({ data: { id, accountId: member.accountId, businessId: member.businessId, memberId: member.id, method, tokenHash: sha(secret).toString('hex'), expiresAt: new Date(Date.now() + SESSION_MS) } });
    return `${member.accountId}.${id}.${secret}`;
  }

  /** Oturumu doğrular ve işi hesabın bağlamında çalıştırır. */
  member<T>(raw: string | undefined, work: (tx: Tx, ctx: Awaited<ReturnType<MobileAppService['memberCtx']>>) => Promise<T>) {
    const s = parseSession(raw);
    return this.db.run({ accountId: s.accountId }, async (tx) => work(tx, await this.memberCtx(tx, s)));
  }

  private async memberCtx(tx: Tx, s: ReturnType<typeof parseSession>) {
    const invalid = () => new UnauthorizedException({ statusCode: 401, code: 'MEMBER_SESSION', message: 'Oturum geçersiz. Yeniden giriş yapın.' });
    const session = await tx.mobileMemberSession.findUnique({ where: { id: s.id } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw invalid();
    const a = Buffer.from(session.tokenHash, 'hex');
    const b = sha(s.secret);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw invalid();
    const member = await tx.loyaltyMember.findUnique({ where: { id: session.memberId } });
    if (!member || member.deletedAt || member.archivedAt) throw invalid();
    const { business, program } = await this.open(tx, s.accountId, member.businessId);
    const now = new Date();
    const today = new Date(now.toISOString().slice(0, 10));
    if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() > 3_600_000 || session.lastSeenAt < today) {
      await tx.mobileMemberSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
      // Rapor: günlük etkin üye.
      await tx.mobileActivityDay.createMany({ data: [{ accountId: member.accountId, businessId: member.businessId, memberId: member.id, day: today }], skipDuplicates: true });
    }
    return { session, member, business, program };
  }

  // ---------- Uygulama (müşteri) ----------

  async home(appToken: string | undefined) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      const { business, program } = await this.open(tx, accountId, businessId);
      const now = new Date();
      const contents = await tx.mobileContent.findMany({ where: { businessId, ...live(now) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 60 });
      const shape = (c: (typeof contents)[number]) => ({ id: c.id, title: c.title, body: c.body, imageUrl: c.imageUrl, frames: (c.frames as { imageUrl: string; caption?: string }[] | null) ?? [], linkUrl: c.linkUrl, updatedAt: c.updatedAt });
      const promos = await tx.posPromotion.findMany({
        where: { businessId, active: true, archivedAt: null, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] },
        orderBy: [{ priority: 'desc' }, { name: 'asc' }],
        take: 30,
        select: { id: true, name: true, description: true, endsAt: true, weekdays: true, dailyStart: true, dailyEnd: true, applyMode: true, couponCode: true, requireCustomer: true },
      });
      const keys = await this.keys(tx, accountId);
      return {
        business: business.name,
        program: { name: program.name, type: program.type, stampThreshold: program.stampThreshold, stampReward: program.stampReward, codeFormat: program.codeFormat, cardTitle: program.cardTitle, earnRateBp: program.earnRateBp, discountRateBp: program.discountRateBp },
        stories: contents.filter((c) => c.kind === 'STORY').map(shape),
        sliders: contents.filter((c) => c.kind === 'SLIDER').map(shape),
        popup: contents.filter((c) => c.kind === 'POPUP').map(shape)[0] ?? null,
        campaigns: promos.map((p) => ({ id: p.id, name: p.name, description: p.description, endsAt: p.endsAt, weekdays: p.weekdays, dailyStart: p.dailyStart, dailyEnd: p.dailyEnd, membersOnly: p.requireCustomer, couponCode: p.applyMode === 'COUPON' ? p.couponCode : null })),
        pushPublicKey: keys.publicKey,
        smsLogin: this.sms.enabled,
        payments: this.pay.driver,
      };
    });
  }

  /** Hikâye ya da duyuru açıldı: görüntülenme sayısı. */
  async viewed(appToken: string | undefined, id: string) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      await this.open(tx, accountId, businessId);
      // Ham SQL: Prisma'nın güncellemesi updatedAt'i de değiştirir; telefon "görüldü" kaydını o değerle tutar.
      const counted = await tx.$executeRaw`UPDATE mobile_contents SET view_count = view_count + 1
        WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid AND id = ${id}::uuid AND kind IN ('STORY', 'POPUP')`;
      if (counted) {
        // Rapor: günlük görüntülenme.
        await tx.$executeRaw`INSERT INTO mobile_content_view_days (account_id, business_id, content_id, day, views)
          VALUES (${accountId}::uuid, ${businessId}::uuid, ${id}::uuid, (now() AT TIME ZONE 'UTC')::date, 1)
          ON CONFLICT (account_id, content_id, day) DO UPDATE SET views = mobile_content_view_days.views + 1`;
      }
      return { counted: counted > 0 };
    });
  }

  async join(appToken: string | undefined, name: string) {
    const scope = joinScope(appToken);
    const clean = name.trim();
    if (clean.length < 2) throw new BadRequestException('En az iki karakterlik bir ad girin.');
    return this.db.run({ accountId: scope.accountId }, async (tx) => {
      await this.open(tx, scope.accountId, scope.businessId);
      for (let i = 0; i < 5; i++) {
        const code = newMemberCode();
        const exists = await tx.loyaltyMember.findFirst({ where: { businessId: scope.businessId, code }, select: { id: true } });
        if (exists) continue;
        const member = await tx.loyaltyMember.create({ data: { ...scope, code, name: clean, consentAt: new Date(), createdByName: 'Müşteri uygulaması' } });
        return { code, session: await this.newSession(tx, member, 'JOIN') };
      }
      throw new BadRequestException('Kart oluşturulamadı. Yeniden deneyin.');
    });
  }

  /** Telefonla giriş: kayıtlı numaraya SMS kodu. Numara kayıtlı değilse de aynı yanıt döner. */
  async requestCode(appToken: string | undefined, rawPhone: string) {
    const scope = joinScope(appToken);
    if (!this.sms.enabled) throw new ConflictException({ statusCode: 409, code: 'SMS_DISABLED', message: 'Telefonla giriş kapalı. Uygulamadan üye olun.' });
    const phone = normalizeMobile(rawPhone);
    if (!phone) throw new BadRequestException('Geçerli bir cep telefonu girin.');
    const prepared = await this.db.run({ accountId: scope.accountId }, async (tx) => {
      const { business } = await this.open(tx, scope.accountId, scope.businessId);
      const member = await tx.loyaltyMember.findFirst({ where: { businessId: scope.businessId, phoneHash: phoneRefHash(phone), deletedAt: null, archivedAt: null } });
      if (!member) return null;
      const recent = await tx.mobileLoginCode.findMany({ where: { memberId: member.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } }, orderBy: { createdAt: 'desc' } });
      const wait = recent[0] ? recent[0].createdAt.getTime() + CODE_COOLDOWN_MS - Date.now() : 0;
      if (wait > 0) throw new HttpException({ statusCode: 429, code: 'CODE_COOLDOWN', message: tmsg('Yeni kod için {saniye} saniye bekleyin.', { saniye: Math.ceil(wait / 1000) }) }, HttpStatus.TOO_MANY_REQUESTS);
      if (recent.length >= CODES_PER_HOUR) throw new HttpException({ statusCode: 429, code: 'CODE_LIMIT', message: 'Bir saatte en fazla 5 kod gönderilir.' }, HttpStatus.TOO_MANY_REQUESTS);
      const row = await tx.mobileLoginCode.create({ data: { accountId: scope.accountId, businessId: scope.businessId, memberId: member.id, codeHash: 'pending', expiresAt: new Date(Date.now() + CODE_TTL_MS) } });
      const code = newPhoneCode();
      await tx.mobileLoginCode.update({ where: { id: row.id }, data: { codeHash: codeHash(row.id, code) } });
      return { code, id: row.id, business: business.name, lang: await accountLanguage(tx, scope.accountId) };
    });
    if (prepared) {
      try {
        const name = asciiOnly(prepared.business).trim().slice(0, 40) || 'Uygulama';
        const text = t(prepared.lang, '{isletme} giris kodunuz: {kod}. Kod 5 dakika gecerlidir.', { isletme: name, kod: prepared.code });
        await this.sms.send({ to: phone, text: smsText(text, prepared.lang) });
      } catch {
        await this.db.run({ accountId: scope.accountId }, (tx) => tx.mobileLoginCode.update({ where: { id: prepared.id }, data: { usedAt: new Date() } }));
        throw new ConflictException({ statusCode: 409, code: 'SMS_FAILED', message: 'SMS gönderilemedi. Biraz sonra yeniden deneyin.' });
      }
    }
    return { sent: true, expiresInSeconds: CODE_TTL_MS / 1000 };
  }

  async verifyCode(appToken: string | undefined, rawPhone: string, rawCode: string) {
    const scope = joinScope(appToken);
    const phone = normalizeMobile(rawPhone);
    const wrong = () => new BadRequestException({ statusCode: 400, code: 'WRONG_CODE', message: 'Kod yanlış ya da süresi doldu.' });
    if (!phone) throw wrong();
    // Yanlış deneme sayısı kalsın diye doğrulama ile oturum ayrı işlemlerde yazılır.
    const memberId = await this.db.run({ accountId: scope.accountId }, async (tx) => {
      await this.open(tx, scope.accountId, scope.businessId);
      const member = await tx.loyaltyMember.findFirst({ where: { businessId: scope.businessId, phoneHash: phoneRefHash(phone), deletedAt: null, archivedAt: null }, select: { id: true } });
      if (!member) return null;
      const last = await tx.mobileLoginCode.findFirst({ where: { memberId: member.id, usedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (!last) return null;
      await lockRow(tx, 'mobile_login_codes', last.id);
      const row = await tx.mobileLoginCode.findUnique({ where: { id: last.id } });
      if (!row || row.usedAt || row.expiresAt < new Date() || row.attempts >= MAX_CODE_ATTEMPTS) return null;
      const digits = rawCode.replace(/\D/g, '');
      if (!/^\d{6}$/.test(digits) || !codeMatches(row.id, digits, row.codeHash)) {
        await tx.mobileLoginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
        return null;
      }
      await tx.mobileLoginCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
      return member.id;
    });
    if (!memberId) throw wrong();
    return this.db.run({ accountId: scope.accountId }, async (tx) => {
      const member = (await tx.loyaltyMember.findUnique({ where: { id: memberId } }))!;
      return { session: await this.newSession(tx, member, 'SMS') };
    });
  }

  logout(raw: string | undefined) {
    return this.member(raw, async (tx, { session }) => {
      await tx.mobileMemberSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      return { ok: true };
    });
  }

  /** Kart, bakiye, hareketler, sipariş geçmişi, hediyeler ve ödemeler. */
  me(raw: string | undefined) {
    return this.member(raw, async (tx, { member, program, business }) => {
      const txs = await tx.loyaltyTransaction.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 50 });
      const saleIds = [...new Set(txs.map((t) => t.saleId).filter((id): id is string => !!id))].slice(0, 20);
      const sales = saleIds.length
        ? await tx.sale.findMany({ where: { id: { in: saleIds }, businessId: member.businessId }, orderBy: { soldAt: 'desc' }, select: { id: true, soldAt: true, total: true, status: true, receiptNo: true, branchId: true, items: { select: { name: true, quantity: true, total: true }, take: 30 } } })
        : [];
      const branchIds = [...new Set([...sales.map((s) => s.branchId), ...txs.map((t) => t.branchId).filter((b): b is string => !!b)])];
      const branches = new Map((await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const gifts = await tx.mobilePointGift.findMany({ where: { OR: [{ fromMemberId: member.id }, { toMemberId: member.id }] }, orderBy: { createdAt: 'desc' }, take: 30 });
      const others = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: gifts.map((g) => (g.fromMemberId === member.id ? g.toMemberId : g.fromMemberId)) } }, select: { id: true, name: true, deletedAt: true } })).map((m) => [m.id, m.deletedAt ? 'Silinmiş üye' : m.name.split(' ')[0]]));
      const payments = await tx.mobilePayment.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 20 });
      const since = new Date(Date.now() - 86_400_000);
      const sentToday = gifts.filter((g) => g.fromMemberId === member.id && g.createdAt >= since).length;
      const devices = await tx.mobilePushSubscription.count({ where: { memberId: member.id, disabledAt: null } });
      return {
        business: business.name,
        member: { id: member.id, name: member.name, code: member.code, balance: member.balance, earnedTotal: member.earnedTotal, redeemedTotal: member.redeemedTotal, visitCount: member.visitCount, lastVisitAt: member.lastVisitAt, frozen: !!member.frozenAt, hasPhone: !!member.phone },
        program: { name: program.name, type: program.type, stampThreshold: program.stampThreshold, stampReward: program.stampReward, codeFormat: program.codeFormat, cardTitle: program.cardTitle },
        transactions: txs.map((t) => ({ id: t.id, kind: t.kind, points: t.points, amount: t.amount, note: t.note, reversed: !!t.reversedAt, branchName: t.branchId ? (branches.get(t.branchId) ?? null) : null, createdAt: t.createdAt })),
        orders: sales.map((s) => ({ id: s.id, soldAt: s.soldAt, total: s.total, status: s.status, receiptNo: s.receiptNo, branchName: branches.get(s.branchId) ?? null, items: s.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), total: i.total })) })),
        gifts: gifts.map((g) => ({ id: g.id, direction: g.fromMemberId === member.id ? 'SENT' : 'RECEIVED', other: others.get(g.fromMemberId === member.id ? g.toMemberId : g.fromMemberId) ?? '–', points: g.points, note: g.note, createdAt: g.createdAt })),
        giftsLeftToday: Math.max(0, GIFTS_PER_DAY - sentToday),
        payments: payments.map((p) => ({ id: p.id, provider: p.provider, amount: p.amount, note: p.note, status: p.status, createdAt: p.createdAt })),
        devices,
      };
    });
  }

  /** Üyeden üyeye puan ya da damga hediyesi; alıcıya bildirim gider. */
  async gift(raw: string | undefined, dto: { toCode: string; points: number; note?: string | null }) {
    const prepared = await this.member(raw, async (tx, { member, program }) => {
      if (program.type === 'DISCOUNT') throw new BadRequestException('Bu programda hediye edilecek puan yok.');
      if (member.frozenAt) throw new ForbiddenException('Kartınız incelemede; hediye gönderilemez.');
      const code = normalizeMemberCode(dto.toCode);
      if (!code) throw new BadRequestException('Alıcının kart kodunu girin.');
      if (code === member.code) throw new BadRequestException('Kendinize hediye gönderemezsiniz.');
      if (!Number.isInteger(dto.points) || dto.points <= 0) throw new BadRequestException('Hediye miktarı pozitif olmalı.');
      const to = await tx.loyaltyMember.findFirst({ where: { businessId: member.businessId, code, deletedAt: null, archivedAt: null } });
      if (!to) throw new NotFoundException('Bu kart koduyla üye bulunamadı.');
      if (to.frozenAt) throw new BadRequestException('Alıcının kartı şu anda hediye alamıyor.');
      const since = new Date(Date.now() - 86_400_000);
      const today = await tx.mobilePointGift.count({ where: { fromMemberId: member.id, createdAt: { gte: since } } });
      if (today >= GIFTS_PER_DAY) throw new HttpException({ statusCode: 429, code: 'GIFT_LIMIT', message: tmsg('Günde en çok {sayi} hediye gönderebilirsiniz.', { sayi: GIFTS_PER_DAY }) }, HttpStatus.TOO_MANY_REQUESTS);
      if (member.balance < dto.points) throw new BadRequestException('Bakiyeniz yetmiyor.');
      const note = dto.note?.trim().slice(0, 140) || null;
      const gift = await tx.mobilePointGift.create({ data: { accountId: member.accountId, businessId: member.businessId, fromMemberId: member.id, toMemberId: to.id, points: dto.points, note } });
      const label = `Uygulamadan hediye`;
      await applyTx(tx, member, { kind: 'ADJUST', points: -dto.points, note: `${label}: ${to.code} kartına`, createdByName: 'Müşteri uygulaması' });
      await applyTx(tx, to, { kind: 'ADJUST', points: dto.points, note: `${label}: ${member.code} kartından`, createdByName: 'Müşteri uygulaması' });
      const after = await tx.loyaltyMember.findUnique({ where: { id: member.id }, select: { balance: true } });
      // Bakiye aynı anda başka işlemle düşmüş olabilir: eksiye inerse işlem geri alınır.
      if (!after || after.balance < 0) throw new BadRequestException('Bakiyeniz yetmiyor.');
      // Alıcıya giden ileti: işletmenin varsayılan dili.
      const lang = await accountLanguage(tx, member.accountId);
      const v = { ad: member.name.split(' ')[0], sayi: dto.points, tutar: (dto.points / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) };
      const body = program.type === 'STAMP' ? t(lang, '{ad} size {sayi} damga gönderdi.', v) : t(lang, '{ad} size {tutar} TL puan gönderdi.', v);
      return { gift, to, from: member, title: t(lang, 'Hediye puan geldi'), body, balance: after.balance };
    });
    await this.notifyMembers(prepared.from.accountId, prepared.from.businessId, [prepared.to.id], { title: prepared.title, body: prepared.body, url: '/uye' }, { kind: 'GIFT' });
    return { id: prepared.gift.id, balance: prepared.balance };
  }

  subscribe(raw: string | undefined, dto: { endpoint: string; p256dh: string; auth: string }) {
    if (!allowedEndpoint(dto.endpoint)) throw new BadRequestException('Bildirim servisi tanınmıyor.');
    const key = Buffer.from(dto.p256dh, 'base64url');
    if (key.length !== 65 || key[0] !== 4 || Buffer.from(dto.auth, 'base64url').length < 16) throw new BadRequestException('Bildirim anahtarı geçersiz.');
    return this.member(raw, async (tx, { member }) => {
      const prev = await tx.mobilePushSubscription.findUnique({ where: { accountId_endpoint: { accountId: member.accountId, endpoint: dto.endpoint } } });
      const data = { businessId: member.businessId, memberId: member.id, p256dh: dto.p256dh, auth: dto.auth, failCount: 0, disabledAt: null };
      if (prev) await tx.mobilePushSubscription.update({ where: { id: prev.id }, data });
      else await tx.mobilePushSubscription.create({ data: { accountId: member.accountId, endpoint: dto.endpoint, ...data } });
      return { ok: true };
    });
  }

  unsubscribe(raw: string | undefined, endpoint: string) {
    return this.member(raw, async (tx, { member }) => {
      const r = await tx.mobilePushSubscription.updateMany({ where: { memberId: member.id, endpoint, disabledAt: null }, data: { disabledAt: new Date() } });
      return { ok: r.count > 0 };
    });
  }

  /** Bildirime tıklandı (hizmet çalışanı imzalı belirteçle bildirir). */
  async opened(token: string) {
    const t = readOpenToken(token);
    if (!t) throw new BadRequestException('Belirteç geçersiz.');
    return this.db.run({ accountId: t.accountId }, async (tx) => {
      const r = await tx.mobilePushDelivery.updateMany({ where: { id: t.deliveryId, openedAt: null }, data: { openedAt: new Date() } });
      return { counted: r.count > 0 };
    });
  }

  /** Uygulamadan ödeme (sahte sağlayıcı). */
  async payNow(raw: string | undefined, dto: { amount: number; note?: string | null }) {
    requireMobilePay(this.pay);
    if (!Number.isInteger(dto.amount) || dto.amount < 100 || dto.amount > 5_000_000) throw new BadRequestException('Tutar 1 TL ile 50.000 TL arasında olmalı.');
    const ctx = await this.member(raw, async (_, { member }) => member);
    const result = await this.pay.charge({ amount: dto.amount, reference: ctx.id });
    // Reddedilen ödeme de kayda geçer: kayıt yazıldıktan sonra hata döner.
    const row = await this.db.run({ accountId: ctx.accountId }, (tx) =>
      tx.mobilePayment.create({ data: { accountId: ctx.accountId, businessId: ctx.businessId, memberId: ctx.id, amount: dto.amount, note: dto.note?.trim().slice(0, 140) || null, provider: this.pay.driver, providerRef: result.reference ?? null, status: result.ok ? 'PAID' : 'FAILED' } }),
    );
    if (!result.ok) throw new ConflictException({ statusCode: 409, code: 'PAYMENT_FAILED', message: result.error ?? tmsg('Ödeme alınamadı.') });
    return { id: row.id, status: row.status, provider: row.provider };
  }

  // ---------- Bildirim gönderimi ----------

  /** Üyelerin etkin aboneliklerine gönderir; gönderim kaydını yazar. */
  async notifyMembers(accountId: string, businessId: string, memberIds: string[], message: { title: string; body: string; url?: string | null }, opts: { kind: NotifyKind; campaignId?: string; ruleKind?: string }) {
    const prep = await this.db.run({ accountId }, async (tx) => {
      const keys = await this.keys(tx, accountId);
      const subs = await tx.mobilePushSubscription.findMany({ where: { businessId, memberId: { in: memberIds }, disabledAt: null } });
      const byMember = new Map<string, typeof subs>();
      for (const s of subs) byMember.set(s.memberId, [...(byMember.get(s.memberId) ?? []), s]);
      const rows = memberIds.map((memberId) => ({ id: randomUUID(), accountId, businessId, campaignId: opts.campaignId ?? null, memberId, kind: opts.kind, ruleKind: opts.ruleKind ?? null, status: byMember.has(memberId) ? 'SENT' : 'NO_DEVICE', devices: byMember.get(memberId)?.length ?? 0 }));
      if (rows.length) await tx.mobilePushDelivery.createMany({ data: rows });
      return { keys, rows, byMember };
    });
    const failed: { id: string; error: string }[] = [];
    const ok = new Set<string>();
    const gone: string[] = [];
    const failedSubs: string[] = [];
    for (const row of prep.rows) {
      const subs = prep.byMember.get(row.memberId);
      if (!subs) continue;
      const payload = JSON.stringify({ kind: 'MOBILE_APP', title: message.title, body: message.body, url: message.url || '/uye', open: openToken(accountId, row.id) });
      let anyOk = false;
      let lastError = '';
      for (const s of subs) {
        const r = await this.push.send(prep.keys, s, payload);
        if (r.ok) {
          anyOk = true;
          ok.add(s.id);
        } else {
          lastError = r.error ?? 'Gönderilemedi.';
          if (r.gone) gone.push(s.id);
          else failedSubs.push(s.id);
        }
      }
      if (!anyOk) failed.push({ id: row.id, error: lastError });
    }
    return this.db.run({ accountId }, async (tx) => {
      for (const f of failed) await tx.mobilePushDelivery.update({ where: { id: f.id }, data: { status: 'FAILED', error: f.error.slice(0, 200) } });
      if (ok.size) await tx.mobilePushSubscription.updateMany({ where: { id: { in: [...ok] } }, data: { lastSuccessAt: new Date(), failCount: 0 } });
      if (gone.length) await tx.mobilePushSubscription.updateMany({ where: { id: { in: gone } }, data: { disabledAt: new Date() } });
      if (failedSubs.length) await tx.mobilePushSubscription.updateMany({ where: { id: { in: failedSubs } }, data: { failCount: { increment: 1 } } });
      const sent = prep.rows.filter((r) => r.status === 'SENT').length - failed.length;
      return { targeted: prep.rows.length, delivered: sent, failed: failed.length, noDevice: prep.rows.filter((r) => r.status === 'NO_DEVICE').length, deliveryIds: new Map(prep.rows.map((r) => [r.memberId, r.id])) };
    });
  }

  // ---------- Panel ----------

  async business(tx: Tx, access: Access, businessId: string) {
    requireLoyalty(access, MANAGE);
    if (!access.coversBusiness('LOYALTY_MANAGE', businessId)) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    const b = await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { id: true, name: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  /** Kitle: arşivsiz, silinmemiş, dondurulmamış üyeler; süzgece göre. */
  private audienceWhere(businessId: string, c: Pick<CampaignInput, 'audience' | 'audienceValue'>) {
    const base = { businessId, deletedAt: null, archivedAt: null, frozenAt: null };
    if (c.audience === 'MIN_BALANCE') return { ...base, balance: { gte: c.audienceValue ?? 0 } };
    if (c.audience === 'INACTIVE') {
      const before = new Date(Date.now() - (c.audienceValue ?? 30) * 86_400_000);
      return { ...base, OR: [{ lastVisitAt: null, createdAt: { lt: before } }, { lastVisitAt: { lt: before } }] };
    }
    return base;
  }

  overview(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.business(tx, access, businessId);
      const program = await tx.loyaltyProgram.findFirst({ where: { businessId }, select: { active: true, name: true, type: true } });
      const contents = await tx.mobileContent.findMany({ where: { businessId }, orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }] });
      const campaigns = await tx.mobilePushCampaign.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 50 });
      const opened = campaigns.length
        ? await tx.mobilePushDelivery.groupBy({ by: ['campaignId'], where: { campaignId: { in: campaigns.map((c) => c.id) }, openedAt: { not: null } }, _count: { _all: true } })
        : [];
      const openedBy = new Map(opened.map((o) => [o.campaignId, o._count._all]));
      const members = await tx.loyaltyMember.count({ where: { businessId, deletedAt: null, archivedAt: null } });
      const withDevice = (await tx.mobilePushSubscription.groupBy({ by: ['memberId'], where: { businessId, disabledAt: null } })).length;
      const appUsers = (await tx.mobileMemberSession.groupBy({ by: ['memberId'], where: { businessId, revokedAt: null, expiresAt: { gt: new Date() } } })).length;
      return {
        business: b.name,
        program,
        appToken: joinToken(access.accountId, businessId),
        stats: { members, appUsers, withDevice },
        contents: contents.map((c) => ({ ...c, frames: (c.frames as unknown[] | null) ?? [] })),
        campaigns: campaigns.map((c) => ({ ...c, opened: openedBy.get(c.id) ?? 0 })),
        pushDriver: this.push.driver,
        payDriver: this.pay.driver,
      };
    });
  }

  saveContent(access: Access, businessId: string, dto: ContentInput, id?: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const startsAt = day(dto.startsAt);
      const endsAt = day(dto.endsAt);
      if (startsAt && endsAt && startsAt >= endsAt) throw new BadRequestException('Bitiş başlangıçtan sonra olmalı.');
      const frames = dto.kind === 'STORY' ? (dto.frames ?? []).map((f) => ({ imageUrl: cleanImage(f.imageUrl), caption: f.caption?.trim().slice(0, 140) || null })).filter((f) => f.imageUrl) : null;
      const imageUrl = cleanImage(dto.imageUrl);
      if (dto.kind === 'STORY' && !frames?.length && !imageUrl) throw new BadRequestException('Hikâyeye en az bir görsel ekleyin.');
      if (dto.kind === 'SLIDER' && !imageUrl) throw new BadRequestException('Slider için görsel gerekli.');
      const data = {
        kind: dto.kind,
        title: dto.title.trim(),
        body: dto.body?.trim() || null,
        imageUrl,
        frames: frames ?? undefined,
        linkUrl: cleanLink(dto.linkUrl),
        startsAt,
        endsAt,
        sortOrder: dto.sortOrder ?? 0,
        active: dto.active ?? true,
        updatedByName: await actorName(tx, access),
      };
      let row;
      if (id) {
        const prev = await tx.mobileContent.findFirst({ where: { id, businessId } });
        if (!prev) throw new NotFoundException('İçerik bulunamadı.');
        if (prev.kind !== dto.kind) throw new BadRequestException('İçeriğin türü değiştirilemez.');
        row = await tx.mobileContent.update({ where: { id }, data });
      } else {
        row = await tx.mobileContent.create({ data: { accountId: access.accountId, businessId, ...data } });
      }
      // Açılış duyurusu tek olur: yenisi etkinse eskiler kapanır.
      if (row.kind === 'POPUP' && row.active) await tx.mobileContent.updateMany({ where: { businessId, kind: 'POPUP', id: { not: row.id }, active: true }, data: { active: false } });
      await audit(tx, access, { action: id ? 'mobile.content_updated' : 'mobile.content_created', entityType: 'MOBILE_CONTENT', entityId: row.id, meta: { kind: row.kind, title: row.title } });
      return row;
    });
  }

  deleteContent(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const r = await tx.mobileContent.deleteMany({ where: { id, businessId } });
      if (!r.count) throw new NotFoundException('İçerik bulunamadı.');
      await audit(tx, access, { action: 'mobile.content_deleted', entityType: 'MOBILE_CONTENT', entityId: id });
      return { ok: true };
    });
  }

  audienceCount(access: Access, businessId: string, c: Pick<CampaignInput, 'audience' | 'audienceValue'>) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const ids = (await tx.loyaltyMember.findMany({ where: this.audienceWhere(businessId, c), select: { id: true } })).map((m) => m.id);
      const withDevice = ids.length ? (await tx.mobilePushSubscription.groupBy({ by: ['memberId'], where: { memberId: { in: ids }, disabledAt: null } })).length : 0;
      return { members: ids.length, withDevice };
    });
  }

  createCampaign(access: Access, businessId: string, dto: CampaignInput) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      if (dto.audience !== 'ALL' && (dto.audienceValue === null || dto.audienceValue === undefined)) throw new BadRequestException('Kitle süzgecinin değerini girin.');
      const row = await tx.mobilePushCampaign.create({ data: { accountId: access.accountId, businessId, title: dto.title.trim(), body: dto.body.trim(), url: cleanLink(dto.url), audience: dto.audience, audienceValue: dto.audience === 'ALL' ? null : dto.audienceValue, createdByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'mobile.campaign_created', entityType: 'MOBILE_CAMPAIGN', entityId: row.id, meta: { title: row.title, audience: row.audience } });
      return row;
    });
  }

  deleteCampaign(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const r = await tx.mobilePushCampaign.deleteMany({ where: { id, businessId, status: 'DRAFT' } });
      if (!r.count) throw new ConflictException('Yalnız gönderilmemiş kampanya silinir.');
      return { ok: true };
    });
  }

  /**
   * Kampanyayı kuyruğa alır: istek içinde üye sınırı yoktur. Zamanlayıcı (MobileClock) parça parça
   * gönderir; yanıt beklemeden panel ilerlemeyi gösterir.
   */
  async sendCampaign(access: Access, businessId: string, id: string) {
    const row = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const c = await tx.mobilePushCampaign.findFirst({ where: { id, businessId } });
      if (!c) throw new NotFoundException('Kampanya bulunamadı.');
      const name = await actorName(tx, access);
      // Çift gönderimi önler: yalnız taslaktan bir kez geçer.
      const r = await tx.mobilePushCampaign.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'QUEUED', queuedAt: new Date(), sentByName: name } });
      if (!r.count) throw new ConflictException('Bu kampanya zaten gönderildi.');
      const members = await tx.loyaltyMember.count({ where: this.audienceWhere(businessId, { audience: c.audience as CampaignInput['audience'], audienceValue: c.audienceValue }) });
      await audit(tx, access, { action: 'mobile.campaign_sent', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { members, queued: true } });
      return tx.mobilePushCampaign.findUnique({ where: { id } });
    });
    if (process.env.NODE_ENV !== 'test') setImmediate(() => void this.processQueue(access.accountId).catch(() => undefined));
    return row;
  }

  /** Hesabın kuyruktaki kampanyalarını işler; her kampanyadan en çok `batches` parça. */
  async processQueue(accountId: string, batches = 20) {
    let processed = 0;
    const campaigns = await this.db.run({ accountId }, (tx) => tx.mobilePushCampaign.findMany({ where: { status: { in: ['QUEUED', 'SENDING'] } }, orderBy: { queuedAt: 'asc' } }));
    for (const c of campaigns) {
      for (let i = 0; i < batches; i++) {
        const memberIds = await this.db.run({ accountId }, async (tx) => {
          const where = this.audienceWhere(c.businessId, { audience: c.audience as CampaignInput['audience'], audienceValue: c.audienceValue });
          const cur = await tx.mobilePushCampaign.findUnique({ where: { id: c.id }, select: { cursor: true } });
          const rows = await tx.loyaltyMember.findMany({ where: { ...where, ...(cur?.cursor ? { id: { gt: cur.cursor } } : {}) }, orderBy: { id: 'asc' }, select: { id: true }, take: QUEUE_BATCH });
          return rows.map((r) => r.id);
        });
        if (!memberIds.length) {
          await this.db.run({ accountId }, (tx) => tx.mobilePushCampaign.update({ where: { id: c.id }, data: { status: 'SENT', sentAt: new Date() } }));
          break;
        }
        const r = await this.notifyMembers(accountId, c.businessId, memberIds, c, { kind: 'CAMPAIGN', campaignId: c.id });
        processed += memberIds.length;
        await this.db.run({ accountId }, (tx) => tx.mobilePushCampaign.update({ where: { id: c.id }, data: {
          status: 'SENDING', cursor: memberIds[memberIds.length - 1],
          targeted: { increment: r.targeted }, delivered: { increment: r.delivered }, failed: { increment: r.failed }, noDevice: { increment: r.noDevice },
        } }));
      }
    }
    return processed;
  }

  deliveries(access: Access, businessId: string, q: { campaignId?: string; kind?: string }) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const rows = await tx.mobilePushDelivery.findMany({ where: { businessId, ...(q.campaignId ? { campaignId: q.campaignId } : {}), ...(q.kind ? { kind: q.kind } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true, deletedAt: true } })).map((m) => [m.id, m.deletedAt ? 'Silinmiş üye' : `${m.name} · ${m.code}`]));
      return { items: rows.map((r) => ({ ...r, memberName: names.get(r.memberId) ?? '–' })) };
    });
  }

  gifts(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const rows = await tx.mobilePointGift.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 200 });
      const ids = [...new Set(rows.flatMap((r) => [r.fromMemberId, r.toMemberId]))];
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      return { items: rows.map((r) => ({ ...r, fromName: names.get(r.fromMemberId) ?? '–', toName: names.get(r.toMemberId) ?? '–' })) };
    });
  }

  payments(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const rows = await tx.mobilePayment.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 200 });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      return { items: rows.map((r) => ({ ...r, memberName: names.get(r.memberId) ?? '–' })), provider: this.pay.driver };
    });
  }

  /** Ödemenin iadesini bu işleme ayırır: aynı anda gelen ikinci iade sağlayıcıya gitmeden reddedilir. */
  async claimRefund(tx: Tx, id: string): Promise<Date> {
    const now = new Date();
    const lock = await tx.mobilePayment.updateMany({
      where: { id, status: 'PAID', OR: [{ refundLockAt: null }, { refundLockAt: { lt: new Date(now.getTime() - REFUND_LOCK_MS) } }] },
      data: { refundLockAt: now },
    });
    if (!lock.count) throw new ConflictException({ statusCode: 409, code: 'MOBILE_REFUND_BUSY', message: 'Bu ödemede başka bir iade sürüyor; biraz sonra yeniden deneyin.' });
    return now;
  }

  releaseRefund(access: Access, id: string, held: Date) {
    return this.db.run(access, (tx) => tx.mobilePayment.updateMany({ where: { id, refundLockAt: held }, data: { refundLockAt: null } })).catch(() => undefined);
  }

  /**
   * İade (ödendiyse) ya da iptal. Sağlayıcı sahte: gerçek para hareketi yok.
   * `held`: iadenin kilidi (`claimRefund`); iade bitince ya da düşünce bırakılır.
   */
  async closePayment(access: Access, businessId: string, id: string, action: 'REFUND' | 'CANCEL', reason: string, held: Date | null = null) {
    try {
      return await this.closeHeld(access, businessId, id, action, reason, held);
    } catch (e) {
      if (held) await this.releaseRefund(access, id, held);
      throw e;
    }
  }

  private async closeHeld(access: Access, businessId: string, id: string, action: 'REFUND' | 'CANCEL', reason: string, held: Date | null) {
    requireMobilePay(this.pay);
    const row = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const p = await tx.mobilePayment.findFirst({ where: { id, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      requireMobilePay(this.pay, p.provider);
      if (p.status !== 'PAID') throw new ConflictException('Yalnız alınmış ödeme iade ya da iptal edilir.');
      // Kilit başka bir iadedeyse (süren kısmi iade dahil) sağlayıcıya gidilmez.
      if (!held || p.refundLockAt?.getTime() !== held.getTime()) throw new ConflictException('Bu ödemede kısmi iade sürüyor; biraz sonra yeniden deneyin.');
      return p;
    });
    // k4-sadakat 6: daha önce kısmen iade edildiyse yalnız kalan iade edilir.
    const r = await this.pay.refund({ reference: row.providerRef ?? row.id, amount: row.amount - row.refundedAmount });
    if (!r.ok) throw new ConflictException({ statusCode: 409, code: 'REFUND_FAILED', message: r.error ?? tmsg('İade yapılamadı.') });
    return this.db.run(access, async (tx) => {
      const name = await actorName(tx, access);
      const u = await tx.mobilePayment.updateMany({ where: { id, status: 'PAID', refundedAmount: row.refundedAmount }, data: { refundLockAt: null, refundedAmount: row.amount, status: action === 'REFUND' ? 'REFUNDED' : 'CANCELLED', closedAt: new Date(), closedByName: name, closeReason: reason.trim().slice(0, 200) } });
      if (!u.count) throw new ConflictException('Ödeme bu arada değişti.');
      await audit(tx, access, { action: action === 'REFUND' ? 'mobile.payment_refunded' : 'mobile.payment_cancelled', entityType: 'MOBILE_PAYMENT', entityId: id, meta: { amount: row.amount, refunded: row.amount - row.refundedAmount } });
      return tx.mobilePayment.findUnique({ where: { id } });
    });
  }
}
