/**
 * PIN verme ve kaldırma. PIN'i yazan her yer (yönetici, kişinin kendisi,
 * davet, kasa personeli ekleme) buradan geçer.
 *
 * Aynı şubede satış yapabilen iki etkin kişi aynı PIN'i alamaz. PIN'ler
 * yalnız özetiyle saklandığı için karşılaştırma tek tek yapılır; hesap başına
 * tek kilit altında yürür ki aynı anda verilen iki PIN çakışmasın. Önceden
 * aynı olan PIN'lere dokunulmaz, o kişiler adlarını seçerek girer.
 *
 * Kilit sırası: hesabın PIN kilidi → terminal → PIN satırı. PIN satırını ya da
 * terminali kilitleyen işlem sonradan hesabın PIN kilidini istemez. Kilidi
 * isteyen işlem `runPinTx` ile açılır ve kişiyi kilitten SONRA okur.
 */
import { BadRequestException, ConflictException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';

import type { Access, BranchRef } from '../access/access';
import { audit } from '../audit/audit';
import { hashPassword, verifyPassword } from '../auth/password';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { membersWithAccess, type MemberAccess } from './members';
import { isQrOnly, newQrOnlyMark, pinProblem } from './pin';
import { lockPin } from './pin-guard';
import { pinBusy } from './pin-queue';

/** Kişi 24 saatte bu kadar kez kullanılan PIN'e denk gelirse elle PIN belirleyemez. */
export const PIN_TAKEN_LIMIT = 3;
const PIN_TAKEN_WINDOW_MS = 24 * 60 * 60_000;
const GENERATE_TRIES = 20;
/** Kilit başka bir sunucudaysa en çok bu kadar beklenir (aynı sunucuda sıra `pin-queue`dadır). */
const LOCK_WAIT_MS = 5_000;

const pinTaken = (self: boolean) =>
  new ConflictException({
    statusCode: 409,
    code: 'POS_PIN_TAKEN',
    message: self ? tmsg('Bu PIN kullanılamıyor. Başka bir PIN yazın.') : tmsg('Bu PIN kullanılamıyor. Başka bir PIN yazın ya da sistem üretsin.'),
  });

const pinTryLimit = (self: boolean) =>
  new HttpException(
    {
      statusCode: 429,
      code: 'POS_PIN_TRY_LIMIT',
      message: self ? tmsg('Bugün yeni PIN belirleyemezsiniz. Yöneticinizden PIN isteyin.') : tmsg("Bugün elle PIN belirleyemezsiniz. PIN'i sistem üretsin."),
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Hesapta PIN veren ve kaldıran işlemleri sıraya koyar; işlem bitince kalkar. */
export async function lockAccountPins(tx: Tx, accountId: string): Promise<void> {
  const [{ was }] = await tx.$queryRaw<{ was: string }[]>`SELECT current_setting('lock_timeout') AS was`;
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${String(LOCK_WAIT_MS)}, true)`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-pin:' + accountId.toLowerCase()}, 0))`.catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.meta?.code === '55P03') throw pinBusy();
    throw e;
  });
  // İşlemin kendi kilit sınırı (`PrismaService.run`) geri konur.
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${was}, true)`;
}

/** Bu yetkiyle satış yapılabilen açık şubeler. */
export async function sellBranches(tx: Tx, access: Access): Promise<BranchRef[]> {
  const branches = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
  return branches.filter((b) => access.coversBranch('POS_SELL', b));
}

export interface PinChoice {
  accountId: string;
  /** PIN'in geçeceği şubeler. */
  branches: BranchRef[];
  /** Verilmezse sistem 6 haneli PIN üretir. */
  pin?: string;
  /** PIN'i belirleyen kişi; deneme sınırı ona işler. */
  actorUserId: string;
  /** PIN'in sahibi; davette henüz üyelik yoktur. */
  membershipId?: string;
  /** Kişi kendi PIN'ini belirliyor: ileti ona göre yazılır. */
  self?: boolean;
}

/**
 * PIN'i denetler ya da üretir ve özetini döner. `lockAccountPins` alınmış
 * olmalı. Kullanılan PIN ve deneme sınırı hata olarak DÖNER: çağıran işlemi
 * bitirip sonra fırlatır ki denemenin denetim kaydı kalsın.
 */
export async function choosePin(tx: Tx, c: PinChoice, members?: MemberAccess[]): Promise<{ pin: string; pinHash: string } | Error> {
  if (c.pin !== undefined) {
    const problem = pinProblem(c.pin);
    if (problem) throw new BadRequestException({ statusCode: 400, code: 'POS_PIN_WEAK', message: problem });
    const taken = await tx.auditLog.count({ where: { action: 'pos.pin_taken', actorUserId: c.actorUserId, createdAt: { gt: new Date(Date.now() - PIN_TAKEN_WINDOW_MS) } } });
    if (taken >= PIN_TAKEN_LIMIT) return pinTryLimit(!!c.self);
  }
  const inBranch = (members ?? (await membersWithAccess(tx, c.accountId))).filter((m) => m.membershipId !== c.membershipId && c.branches.some((b) => m.access.coversBranch('POS_SELL', b)));
  const pins = await tx.posStaffPin.findMany({ where: { membershipId: { in: inBranch.map((m) => m.membershipId) } }, select: { pinHash: true, pinLength: true } });
  const used = async (pin: string) => {
    const same = pins.filter((p) => p.pinLength === null || p.pinLength === pin.length);
    return (await Promise.all(same.map((p) => verifyPassword(pin, p.pinHash)))).includes(true);
  };
  if (c.pin !== undefined) {
    if (await used(c.pin)) {
      await audit(tx, { accountId: c.accountId, userId: c.actorUserId }, { action: 'pos.pin_taken', entityType: c.membershipId ? 'Membership' : 'Invitation', entityId: c.membershipId });
      return pinTaken(!!c.self);
    }
    return { pin: c.pin, pinHash: await hashPassword(c.pin) };
  }
  for (let i = 0; i < GENERATE_TRIES; i += 1) {
    const pin = String(randomInt(1_000_000)).padStart(6, '0');
    if (!pinProblem(pin) && !(await used(pin))) return { pin, pinHash: await hashPassword(pin) };
  }
  throw new Error('Kullanılmayan PIN üretilemedi.');
}

/**
 * Etkin üyeye PIN verir ya da PIN'ini yeniler; kilidi açar, eski kasa
 * oturumları düşer. Hatanın dönüşü `choosePin` gibidir. `temporary`: PIN'i
 * kişinin kendisi belirlemedi, ilk girişte değiştirmesi önerilir.
 */
export async function assignPin(
  tx: Tx,
  o: { accountId: string; membershipId: string; pin?: string; actorUserId: string; setByName: string; temporary: boolean; self?: boolean },
): Promise<{ pin: string } | Error> {
  await lockAccountPins(tx, o.accountId);
  // Kişi ve şubeleri kilitten sonra okunur: bu arada ayrılan kişiye PIN verilmez.
  const members = await membersWithAccess(tx, o.accountId);
  const target = members.find((m) => m.membershipId === o.membershipId);
  if (!target) throw new NotFoundException('Kişi bulunamadı ya da pasif.');
  if (isQrOnly(await tx.posStaffPin.findUnique({ where: { membershipId: o.membershipId }, select: { pinHash: true } }))) throw qrOnlyNoPin();
  const chosen = await choosePin(tx, { ...o, branches: await sellBranches(tx, target.access) }, members);
  if (chosen instanceof Error) return chosen;
  const data = { pinHash: chosen.pinHash, pinLength: chosen.pin.length, setByName: o.setByName, temporary: o.temporary };
  await tx.posStaffPin.upsert({
    where: { membershipId: o.membershipId },
    create: { accountId: o.accountId, membershipId: o.membershipId, ...data },
    update: { ...data, failedAttempts: 0, lockedUntil: null },
  });
  return { pin: chosen.pin };
}

export const qrOnlyNoPin = () =>
  new ConflictException({ statusCode: 409, code: 'POS_QR_ONLY', message: 'Bu kişi kasaya yalnız QR ile giriyor. PIN vermek için önce bu ayarı kapatın.' });

/**
 * Kişi kasaya yalnız QR ile girsin ya da yeniden PIN kullanabilsin. Açılınca
 * PIN'i silinir ve açık kasa oturumları biter; kapanınca PIN'i yoktur, yenisi
 * verilir. `lockAccountPins` alınmış olmalı. Değişen bir şey var mıydı?
 */
export async function setQrOnly(tx: Tx, o: { accountId: string; membershipId: string; enabled: boolean; byName: string }): Promise<boolean> {
  const was = isQrOnly(await lockPin(tx, o.membershipId));
  if (was === o.enabled) return false;
  if (o.enabled) {
    const data = { pinHash: newQrOnlyMark(), pinLength: null, setByName: o.byName, temporary: false, failedAttempts: 0, lockedUntil: null };
    await tx.posStaffPin.upsert({ where: { membershipId: o.membershipId }, create: { accountId: o.accountId, membershipId: o.membershipId, ...data }, update: data });
  } else {
    await tx.posStaffPin.deleteMany({ where: { membershipId: o.membershipId } });
  }
  await tx.posAccessGrant.deleteMany({ where: { membershipId: o.membershipId } });
  return true;
}

/**
 * Kişinin açık kasa oturumlarını bitirir; PIN'i durur. Önce PIN satırı
 * kilitlenir: süren giriş biter ve açtığı oturum da silinir.
 */
export async function endTillSessions(tx: Tx, membershipId: string): Promise<void> {
  await lockPin(tx, membershipId);
  await tx.posAccessGrant.deleteMany({ where: { membershipId } });
}

/** İşten ayrılan (ya da yeniden işe alınan) kişinin PIN'ini ve kasa oturumlarını siler. PIN'i var mıydı? */
export async function removeStaffPin(tx: Tx, accountId: string, membershipId: string): Promise<boolean> {
  await lockAccountPins(tx, accountId);
  const { count } = await tx.posStaffPin.deleteMany({ where: { membershipId } });
  await tx.posAccessGrant.deleteMany({ where: { membershipId } });
  return count > 0;
}

/**
 * Kişi hesap sahibi olurken: PIN'ini kendisi seçmediyse kaldırılır, yenisini
 * kendisi belirler. `temporary` sütunu gelmeden önce verilmiş PIN'ler
 * işaretsizdir; onlarda PIN'i kimin verdiğinin adına bakılır.
 */
export async function removeGivenPin(tx: Tx, accountId: string, membershipId: string): Promise<boolean> {
  await lockAccountPins(tx, accountId);
  const pin = await tx.posStaffPin.findUnique({
    where: { membershipId },
    select: { pinHash: true, temporary: true, setByName: true, membership: { select: { user: { select: { fullName: true } } } } },
  });
  if (!pin || isQrOnly(pin) || (!pin.temporary && pin.setByName === pin.membership.user.fullName)) return false;
  return removeStaffPin(tx, accountId, membershipId);
}
