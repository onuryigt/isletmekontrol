/**
 * Çalışanın telefonunu hesaba bağlama: yönetici süreli, tek kullanımlık bir
 * bağlantı (QR) üretir, çalışan onu kendi telefonunda açar.
 *
 *  - LOGIN: parolası olan kişi. Bağlantı yalnız kişiyi tanır; oturum kişinin
 *    kendi parolasıyla (ve açıksa iki adımlı doğrulamayla) açılır. Yönetici bu
 *    yoldan parola belirleyemez, değiştiremez, kişi adına giremez.
 *  - SETUP: e-postası ve parolası olmayan kasa personeli. E-postasını ve
 *    parolasını kendisi yazar; aynı üyelik panel üyeliğine döner.
 *
 * Bağlantının kendisi saklanmaz (özeti saklanır). Süresi dolunca, yenisi
 * üretilince, kişi pasife alınınca, üretenin yetkisi kalkınca ve çok sayıda
 * hatalı parolada geçersiz olur. Geçersiz bağlantının nedeni söylenmez.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma, type MemberPhoneLink } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';

import type { Access } from '../access/access';
import { memberSessionGate } from '../account/member-session-gate';
import { SessionsService } from '../account/sessions.service';
import { LOGIN_CHALLENGE_SECONDS } from '../account/two-factor';
import { TwoFactorService } from '../account/two-factor.service';
import { audit } from '../audit/audit';
import { AuthService, PUBLIC_USER, publicUser } from '../auth/auth.service';
import { EmailVerificationService } from '../auth/email-verification.service';
import { hashPassword, verifyPassword } from '../auth/password';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { tmsg } from '../i18n/msg';
import { recordLegalAcceptance } from '../legal/legal';
import { currentPortal, customerUrl, portalDenied } from '../platform/portal';
import { PosEventsService } from '../pos/events.service';
import { beginMemberChange, finishMemberChange } from '../pos/member-change';
import { membersWithAccess } from '../pos/members';
import { runPinTx } from '../pos/pin-queue';
import { buildInvitationToken as buildToken, newInvitationSecret as newSecret, parseInvitationToken as parseToken, secretMatches } from './invitation-token';
import { loginTypeOf } from './login-type';
import { actorName, managedPerson } from './manage-person';
import type { PhoneLinkLoginDto, PhoneLinkSetupDto } from './phone-link.dto';
import { revokePhoneLinks } from './revoke-phone-links';

export const PHONE_LINK_MINUTES = 15;
/** Bir bağlantıda ve kişinin bir gün içindeki bütün bağlantılarında hatalı parola sınırı. */
const LINK_ATTEMPTS = 5;
const DAY_ATTEMPTS = 15;

type Mode = 'LOGIN' | 'SETUP';
type Owner = { tillAccountId: string | null };
const modeOf = (user: Owner): Mode => (loginTypeOf(user) === 'TILL' ? 'SETUP' : 'LOGIN');
/** Parolasız kişiye giriş vermek yetki değişikliğidir; parolası olana bağlantı yeni bir hak vermez. */
const changeOf = (mode: Mode) => (mode === 'SETUP' ? 'RIGHTS' : 'EMPLOYMENT');

const invalid = () => new NotFoundException({ statusCode: 404, code: 'PHONE_LINK_INVALID', message: 'Bağlantı geçersiz ya da süresi doldu. Yöneticinizden yenisini isteyin.' });
const emailTaken = () => new ConflictException({ statusCode: 409, code: 'PHONE_LINK_EMAIL_USED', message: 'Bu e-posta kullanılıyor. Başka bir e-posta yazın.' });

