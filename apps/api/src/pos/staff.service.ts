/**
 * Personel PIN'i ve terminalde giriş (POS-1).
 *
 * PIN'i yönetici (POS_MANAGE, kişinin satış yaptığı şubeyi kapsamalı) ya da
 * kişinin kendisi (POS_SELL) belirler. Terminalde şubede POS_SELL yetkisi
 * olan ve PIN'i bulunan kişiler listelenir; kişi adına dokunup PIN'ini girer.
 * 5 hatalı denemede PIN 15 dakika kilitlenir; yöneticinin PIN'i yenilemesi
 * kilidi açar.
 */
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { hashPassword, verifyPassword } from '../auth/password';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { loadBranch } from '../workforce/workplace';
import { initialsOf, membersWithAccess } from './members';
import { PIN_LOCK_MS, PIN_MAX_FAILS, pinProblem, pinVersion, SESSION_TTL_MS, signStaffSession } from './pin';
import { sha256, type TerminalCtx } from './pos-auth.service';
import { randomUUID } from 'node:crypto';

const MANAGE = 'POS_MANAGE';
const SELL = 'POS_SELL';

const pinLocked = (until: Date) =>
  new HttpException(
    { statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: until, message: 'Çok fazla hatalı deneme: PIN 15 dakika kilitlendi. Yöneticiniz PIN\'i yenileyerek kilidi açabilir.' },
    HttpStatus.LOCKED,
  );

function assertPin(pin: string) {
  const problem = pinProblem(pin);
  if (problem) throw new BadRequestException({ statusCode: 400, code: 'POS_PIN_WEAK', message: problem });
}

@Injectable()
export class PosStaffService {
  constructor(private readonly db: PrismaService) {}

