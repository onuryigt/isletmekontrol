/**
 * Personel PIN'i ve terminalde giriş (POS-1).
 *
 * PIN'i yönetici (POS_MANAGE; kural `pin-rights`tadır) ya da kişinin kendisi
 * (POS_SELL) belirler. İade kuralında ikinci onay açıksa iade onayı veren
 * kişinin PIN'ini yalnız kendisi ya da hesap sahibi belirler. Terminalde şubede POS_SELL yetkisi
 * olan ve PIN'i bulunan kişiler listelenir; kişi adına dokunup PIN'ini girer.
 * 5 hatalı denemede PIN 15 dakika kilitlenir; yöneticinin PIN'i yenilemesi
 * kilidi açar. PIN'in şube içinde tek olması ve üretilmesi `pin-assign`dedir.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { t } from '../i18n/dictionary';
import { loginTypeOf } from '../members/login-type';
import { NotificationsService } from '../notifications/notifications.service';
import { actorName } from '../stock/stock-common';
import { loadBranch } from '../workforce/workplace';
import { nextLoginHistory } from './hub.state';
import { initialsOf, membersWithAccess } from './members';
import { DIRECT_PIN_LOCK_MS, DIRECT_PIN_MAX_FAILS, isQrOnly, pinVersion, qrOnlyRefused, SESSION_TTL_MS, shownPinVersion, signStaffSession, WITH_PIN } from './pin';
import { assignPin, lockAccountPins, qrOnlyNoPin, setQrOnly } from './pin-assign';
import { lockPin, pinLockedUntil, tryPin } from './pin-guard';
import { runPinTx } from './pin-queue';
import { pinRight } from './pin-rights';
import { sha256, type TerminalCtx } from './pos-auth.service';
import { assertApproverPinKept } from './refund-rule';
import { serializeTerminalSessions } from './session-locks';
import { randomUUID } from 'node:crypto';
import { tmsg } from '../i18n/msg';

const MANAGE = 'POS_MANAGE';
const SELL = 'POS_SELL';

const pinLocked = (until: Date) =>
  new HttpException(
    { statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: until, message: 'Çok fazla hatalı deneme: PIN 15 dakika kilitlendi. Yöneticiniz PIN\'i yenileyerek kilidi açabilir.' },
    HttpStatus.LOCKED,
  );

const directLocked = (until: Date) =>
  new HttpException(
    { statusCode: 423, code: 'POS_DIRECT_PIN_LOCKED', lockedUntil: until, message: 'Çok fazla hatalı PIN: doğrudan giriş 15 dakika kapalı. Adınızı seçerek girin.' },
    HttpStatus.LOCKED,
  );

@Injectable()
export class PosStaffService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Panel: şubede satış yapabilen kişiler ve PIN durumları. */
  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, branchId);
      if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin personel PIN\'lerini yönetme yetkiniz yok.');
      const members = (await membersWithAccess(tx, access.accountId)).filter((m) => m.access.coversBranch(SELL, branch));
      const pins = await tx.posStaffPin.findMany({ where: { membershipId: { in: members.map((m) => m.membershipId) } } });
      const pinOf = new Map(pins.map((p) => [p.membershipId, p]));
      const branches = await this.openBranches(tx);
      const now = Date.now();
      return members
        .map((m) => {
          const p = pinOf.get(m.membershipId);
          return {
            membershipId: m.membershipId,
            name: m.fullName,
            initials: initialsOf(m.fullName),
            hasPin: !!p && !isQrOnly(p),
            /** Kasaya yalnız telefondan QR onayıyla girer. */
            qrOnly: isQrOnly(p),
            locked: !!p?.lockedUntil && p.lockedUntil.getTime() > now,
            lockedUntil: p?.lockedUntil && p.lockedUntil.getTime() > now ? p.lockedUntil : null,
            setByName: p?.setByName ?? null,
            pinSetAt: p?.updatedAt ?? null,
            lastUsedAt: p?.lastUsedAt ?? null,
            /** Bakan kişi bu PIN'i belirleyebilir, yenileyebilir ve kaldırabilir mi? */
            canManage: pinRight(access, m, branches) === 'OK',
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  /**
   * Panel: yönetici kişinin PIN'ini belirler ya da yeniler (kilidi açar, eski
   * oturumlar düşer). Sistemin ürettiği PIN yalnız bu yanıtta bir kez döner.
   */
  async setPin(access: Access, membershipId: string, dto: { pin?: string; generate?: boolean }) {
    const generate = dto.generate === true;
    const typed = dto.pin ?? undefined;
    if (generate === (typed !== undefined)) throw new BadRequestException({ statusCode: 400, code: 'POS_PIN_INPUT', message: tmsg('PIN yazın ya da sistemin üretmesini seçin.') });
    const pin = await this.givePin(access, membershipId, typed);
    return { ok: true, pin: generate ? pin : null };
  }

  private async givePin(access: Access, membershipId: string, pin: string | undefined, own = false): Promise<string> {
    const self = membershipId === access.membershipId;
    const r = await runPinTx(this.db, access, async (tx) => {
      // Yetki kilitten sonra okunur: o sırada rolü değişen kişiye eski yetkisine göre PIN verilmez.
      await lockAccountPins(tx, access.accountId);
      if (!own) await this.assertManages(tx, access, membershipId, true);
      const given = await assignPin(tx, {
        accountId: access.accountId,
        membershipId,
        pin,
        actorUserId: access.userId,
        setByName: await actorName(tx, access),
        temporary: !self || pin === undefined,
        self: own,
      });
      if (given instanceof Error) return given;
      await audit(tx, access, { action: 'pos.pin_set', entityType: 'Membership', entityId: membershipId, meta: { ...(self ? { self: true } : {}), ...(pin === undefined ? { generated: true } : {}) } });
      return given;
    });
    // Kullanılan PIN'in denetim kaydı kalsın diye hata işlem bittikten sonra atılır.
    if (r instanceof Error) throw r;
    return r.pin;
  }

  clearPin(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      await this.assertManages(tx, access, membershipId);
      if (isQrOnly(await lockPin(tx, membershipId))) throw qrOnlyNoPin();
      await tx.posStaffPin.deleteMany({ where: { membershipId } });
      await audit(tx, access, { action: 'pos.pin_cleared', entityType: 'Membership', entityId: membershipId });
      return { ok: true };
    });
  }

  /**
   * Kişi kasaya yalnız telefondan QR onayıyla girsin. PIN'i siler, açık kasa
   * oturumlarını bitirir. Kişi bu kuralı kendisi için kaldıramaz (hesap sahibi hariç).
   */
  setQrOnly(access: Access, membershipId: string, enabled: boolean) {
    return runPinTx(this.db, access, async (tx) => {
      await lockAccountPins(tx, access.accountId);
      await this.assertManages(tx, access, membershipId);
      if (membershipId === access.membershipId && !access.isOwner) {
        throw new ForbiddenException({ statusCode: 403, code: 'POS_QR_ONLY_SELF', message: 'Bu ayarı kendiniz için değiştiremezsiniz. Yöneticinize başvurun.' });
      }
      const person = await tx.membership.findUniqueOrThrow({ where: { id: membershipId }, select: { user: { select: { tillAccountId: true } } } });
      if (enabled && loginTypeOf(person.user) === 'TILL') {
        throw new ConflictException({ statusCode: 409, code: 'POS_QR_ONLY_NEEDS_PHONE', message: 'Bu kişinin telefonda girişi yok. Önce telefonunu bağlayın.' });
      }
      const byName = await actorName(tx, access);
      if (await setQrOnly(tx, { accountId: access.accountId, membershipId, enabled, byName })) {
        await audit(tx, access, { action: 'pos.qr_only_set', entityType: 'Membership', entityId: membershipId, meta: { enabled } });
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'POS_QR_ONLY',
          title: (lang) => (enabled ? t(lang, 'Kasaya artık QR ile gireceksiniz') : t(lang, 'Kasaya yeniden PIN ile girebilirsiniz')),
          body: (lang) => (enabled ? t(lang, "PIN'iniz kaldırıldı. Kasadaki QR kodunu telefonunuzla okutun.") : t(lang, "Yeni PIN'inizi belirleyin ya da yöneticinizden isteyin.")),
          entityType: 'MEMBER',
          entityId: membershipId,
          recipients: membershipId === access.membershipId ? [] : [membershipId],
        });
      }
      return { qrOnly: enabled };
    });
  }

  /** Kişinin kendi PIN'i: durum. */
  myPin(access: Access) {
    if (!access.has(SELL)) throw new ForbiddenException('Satış ekranı yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const p = await tx.posStaffPin.findUnique({ where: { membershipId: access.membershipId } });
      return { hasPin: !!p && !isQrOnly(p), qrOnly: isQrOnly(p), pinSetAt: p?.updatedAt ?? null, lastUsedAt: p?.lastUsedAt ?? null, locked: !!p?.lockedUntil && p.lockedUntil.getTime() > Date.now() };
    });
  }

  async setMyPin(access: Access, pin: string) {
    if (!access.has(SELL)) throw new ForbiddenException('Satış ekranı yetkiniz yok.');
    await this.givePin(access, access.membershipId, pin, true);
    return { ok: true };
  }

  private openBranches(tx: Tx) {
    return tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
  }

  /** `giving`: PIN veriliyor. Yalnız hesap sahibinin belirleyebildiği PIN'de o kural söylenir; "daha yetkili yönetici" demek yanıltır. */
  private async assertManages(tx: Tx, access: Access, membershipId: string, giving = false) {
    const [m] = await membersWithAccess(tx, access.accountId, { ids: [membershipId] });
    if (!m) throw new NotFoundException('Kişi bulunamadı ya da pasif.');
    const branches = await this.openBranches(tx);
    const right = pinRight(access, m, branches);
    if (right === 'NOT_SELLER') throw new BadRequestException('Bu kişinin satış ekranı yetkisi yok. Önce rolüne "Satış ekranında satış yap" iznini verin.');
    if (right === 'NOT_COVERED') throw new ForbiddenException('Bu kişinin PIN\'ini yönetme yetkiniz yok.');
    if (giving) await assertApproverPinKept(tx, access, m.lasting, branches);
    if (right === 'WIDER_RIGHTS') {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_PIN_WIDER_RIGHTS', message: 'Bu kişinin yetkileri sizinkinden geniş. PIN\'ini kendisi ya da daha yetkili bir yönetici belirleyebilir.' });
    }
  }

  // ---- Terminal ----

  /** Terminal: PIN'i olan ve bu şubede satış yapabilen kişiler. */
  terminalStaff(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const pins = await tx.posStaffPin.findMany({ select: { membershipId: true, pinHash: true, lockedUntil: true, pinLength: true } });
      if (!pins.length) return [];
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const members = (await membersWithAccess(tx, ctx.accountId, { ids: pins.map((p) => p.membershipId) })).filter((m) => m.access.coversBranch(SELL, branch));
      const pinOf = new Map(pins.map((p) => [p.membershipId, p]));
      const now = Date.now();
      return members
        .map((m) => {
          const p = pinOf.get(m.membershipId)!;
          const qrOnly = isQrOnly(p);
          return {
            membershipId: m.membershipId,
            name: m.fullName,
            initials: initialsOf(m.fullName),
            locked: !!p.lockedUntil && p.lockedUntil.getTime() > now,
            // D1-11: hane sayısı bilinen PIN'de terminal son haneyle kendiliğinden girer.
            pinLength: p.pinLength,
            qrOnly,
            // Kasa, cihazdaki çevrimdışı PIN kaydını bununla geçersiz sayar (silinen ya da değişen PIN).
            hasPin: !qrOnly,
            pinVersion: shownPinVersion(p),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  /** Terminal: PIN ile giriş → personel oturumu. */
  login(ctx: TerminalCtx, membershipId: string, pin: string, now = Date.now()) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      // Kilit sırası doğrudan PIN'le aynı: önce terminal, sonra kişinin PIN'i.
      await lockRow(tx, 'pos_terminals', ctx.terminalId);
      const p = await lockPin(tx, membershipId);
      const [m] = p ? await membersWithAccess(tx, ctx.accountId, { ids: [membershipId] }) : [];
      if (!p || !m || !m.access.coversBranch(SELL, { id: ctx.branchId, businessId: ctx.businessId })) {
        throw new UnauthorizedException({ statusCode: 401, code: 'POS_PIN_INVALID', message: 'Bu kişi bu terminalde satış yapamaz.' });
      }
      if (isQrOnly(p)) throw qrOnlyRefused();
      const until = pinLockedUntil(p, now);
      if (until) throw pinLocked(until);
      const tried = await tryPin(tx, p, pin, now, { terminalId: ctx.terminalId });
      if (!tried.ok) {
        const { lockedUntil, attemptsLeft } = tried;
        if (lockedUntil) return { error: pinLocked(lockedUntil) };
        return {
          error: new UnauthorizedException({ statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft, message: tmsg('PIN hatalı. {PIN_MAX_FAILS} deneme hakkınız kaldı.', { PIN_MAX_FAILS: attemptsLeft }) }),
        };
      }
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastStaffName: m.fullName } });
      return this.issue(tx, ctx, m, p.pinHash, now);
    }).then((r) => {
      // Hatalı deneme sayısı işlem içinde kaydedilsin diye hata işlem bittikten sonra atılır.
      if ('error' in r) throw r.error;
      return r;
    });
  }

  /**
   * D1-11: ad seçmeden yalnız PIN'le giriş. PIN şubede satış yapabilen
   * kilitsiz kişilerin hepsiyle karşılaştırılır: tek eşleşme oturum açar;
   * birden çok eşleşmede kişi adını seçerek girer (409). Kimin denendiği
   * bilinmediği için hatalı denemeler kişinin değil terminalin sayacına
   * yazılır: art arda 10 hatada doğrudan giriş 15 dk kapanır (adla giriş sürer).
   */
  loginByPin(ctx: TerminalCtx, pin: string, now = Date.now()) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      // Paralel denemelerin aynı hata sayısını okuyup sınırı aşmasını önler.
      await tx.$queryRaw`SELECT id FROM pos_terminals WHERE account_id = ${ctx.accountId}::uuid AND id = ${ctx.terminalId}::uuid FOR UPDATE`;
      const term = await tx.posTerminal.findUnique({ where: { id: ctx.terminalId }, select: { directPinFails: true, directPinLockedUntil: true } });
      if (term?.directPinLockedUntil && term.directPinLockedUntil.getTime() > now) {
        return { error: directLocked(term.directPinLockedUntil) };
      }
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const pins = await tx.posStaffPin.findMany({ where: { accountId: ctx.accountId, ...WITH_PIN } });
      const members = pins.length ? (await membersWithAccess(tx, ctx.accountId, { ids: pins.map((p) => p.membershipId) })).filter((m) => m.access.coversBranch(SELL, branch)) : [];
      const memberOf = new Map(members.map((m) => [m.membershipId, m]));
      const candidates = pins.filter((p) => memberOf.has(p.membershipId) && !(p.lockedUntil && p.lockedUntil.getTime() > now) && (p.pinLength === null || p.pinLength === pin.length));
      const checks = await Promise.all(candidates.map(async (p) => ((await verifyPassword(pin, p.pinHash)) ? p : null)));
      let hits = checks.filter((p): p is NonNullable<typeof p> => !!p);
      if (hits.length === 1) {
        // Karşılaştırma sürerken kişi adla denemelerde kilitlenmiş, PIN'i değişmiş ya da kendisi pasif yapılmış olabilir.
        const cur = await lockPin(tx, hits[0].membershipId);
        const [m] = cur ? await membersWithAccess(tx, ctx.accountId, { ids: [cur.membershipId] }) : [];
        hits = cur && m?.access.coversBranch(SELL, branch) && cur.pinHash === hits[0].pinHash && !pinLockedUntil(cur, now) ? [cur] : [];
      }
      if (!hits.length) {
        const fails = (term?.directPinFails ?? 0) + 1;
        const lockedUntil = fails >= DIRECT_PIN_MAX_FAILS ? new Date(now + DIRECT_PIN_LOCK_MS) : null;
        await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { directPinFails: lockedUntil ? 0 : fails, directPinLockedUntil: lockedUntil } });
        if (lockedUntil) {
          await audit(tx, { accountId: ctx.accountId }, { action: 'pos.direct_pin_locked', entityType: 'PosTerminal', entityId: ctx.terminalId });
          return { error: directLocked(lockedUntil) };
        }
        return { error: new UnauthorizedException({ statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: DIRECT_PIN_MAX_FAILS - fails, message: tmsg('PIN hatalı. {DIRECT_PIN_MAX_FAILS} deneme hakkınız kaldı.', { DIRECT_PIN_MAX_FAILS: DIRECT_PIN_MAX_FAILS - fails }) }) };
      }
      if (hits.length > 1) {
        return { error: new ConflictException({ statusCode: 409, code: 'POS_PIN_AMBIGUOUS', message: 'Bu PIN birden çok kişide tanımlı. Adınızı seçerek girin.' }) };
      }
      const p = hits[0];
      const m = memberOf.get(p.membershipId)!;
      await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date(now), ...(p.pinLength === null ? { pinLength: pin.length } : {}) } });
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastStaffName: m.fullName, directPinFails: 0, directPinLockedUntil: null } });
      return this.issue(tx, ctx, m, p.pinHash, now);
    }).then((r) => {
      if ('error' in r) throw r.error;
      return r;
    });
  }

  /**
   * Personel oturumu verir. `pinProof`: oturum bu terminalde PIN girilerek açıldı
   * (yerel merkezde aktarılan işlemin personel kanıtı, §23.6). Telefondan QR onayı
   * PIN değildir, cihazdaki çevrimdışı PIN kaydını da tazelemez; kanıt yazılmaz.
   * Yalnız QR ile giren kişinin başka girişi yoktur: onda kanıt QR onayıdır.
   */
  async issue(tx: Tx, ctx: TerminalCtx, m: { membershipId: string; fullName: string }, hash: string, now: number, pinProof = true) {
    const membershipId = m.membershipId;
    const expiresAt = now + SESSION_TTL_MS;
    // Eski oturumun bitirilmesi sürüyorsa bekle; telefondan onaylı giriş terminal satırına başka yerde yazmaz.
    await serializeTerminalSessions(tx, ctx.accountId, ctx.terminalId);
    const token = signStaffSession({ a: ctx.accountId, t: ctx.terminalId, m: membershipId, v: pinVersion(hash), exp: expiresAt, i: now, nonce: randomUUID() });
    // Süresi dolmuş kayıtların temizliği. Bitirme ve gün sonu önce kaydı, sonra terminal satırını kilitler: silinmekte olan kayıt beklenmez.
    await tx.$executeRaw`DELETE FROM pos_access_grants WHERE digest IN (
      SELECT digest FROM pos_access_grants WHERE account_id = ${ctx.accountId}::uuid AND terminal_id = ${ctx.terminalId}::uuid AND expires_at <= ${new Date(now)}
      FOR UPDATE SKIP LOCKED)`;
    await tx.posAccessGrant.create({ data: { accountId: ctx.accountId, terminalId: ctx.terminalId, membershipId, kind: 'SESSION', digest: sha256(token), expiresAt: new Date(expiresAt) } });
    if (pinProof) {
      // Yerel merkez (§23.6): aktarılan işlemde personelin bu cihazda işlemden önce PIN ile girdiğinin sunucu kanıtı.
      const where = { terminalId_membershipId: { terminalId: ctx.terminalId, membershipId } };
      const prior = await tx.posStaffLogin.findUnique({ where, select: { recent: true } });
      const recent = nextLoginHistory(prior?.recent ?? [], now);
      await tx.posStaffLogin.upsert({
        where,
        create: { accountId: ctx.accountId, terminalId: ctx.terminalId, membershipId, lastAt: new Date(now), recent },
        update: { lastAt: new Date(now), recent },
      });
    }
    return {
      sessionToken: token,
      expiresAt: new Date(expiresAt),
      staff: { membershipId, name: m.fullName, initials: initialsOf(m.fullName), pinVersion: shownPinVersion({ pinHash: hash }) },
    };
  }
}