@Injectable()
export class PhoneLinkService {
  /** Testler için saat. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly twoFactor: TwoFactorService,
    private readonly emails: EmailVerificationService,
    private readonly events: PosEventsService,
  ) {}

  // ---- yönetici ----

  /** Son bağlantının durumu: ekran QR açıkken bununla "bağlandı" der. */
  status(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, membershipId, 'EMPLOYMENT');
      const last = await tx.memberPhoneLink.findFirst({ where: { membershipId }, orderBy: { createdAt: 'desc' } });
      return { mode: modeOf(person.user), link: last && this.view(last) };
    });
  }

  async create(access: Access, membershipId: string) {
    const { secret, secretHash } = newSecret();
    const link = await this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const mode = modeOf(person.user);
      if (mode === 'SETUP') await this.maySetUp(tx, access, membershipId);
      if (person.status !== 'ACTIVE') throw new ConflictException({ statusCode: 409, code: 'PHONE_LINK_PERSON_PASSIVE', message: 'Pasif kişinin telefonu bağlanamaz. Önce kişiyi etkinleştirin.' });
      if ((await tx.memberSecurity.findUnique({ where: { membershipId }, select: { appStoppedAt: true } }))?.appStoppedAt) {
        throw new ConflictException({ statusCode: 409, code: 'APP_ACCESS_STOPPED', message: 'Bu kişinin telefon uygulamasından girişi durdurulmuş. Önce yeniden açın.' });
      }
      const now = this.now();
      await revokePhoneLinks(tx, membershipId);
      const row = await tx.memberPhoneLink.create({
        data: {
          id: randomUUID(),
          accountId: access.accountId,
          membershipId,
          mode,
          secretHash,
          createdById: access.membershipId,
          createdByName: await actorName(tx, access),
          createdAt: now,
          expiresAt: new Date(now.getTime() + PHONE_LINK_MINUTES * 60_000),
        },
      });
      await audit(tx, access, { action: 'member.phone_link_created', entityType: 'Membership', entityId: membershipId, meta: { mode } });
      return row;
    });
    const token = buildToken(access.accountId, link.id, secret);
    // Jeton `#` sonrasındadır: sunucu günlüklerine düşmez.
    const url = `${customerUrl()}/m/baglan#${token}`;
    return { ...this.view(link), mode: link.mode as Mode, token, url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  }

  async cancel(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const cancelled = await revokePhoneLinks(tx, membershipId);
      if (cancelled) await audit(tx, access, { action: 'member.phone_link_cancelled', entityType: 'Membership', entityId: membershipId, meta: {} });
      return { cancelled };
    });
  }

  private view(l: MemberPhoneLink) {
    const status = l.usedAt ? 'USED' : l.revokedAt ? 'CANCELLED' : l.expiresAt <= this.now() ? 'EXPIRED' : 'WAITING';
    return { status, createdAt: l.createdAt, createdByName: l.createdByName, expiresAt: l.expiresAt, usedAt: l.usedAt };
  }

  // ---- çalışan (oturumsuz) ----

  /** Bağlantı açılınca gösterilenler. Kullanmaz; hatalı deneme sayılmaz. */
  async preview(token: string) {
    const { accountId, link, person } = await this.find(token);
    const account = await this.db.run({ accountId }, (tx) => tx.account.findUnique({ where: { id: accountId }, select: { name: true } }));
    return {
      mode: link.mode as Mode,
      accountName: account?.name ?? '',
      fullName: person.user.fullName,
      emailHint: person.user.email ? maskEmail(person.user.email) : null,
      expiresAt: link.expiresAt,
    };
  }

  /** Parolası olan kişi: bağlantı + kendi parolası, sonra her girişteki gibi ikinci adım. */
  async login(dto: PhoneLinkLoginDto) {
    const { accountId, link, person } = await this.find(dto.token, 'LOGIN');
    // Deneme, parolaya bakılmadan sayılır: aynı anda gelen istekler sınırı aşamaz.
    const left = await this.db.run({ accountId }, async (tx) => {
      await lockRow(tx, 'memberships', person.id);
      const since = new Date(this.now().getTime() - 86_400_000);
      const day = await tx.memberPhoneLink.aggregate({ where: { membershipId: person.id, createdAt: { gte: since } }, _sum: { failedAttempts: true } });
      if ((day._sum.failedAttempts ?? 0) >= DAY_ATTEMPTS) {
        throw new HttpException({ statusCode: 429, code: 'PHONE_LINK_TRY_LIMIT', message: tmsg('Çok fazla hatalı parola denendi. E-posta ve parolanızla giriş yapın ya da yarın yeniden deneyin.') }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const counted = await tx.memberPhoneLink.updateMany({ where: { ...this.waiting(link.id), failedAttempts: { lt: LINK_ATTEMPTS } }, data: { failedAttempts: { increment: 1 } } });
      if (!counted.count) throw invalid();
      return LINK_ATTEMPTS - (await tx.memberPhoneLink.findUniqueOrThrow({ where: { id: link.id } })).failedAttempts;
    });
    const user = await this.db.run({ userId: person.userId }, (tx) => tx.user.findUniqueOrThrow({ where: { id: person.userId } }));
    if (!(await verifyPassword(dto.password, user.passwordHash))) {
      if (left <= 0) await this.db.run({ accountId }, (tx) => revokePhoneLinks(tx, person.id));
      throw new UnauthorizedException({ statusCode: 401, code: 'PHONE_LINK_WRONG_PASSWORD', message: 'Parola hatalı.', attemptsLeft: Math.max(0, left) });
    }
    const claimed = await this.db.run({ accountId, userId: person.userId }, async (tx) => {
      // Doğru parola hatalı deneme sayılmaz; aynı anda gelenlerden yalnız biri bağlantıyı kullanır.
      await tx.memberPhoneLink.updateMany({ where: { id: link.id }, data: { failedAttempts: { decrement: 1 } } });
      if (!(await tx.memberPhoneLink.updateMany({ where: this.waiting(link.id), data: { usedAt: this.now() } })).count) return false;
      await audit(tx, { accountId, userId: person.userId }, { action: 'member.phone_link_used', entityType: 'Membership', entityId: person.id, meta: { mode: 'LOGIN' } });
      return true;
    });
    if (!claimed) throw invalid();
    if (await this.twoFactor.needsSecondStep(user.id, user.totpEnabledAt)) {
      return { twoFactorRequired: true as const, challenge: await this.twoFactor.challenge(user.id, user.passwordHash), expiresInSeconds: LOGIN_CHALLENGE_SECONDS };
    }
    return this.opened(accountId, person.id, user, user.passwordHash);
  }

  /** Kasa personeli: e-postasını ve parolasını kendisi belirler, oturumu açılır. PIN'i ve geçmişi durur. */
  async setup(dto: PhoneLinkSetupDto, ip?: string) {
    if (dto.acceptTerms !== true || dto.acceptPrivacyNotice !== true) {
      throw new BadRequestException('Kullanım koşullarını ve KVKK aydınlatma metnini onaylamanız gerekiyor.');
    }
    const { accountId, link, person } = await this.find(dto.token, 'SETUP');
    const passwordHash = await hashPassword(dto.password);
    const ctx = { accountId, userId: person.userId };
    const user = await runPinTx(this.db, ctx, async (tx) => {
      // Kilit sırası üyelik değişikliğiyle aynıdır.
      const change = await beginMemberChange(tx, accountId, { ids: [person.id] });
      await lockRow(tx, 'memberships', person.id);
      const { creator } = await this.check(tx, accountId, link.id, 'SETUP');
      const claimed = await tx.memberPhoneLink.updateMany({ where: this.waiting(link.id), data: { usedAt: this.now() } });
      if (!claimed.count) throw invalid();
      if (await tx.user.findUnique({ where: { email: dto.email }, select: { id: true } })) throw emailTaken();
      const saved = await tx.user.update({
        where: { id: person.userId, tillAccountId: accountId },
        data: { email: dto.email, passwordHash, tillAccountId: null, emailVerifiedAt: null },
        select: PUBLIC_USER,
      });
      await recordLegalAcceptance(tx, person.userId, ip);
      await finishMemberChange(tx, creator, change, this.events);
      await audit(tx, ctx, { action: 'member.phone_link_used', entityType: 'Membership', entityId: person.id, meta: { mode: 'SETUP' } });
      return saved;
    }).catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw emailTaken();
      throw e;
    });
    await this.emails.send(person.userId, { quiet: true }).catch(() => undefined);
    return this.opened(accountId, person.id, user, passwordHash);
  }

  /** Oturumu açar; yöneticinin listesinde cihaz ve sürümüyle hemen görünür. */
  private async opened(accountId: string, membershipId: string, user: Parameters<typeof publicUser>[0], passwordHash: string) {
    const openedAt = new Date();
    const { token, sessionId } = await this.sessions.issue(user.id, passwordHash);
    await this.db.run({ accountId, userId: user.id }, (tx) => memberSessionGate(tx, { accountId, membershipId }, { id: sessionId, openedAt }, { touch: true }));
    return { accessToken: token, user: publicUser(user), accounts: await this.auth.listAccounts(user.id), accountId };
  }

  private waiting(id: string) {
    return { id, usedAt: null, revokedAt: null, expiresAt: { gt: this.now() } };
  }

  private async find(token: string, mode?: Mode) {
    if (currentPortal()) throw portalDenied();
    const parsed = parseToken(token);
    if (!parsed) throw invalid();
    const { accountId, invitationId: id, secret } = parsed;
    const found = await this.db.run({ accountId }, (tx) => this.check(tx, accountId, id, mode, secret));
    return { accountId, ...found };
  }

  /** Bağlantı hâlâ geçerli mi: bekliyor, kişi etkin, giriş biçimi değişmemiş ve üretenin yetkisi duruyor. */
  private async check(tx: Tx, accountId: string, id: string, mode?: Mode, secret?: string) {
    const link = await tx.memberPhoneLink.findFirst({ where: this.waiting(id) });
    if (!link || (secret !== undefined && !secretMatches(secret, link.secretHash)) || (mode && link.mode !== mode)) throw invalid();
    const [creator] = await membersWithAccess(tx, accountId, { ids: [link.createdById], regions: true });
    if (!creator) throw invalid();
    try {
      const person = await managedPerson(tx, creator.access, link.membershipId, changeOf(link.mode as Mode));
      if (person.status !== 'ACTIVE' || modeOf(person.user) !== link.mode) throw invalid();
      if (link.mode === 'SETUP') await this.maySetUp(tx, creator.access, link.membershipId);
      return { link, person, creator: creator.access };
    } catch (e) {
      if (e instanceof HttpException) throw invalid();
      throw e;
    }
  }

  /** Kişiye panel girişi açmak, rolünü ona vermekle birdir. */
  private async maySetUp(tx: Tx, access: Access, membershipId: string) {
    const person = await managedPerson(tx, access, membershipId, 'RIGHTS');
    if (!access.canGrant(person.role.permissions)) {
      throw new ForbiddenException({ statusCode: 403, code: 'ROLE_ABOVE_YOUR_RIGHTS', message: 'Kendi yetkinizden geniş bir rol veremezsiniz.' });
    }
  }
}

/** "ayse@ornek.com" → "a***@ornek.com" */
function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}
