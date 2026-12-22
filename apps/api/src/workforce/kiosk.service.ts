/**
 * Giriş-çıkış kioskları (28. aşama).
 *
 * Yönetici (ATTENDANCE_MANAGE, şube kapsamında) şube için kiosk ekler ve
 * kısa ömürlü bir eşleştirme kodu alır. Şubedeki tablet `/kiosk`
 * sayfasında bu kodu bir kez girer; karşılığında uzun ömürlü cihaz anahtarı
 * (`ikk_...`) alır ve bundan sonra yalnızca dönen QR kodu gösterir.
 *
 * Kod ve anahtar veritabanında yalnızca SHA-256 özetiyle durur. Kiosk
 * uçlarında oturum yoktur: özet, dar SECURITY DEFINER fonksiyonlarıyla
 * hesaba ve şubeye çözülür; gerisi o hesabın bağlamında, RLS altında yapılır.
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import QRCode from 'qrcode';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { CreateKioskDto, UpdateKioskDto } from './dto';
import { policyOf } from './break-policy.service';
import { numericCode, QrMode, qrKeyFromEnv, signQr } from './kiosk-qr';
import { assertCoversBranch, loadBranch } from './workplace';
import { customerUrl } from '../platform/portal';

const PERM = 'ATTENDANCE_MANAGE';
export const KIOSK_TOKEN_PREFIX = 'ikk_';
/** Eşleştirme kodunun ömrü. */
export const PAIRING_TTL_MS = 15 * 60_000;
/** Karışan karakterler (0/O, 1/I/L) çıkarılmış alfabe: 31 karakter, 8 haneli kod ≈ 40 bit. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const LAST_SEEN_EVERY_MS = 5 * 60_000;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function newPairingCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Kişinin yazdığı kodu karşılaştırılabilir biçime getirir (boşluk, tire, küçük harf). */
export function normalizePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Ekranda okunaklı: ABCD-EFGH. */
export const formatPairingCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export function newDeviceToken(): string {
  return KIOSK_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

type KioskRow = Prisma.KioskDeviceGetPayload<{ include: { branch: { select: { name: true; businessId: true; business: { select: { name: true } } } } } }>;

const KIOSK_INCLUDE = { branch: { select: { name: true, businessId: true, business: { select: { name: true } } } } } as const;

export function kioskStatus(d: { revokedAt: Date | null; tokenHash: string | null; pairingExpiresAt: Date | null }, now = Date.now()) {
  if (d.revokedAt) return 'REVOKED' as const;
  if (d.tokenHash) return 'PAIRED' as const;
  if (d.pairingExpiresAt && d.pairingExpiresAt.getTime() > now) return 'PAIRING' as const;
  return 'NOT_PAIRED' as const;
}

function kioskView(d: KioskRow) {
  return {
    id: d.id,
    name: d.name,
    branchId: d.branchId,
    branchName: d.branch.name,
    businessName: d.branch.business.name,
    status: kioskStatus(d),
    tokenPrefix: d.tokenPrefix,
    pairingExpiresAt: d.tokenHash ? null : d.pairingExpiresAt,
    pairedAt: d.pairedAt,
    lastSeenAt: d.lastSeenAt,
    revokedAt: d.revokedAt,
    createdAt: d.createdAt,
  };
}

interface ResolvedDevice {
  device_id: string;
  account_id: string;
  branch_id: string;
}

function bearer(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

@Injectable()
export class KioskService {
  private qrKey: Buffer | null = null;

  constructor(private readonly db: PrismaService) {}

  private key(): Buffer {
    this.qrKey ??= qrKeyFromEnv();
    return this.qrKey;
  }

  // ---- Yönetici ----

  private async loadKiosk(tx: Tx, access: Access, id: string) {
    const d = await tx.kioskDevice.findUnique({ where: { id }, include: KIOSK_INCLUDE });
    if (!d) throw new NotFoundException('Kiosk bulunamadı.');
    assertCoversBranch(access, PERM, { id: d.branchId, businessId: d.branch.businessId }, tmsg('Bu şubenin kiosklarını yönetme yetkiniz yok.'));
    return d;
  }

  /** Yeni eşleştirme kodu: eski kod ve (varsa) cihaz anahtarı geçersiz olur. */
  private async issuePairingCode(tx: Tx, id: string): Promise<{ code: string; expiresAt: Date }> {
    const code = newPairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
    await tx.kioskDevice.update({
      where: { id },
      data: { pairingCodeHash: sha256(code), pairingExpiresAt: expiresAt, tokenHash: null, tokenPrefix: null, pairedAt: null },
    });
    return { code, expiresAt };
  }

  list(access: Access, branchId?: string) {
    if (!access.scopeOf(PERM)) throw new ForbiddenException('Kioskları yönetme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const rows = await tx.kioskDevice.findMany({
        where: { revokedAt: null, ...(branchId ? { branchId } : {}) },
        include: KIOSK_INCLUDE,
        orderBy: { createdAt: 'asc' },
      });
      return rows.filter((d) => access.coversBranch(PERM, { id: d.branchId, businessId: d.branch.businessId })).map(kioskView);
    });
  }

  create(access: Access, dto: CreateKioskDto) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, PERM, branch, tmsg('Bu şubenin kiosklarını yönetme yetkiniz yok.'));
      const created = await tx.kioskDevice.create({
        data: { accountId: access.accountId, branchId: branch.id, name: dto.name, createdById: access.userId },
      });
      const pairing = await this.issuePairingCode(tx, created.id);
      await audit(tx, access, { action: 'kiosk.created', entityType: 'KioskDevice', entityId: created.id, meta: { branchId: branch.id, name: dto.name } });
      const row = await tx.kioskDevice.findUniqueOrThrow({ where: { id: created.id }, include: KIOSK_INCLUDE });
      return { kiosk: kioskView(row), pairingCode: formatPairingCode(pairing.code), pairingExpiresAt: pairing.expiresAt };
    });
  }

  update(access: Access, id: string, dto: UpdateKioskDto) {
    return this.db.run(access, async (tx) => {
      const d = await this.loadKiosk(tx, access, id);
      if (d.revokedAt) throw new BadRequestException('Bu kiosk kaldırılmış.');
      const row = await tx.kioskDevice.update({ where: { id }, data: { name: dto.name }, include: KIOSK_INCLUDE });
      await audit(tx, access, { action: 'kiosk.updated', entityType: 'KioskDevice', entityId: id, meta: { before: d.name, after: dto.name } });
      return kioskView(row);
    });
  }

  /** Cihaz değişti ya da sıfırlandı: yeni kod üretilir, eski cihaz bağlantısı kopar. */
  pairingCode(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const d = await this.loadKiosk(tx, access, id);
      if (d.revokedAt) throw new BadRequestException('Bu kiosk kaldırılmış.');
      const pairing = await this.issuePairingCode(tx, id);
      await audit(tx, access, { action: 'kiosk.pairing_code_created', entityType: 'KioskDevice', entityId: id, meta: { wasPaired: d.tokenHash !== null } });
      const row = await tx.kioskDevice.findUniqueOrThrow({ where: { id }, include: KIOSK_INCLUDE });
      return { kiosk: kioskView(row), pairingCode: formatPairingCode(pairing.code), pairingExpiresAt: pairing.expiresAt };
    });
  }

  revoke(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const d = await this.loadKiosk(tx, access, id);
      if (d.revokedAt) return kioskView(d);
      const row = await tx.kioskDevice.update({
        where: { id },
        data: { revokedAt: new Date(), tokenHash: null, pairingCodeHash: null, pairingExpiresAt: null },
        include: KIOSK_INCLUDE,
      });
      await audit(tx, access, { action: 'kiosk.revoked', entityType: 'KioskDevice', entityId: id, meta: { branchId: d.branchId, name: d.name } });
      return kioskView(row);
    });
  }

  // ---- Kiosk cihazı (oturumsuz) ----

  async pair(rawCode: string) {
    const code = normalizePairingCode(rawCode);
    if (code.length !== CODE_LENGTH) throw new BadRequestException('Eşleştirme kodu 8 karakter olmalı.');
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<(ResolvedDevice & { expires_at: Date | null })[]>(
        Prisma.sql`SELECT device_id, account_id, branch_id, expires_at FROM kiosk_pairing_resolve(${sha256(code)})`,
      ),
    );
    const hit = rows[0];
    if (!hit || !hit.expires_at || new Date(hit.expires_at).getTime() <= Date.now()) {
      throw new BadRequestException({ statusCode: 400, code: 'KIOSK_PAIRING_INVALID', message: 'Kod geçersiz ya da süresi dolmuş. Panelden yeni kod alın.' });
    }
    const token = newDeviceToken();
    return this.db.run({ accountId: hit.account_id }, async (tx) => {
      const now = new Date();
      const d = await tx.kioskDevice.update({
        where: { id: hit.device_id },
        data: {
          tokenHash: sha256(token),
          tokenPrefix: token.slice(0, KIOSK_TOKEN_PREFIX.length + 6),
          pairedAt: now,
          lastSeenAt: now,
          pairingCodeHash: null,
          pairingExpiresAt: null,
        },
        include: KIOSK_INCLUDE,
      });
      await audit(tx, { accountId: hit.account_id }, { action: 'kiosk.paired', entityType: 'KioskDevice', entityId: d.id, meta: { branchId: d.branchId } });
      return { deviceToken: token, kiosk: { id: d.id, name: d.name, branchName: d.branch.name, businessName: d.branch.business.name } };
    });
  }

  private async resolveDevice(authorization: unknown): Promise<ResolvedDevice> {
    const raw = bearer(authorization);
    if (!raw || !raw.startsWith(KIOSK_TOKEN_PREFIX) || raw.length > 200) {
      throw new UnauthorizedException({ statusCode: 401, code: 'KIOSK_NOT_PAIRED', message: 'Bu cihaz eşleştirilmemiş.' });
    }
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<ResolvedDevice[]>(Prisma.sql`SELECT device_id, account_id, branch_id FROM kiosk_device_resolve(${sha256(raw)})`),
    );
    if (!rows[0]) {
      throw new UnauthorizedException({ statusCode: 401, code: 'KIOSK_NOT_PAIRED', message: 'Bu cihazın eşleştirmesi kaldırılmış. Panelden yeni kod alıp yeniden eşleştirin.' });
    }
    return rows[0];
  }

  /** Kioskun gösterdiği güncel QR: kod, bağlantı, SVG ve ne zaman yenileneceği. */
  async currentQr(authorization: unknown, now = Date.now(), mode: QrMode = 'shift') {
    const dev = await this.resolveDevice(authorization);
    const info = await this.db.run({ accountId: dev.account_id }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: dev.account_id } });
      const d = await tx.kioskDevice.findUnique({
        where: { id: dev.device_id },
        include: { branch: { select: { name: true, archivedAt: true, timezone: true, businessId: true, business: { select: { name: true, archivedAt: true, timezone: true } } } } },
      });
      if (!account || !d) throw new UnauthorizedException({ statusCode: 401, code: 'KIOSK_NOT_PAIRED', message: 'Bu cihaz eşleştirilmemiş.' });
      if (!d.lastSeenAt || now - d.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
        await tx.kioskDevice.update({ where: { id: d.id }, data: { lastSeenAt: new Date(now) } });
      }
      return { account, d, policy: d ? await policyOf(tx, d.branch.businessId) : null };
    });
    const { account, d, policy } = info;
    const kiosk = {
      id: d.id,
      name: d.name,
      branchName: d.branch.name,
      businessName: d.branch.business.name,
      timezone: d.branch.timezone ?? d.branch.business.timezone,
    };
    const state = effectiveAccountState(account, new Date(now));
    if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') {
      throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_READ_ONLY', message: 'Hesap şu an salt okunur; QR ile giriş-çıkış yapılamıyor. Hesap sahibine haber verin.', kiosk });
    }
    if (d.branch.archivedAt || d.branch.business.archivedAt) {
      throw new ForbiddenException({ statusCode: 403, code: 'KIOSK_BRANCH_CLOSED', message: 'Şube kapatılmış; bu kiosk kullanılamıyor.', kiosk });
    }
    const qr = signQr(this.key(), d.id, now, mode);
    const url = `${customerUrl()}/m/qr#${qr.token}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return {
      kiosk,
      mode,
      token: qr.token,
      // Kamerasız telefon için dönen dört haneli kod (işletme kapatmadıysa).
      code: policy?.codeEntryEnabled ? numericCode(this.key(), d.id, qr.step, mode) : null,
      url,
      svg,
      serverTime: new Date(now),
      refreshAt: qr.refreshAt,
      expiresAt: qr.expiresAt,
    };
  }
}
