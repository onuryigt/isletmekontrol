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
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { MobileContent, MobilePayment, MobilePushCampaign } from '@prisma/client';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { localClock } from '../common/clock';
import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { inChunks } from '../db/id-list';
import { lockRow } from '../db/row-lock';
import { actorName } from '../finance/finance-common';
import { applyTx, MOBILE_APP_ALL, requireLoyalty } from '../loyalty/loyalty.service';
import { newMemberCode } from '../loyalty/loyalty';
import { branchBalances } from '../loyalty/loyalty-pool';
import { loyaltyProducts } from '../loyalty/loyalty-scope';
import { loadModuleState } from '../modules/module-state';
import { asciiOnly, codeHash, codeMatches, newPhoneCode, smsText } from '../phone/phone-code';
import { markPhoneVerified } from '../loyalty/redeem-code';
import { SMS_SENDER, SmsSender } from '../phone/sms';
import { joinScope, joinToken } from '../pos/loyalty-join.controller';
import { normalizeMemberCode, normalizeMobile, phoneRefHash } from '../sales/customer-ref';
import { lockMembers, lockRequest, refuseReused, requestReused } from './mobile-repeat';
import { answered, MOBILE_PAY_PROVIDER, MobilePayProvider, requireMobilePay } from './mobile-pay';
import { ATTEMPT_MS, billLeft, CloseAction, leftOf, PreparedRefund, reserveRefund, settleRefund, tipKept } from './mobile-refund';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { allowedEndpoint, generatePushKeys, MOBILE_PUSH_SENDER, PushKeys, PushSender } from './web-push';
import { usageCounts } from '../pos/promo-rights';
import { embeddedImage, imageAddress, lockMobileContent, storeMobileImage, storeMobileVideo, videoAddress } from './mobile-files';
import { cleanRichText, plainText } from './rich-text';
import { campaignResult } from './campaign-result';
import { tmsg } from '../i18n/msg';
import { t, translateText } from '../i18n/dictionary';
import { accountLanguage, currentLanguage } from '../i18n/language';

const SESSION_MS = 90 * 86_400_000;
const CODE_TTL_MS = 5 * 60_000;
const CODE_COOLDOWN_MS = 60_000;
const CODES_PER_HOUR = 5;
const MAX_CODE_ATTEMPTS = 5;
/** Hediye sınırları: üye başına günde en çok 3 hediye. */
export const GIFTS_PER_DAY = 3;
/** Alınmış sipariş ödemesi bu sürede siparişe bağlanmadıysa sipariş açılamamıştır; tutar iade edilir. */
const ORDERLESS_MS = 10 * 60_000;
/** Kuyruktan bir seferde ayrılan üye sayısı; süreç o sırada kapanırsa en çok bu kadar üyenin sonucu bilinmez. */
export const QUEUE_BATCH = 50;
/** Sonucu bu sürede yazılmayan gönderimin sonucu bilinmiyor sayılır. */
const UNKNOWN_MS = 10 * 60_000;
/** Seçilen üyelere giden kampanyanın saklanan bakiye eşiği: `memberIds` alanını bilmeyen eski sürüm kimseyi seçemez. */
const NOBODY = 2_147_483_647;
type PushMessage = { title: string; body: string; url?: string | null; imageUrl?: string | null };
export type NotifyKind = 'CAMPAIGN' | 'GIFT' | 'AUTO' | 'REPLY' | 'REDEMPTION' | 'ORDER';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Girişten önce gösterilen tanıtım görseli en çok bu kadar olur. */
export const INTRO_LIMIT = 5;
/** Uygulamada gösterilen "Nasıl kullanılır" rehberi. */
const MAX_GUIDES = 50;
/** Bir bildirime elle seçilebilen üye sayısı. */
export const MAX_SELECTED = 1000;

export type ContentKind = 'STORY' | 'SLIDER' | 'POPUP' | 'ARTICLE' | 'INTRO' | 'GUIDE';
/** Zengin metinli türler: haber yazısı ve "Nasıl kullanılır" rehberi. */
const RICH: string[] = ['ARTICLE', 'GUIDE'];
/** Eski ekranın tanıdığı türler; ötekiler ayrı alanlarda döner. */
const OLD_KINDS = ['STORY', 'SLIDER', 'POPUP'];
export interface ContentInput {
  kind: ContentKind;
  title: string;
  body?: string | null;
  summary?: string | null;
  videoUrl?: string | null;
  imageUrl?: string | null;
  coverUrl?: string | null;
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
  imageUrl?: string | null;
  audience: 'ALL' | 'MIN_BALANCE' | 'INACTIVE' | 'MEMBERS';
  audienceValue?: number | null;
  memberIds?: string[];
}
type Audience = { audience: string; audienceValue?: number | null; memberIds?: string[] };

const sha = (s: string) => createHash('sha256').update(s).digest();
const secretKey = () => {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Uygulama için sunucu anahtarı gerekli.');
  return key;
};

