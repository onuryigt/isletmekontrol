import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { currentPortal, portalAdmin, portalDenied } from '../platform/portal';
import { randomUUID } from 'node:crypto';

import { effectiveLanguage } from '../accounts/languages';
import { Access } from '../access/access';
import { provisionAccount } from '../accounts/provision';
import { effectiveAccountState } from '../billing/account-state';
import { billingProfileGaps } from '../billing/profile-gaps';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { recordLegalAcceptance } from '../legal/legal';
import { type CheckedPhone, PhoneVerificationService } from '../phone/phone-verification.service';
import { claimTrial, denyTrial, normalizePhone } from '../trial/trial';
import { parseInvitationToken, secretMatches } from '../members/invitation-token';
import { AcceptInvitationDto, ChangePhoneDto, CreateAccountDto, LoginDto, LoginTwoFactorDto, SignupDto } from './dto';
import { signupSource } from './signup-source';
import { LOGIN_CHALLENGE_SECONDS } from '../account/two-factor';
import { ProfileChangesService } from '../personnel/profile-changes.service';
import { hashPassword, verifyPassword } from './password';
import { EmailVerificationService, markEmailVerified } from './email-verification.service';
import { SessionsService } from '../account/sessions.service';
import { TwoFactorService } from '../account/two-factor.service';
import { t } from '../i18n/dictionary';
import type { MemberViewContext } from '../members/member-view.service';
import { emailText } from '../members/login-type';
import { lockAccountPins } from '../pos/pin-assign';
import { dropGivenPins } from '../pos/pin-authority';
import { runPinTx } from '../pos/pin-queue';
import { accountSettingUp, tableService } from '../onboarding/onboarding.service';
import { looksAutomated } from './form-guard';