  /** Panel: şubede satış yapabilen kişiler ve PIN durumları. */
  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, branchId);
      if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin personel PIN\'lerini yönetme yetkiniz yok.');
      const members = (await membersWithAccess(tx, access.accountId)).filter((m) => m.access.coversBranch(SELL, branch));
      const pins = await tx.posStaffPin.findMany({ where: { membershipId: { in: members.map((m) => m.membershipId) } } });
      const pinOf = new Map(pins.map((p) => [p.membershipId, p]));
      const now = Date.now();
      return members
        .map((m) => {
          const p = pinOf.get(m.membershipId);
          return {
            membershipId: m.membershipId,
            name: m.fullName,
            initials: initialsOf(m.fullName),
            hasPin: !!p,
            locked: !!p?.lockedUntil && p.lockedUntil.getTime() > now,
            lockedUntil: p?.lockedUntil && p.lockedUntil.getTime() > now ? p.lockedUntil : null,
            setByName: p?.setByName ?? null,
            pinSetAt: p?.updatedAt ?? null,
            lastUsedAt: p?.lastUsedAt ?? null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  private async writePin(tx: Tx, accountId: string, membershipId: string, pin: string, setByName: string) {
    assertPin(pin);
    const pinHash = await hashPassword(pin);
    await tx.posStaffPin.upsert({
      where: { membershipId },
      create: { accountId, membershipId, pinHash, setByName },
      update: { pinHash, setByName, failedAttempts: 0, lockedUntil: null },
    });
  }

  /** Panel: yönetici kişinin PIN'ini belirler ya da yeniler (kilidi açar, eski oturumlar düşer). */
  setPin(access: Access, membershipId: string, pin: string) {
    return this.db.run(access, async (tx) => {
      await this.assertManages(tx, access, membershipId);
      await this.writePin(tx, access.accountId, membershipId, pin, await actorName(tx, access));
      await audit(tx, access, { action: 'pos.pin_set', entityType: 'Membership', entityId: membershipId });
      return { ok: true };
    });
  }

  clearPin(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      await this.assertManages(tx, access, membershipId);
      await tx.posStaffPin.deleteMany({ where: { membershipId } });
      await audit(tx, access, { action: 'pos.pin_cleared', entityType: 'Membership', entityId: membershipId });
      return { ok: true };
    });
  }

  /** Kişinin kendi PIN'i: durum. */
  myPin(access: Access) {
    if (!access.has(SELL)) throw new ForbiddenException('Satış ekranı yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const p = await tx.posStaffPin.findUnique({ where: { membershipId: access.membershipId } });
      return { hasPin: !!p, pinSetAt: p?.updatedAt ?? null, lastUsedAt: p?.lastUsedAt ?? null, locked: !!p?.lockedUntil && p.lockedUntil.getTime() > Date.now() };
    });
  }

  setMyPin(access: Access, pin: string) {
    if (!access.has(SELL)) throw new ForbiddenException('Satış ekranı yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      await this.writePin(tx, access.accountId, access.membershipId, pin, await actorName(tx, access));
      await audit(tx, access, { action: 'pos.pin_set', entityType: 'Membership', entityId: access.membershipId, meta: { self: true } });
      return { ok: true };
    });
  }

  /** Yönetici, kişinin satış yaptığı şubelerden en az birini POS_MANAGE ile kapsamalı. */
  private async assertManages(tx: Tx, access: Access, membershipId: string) {
    const [m] = await membersWithAccess(tx, access.accountId, { ids: [membershipId] });
    if (!m) throw new NotFoundException('Kişi bulunamadı ya da pasif.');
    if (m.membershipId === access.membershipId && access.has(SELL)) return;
    const branches = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
    const ok = branches.some((b) => m.access.coversBranch(SELL, b) && access.coversBranch(MANAGE, b));
    if (!ok) {
      if (!branches.some((b) => m.access.coversBranch(SELL, b))) throw new BadRequestException('Bu kişinin satış ekranı yetkisi yok. Önce rolüne "Satış ekranında satış yap" iznini verin.');
      throw new ForbiddenException('Bu kişinin PIN\'ini yönetme yetkiniz yok.');
    }
  }

  // ---- Terminal ----

  /** Terminal: PIN'i olan ve bu şubede satış yapabilen kişiler. */
  terminalStaff(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const pins = await tx.posStaffPin.findMany({ select: { membershipId: true, lockedUntil: true } });
      if (!pins.length) return [];
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const members = (await membersWithAccess(tx, ctx.accountId, { ids: pins.map((p) => p.membershipId) })).filter((m) => m.access.coversBranch(SELL, branch));
      const lockOf = new Map(pins.map((p) => [p.membershipId, p.lockedUntil]));
      const now = Date.now();
      return members
        .map((m) => {
          const until = lockOf.get(m.membershipId);
          return { membershipId: m.membershipId, name: m.fullName, initials: initialsOf(m.fullName), locked: !!until && until.getTime() > now };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  /** Terminal: PIN ile giriş → personel oturumu. */
  login(ctx: TerminalCtx, membershipId: string, pin: string, now = Date.now()) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const p = await tx.posStaffPin.findUnique({ where: { membershipId } });
      const [m] = p ? await membersWithAccess(tx, ctx.accountId, { ids: [membershipId] }) : [];
      if (!p || !m || !m.access.coversBranch(SELL, { id: ctx.branchId, businessId: ctx.businessId })) {
        throw new UnauthorizedException({ statusCode: 401, code: 'POS_PIN_INVALID', message: 'Bu kişi bu terminalde satış yapamaz.' });
      }
      if (p.lockedUntil && p.lockedUntil.getTime() > now) throw pinLocked(p.lockedUntil);
      if (!(await verifyPassword(pin, p.pinHash))) {
        const fails = p.failedAttempts + 1;
        const lockedUntil = fails >= PIN_MAX_FAILS ? new Date(now + PIN_LOCK_MS) : null;
        await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: lockedUntil ? 0 : fails, lockedUntil } });
        if (lockedUntil) {
          await audit(tx, { accountId: ctx.accountId }, { action: 'pos.pin_locked', entityType: 'Membership', entityId: membershipId, meta: { terminalId: ctx.terminalId } });
          return { error: pinLocked(lockedUntil) };
        }
        return {
          error: new UnauthorizedException({ statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: PIN_MAX_FAILS - fails, message: `PIN hatalı. ${PIN_MAX_FAILS - fails} deneme hakkınız kaldı.` }),
        };
      }
      await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date(now) } });
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastStaffName: m.fullName } });
      return this.issue(tx, ctx, m, p.pinHash, now);
    }).then((r) => {
      // Hatalı deneme sayısı işlem içinde kaydedilsin diye hata işlem bittikten sonra atılır.
      if ('error' in r) throw r.error;
      return r;
    });
  }

  async issue(tx: Tx, ctx: TerminalCtx, m: { membershipId: string; fullName: string }, hash: string, now: number) {
    const membershipId = m.membershipId;
    const expiresAt = now + SESSION_TTL_MS;
    const token = signStaffSession({ a: ctx.accountId, t: ctx.terminalId, m: membershipId, v: pinVersion(hash), exp: expiresAt, nonce: randomUUID() });
    await tx.posAccessGrant.deleteMany({ where: { terminalId: ctx.terminalId, expiresAt: { lte: new Date(now) } } });
    await tx.posAccessGrant.create({ data: { accountId: ctx.accountId, terminalId: ctx.terminalId, membershipId, kind: 'SESSION', digest: sha256(token), expiresAt: new Date(expiresAt) } });
    return {
      sessionToken: token,
      expiresAt: new Date(expiresAt),
      staff: { membershipId, name: m.fullName, initials: initialsOf(m.fullName) },
    };
  }
}