export const memberGone = () => new UnauthorizedException({ statusCode: 401, code: 'MEMBER_SESSION', message: 'Oturum geçersiz. Yeniden giriş yapın.' });
export function parseSession(raw = ''): { accountId: string; id: string; secret: string } {
  const [accountId, id, secret] = raw.split('.');
  if (!accountId || !id || !secret || !UUID.test(accountId) || !UUID.test(id) || secret.length !== 43) throw memberGone();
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

function cleanLink(v: string | null | undefined): string | null {
  const s = v?.trim();
  if (!s) return null;
  if ((/^https:\/\/[^\s]+$/.test(s) || /^\/[^\s/][^\s]*$/.test(s)) && s.length <= 2000) return s;
  throw new BadRequestException('Bağlantı https ile ya da / ile başlamalı.');
}
/** ISO biçimine uyan her yazı (2026-W01 gibi) tarihe çevrilemez. */
const day = (v: string | null | undefined) => {
  const d = v ? new Date(v) : null;
  if (d && !(d.getTime() >= 0 && d.getUTCFullYear() < 2200)) throw new BadRequestException('Geçerli bir tarih ve saat girin.');
  return d;
};

const articleCard = (c: MobileContent) => ({ id: c.id, title: c.title, summary: c.summary ?? plainText(c.body ?? '').slice(0, 160), imageUrl: c.imageUrl, video: !!c.videoUrl, publishedAt: c.startsAt ?? c.createdAt, updatedAt: c.updatedAt });

/**
 * Panele dönen kampanya. Eski ekran yalnız kendi bildiği durum ve kitleyi gösterebilir: ileri tarihli kampanya
 * ona "sırada", seçilen üyeler "bütün üyeler" görünür; gerçek değerler `state` ve `audienceType` alanındadır.
 */
const campaignView = ({ memberIds, hiddenAt: _hidden, ...c }: MobilePushCampaign) => {
  const scheduled = c.status === 'DRAFT' && !!c.scheduledAt;
  const selected = memberIds.length > 0;
  // Gönderim sırasında kapanan sürecin üyeleri: bildirim gitmiş de olabilir, yeniden gönderilmez.
  const unknown = c.sentAt && +c.sentAt < Date.now() - UNKNOWN_MS ? Math.max(0, c.targeted - c.delivered - c.failed - c.noDevice) : 0;
  return {
    ...c, status: scheduled ? 'QUEUED' : c.status, state: scheduled ? 'SCHEDULED' : c.status, unknown,
    audience: selected ? 'ALL' : c.audience, audienceType: selected ? 'MEMBERS' : c.audience, audienceValue: selected ? null : c.audienceValue, selectedCount: memberIds.length,
  };
};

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
    const account = await tx.account.findUnique({ where: { id: accountId }, select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, deletionScheduledFor: true } });
    const closed = () => new NotFoundException({ statusCode: 404, code: 'APP_CLOSED', message: 'Uygulama şu anda açık değil.' });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account).status)) throw closed();
    const { active } = await loadModuleState(tx, accountId);
    const business = await tx.business.findFirst({ where: { accountId, id: businessId, archivedAt: null }, select: { id: true, name: true, timezone: true } });
    const program = await tx.loyaltyProgram.findFirst({ where: { accountId, businessId, active: true } });
    if (!business || !program || !active.includes('LOYALTY')) throw closed();
    return { business, program, active };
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
    return this.db.run({ accountId: s.accountId }, async (tx) => {
      const ctx = await this.memberCtx(tx, s);
      const out = await work(tx, ctx);
      // Üyeye bağlı satır işin sonunda yazılır: başta yazılsaydı üye adisyondan önce kilitlenirdi, silme ise tersini yapar.
      await ctx.seen();
      return out;
    });
  }

  private async memberCtx(tx: Tx, s: ReturnType<typeof parseSession>) {
    const invalid = memberGone;
    const session = await tx.mobileMemberSession.findUnique({ where: { id: s.id } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw invalid();
    const a = Buffer.from(session.tokenHash, 'hex');
    const b = sha(s.secret);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw invalid();
    const member = await tx.loyaltyMember.findUnique({ where: { id: session.memberId } });
    if (!member || member.deletedAt || member.archivedAt) throw invalid();
    const { business, program } = await this.open(tx, s.accountId, member.businessId);
    const now = new Date();
    // Raporun günü işletmenin saatindeki gündür.
    const today = new Date(localClock(now, business.timezone).day);
    const seen = async () => {
      if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() > 3_600_000 || localClock(session.lastSeenAt, business.timezone).day < localClock(now, business.timezone).day) {
        await tx.mobileMemberSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
        // Rapor: günlük etkin üye.
        await tx.mobileActivityDay.createMany({ data: [{ accountId: member.accountId, businessId: member.businessId, memberId: member.id, day: today }], skipDuplicates: true });
      }
    };
    return { session, member, business, program, seen };
  }

  // ---------- Uygulama (müşteri) ----------

  async home(appToken: string | undefined) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      const { business, program, active } = await this.open(tx, accountId, businessId);
      const now = new Date();
      const contents = await tx.mobileContent.findMany({ where: { businessId, kind: { in: OLD_KINDS }, ...live(now) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 60 });
      const shape = (c: (typeof contents)[number]) => ({ id: c.id, title: c.title, body: c.body, imageUrl: c.imageUrl, frames: (c.frames as { imageUrl: string; caption?: string }[] | null) ?? [], linkUrl: c.linkUrl, updatedAt: c.updatedAt });
      const covers = new Map(contents.map((c) => [c.id, c.coverUrl]));
      const intro = await tx.mobileContent.findMany({ where: { businessId, kind: 'INTRO', ...live(now) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: INTRO_LIMIT });
      const guides = await tx.mobileContent.findMany({ where: { businessId, kind: 'GUIDE', ...live(now) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: MAX_GUIDES, select: { id: true, title: true, summary: true, imageUrl: true, videoUrl: true, updatedAt: true } });
      // Türe ya da kişiye özel kampanya herkese duyurulmaz: uygulamayı açanın türü burada bilinmez.
      const promos = await tx.posPromotion.findMany({
        where: { businessId, active: true, archivedAt: null, appHidden: false, customerTypeIds: { isEmpty: true }, memberIds: { isEmpty: true }, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] },
        orderBy: [{ appPin: { sort: 'asc', nulls: 'last' } }, { appFeatured: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
        take: 30,
        select: { id: true, name: true, appText: true, appImageUrl: true, appFeatured: true, endsAt: true, weekdays: true, dailyStart: true, dailyEnd: true, schedule: true, applyMode: true, couponCode: true, requireCustomer: true, usageLimit: true },
      });
      const used = await usageCounts(tx, businessId, promos.filter((p) => p.usageLimit !== null).map((p) => p.id));
      const left = (p: (typeof promos)[number]) => (p.usageLimit === null ? null : Math.max(0, p.usageLimit - (used.get(p.id) ?? 0)));
      const keys = await this.keys(tx, accountId);
      return {
        business: business.name,
        program: { name: program.name, type: program.type, stampThreshold: program.stampThreshold, stampReward: program.stampReward, codeFormat: program.codeFormat, cardTitle: program.cardTitle, earnRateBp: program.earnRateBp, discountRateBp: program.discountRateBp },
        stories: contents.filter((c) => c.kind === 'STORY').map(shape).map((c) => ({ ...c, coverUrl: covers.get(c.id) ?? c.frames[0]?.imageUrl ?? c.imageUrl })),
        sliders: contents.filter((c) => c.kind === 'SLIDER').map(shape),
        popup: contents.filter((c) => c.kind === 'POPUP').map(shape)[0] ?? null,
        campaigns: promos.filter((p) => left(p) !== 0).map((p) => ({ id: p.id, name: p.name, description: p.appText, imageUrl: p.appImageUrl, featured: p.appFeatured, left: left(p), endsAt: p.endsAt, weekdays: p.weekdays, dailyStart: p.dailyStart, dailyEnd: p.dailyEnd, schedule: p.schedule, membersOnly: p.requireCustomer, couponCode: p.applyMode === 'COUPON' ? p.couponCode : null })),
        pushPublicKey: keys.publicKey,
        smsLogin: this.sms.enabled,
        payments: this.pay.driver,
        /** Girişten önce sırayla gösterilen tanıtım; boşsa doğrudan giriş açılır. */
        intro: intro.map((c) => ({ id: c.id, title: c.title, body: c.body, imageUrl: c.imageUrl, linkUrl: c.linkUrl, updatedAt: c.updatedAt })),
        /** "Nasıl kullanılır" rehberleri, işletmenin sırasıyla; yazının kendisi `GET /mobile-app/articles/:id` ile okunur. */
        guides: guides.map(({ videoUrl, ...g }) => ({ ...g, video: !!videoUrl })),
        features: { intro: true, articles: true, guides: true, branchInfo: true, suggestions: active.includes('POS'), coupons: active.includes('POS') },
      };
    });
  }

  /** Yayındaki yazılar, en yenisi üstte. */
  articles(appToken: string | undefined, page = 1, pageSize = 20) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      await this.open(tx, accountId, businessId);
      const where = { businessId, kind: 'ARTICLE', ...live(new Date()) };
      const total = await tx.mobileContent.count({ where });
      const rows = await tx.mobileContent.findMany({ where, orderBy: [{ startsAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize });
      return { items: rows.map(articleCard), total, page, pageSize };
    });
  }

  article(appToken: string | undefined, id: string) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      await this.open(tx, accountId, businessId);
      const row = await tx.mobileContent.findFirst({ where: { id, businessId, kind: { in: RICH }, ...live(new Date()) } });
      if (!row) throw new NotFoundException('Yazı bulunamadı.');
      return { ...articleCard(row), html: row.body ?? '', videoUrl: row.videoUrl };
    });
  }

  /** Hikâye ya da duyuru açıldı: görüntülenme sayısı. */
  async viewed(appToken: string | undefined, id: string) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      const { business } = await this.open(tx, accountId, businessId);
      const today = localClock(new Date(), business.timezone).day;
      // Ham SQL: Prisma'nın güncellemesi updatedAt'i de değiştirir; telefon "görüldü" kaydını o değerle tutar.
      const counted = await tx.$executeRaw`UPDATE mobile_contents SET view_count = view_count + 1
        WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid AND id = ${id}::uuid AND kind IN ('STORY', 'POPUP')`;
      if (counted) {
        // Rapor: günlük görüntülenme.
        await tx.$executeRaw`INSERT INTO mobile_content_view_days (account_id, business_id, content_id, day, views)
          VALUES (${accountId}::uuid, ${businessId}::uuid, ${id}::uuid, ${today}::date, 1)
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
      await markPhoneVerified(tx, member.id, row.createdAt);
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
      const payments = await tx.mobilePayment.findMany({ where: { memberId: member.id, status: { not: 'PENDING' } }, orderBy: { createdAt: 'desc' }, take: 20 });
      const waiting = await tx.mobilePayment.findMany({ where: { memberId: member.id, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 20 });
      const since = new Date(Date.now() - 86_400_000);
      const sentToday = gifts.filter((g) => g.fromMemberId === member.id && g.createdAt >= since).length;
      const devices = await tx.mobilePushSubscription.count({ where: { memberId: member.id, disabledAt: null } });
      return {
        business: business.name,
        /** Hediye, hediye kodu ve ödeme istekleri `clientRequestId` alır. */
        acceptsRequestId: true,
        member: { id: member.id, name: member.name, code: member.code, balance: member.balance, earnedTotal: member.earnedTotal, redeemedTotal: member.redeemedTotal, visitCount: member.visitCount, lastVisitAt: member.lastVisitAt, frozen: !!member.frozenAt, hasPhone: !!member.phone },
        program: { name: program.name, type: program.type, stampThreshold: program.stampThreshold, stampReward: program.stampReward, codeFormat: program.codeFormat, cardTitle: program.cardTitle, products: await loyaltyProducts(tx, member.businessId, program.type) },
        /** Kendi programı olan şubelerdeki bakiyeler; `member.balance` ortak programınkidir. */
        branchBalances: (await branchBalances(tx, member.businessId, [member.id])).get(member.id) ?? [],
        transactions: txs.map((t) => ({ id: t.id, kind: t.kind, points: t.points, amount: t.amount, note: t.note, reversed: !!t.reversedAt, branchName: t.branchId ? (branches.get(t.branchId) ?? null) : null, createdAt: t.createdAt })),
        orders: sales.map((s) => ({ id: s.id, soldAt: s.soldAt, total: s.total, status: s.status, receiptNo: s.receiptNo, branchName: branches.get(s.branchId) ?? null, items: s.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), total: i.total })) })),
        gifts: gifts.map((g) => ({ id: g.id, direction: g.fromMemberId === member.id ? 'SENT' : 'RECEIVED', other: others.get(g.fromMemberId === member.id ? g.toMemberId : g.fromMemberId) ?? '–', points: g.points, note: g.note, createdAt: g.createdAt })),
        giftsLeftToday: Math.max(0, GIFTS_PER_DAY - sentToday),
        payments: payments.map((p) => ({ id: p.id, provider: p.provider, amount: p.amount, tip: p.tip, note: p.note, status: p.status, refundedAmount: p.refundedAmount, createdAt: p.createdAt })),
        /** Sonucu bekleyen ödemeler (`payments` içinde yer almaz). */
        pendingPayments: waiting.map((p) => ({ id: p.id, amount: p.amount, note: p.note, createdAt: p.createdAt })),
        devices,
      };
    });
  }

  /** Üyeden üyeye puan ya da damga hediyesi; alıcıya bildirim gider. */
  async gift(raw: string | undefined, dto: { toCode: string; points: number; note?: string | null; clientRequestId?: string | null }) {
    const prepared = await refuseReused(this.member(raw, async (tx, { member: seen, program }) => {
      const note = dto.note?.trim().slice(0, 140) || null;
      const id = await lockRequest(tx, dto.clientRequestId);
      const prev = id && (await tx.mobilePointGift.findUnique({ where: { id } }));
      if (prev) {
        const to = await tx.loyaltyMember.findUnique({ where: { id: prev.toMemberId }, select: { code: true } });
        if (prev.fromMemberId !== seen.id || prev.points !== dto.points || prev.note !== note || to?.code !== normalizeMemberCode(dto.toCode)) requestReused();
        const now = await tx.loyaltyMember.findUnique({ where: { id: seen.id }, select: { balance: true } });
        return { gift: prev, balance: now?.balance ?? 0, notify: null };
      }
      if (program.type === 'DISCOUNT') throw new BadRequestException('Bu programda hediye edilecek puan yok.');
      const code = normalizeMemberCode(dto.toCode);
      if (!code) throw new BadRequestException('Alıcının kart kodunu girin.');
      if (code === seen.code) throw new BadRequestException('Kendinize hediye gönderemezsiniz.');
      if (!Number.isInteger(dto.points) || dto.points <= 0) throw new BadRequestException('Hediye miktarı pozitif olmalı.');
      const found = await tx.loyaltyMember.findFirst({ where: { businessId: seen.businessId, code, deletedAt: null, archivedAt: null }, select: { id: true } });
      const gone = () => new NotFoundException('Bu kart koduyla üye bulunamadı.');
      if (!found) throw gone();
      // Bakiye, dondurma ve günlük sınır kilitten sonra okunur.
      await lockMembers(tx, seen.id, found.id);
      const member = await tx.loyaltyMember.findUniqueOrThrow({ where: { id: seen.id } });
      const to = await tx.loyaltyMember.findUnique({ where: { id: found.id } });
      if (member.frozenAt) throw new ForbiddenException('Kartınız incelemede; hediye gönderilemez.');
      if (!to || to.deletedAt || to.archivedAt) throw gone();
      if (to.frozenAt) throw new BadRequestException('Alıcının kartı şu anda hediye alamıyor.');
      const since = new Date(Date.now() - 86_400_000);
      const today = await tx.mobilePointGift.count({ where: { fromMemberId: member.id, createdAt: { gte: since } } });
      if (today >= GIFTS_PER_DAY) throw new HttpException({ statusCode: 429, code: 'GIFT_LIMIT', message: tmsg('Günde en çok {sayi} hediye gönderebilirsiniz.', { sayi: GIFTS_PER_DAY }) }, HttpStatus.TOO_MANY_REQUESTS);
      if (member.balance < dto.points) throw new BadRequestException('Bakiyeniz yetmiyor.');
      const gift = await tx.mobilePointGift.create({ data: { id, accountId: member.accountId, businessId: member.businessId, fromMemberId: member.id, toMemberId: to.id, points: dto.points, note } });
      const label = `Uygulamadan hediye`;
      await applyTx(tx, member, { kind: 'ADJUST', points: -dto.points, note: `${label}: ${to.code} kartına`, source: 'TRANSFER', createdByName: 'Müşteri uygulaması' });
      await applyTx(tx, to, { kind: 'ADJUST', points: dto.points, note: `${label}: ${member.code} kartından`, source: 'TRANSFER', createdByName: 'Müşteri uygulaması' });
      const after = await tx.loyaltyMember.findUnique({ where: { id: member.id }, select: { balance: true } });
      // Alıcıya giden ileti: işletmenin varsayılan dili.
      const lang = await accountLanguage(tx, member.accountId);
      const v = { ad: member.name.split(' ')[0], sayi: dto.points, tutar: (dto.points / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) };
      const body = program.type === 'STAMP' ? t(lang, '{ad} size {sayi} damga gönderdi.', v) : t(lang, '{ad} size {tutar} TL puan gönderdi.', v);
      return { gift, balance: after?.balance ?? 0, notify: { title: t(lang, 'Hediye puan geldi'), body, url: '/uye' } };
    }));
    const { gift, balance, notify } = prepared;
    if (!notify) return { id: gift.id, balance, duplicate: true };
    // Hediye yazıldı: bildirim gidemese de istek başarılıdır (yoksa ekran ikinci hediyeye yönlendirirdi).
    await this.notifyMembers(gift.accountId, gift.businessId, [gift.toMemberId], notify, { kind: 'GIFT' }).catch(() => Logger.warn('Hediye bildirimi gönderilemedi.'));
    return { id: gift.id, balance };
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

  /**
   * Uygulamadan ödeme. `clientRequestId` verilirse ödemenin kimliğidir: aynı istek yeniden gelirse para
   * ikinci kez alınmaz, ilk sonuç döner (ret de sonuçtur; yeni deneme yeni kimlik ister).
   */
  async payNow(raw: string | undefined, dto: { amount: number; note?: string | null; clientRequestId?: string | null }) {
    requireMobilePay(this.pay);
    if (!Number.isInteger(dto.amount) || dto.amount < 100 || dto.amount > 5_000_000) throw new BadRequestException('Tutar 1 TL ile 50.000 TL arasında olmalı.');
    const note = dto.note?.trim().slice(0, 140) || null;
    const { row, duplicate } = await refuseReused(this.member(raw, async (tx, { member }) => {
      const id = await lockRequest(tx, dto.clientRequestId);
      const prev = id && (await tx.mobilePayment.findUnique({ where: { id } }));
      if (prev) {
        // Sipariş ödemesinin kimliği bu uçta kullanılmaz.
        if (prev.memberId !== member.id || prev.amount !== dto.amount || prev.note !== note || prev.requestId) requestReused();
        return { row: prev, duplicate: true };
      }
      if (!id) {
        // Kimlik göndermeyen ekran: aynı ödemenin sonucu hâlâ bekleniyorsa yeni tahsilat değil, onun tekrarıdır.
        await lockRequest(tx, 'odeme:' + member.id);
        const waiting = await tx.mobilePayment.findFirst({ where: { memberId: member.id, status: 'PENDING', requestId: null, amount: dto.amount, note }, orderBy: { createdAt: 'desc' } });
        if (waiting) return { row: waiting, duplicate: true };
      }
      return { row: await this.openPayment(tx, member, { id, amount: dto.amount, note }), duplicate: false };
    }));
    const p = await this.finishPayment(row, !duplicate);
    if (p.status === 'FAILED') throw this.declined(p);
    return { id: p.id, status: p.status, provider: p.provider, ...(duplicate ? { duplicate } : {}) };
  }

  /** Tahsilat niyeti: sağlayıcıya gitmeden önce yazılır ki yanıt kaybolsa da sonucu sorulabilsin. */
  openPayment(tx: Tx, member: { id: string; accountId: string; businessId: string }, p: { id?: string; amount: number; /** `amount` içindeki bahşiş. */ tip?: number; note: string | null; requestId?: string; ticketId?: string }) {
    return tx.mobilePayment.create({ data: { id: p.id, accountId: member.accountId, businessId: member.businessId, memberId: member.id, amount: p.amount, tip: p.tip ?? 0, note: p.note, requestId: p.requestId, ticketId: p.ticketId, provider: this.pay.driver, status: 'PENDING' } });
  }

  declined(p: { closeReason: string | null }) {
    return new ConflictException({ statusCode: 409, code: 'PAYMENT_FAILED', message: p.closeReason ?? tmsg('Ödeme alınamadı.') });
  }

  /**
   * Ödemeyi sonuca bağlar. Sağlayıcıdan tahsilatı yalnız niyeti yazan istek ister (`first`); yineleyen
   * istek ve saat sonucu sorar, bir daha tahsil etmez. Beklerken veritabanı bağlantısı tutulmaz.
   * Sonuç birkaç saniyede belli olmazsa 409 PAYMENT_PENDING.
   */
  async finishPayment(p: MobilePayment, first = false, waitMs = 6000): Promise<MobilePayment> {
    if (p.status !== 'PENDING') return p;
    const read = () => this.db.run({ accountId: p.accountId }, (tx) => tx.mobilePayment.findUniqueOrThrow({ where: { id: p.id } }));
    if (first) {
      try {
        return await this.savePayment(p, await answered(this.pay.charge({ amount: p.amount, reference: p.id })));
      } catch {
        // Yanıt gelmedi ya da yazılamadı: para alınmış olabilir, aşağıda sorulur.
      }
    }
    const until = Date.now() + (first ? 1000 : waitMs);
    for (;;) {
      const cur = await read();
      if (cur.status !== 'PENDING') return cur;
      const found = await answered(this.pay.find({ reference: p.id })).catch(() => null);
      if (found?.state === 'PAID') return this.savePayment(p, { ok: true, reference: found.reference });
      if (found?.state === 'FAILED') return this.savePayment(p, { ok: false, error: found.error });
      // Bu kadar süredir sağlayıcının bilmediği istek ona hiç ulaşmamıştır.
      if (found?.state === 'NONE' && Date.now() - cur.createdAt.getTime() > ATTEMPT_MS) return this.savePayment(p, { ok: false, error: tmsg('Ödeme tamamlanmadı; kartınızdan para çekilmedi.') });
      if (Date.now() >= until) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new ConflictException({ statusCode: 409, code: 'PAYMENT_PENDING', paymentId: p.id, message: tmsg('Ödemenin sonucu bekleniyor. Birazdan yeniden deneyin; kartınızdan ikinci kez para çekilmez.') });
  }

  private savePayment(p: MobilePayment, r: { ok: boolean; reference?: string; error?: string }) {
    return this.db.run({ accountId: p.accountId }, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${p.id}::uuid FOR UPDATE`;
      const cur = await tx.mobilePayment.findUniqueOrThrow({ where: { id: p.id } });
      // "Alınmadı" yazıldıktan sonra gelen onay: para alınmıştır.
      const late = r.ok && cur.status === 'FAILED';
      if (cur.status !== 'PENDING' && !late) return cur;
      // Üye bu arada aynı siparişi yeniden ödediyse geç onaylanan tahsilat siparişsiz kalır; saat iade eder.
      const spare = late && !!cur.requestId && !(await tx.mobileOrder.findFirst({ where: { paymentId: cur.id }, select: { id: true } }));
      return tx.mobilePayment.update({ where: { id: p.id }, data: r.ok
        ? { status: 'PAID', providerRef: r.reference ?? null, closeReason: null, ...(late && cur.requestId ? { requestId: cur.id } : {}), ...(spare ? { ticketId: null } : {}) }
        : { status: 'FAILED', closeReason: (r.error ?? '').slice(0, 200) || null } });
    });
  }

  /** Saat: sonucu belli olmayan ödemeler, siparişi açılamamış ödemeler ve yanıtı gelmeyen iadeler. */
  async settlePending(accountId: string) {
    if (this.pay.driver === 'NONE') return 0;
    const before = (ms: number) => new Date(Date.now() - ms);
    const { waiting, spare } = await this.db.run({ accountId }, async (tx) => ({
      waiting: await tx.mobilePayment.findMany({ where: { status: 'PENDING', provider: this.pay.driver, createdAt: { lt: before(ATTEMPT_MS) } }, orderBy: { createdAt: 'asc' }, take: 100 }),
      spare: await tx.mobilePayment.findMany({ where: { status: 'PAID', provider: this.pay.driver, requestId: { not: null }, ticketId: null, refundedAmount: 0, createdAt: { lt: before(ORDERLESS_MS) } }, select: { id: true }, take: 100 }),
    }));
    let n = 0;
    for (const p of waiting) if (await this.finishPayment(p, false, 0).then(() => true, () => false)) n++;
    for (const p of spare) if (await this.returnUnused(accountId, p.id).catch(() => false)) n++;
    const refunds = await this.db.run({ accountId }, (tx) => tx.mobilePaymentRefund.findMany({ where: { status: 'PENDING', OR: [{ attemptedAt: null, createdAt: { lt: before(ATTEMPT_MS) } }, { attemptedAt: { lt: before(ATTEMPT_MS) } }] }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 100 }));
    for (const r of refunds) if ((await settleRefund(this.db, this.pay, accountId, r.id).catch(() => null))?.status === 'DONE') n++;
    return n;
  }

  /** Siparişe bağlanmamış tahsilatın tamamını geri verir; bağlandıysa dokunmaz. */
  async returnUnused(accountId: string, paymentId: string) {
    const refund = await this.db.run({ accountId }, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const p = await tx.mobilePayment.findUnique({ where: { id: paymentId } });
      if (!p || p.status !== 'PAID' || p.ticketId || leftOf(p) <= 0) return null;
      return reserveRefund(tx, p, { amount: leftOf(p), reason: 'Sipariş açılamadı; tutar iade edildi.', byName: 'Mobil uygulama', ticketAction: 'NONE', closeAction: 'CANCEL' });
    });
    return refund ? (await settleRefund(this.db, this.pay, accountId, refund.id)).status === 'DONE' : false;
  }

  // ---------- Bildirim gönderimi ----------

  /** Üyelerin etkin aboneliklerine gönderir; gönderim kaydını yazar. */
  async notifyMembers(accountId: string, businessId: string, memberIds: string[], message: PushMessage, opts: { kind: NotifyKind; campaignId?: string; ruleKind?: string }) {
    return this.deliver(accountId, message, await this.db.run({ accountId }, (tx) => this.prepare(tx, accountId, businessId, memberIds, opts)));
  }

  /**
   * Gönderim kaydı. Kimin gönderdiği bu işlemde belli olur; ağa çıkış (`deliver`) işlem bittikten sonradır. Satır sonucu
   * gelene kadar `pending` ve başarısız yazılır: süreç kapanırsa gönderilmiş görünmez.
   */
  private async prepare(tx: Tx, accountId: string, businessId: string, memberIds: string[], opts: { kind: NotifyKind; campaignId?: string; ruleKind?: string }) {
    const keys = await this.keys(tx, accountId);
    const subs = await tx.mobilePushSubscription.findMany({ where: { businessId, memberId: { in: memberIds }, disabledAt: null } });
    const byMember = new Map<string, typeof subs>();
    for (const s of subs) byMember.set(s.memberId, [...(byMember.get(s.memberId) ?? []), s]);
    const rows = memberIds.map((memberId) => ({ id: randomUUID(), accountId, businessId, campaignId: opts.campaignId ?? null, memberId, kind: opts.kind, ruleKind: opts.ruleKind ?? null, ...(byMember.has(memberId) ? { status: 'FAILED', pending: true, error: 'Gönderimin sonucu belli değil.' } : { status: 'NO_DEVICE' }), devices: byMember.get(memberId)?.length ?? 0 }));
    if (rows.length) await tx.mobilePushDelivery.createMany({ data: rows });
    if (opts.campaignId) await tx.mobilePushCampaign.update({ where: { id: opts.campaignId }, data: { targeted: { increment: rows.length }, noDevice: { increment: rows.length - byMember.size } } });
    return { keys, rows, byMember };
  }

  private async deliver(accountId: string, message: PushMessage, prep: Awaited<ReturnType<MobileAppService['prepare']>>) {
    const failed: { id: string; error: string }[] = [];
    const ok = new Set<string>();
    const gone: string[] = [];
    const failedSubs: string[] = [];
    for (const row of prep.rows) {
      const subs = prep.byMember.get(row.memberId);
      if (!subs) continue;
      const payload = JSON.stringify({ kind: 'MOBILE_APP', title: message.title, body: message.body, url: message.url || '/uye', ...(message.imageUrl ? { image: message.imageUrl } : {}), open: openToken(accountId, row.id) });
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
    const noDevice = prep.rows.filter((r) => r.status === 'NO_DEVICE').length;
    const sent = prep.rows.length - noDevice - failed.length;
    return this.db.run({ accountId }, async (tx) => {
      for (const f of failed) await tx.mobilePushDelivery.update({ where: { id: f.id }, data: { pending: false, error: f.error.slice(0, 200) } });
      if (sent) await tx.mobilePushDelivery.updateMany({ where: { id: { in: prep.rows.map((r) => r.id) }, pending: true }, data: { pending: false, status: 'SENT', error: null } });
      const campaignId = prep.rows[0]?.campaignId;
      if (campaignId) await tx.mobilePushCampaign.update({ where: { id: campaignId }, data: { delivered: { increment: sent }, failed: { increment: failed.length } } });
      if (ok.size) await tx.mobilePushSubscription.updateMany({ where: { id: { in: [...ok] } }, data: { lastSuccessAt: new Date(), failCount: 0 } });
      if (gone.length) await tx.mobilePushSubscription.updateMany({ where: { id: { in: gone } }, data: { disabledAt: new Date() } });
      if (failedSubs.length) await tx.mobilePushSubscription.updateMany({ where: { id: { in: failedSubs } }, data: { failCount: { increment: 1 } } });
      return { targeted: prep.rows.length, delivered: sent, failed: failed.length, noDevice, deliveryIds: new Map(prep.rows.map((r) => [r.memberId, r.id])) };
    });
  }

  // ---------- Panel ----------

  /** İzinlerden biri işletmeyi kapsamalı. İçerik, bildirim ve ödeme ayrı izindir; ötekiler sadakat yönetimiyle açılır. */
  async business(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[] = ['LOYALTY_MANAGE']) {
    requireLoyalty(access, perms);
    if (!perms.some((p) => access.coversBusiness(p, businessId))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    const b = await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { id: true, name: true, timezone: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  /** Kitle: arşivsiz, silinmemiş, dondurulmamış üyeler; süzgece göre. */
  private audienceWhere(businessId: string, c: Audience) {
    const base = { businessId, deletedAt: null, archivedAt: null, frozenAt: null };
    // Elle seçilen üyeye yalnız ticari ileti izni varsa gider.
    if (c.audience === 'MEMBERS' || c.memberIds?.length) return { ...base, id: { in: c.memberIds ?? [] }, contactConsentAt: { not: null } };
    if (c.audience === 'MIN_BALANCE') return { ...base, balance: { gte: c.audienceValue ?? 0 } };
    if (c.audience === 'INACTIVE') {
      const before = new Date(Date.now() - (c.audienceValue ?? 30) * 86_400_000);
      return { ...base, OR: [{ lastVisitAt: null, createdAt: { lt: before } }, { lastVisitAt: { lt: before } }] };
    }
    return base;
  }

  overview(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.business(tx, access, businessId, MOBILE_APP_ALL);
      const can = (p: PermissionKey) => access.coversBusiness(p, businessId);
      const program = await tx.loyaltyProgram.findFirst({ where: { businessId }, select: { active: true, name: true, type: true } });
      const contents = can('MOBILE_CONTENT') ? await tx.mobileContent.findMany({ where: { businessId }, orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }] }) : [];
      const campaigns = can('MOBILE_NOTIFY') ? await tx.mobilePushCampaign.findMany({ where: { businessId, hiddenAt: null }, orderBy: { createdAt: 'desc' }, take: 50 }) : [];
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
        contents: contents.filter((c) => OLD_KINDS.includes(c.kind)).map((c) => ({ ...c, frames: (c.frames as unknown[] | null) ?? [] })),
        intro: contents.filter((c) => c.kind === 'INTRO').reverse().sort((x, y) => x.sortOrder - y.sortOrder),
        articles: contents.filter((c) => c.kind === 'ARTICLE').sort((x, y) => +(y.startsAt ?? y.createdAt) - +(x.startsAt ?? x.createdAt)),
        guides: contents.filter((c) => c.kind === 'GUIDE').reverse().sort((x, y) => x.sortOrder - y.sortOrder),
        campaigns: campaigns.map((c) => ({ ...campaignView(c), opened: openedBy.get(c.id) ?? 0 })),
        permissions: { content: can('MOBILE_CONTENT'), notify: can('MOBILE_NOTIFY'), payment: can('MOBILE_PAYMENT'), loyalty: can('LOYALTY_MANAGE') },
        features: { files: true, video: true, storyCover: true, intro: true, articles: true, guides: true, schedule: true, selectedMembers: true, branchInfo: true, welcome: true, campaignResult: true },
        pushDriver: this.push.driver,
        payDriver: this.pay.driver,
      };
    });
  }

  /** Görsel yükler; dönen adres içerikte, bildirimde ya da şube bilgisinde kullanılır. */
  async uploadImage(access: Access, businessId: string, file: Buffer | undefined) {
    const by = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_CONTENT', 'MOBILE_NOTIFY']);
      return actorName(tx, access);
    });
    return storeMobileImage(this.db, { accountId: access.accountId, businessId }, file, by);
  }

  /** Yazının videosunu yükler; dönen adres `videoUrl` alanına yazılır. */
  async uploadVideo(access: Access, businessId: string, file: Buffer | undefined) {
    const by = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_CONTENT']);
      return actorName(tx, access);
    });
    return storeMobileVideo(this.db, { accountId: access.accountId, businessId }, file, by);
  }

  /** Eski ekran küçük resmi isteğin içine gömer; o da dosyaya yazılır. Çözülemeyen resim bugünkü gibi olduğu gibi kalır. */
  private async unembed(access: Access, businessId: string, v: string | null | undefined) {
    const data = embeddedImage(v);
    return data ? this.uploadImage(access, businessId, data).then((f) => f.url, (e) => { if (e instanceof BadRequestException) return v; throw e; }) : v;
  }

  async saveContent(access: Access, businessId: string, dto: ContentInput, id?: string) {
    const image = await this.unembed(access, businessId, dto.imageUrl);
    const story: { imageUrl: string | null | undefined; caption?: string | null }[] = [];
    if (dto.kind === 'STORY') for (const f of dto.frames ?? []) story.push({ ...f, imageUrl: await this.unembed(access, businessId, f.imageUrl) });
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_CONTENT']);
      await lockMobileContent(tx, businessId);
      const scope = { accountId: access.accountId, businessId };
      const prev = id ? await tx.mobileContent.findFirst({ where: { id, businessId } }) : null;
      if (id && !prev) throw new NotFoundException('İçerik bulunamadı.');
      if (prev && prev.kind !== dto.kind) throw new BadRequestException('İçeriğin türü değiştirilemez.');
      const article = RICH.includes(dto.kind);
      // Yazının yayın tarihi başlangıcıdır; verilmezse hemen yayınlanır.
      const startsAt = day(dto.startsAt) ?? (dto.kind === 'ARTICLE' ? (prev?.startsAt ?? new Date()) : null);
      const endsAt = day(dto.endsAt);
      if (startsAt && endsAt && startsAt >= endsAt) throw new BadRequestException('Bitiş başlangıçtan sonra olmalı.');
      const frames = dto.kind === 'STORY' ? [] as { imageUrl: string; caption: string | null }[] : null;
      for (const f of story) {
        const imageUrl = await imageAddress(tx, scope, f.imageUrl, true);
        if (imageUrl) frames!.push({ imageUrl, caption: f.caption?.trim().slice(0, 140) || null });
      }
      const imageUrl = await imageAddress(tx, scope, image, OLD_KINDS.includes(dto.kind));
      if (dto.kind === 'STORY' && !frames?.length && !imageUrl) throw new BadRequestException('Hikâyeye en az bir görsel ekleyin.');
      if (dto.kind === 'SLIDER' && !imageUrl) throw new BadRequestException('Slider için görsel gerekli.');
      if (dto.kind === 'INTRO' && !imageUrl) throw new BadRequestException('Tanıtım için görsel gerekli.');
      const body = (article ? cleanRichText(dto.body ?? '') : dto.body?.trim()) || null;
      if (article && !plainText(body ?? '')) throw new BadRequestException('Yazının metnini girin.');
      // Temizlenmiş metin yeniden kaydedilebilmeli: saklanan uzunluk istek sınırını aşmaz.
      if (article && (plainText(body!).length > 30_000 || body!.length > 100_000)) throw new BadRequestException('Yazı çok uzun. En çok 30.000 karakter yazın ya da yazıyı ikiye bölün.');
      if (!article && dto.videoUrl) throw new BadRequestException('Video yalnız yazıya ve rehbere eklenir.');
      if (!article && body && body.length > 600) throw new BadRequestException('Metin en fazla 600 karakter olabilir.');
      const data = {
        kind: dto.kind,
        title: dto.title.trim(),
        body,
        // Gönderilmeyen yeni alan (eski ekran) olduğu gibi kalır.
        summary: dto.summary === undefined ? undefined : dto.summary?.trim() || null,
        imageUrl,
        coverUrl: dto.coverUrl === undefined ? undefined : await imageAddress(tx, scope, dto.coverUrl),
        videoUrl: dto.videoUrl === undefined ? undefined : await videoAddress(tx, scope, dto.videoUrl),
        frames: frames ?? undefined,
        linkUrl: cleanLink(dto.linkUrl),
        startsAt,
        endsAt,
        sortOrder: dto.sortOrder ?? prev?.sortOrder ?? 0,
        active: dto.active ?? true,
        updatedByName: await actorName(tx, access),
      };
      const row = id
        ? await tx.mobileContent.update({ where: { id }, data })
        : await tx.mobileContent.create({ data: { accountId: access.accountId, businessId, ...data } });
      if (row.kind === 'INTRO' && row.active && (await tx.mobileContent.count({ where: { businessId, kind: 'INTRO', active: true } })) > INTRO_LIMIT) {
        throw new ConflictException({ statusCode: 409, code: 'INTRO_LIMIT', message: tmsg('En fazla {sayi} tanıtım görseli etkin olabilir.', { sayi: INTRO_LIMIT }) });
      }
      // Açılış duyurusu tek olur: yenisi etkinse eskiler kapanır.
      if (row.kind === 'POPUP' && row.active) await tx.mobileContent.updateMany({ where: { businessId, kind: 'POPUP', id: { not: row.id }, active: true }, data: { active: false } });
      await audit(tx, access, { action: id ? 'mobile.content_updated' : 'mobile.content_created', entityType: 'MOBILE_CONTENT', entityId: row.id, meta: { kind: row.kind, title: row.title } });
      return row;
    });
  }

  /** Sürükleyerek sıralama: o türdeki bütün içeriklerin kimliği yeni sırasıyla gelir. */
  orderContents(access: Access, businessId: string, kind: ContentKind, ids: string[]) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_CONTENT']);
      await lockMobileContent(tx, businessId);
      const rows = await tx.mobileContent.findMany({ where: { businessId, kind }, select: { id: true } });
      const wanted = new Set(ids);
      if (wanted.size !== rows.length || rows.some((r) => !wanted.has(r.id))) throw new ConflictException({ statusCode: 409, code: 'CONTENT_LIST_CHANGED', message: 'Liste bu arada değişti. Yenileyip yeniden sıralayın.' });
      // Ham SQL: updatedAt değişmez; telefon "görüldü" kaydını o değerle tutar.
      await tx.$executeRaw`UPDATE mobile_contents c SET sort_order = w.ord - 1 FROM unnest(${[...wanted]}::uuid[]) WITH ORDINALITY AS w(id, ord)
        WHERE c.id = w.id AND c.account_id = ${access.accountId}::uuid AND c.business_id = ${businessId}::uuid`;
      await audit(tx, access, { action: 'mobile.contents_ordered', entityType: 'MOBILE_CONTENT', entityId: null, meta: { kind, count: wanted.size } });
      return { ok: true };
    });
  }

  deleteContent(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_CONTENT']);
      const r = await tx.mobileContent.deleteMany({ where: { id, businessId } });
      if (!r.count) throw new NotFoundException('İçerik bulunamadı.');
      await audit(tx, access, { action: 'mobile.content_deleted', entityType: 'MOBILE_CONTENT', entityId: id });
      return { ok: true };
    });
  }

  audienceCount(access: Access, businessId: string, c: Audience) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const ids = (await tx.loyaltyMember.findMany({ where: this.audienceWhere(businessId, c), select: { id: true } })).map((m) => m.id);
      const withDevice = ids.length ? (await inChunks(ids, (part) => tx.mobilePushSubscription.groupBy({ by: ['memberId'], where: { memberId: { in: part }, disabledAt: null } }))).length : 0;
      if (c.audience !== 'MEMBERS') return { members: ids.length, withDevice };
      const noConsent = await tx.loyaltyMember.count({ where: { businessId, id: { in: c.memberIds ?? [] }, deletedAt: null, contactConsentAt: null } });
      return { members: ids.length, withDevice, selected: c.memberIds?.length ?? 0, noConsent };
    });
  }

  private async campaignData(tx: Tx, access: Access, businessId: string, dto: CampaignInput) {
    const members = dto.audience === 'MEMBERS' ? [...new Set(dto.memberIds ?? [])] : [];
    if (dto.audience === 'MEMBERS') {
      if (!members.length) throw new BadRequestException('Bildirimin gideceği üyeleri seçin.');
      if ((await tx.loyaltyMember.count({ where: { businessId, id: { in: members } } })) !== members.length) throw new BadRequestException('Seçilen üyelerden biri bulunamadı.');
    } else if (dto.audience !== 'ALL' && (dto.audienceValue === null || dto.audienceValue === undefined)) throw new BadRequestException('Kitle süzgecinin değerini girin.');
    if (dto.imageUrl) await lockMobileContent(tx, businessId);
    const imageUrl = dto.imageUrl === undefined ? undefined : await imageAddress(tx, { accountId: access.accountId, businessId }, dto.imageUrl);
    // Bildirim servisi tek iletide en çok 4 KB taşır.
    if (imageUrl && imageUrl.length > 500) throw new BadRequestException('Bildirim görselinin adresi çok uzun. Görseli dosya olarak yükleyin.');
    return { title: dto.title.trim(), body: dto.body.trim(), url: cleanLink(dto.url), imageUrl, ...(members.length ? { audience: 'MIN_BALANCE', audienceValue: NOBODY } : { audience: dto.audience, audienceValue: dto.audience === 'ALL' ? null : dto.audienceValue }), memberIds: members };
  }

  createCampaign(access: Access, businessId: string, dto: CampaignInput) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const row = await tx.mobilePushCampaign.create({ data: { accountId: access.accountId, businessId, ...(await this.campaignData(tx, access, businessId, dto)), createdByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'mobile.campaign_created', entityType: 'MOBILE_CAMPAIGN', entityId: row.id, meta: { title: row.title, audience: dto.audience } });
      return campaignView(row);
    });
  }

  /** Yalnız taslak düzenlenir; ileri tarihli kampanya önce taslağa alınır. */
  updateCampaign(access: Access, businessId: string, id: string, dto: CampaignInput) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const r = await tx.mobilePushCampaign.updateMany({ where: { id, businessId, status: 'DRAFT', scheduledAt: null }, data: await this.campaignData(tx, access, businessId, dto) });
      const row = await tx.mobilePushCampaign.findFirst({ where: { id, businessId, hiddenAt: null } });
      if (!row) throw new NotFoundException('Kampanya bulunamadı.');
      if (!r.count) throw new ConflictException({ statusCode: 409, code: 'CAMPAIGN_NOT_DRAFT', message: 'Yalnız taslak düzenlenir. İleri tarihli bildirimi önce taslağa alın.' });
      await audit(tx, access, { action: 'mobile.campaign_updated', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { title: row.title, audience: dto.audience } });
      return campaignView(row);
    });
  }

  /** Kampanya ve elle seçilmiş üyeleri. */
  campaign(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const row = await tx.mobilePushCampaign.findFirst({ where: { id, businessId, hiddenAt: null } });
      if (!row) throw new NotFoundException('Kampanya bulunamadı.');
      const members = await tx.loyaltyMember.findMany({ where: { businessId, id: { in: row.memberIds }, deletedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, code: true, contactConsentAt: true } });
      return { ...campaignView(row), members: members.map(({ contactConsentAt, ...m }) => ({ ...m, consent: !!contactConsentAt })) };
    });
  }

  /** Gönderilen bildirimin getirdiği ziyaret ve harcama. Üye harcaması gösterdiği için sadakat yönetimi ister. */
  campaignResult(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['LOYALTY_MANAGE']);
      const row = await tx.mobilePushCampaign.findFirst({ where: { id, businessId, hiddenAt: null, status: { in: ['SENDING', 'SENT'] } }, select: { id: true } });
      if (!row) throw new NotFoundException('Kampanya bulunamadı.');
      const { currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
      return campaignResult(tx, { accountId: access.accountId, businessId, sends: { campaignId: id }, currency, now: new Date() });
    }, { timeoutMs: 30_000 });
  }

  /** Taslağı ya da gönderilmiş bildirimi listeden siler; üyelere gidenlerin kaydı (`deliveries`) kalır. */
  deleteCampaign(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const row = await tx.mobilePushCampaign.findFirst({ where: { id, businessId, hiddenAt: null } });
      const drafts = await tx.mobilePushCampaign.deleteMany({ where: { id, businessId, status: 'DRAFT' } });
      const hidden = drafts.count ? drafts : await tx.mobilePushCampaign.updateMany({ where: { id, businessId, status: 'SENT', hiddenAt: null }, data: { hiddenAt: new Date() } });
      if (!row || !hidden.count) throw new ConflictException('Gönderimi süren bildirim silinemez. Gönderim bitince silebilirsiniz.');
      const sent = !drafts.count;
      await audit(tx, access, { action: 'mobile.campaign_deleted', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { title: row.title, ...(sent ? { sent, body: row.body, targeted: row.targeted, delivered: row.delivered } : {}) } });
      return { ok: true };
    });
  }

  /**
   * Kampanyayı kuyruğa alır: istek içinde üye sınırı yoktur. Zamanlayıcı (MobileClock) parça parça
   * gönderir; yanıt beklemeden panel ilerlemeyi gösterir. `scheduledAt` verilirse o an gelince gönderilir.
   */
  async sendCampaign(access: Access, businessId: string, id: string, at?: string | null) {
    const scheduledAt = day(at);
    if (scheduledAt && (scheduledAt.getTime() <= Date.now() || scheduledAt.getTime() > Date.now() + 366 * 86_400_000)) throw new BadRequestException('Gönderim zamanı gelecekte ve en çok bir yıl sonra olmalı.');
    const row = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const c = await tx.mobilePushCampaign.findFirst({ where: { id, businessId, hiddenAt: null } });
      if (!c) throw new NotFoundException('Kampanya bulunamadı.');
      const name = await actorName(tx, access);
      // Çift gönderimi önler: yalnız taslaktan bir kez geçer.
      const r = await tx.mobilePushCampaign.updateMany({ where: { id, status: 'DRAFT', scheduledAt: null }, data: { ...(scheduledAt ? { scheduledAt } : { status: 'QUEUED', queuedAt: new Date() }), sentByName: name } });
      if (!r.count) throw new ConflictException('Bu kampanya zaten gönderildi.');
      const members = await tx.loyaltyMember.count({ where: this.audienceWhere(businessId, c) });
      await audit(tx, access, scheduledAt
        ? { action: 'mobile.campaign_scheduled', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { members, at: scheduledAt.toISOString() } }
        : { action: 'mobile.campaign_sent', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { members, queued: true } });
      return campaignView(await tx.mobilePushCampaign.findUniqueOrThrow({ where: { id } }));
    });
    if (!scheduledAt && process.env.NODE_ENV !== 'test') setImmediate(() => void this.processQueue(access.accountId).catch(() => undefined));
    return row;
  }

  /** İleri tarihli kampanyayı taslağa alır; gönderimi başladıysa 409. */
  unscheduleCampaign(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const r = await tx.mobilePushCampaign.updateMany({ where: { id, businessId, status: 'DRAFT', scheduledAt: { not: null } }, data: { scheduledAt: null, sentByName: null } });
      if (!r.count) throw new ConflictException('Yalnız zamanı gelmemiş ileri tarihli bildirim taslağa alınır.');
      await audit(tx, access, { action: 'mobile.campaign_unscheduled', entityType: 'MOBILE_CAMPAIGN', entityId: id });
      return campaignView(await tx.mobilePushCampaign.findUniqueOrThrow({ where: { id } }));
    });
  }

  /** Hesabın kuyruktaki ve zamanı gelmiş kampanyalarını işler; her kampanyadan en çok `batches` parça. */
  async processQueue(accountId: string, batches = 200) {
    let processed = 0;
    const due = { OR: [{ status: { in: ['QUEUED', 'SENDING'] } }, { status: 'DRAFT', scheduledAt: { lte: new Date() } }] };
    const campaigns = await this.db.run({ accountId }, (tx) => tx.mobilePushCampaign.findMany({ where: due, orderBy: [{ queuedAt: 'asc' }, { scheduledAt: 'asc' }], select: { id: true } }));
    for (const { id } of campaigns) {
      for (let i = 0; i < batches; i++) {
        // Parça kilit altında ayrılır ve kaydı aynı işlemde yazılır: iki süreç aynı üyeye göndermez.
        const batch = await this.db.run({ accountId }, async (tx) => {
          await lockRow(tx, 'mobile_push_campaigns', id);
          const c = await tx.mobilePushCampaign.findFirst({ where: { id, ...due } });
          if (!c) return null;
          // İleri tarih gelene dek uygulama kapatıldıysa gönderilmez, taslağa döner.
          if (c.status === 'DRAFT' && !(await this.open(tx, accountId, c.businessId).then(() => true, (e) => { if (e instanceof NotFoundException) return false; throw e; }))) {
            await tx.mobilePushCampaign.update({ where: { id }, data: { scheduledAt: null, sentByName: null } });
            await audit(tx, { accountId }, { action: 'mobile.campaign_unscheduled', entityType: 'MOBILE_CAMPAIGN', entityId: id, meta: { automatic: true, reason: 'APP_CLOSED' } });
            return null;
          }
          const members = (await tx.loyaltyMember.findMany({ where: { AND: [this.audienceWhere(c.businessId, c), c.cursor ? { id: { gt: c.cursor } } : {}] }, orderBy: { id: 'asc' }, select: { id: true }, take: QUEUE_BATCH })).map((m) => m.id);
          await tx.mobilePushCampaign.update({ where: { id }, data: members.length ? { status: 'SENDING', queuedAt: c.queuedAt ?? new Date(), cursor: members[members.length - 1] } : { status: 'SENT', sentAt: new Date() } });
          return members.length ? { c, members, prep: await this.prepare(tx, accountId, c.businessId, members, { kind: 'CAMPAIGN', campaignId: id }) } : null;
        });
        if (!batch) break;
        await this.deliver(accountId, batch.c, batch.prep);
        processed += batch.members.length;
      }
    }
    return processed;
  }

  deliveries(access: Access, businessId: string, q: { campaignId?: string; kind?: string }) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const rows = await tx.mobilePushDelivery.findMany({ where: { businessId, ...(q.campaignId ? { campaignId: q.campaignId } : {}), ...(q.kind ? { kind: q.kind } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true, deletedAt: true } })).map((m) => [m.id, m.deletedAt ? 'Silinmiş üye' : `${m.name} · ${m.code}`]));
      // Yeni ekran `outcome` alanına bakar; eski ekran bildiği durumu (başarısız) ve nedenini görür.
      const outcome = (r: (typeof rows)[number]) => (!r.pending ? r.status : +r.createdAt < Date.now() - UNKNOWN_MS ? 'UNKNOWN' : 'SENDING');
      return { items: rows.map((r) => ({ ...r, outcome: outcome(r), error: r.error && translateText(currentLanguage(), r.error), memberName: names.get(r.memberId) ?? '–' })) };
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
      await this.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const all = await tx.mobilePayment.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 200, include: { refunds: { where: { status: { in: ['PENDING', 'FAILED'] } }, select: { status: true } } } });
      const rows = all.map(({ refunds = [], ...p }) => ({ ...p, refundPending: refunds.some((r) => r.status === 'PENDING'), refundFailed: refunds.some((r) => r.status === 'FAILED') }));
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      const items = rows.map((r) => ({ ...r, memberName: names.get(r.memberId) ?? '–' }));
      return { items: items.filter((r) => r.status !== 'PENDING'), pending: items.filter((r) => r.status === 'PENDING'), provider: this.pay.driver, acceptsRequestId: true };
    });
  }

  /**
   * Ödemenin kalanını geri verip kapatır (iade ya da iptal). Tutar sağlayıcıya gitmeden ayrılır: aynı anda
   * gelen ikinci istek 409 alır. Adisyondaki ödemesi önce `beforeRefund` ile silinir; iade orada ayrılmışsa
   * (`prepared`) burada yalnız sonuca bağlanır.
   */
  async closePayment(access: Access, businessId: string, id: string, action: CloseAction, reason: string, clientRequestId?: string | null, prepared: PreparedRefund = {}) {
    requireMobilePay(this.pay);
    const why = reason.trim().slice(0, 200);
    const start = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, ['MOBILE_PAYMENT']);
      const key = await lockRequest(tx, clientRequestId);
      // Kilit sırası adisyon komutuyla aynıdır: önce adisyon, sonra uygulama ödemesi.
      await tx.$queryRaw`SELECT 1 FROM pos_tickets WHERE id = (SELECT ticket_id FROM mobile_payments WHERE id = ${id}::uuid AND account_id = ${access.accountId}::uuid) FOR UPDATE`;
      // Adisyona işleme ve iade bu satırda sıraya girer: aşağıdaki karar ödemenin son hâline göredir.
      await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.mobilePayment.findFirst({ where: { id, businessId } });
      if (!p) throw new NotFoundException('Ödeme bulunamadı.');
      if (prepared.refundId) return { refundId: prepared.refundId, repeat: false, retry: false };
      const prev = key && (await tx.mobilePaymentRefund.findFirst({ where: { clientRequestId: key } }));
      if (prev) {
        if (prev.paymentId !== p.id || prev.closeAction !== action || prev.reason !== why) requestReused();
        return { refundId: prev.id, repeat: true, retry: false };
      }
      requireMobilePay(this.pay, p.provider);
      if (p.status !== 'PAID') throw new ConflictException('Yalnız alınmış ödeme iade ya da iptal edilir.');
      // k4-sadakat 6: süren kısmi iade (ya da adisyona işleme) bitmeden kapatılmaz.
      if (p.refundLockAt && Date.now() - p.refundLockAt.getTime() < ATTEMPT_MS) throw new ConflictException('Bu ödemede kısmi iade sürüyor; biraz sonra yeniden deneyin.');
      // k4-sadakat 6: daha önce kısmen iade edildiyse yalnız kalan iade edilir.
      // Kalan yok ama adisyonda yapılan iadeyi banka reddetmiş: aynı düğme onu yeniden dener.
      const owed = leftOf(p) <= 0 && (await tx.mobilePaymentRefund.findFirst({ where: { paymentId: p.id, status: 'FAILED' }, orderBy: { createdAt: 'asc' } }));
      if (owed) return { refundId: owed.id, repeat: false, retry: true };
      // `beforeRefund` baktıktan sonra adisyona işlendi: adisyondan silinmeden iade edilirse hesap ödenmiş kalır.
      if (p.ticketPaymentId && (await tx.posTicketPayment.findUnique({ where: { id: p.ticketPaymentId }, select: { status: true } }))?.status === 'SUCCESS') throw new ConflictException('Ödeme bu arada değişti.');
      // Onay, tutarın ayrıldığı işlemde bir kez tartılır; reddedilirse hiçbir şey yazılmaz.
      const due = (await tipKept(tx, p)) ? billLeft(p) : leftOf(p);
      if (due > 0) await prepared.gate?.(tx, due);
      const r = due > 0 && (await reserveRefund(tx, p, { amount: due, reason: why, byName: (await actorName(tx, access)) || 'Panel', byMembershipId: access.membershipId, ticketAction: 'NONE', closeAction: action, clientRequestId: key }));
      if (!r) throw new ConflictException('Bu ödemenin iadesi zaten sürüyor ya da tamamlandı.');
      return { refundId: r.id, repeat: false, retry: false };
    });
    const r = await settleRefund(this.db, this.pay, access.accountId, start.refundId, { release: !start.repeat && !start.retry, retry: start.retry });
    if (r.status === 'CANCELLED' || r.status === 'FAILED') throw new ConflictException({ statusCode: 409, code: 'REFUND_FAILED', message: r.error ?? tmsg('İade yapılamadı.') });
    return this.db.run(access, async (tx) => {
      if (!start.repeat) await audit(tx, access, { action: action === 'REFUND' ? 'mobile.payment_refunded' : 'mobile.payment_cancelled', entityType: 'MOBILE_PAYMENT', entityId: id, meta: { amount: r.amount, refunded: r.amount } });
      const p = await tx.mobilePayment.findUniqueOrThrow({ where: { id } });
      return { ...p, refundPending: r.status === 'PENDING', ...(start.repeat ? { duplicate: true } : {}) };
    });
  }
}