export const PUBLIC_USER = { id: true, email: true, fullName: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true, avatarUpdatedAt: true } as const;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /** Kullanıcı bulunamadığında da parola doğrulamasına aynı süreyi harcatır. */
  private readonly dummyHash = hashPassword(randomUUID());

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
    private readonly phones: PhoneVerificationService,
    private readonly notifications: NotificationsService,
    private readonly emailVerification: EmailVerificationService,
    private readonly profileChanges: ProfileChangesService,
    private readonly sessions: SessionsService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  /**
   * Ücretsiz deneme telefon ve kullanıcı başına bir kez. Daha önce kullanılmış
   * bir değer varsa hesap denemesiz (hemen salt okunur) başlar; sahibi abone
   * olunca açılır.
   */
  private async applyTrialLimit(tx: Tx, accountId: string, userId: string, phone: string | null) {
    const denied = await claimTrial(tx, accountId, [
      { kind: 'PHONE', value: normalizePhone(phone) },
      { kind: 'USER', value: userId },
    ]);
    if (denied) return denyTrial(tx, accountId, denied);
    return null;
  }

  /**
   * Oturum açar (54. aşama: her giriş bir oturum satırıdır) ve jetonu döner.
   * Doğrulanan parola o arada değiştiyse oturum açılmaz.
   */
  private async issueToken(userId: string, passwordHash: string) {
    return (await this.sessions.issue(userId, passwordHash)).token;
  }

  /** Kayıt: kullanıcı, hesabı ve ilk işletme/şube tek işlemde oluşur. */
  async signup(dto: SignupDto, ip?: string) {
    if (looksAutomated(dto)) {
      this.logger.warn('Otomatik doldurulmuş görünen kayıt reddedildi.');
      throw new BadRequestException('Kayıt tamamlanamadı. Birkaç saniye bekleyip yeniden deneyin.');
    }
    // SMS doğrulaması açıksa telefon kodla doğrulanmadan kayıt (ve deneme) olmaz.
    const checked = this.phones.required ? await this.phones.check({ phone: dto.phone, code: dto.phoneCode, purpose: 'SIGNUP' }) : null;
    const passwordHash = await hashPassword(dto.password);
    const userId = randomUUID();
    const accountId = randomUUID();
    try {
      const result = await this.db.run({ userId, accountId }, async (tx) => {
        const now = new Date();
        if (checked) await this.phones.consume(tx, checked, now);
        const user = await tx.user.create({
          data: {
            id: userId,
            email: dto.email,
            phone: dto.phone,
            phoneVerifiedAt: checked ? now : null,
            fullName: dto.fullName,
            passwordHash,
            marketingEmailsAt: dto.marketingEmails ? now : null,
          },
          select: PUBLIC_USER,
        });
        await recordLegalAcceptance(tx, userId, ip);
        const provisioned = await provisionAccount(tx, {
          accountId,
          ownerUserId: userId,
          accountName: dto.accountName ?? dto.businessName,
          businessName: dto.businessName,
          sector: dto.sector,
          city: dto.city,
          district: dto.district,
          branchName: dto.branchName,
          businessModel: dto.businessModel,
          trialDays: this.pricing.trialDays,
          signupSource: signupSource(dto.source),
        });
        const account = (await this.applyTrialLimit(tx, accountId, userId, dto.phone)) ?? provisioned.account;
        return { user, ...provisioned, account };
      });
      // Doğrulama kodu kayıt kaydedildikten sonra gider; gönderilemese de kayıt geçerli.
      const verification = await this.emailVerification
        .send(userId, { quiet: true })
        .catch(() => ({ sent: false }) as { sent: boolean; expiresAt?: Date });
      return {
        accessToken: await this.issueToken(userId, passwordHash),
        user: publicUser(result.user),
        emailVerification: { sent: verification.sent, expiresAt: 'expiresAt' in verification ? verification.expiresAt : null },
        account: publicAccount(result.account),
        business: { id: result.business.id, name: result.business.name },
        branch: { id: result.branch.id, name: result.branch.name },
      };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Bu e-posta veya telefonla kayıtlı bir kullanıcı var.');
      }
      throw e;
    }
  }

  private async checkPortal(userId: string, verified: Date | null) {
    if (!currentPortal()) return;
    if (!verified || !await this.db.run({ userId }, tx => portalAdmin(tx, userId))) throw portalDenied();
  }

  async login(dto: LoginDto) {
    const user = await this.db.run({}, (tx) =>
      tx.user.findUnique({ where: { email: dto.email } }),
    );
    const ok = await verifyPassword(dto.password, user?.passwordHash ?? (await this.dummyHash));
    if (!user || !ok) throw new UnauthorizedException('E-posta veya parola hatalı.');
    await this.checkPortal(user.id, user.emailVerifiedAt);
    // u-merkez G10: iki adımlı doğrulama açıksa (bu cihaz hatırlanmıyorsa) jeton yerine ikinci adım.
    if (await this.twoFactor.needsSecondStep(user.id, user.totpEnabledAt, dto.deviceToken)) {
      return { twoFactorRequired: true as const, challenge: await this.twoFactor.challenge(user.id, user.passwordHash), expiresInSeconds: LOGIN_CHALLENGE_SECONDS };
    }
    return {
      accessToken: await this.issueToken(user.id, user.passwordHash),
      user: publicUser(user),
      accounts: currentPortal() ? [] : await this.listAccounts(user.id),
    };
  }

  /** u-merkez G10: girişin ikinci adımı (doğrulayıcı kodu ya da yedek kod). */
  async loginSecondStep(dto: LoginTwoFactorDto) {
    const done = await this.twoFactor.completeLogin(dto.challenge, dto.code, !!dto.rememberDevice);
    const user = await this.db.run({ userId: done.userId }, (tx) => tx.user.findUnique({ where: { id: done.userId }, select: PUBLIC_USER }));
    if (!user) throw new UnauthorizedException();
    await this.checkPortal(user.id, user.emailVerifiedAt);
    return {
      accessToken: await this.issueToken(user.id, done.passwordHash),
      user: publicUser(user),
      accounts: currentPortal() ? [] : await this.listAccounts(user.id),
      deviceToken: done.deviceToken,
      backupCodeUsed: done.backupCodeUsed,
    };
  }

  /** Kişinin aktif üyesi olduğu hesaplar (hesap seçme ekranı). */
  async listAccounts(userId: string) {
    return this.db.run({ userId }, async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { userId, status: 'ACTIVE' },
        include: {
          account: { select: { id: true, name: true, status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, trialDeniedReason: true, deletionScheduledFor: true } },
          role: { select: { id: true, name: true, isOwner: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      return memberships.map((m) => ({ ...withEffectiveStatus(m.account), role: m.role }));
    });
  }

  async me(userId: string) {
    const user = await this.db.run({}, (tx) =>
      tx.user.findUnique({ where: { id: userId }, select: PUBLIC_USER }),
    );
    if (!user) throw new UnauthorizedException();
    return { user: publicUser(user), accounts: await this.listAccounts(userId) };
  }

  /** Personelin gözünden görmede `GET /me`: yalnız adı ve bu hesap. İletişim bilgisi ve başka hesapları söylenmez. */
  async viewedMe(view: MemberViewContext) {
    const accounts = await this.listAccounts(view.userId);
    return {
      user: { ...publicUser({ id: view.userId, email: null, fullName: view.fullName, phone: null, emailVerifiedAt: null }), emailVerified: true },
      accounts: accounts.filter((a) => a.id === view.accountId),
      memberView: { sessionId: view.sessionId, accountId: view.accountId, membershipId: view.membershipId, fullName: view.fullName, expiresAt: view.expiresAt },
    };
  }

  async myAccess(access: Access) {
    const { account, role: roleRow, own, me, settingUp, tables, subscription, billingProfile } = await this.db.run(access, async (tx) => ({
      account: await tx.account.findUnique({
        where: { id: access.accountId },
        select: { id: true, name: true, status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, trialDeniedReason: true, deletionScheduledFor: true, businessModel: true, defaultLanguage: true, languages: true },
      }),
      own: await tx.membership.findUnique({ where: { id: access.membershipId }, select: { language: true } }),
      role: await tx.role.findUnique({
        where: { id: access.roleId },
        select: { id: true, name: true, isOwner: true, requireTwoFactor: true },
      }),
      me: await tx.user.findUnique({ where: { id: access.userId }, select: { totpEnabledAt: true } }),
      settingUp: await accountSettingUp(tx, access.accountId),
      tables: await tableService(tx, access.accountId),
      subscription: await tx.subscription.findUnique({ where: { accountId: access.accountId }, select: { status: true, cancelAtPeriodEnd: true } }),
      billingProfile: await tx.billingProfile.findUnique({ where: { accountId: access.accountId } }),
    }));
    const role = roleRow && { id: roleRow.id, name: roleRow.name, isOwner: roleRow.isOwner };
    const state = account && withEffectiveStatus(account);
    return {
      account: state && {
        ...state,
        /** Yenileme ödemesi alınamadı, ek süre sürüyor: hesap sahibine panelin üstünde gösterilir. */
        paymentDue: role?.isOwner && state.status === 'ACTIVE' && subscription?.status === 'PAST_DUE' ? { until: state.accessEndsAt } : null,
        /** Süren abonelikte fatura kesmek için eksik alanlar; yalnız hesap sahibine, yoksa boş. */
        billingMissing: role?.isOwner && subscription && subscription.status !== 'CANCELED' && !subscription.cancelAtPeriodEnd ? billingProfileGaps(billingProfile) : [],
      },
      role,
      membershipId: access.membershipId,
      /** u-merkez G10: rol iki adımlı doğrulamayı zorunlu kılıyor ve kişi açmadıysa panel kurulum ekranını gösterir. */
      twoFactor: { required: !!roleRow?.requireTwoFactor, enabled: !!me?.totpEnabledAt },
      /** Panel dili: kişinin kendi seçimi (boşsa hesabın varsayılanı) ve sonuç. */
      myLanguage: own?.language ?? null,
      language: account ? effectiveLanguage(account, own?.language) : 'tr',
      permissions: access.permissionMap(),
      /** Kişiye özel izin istisnalarıyla değişen izinler (54. aşama). */
      overrides: access.overrideMap(),
      modules: access.moduleMap(),
      units: access.directUnits(),
      /** Hesap sahibi kurulumu bitirmedi: çalışana yalnız bu bilgi verilir. */
      setupInProgress: settingUp && !role?.isOwner,
      /** Masalı çalışan işletme yok ve masa da yoksa yanlış: masa rehberleri gösterilmez. */
      tableSales: tables.needed || tables.total > 0,
    };
  }

  /**
   * Davet jetonunu kabul etmeden önce gösterir. Geçersiz, kullanılmış,
   * iptal edilmiş veya süresi dolmuş davetler için aynı 404 döner.
   */
  async previewInvitation(token: string) {
    const parsed = parseInvitationToken(token);
    const notFound = new NotFoundException('Davet bulunamadı veya süresi doldu.');
    if (!parsed) throw notFound;
    const { accountId, invitationId, secret } = parsed;
    const found = await this.db.run({ accountId }, async (tx) => {
      const inv = await tx.invitation.findUnique({ where: { id: invitationId } });
      if (
        !inv ||
        inv.acceptedAt ||
        inv.revokedAt ||
        inv.expiresAt.getTime() < Date.now() ||
        !secretMatches(secret, inv.secretHash)
      ) {
        return null;
      }
      // "Görüldü": geçerli bağlantı her açılışta damgalanır; kişiler listesinde gösterilir.
      const openedAt = new Date();
      await tx.invitation.update({
        where: { id: inv.id },
        data: { firstOpenedAt: inv.firstOpenedAt ?? openedAt, lastOpenedAt: openedAt, openCount: { increment: 1 } },
      });
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { name: true } });
      const role = await tx.role.findUnique({ where: { id: inv.roleId }, select: { name: true } });
      const existing = await tx.user.findUnique({ where: { email: inv.email }, select: { id: true } });
      return {
        accountName: account?.name ?? '',
        email: inv.email,
        roleName: role?.name ?? '',
        expiresAt: inv.expiresAt,
        hasUser: !!existing,
      };
    });
    if (!found) throw notFound;
    return found;
  }

  /** Giriş yapmış bir kişi (örneğin davetle gelen personel) kendi hesabını açar. */
  async createAccount(userId: string, dto: CreateAccountDto) {
    const accountId = randomUUID();
    const me = await this.db.run({ userId }, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true } }),
    );
    // SMS doğrulaması açıkken deneme yalnızca doğrulanmış telefonla başlar:
    // kayıtlı telefon doğrulanmamışsa (ya da hiç yoksa) önce kod istenir.
    const mustVerify = this.phones.required && !(me.phone && me.phoneVerifiedAt);
    const phone = mustVerify ? (dto.phone ?? me.phone) : (me.phone ?? dto.phone);
    if (!phone) throw new BadRequestException({ message: 'Yeni hesap açmak için telefon numaranız gerekli.', code: 'PHONE_REQUIRED' });
    let checked: CheckedPhone | null = null;
    if (mustVerify) {
      if (!dto.phoneCode) {
        throw new BadRequestException({
          message: 'Yeni hesap açmak için telefonunuzu SMS koduyla doğrulamanız gerekiyor.',
          code: 'PHONE_NOT_VERIFIED',
          phone: me.phone,
        });
      }
      checked = await this.phones.check({ phone, code: dto.phoneCode, purpose: 'NEW_ACCOUNT', userId });
    }
    try {
      const result = await this.db.run({ userId, accountId }, async (tx) => {
        if (checked) {
          const now = new Date();
          await this.phones.consume(tx, checked, now);
          await tx.user.update({ where: { id: userId }, data: { phone, phoneVerifiedAt: now } });
        } else if (!me.phone) {
          await tx.user.update({ where: { id: userId }, data: { phone } });
        }
        const provisioned = await provisionAccount(tx, {
          accountId,
          ownerUserId: userId,
          accountName: dto.accountName,
          businessName: dto.businessName,
          sector: dto.sector,
          city: dto.city,
          district: dto.district,
          branchName: dto.branchName,
          businessModel: dto.businessModel,
          trialDays: this.pricing.trialDays,
        });
        const account = (await this.applyTrialLimit(tx, accountId, userId, phone)) ?? provisioned.account;
        return { ...provisioned, account };
      });
      return this.createdAccountResponse(result);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Bu telefonla kayıtlı başka bir kullanıcı var.');
      }
      throw e;
    }
  }

  /**
   * Kişi telefonunu değiştirir. SMS doğrulaması açıksa yeni numaraya giden
   * kod gerekir ve numara doğrulanmış olur; kapalıysa numara doğrulanmamış
   * olarak kaydedilir. Ücretsiz deneme hakkı değişmez (eski numara da
   * kullanılmış sayılmaya devam eder).
   */
  async changePhone(userId: string, dto: ChangePhoneDto) {
    const checked = this.phones.required ? await this.phones.check({ phone: dto.phone, code: dto.phoneCode, purpose: 'CHANGE', userId }) : null;
    try {
      const user = await this.db.run({ userId }, async (tx) => {
        const now = new Date();
        if (checked) await this.phones.consume(tx, checked, now);
        return tx.user.update({
          where: { id: userId },
          data: { phone: dto.phone, phoneVerifiedAt: checked ? now : null },
          select: PUBLIC_USER,
        });
      });
      return { user: publicUser(user) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Bu telefonla kayıtlı başka bir kullanıcı var.');
      }
      throw e;
    }
  }

  private createdAccountResponse(result: {
    account: Parameters<typeof publicAccount>[0];
    business: { id: string; name: string };
    branch: { id: string; name: string };
  }) {
    return {
      account: publicAccount(result.account),
      business: { id: result.business.id, name: result.business.name },
      branch: { id: result.branch.id, name: result.branch.name },
    };
  }

  /**
   * Daveti kabul eder. Giriş yapmış kişi kendi hesabıyla katılır (e-posta
   * davetle aynı olmalı); giriş yapmamışsa davet e-postasıyla yeni kullanıcı
   * oluşturulur.
   */
  async acceptInvitation(dto: AcceptInvitationDto, currentUserId?: string, ip?: string) {
    const parsed = parseInvitationToken(dto.token);
    if (!parsed) throw new NotFoundException('Davet bulunamadı veya süresi doldu.');
    const { accountId, invitationId, secret } = parsed;

    let newUser: { id: string; passwordHash: string; fullName: string } | null = null;
    if (!currentUserId) {
      if (!dto.password || !dto.fullName) {
        throw new BadRequestException('Ad soyad ve parola gerekli.');
      }
      if (dto.acceptTerms !== true || dto.acceptPrivacyNotice !== true) {
        throw new BadRequestException('Kullanım koşullarını ve KVKK aydınlatma metnini onaylamanız gerekiyor.');
      }
      newUser = { id: randomUUID(), passwordHash: await hashPassword(dto.password), fullName: dto.fullName };
    }
    const userId = currentUserId ?? newUser!.id;

    try {
      // PIN'li davet: PIN kilidi alınır ki rolün izinleri bu sırada değişmesin. İşlem daveti kilitten sonra yeniden okur.
      const seen = await this.db.run({ userId, accountId }, (tx) => tx.invitation.findUnique({ where: { id: invitationId }, select: { posPinHash: true, secretHash: true } }));
      const withPin = !!seen?.posPinHash && secretMatches(secret, seen.secretHash);
      const work = async (tx: Tx) => {
        if (withPin) await lockAccountPins(tx, accountId);
        const inv = await tx.invitation.findUnique({ where: { id: invitationId } });
        if (
          !inv ||
          inv.acceptedAt ||
          inv.revokedAt ||
          inv.expiresAt.getTime() < Date.now() ||
          !secretMatches(secret, inv.secretHash)
        ) {
          throw new NotFoundException('Davet bulunamadı veya süresi doldu.');
        }

        if (currentUserId) {
          const me = await tx.user.findUnique({ where: { id: currentUserId } });
          if (!me || me.email !== inv.email) {
            throw new ForbiddenException('Bu davet başka bir e-posta adresine gönderilmiş.');
          }
          await markEmailVerified(tx, currentUserId);
        } else {
          const existing = await tx.user.findUnique({ where: { email: inv.email } });
          if (existing) {
            throw new ConflictException('Bu e-postayla bir hesap var. Giriş yapıp daveti kabul edin.');
          }
          // Davet bağlantısı bu adrese gitti: adresin sahibi olduğu bellidir.
          await tx.user.create({
            data: { id: userId, email: inv.email, fullName: newUser!.fullName, passwordHash: newUser!.passwordHash, emailVerifiedAt: new Date() },
          });
          await recordLegalAcceptance(tx, userId, ip);
        }

        const already = await tx.membership.findFirst({ where: { userId } });
        if (already) throw new ConflictException('Bu hesaba zaten üyesiniz.');

        const units = (inv.units as { businessId?: string; branchId?: string }[]) ?? [];
        const membership = await tx.membership.create({ data: { accountId, userId, roleId: inv.roleId } });
        if (units.length) {
          await tx.membershipUnit.createMany({
            data: units.map((u) => ({
              accountId,
              membershipId: membership.id,
              businessId: u.businessId ?? null,
              branchId: u.branchId ?? null,
            })),
          });
        }
        await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date(), posPinHash: null } });
        // D1b: davette belirlenen satış ekranı PIN'i kişiye geçer.
        if (inv.posPinHash) await tx.posStaffPin.create({ data: { accountId, membershipId: membership.id, pinHash: inv.posPinHash, setByName: 'Davette belirlendi', temporary: true } });
        // Onay ya da kasa yönetimi yetkisiyle katılan kişi, davet edenin bildiği PIN'le kalmaz.
        const pinRemoved = !!inv.posPinHash && (await dropGivenPins(tx, accountId, new Map(), { ids: [membership.id] })).length > 0;
        const joined = await tx.user.findUnique({ where: { id: userId }, select: { fullName: true } });
        // Davette doldurulan özlük bilgileri yönetici onayına düşer (39. aşama).
        if (dto.profile) {
          await this.profileChanges.createFromInvitation(tx, accountId, membership.id, joined?.fullName ?? inv.email, dto.profile);
        }
        const inviter = await tx.membership.findFirst({ where: { userId: inv.invitedById, status: 'ACTIVE' }, select: { id: true } });
        await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'INVITATION_ACCEPTED',
          title: (lang) => t(lang, '{ad} davetinizi kabul etti', { ad: joined?.fullName ?? inv.email }),
          body: inv.email,
          entityType: 'MEMBER',
          entityId: membership.id,
          recipients: [inviter?.id],
        });
        await audit(tx, { accountId, userId }, {
          action: 'member.joined',
          entityType: 'Membership',
          entityId: membership.id,
          meta: { email: inv.email, invitationId: inv.id, ...(pinRemoved ? { pinRemoved } : {}) },
        });
        const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true, name: true } });
        return { account, membershipId: membership.id, ...(pinRemoved ? { pinRemoved } : {}) };
      };
      const result = await (withPin ? runPinTx(this.db, { userId, accountId }, work) : this.db.run({ userId, accountId }, work));
      return {
        accessToken: newUser ? await this.issueToken(userId, newUser.passwordHash) : undefined,
        ...result,
      };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Bu e-postayla bir hesap var. Giriş yapıp daveti kabul edin.');
      }
      throw e;
    }
  }
}

/** Kişinin yanıttaki hali: parola özeti yok, doğrulama durumu var. */
export function publicUser(u: { id: string; email: string | null; fullName: string; phone: string | null; emailVerifiedAt: Date | null; phoneVerifiedAt?: Date | null; avatarUpdatedAt?: Date | null }) {
  return {
    id: u.id,
    email: emailText(u.email),
    fullName: u.fullName,
    phone: u.phone,
    emailVerified: !!u.emailVerifiedAt,
    emailVerifiedAt: u.emailVerifiedAt,
    phoneVerified: !!(u.phone && u.phoneVerifiedAt),
    /** Profil fotoğrafının yüklenme zamanı (53. aşama); fotoğraf yoksa null. */
    avatarUpdatedAt: u.avatarUpdatedAt ?? null,
  };
}

/** Yeni açılan hesabın yanıttaki hali: gerçek durumuyla (deneme verildi mi). */
function publicAccount(account: { id: string; name: string; status: string; trialEndsAt: Date | null; accessEndsAt: Date | null; trialDeniedReason: string | null }) {
  const state = effectiveAccountState(account);
  return {
    id: account.id,
    name: account.name,
    status: state.status,
    statusReason: state.reason ?? null,
    trialEndsAt: account.trialEndsAt,
    trialAvailable: !account.trialDeniedReason,
  };
}

/** Saklanan durum yerine o anki gerçek durum (deneme/abonelik bitti mi). */
function withEffectiveStatus<T extends { status: string; trialEndsAt: Date | null; accessEndsAt: Date | null; trialDeniedReason?: string | null }>(
  account: T,
) {
  const state = effectiveAccountState(account);
  const { trialDeniedReason: _hidden, ...rest } = account;
  return { ...rest, status: state.status, statusReason: state.reason ?? null };
}
