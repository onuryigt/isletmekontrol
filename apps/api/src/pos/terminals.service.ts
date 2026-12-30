/**
 * Satış terminalleri (POS-1). Yönetici (POS_MANAGE, şube kapsamında) şubeye
 * terminal ekler ve 15 dakikalık eşleme kodu alır; cihaz `/satis` sayfasında
 * kodu bir kez girer ve uzun ömürlü cihaz anahtarı (`ipt_...`) alır. Kod ve
 * anahtar yalnız SHA-256 özetiyle saklanır. Kaybolan cihaz panelden tek
 * tıkla kaldırılır; anahtarı o anda geçersiz olur.
 *
 * Panelde "bu cihazı terminal yap" için `pairHere`: terminal oluşturulur ve
 * aynı yanıtta cihaz anahtarı döner (kod yazmak gerekmez).
 */
import { ConflictException, BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomInt } from 'node:crypto';

import { businessDayShift } from '../common/clock';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { loadBranch } from '../workforce/workplace';
import { requirePairingBranch, requirePosBranch } from './branch-availability';
import { refreshBranchHub } from './hub.state';
import { terminalQueue } from './terminal-queue';
import { DevicePairing, deviceDigest, invalidPairing } from './device-pairing';
import { AttachDeviceDto, CreateTerminalDto, RenewPairingDto, UpdateTerminalDto } from './pos.dto';
import { sha256, TERMINAL_TOKEN_PREFIX } from './pos-auth.service';
import { centerFor } from './revenue-centers/revenue-centers.service';
import { moveTerminal } from './drawer/till-admin.service';
import { PosEventsService } from './events.service';
import { parseLayer, trackCustomItemsOff } from './profiles.service';
import { readLayer } from './settings';
import { escapeLike } from '../db/tr-search';

const PERM = 'POS_MANAGE';
export const PAIRING_TTL_MS = 15 * 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

export function newPairingCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}
export const normalizePairingCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const formatPairingCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const newTerminalToken = () => TERMINAL_TOKEN_PREFIX + randomBytes(32).toString('base64url');

const INCLUDE = {
  branch: { select: { name: true, businessId: true, business: { select: { name: true } } } },
  profile: { select: { id: true, name: true, role: true, archivedAt: true } },
  bridge: { select: { id: true, name: true, revokedAt: true } },
  // POS-10a: son eşitleme raporu (panelde "son çevrimdışı dönem").
  syncReports: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { startedAt: true, endedAt: true, queued: true, sent: true, conflicts: true, discarded: true, test: true, staffName: true, createdAt: true },
  },
} as const;
type Row = Prisma.PosTerminalGetPayload<{ include: typeof INCLUDE }>;

export function terminalStatus(t: { revokedAt: Date | null; tokenHash: string | null; pairingExpiresAt: Date | null }, now = Date.now()) {
  if (t.revokedAt) return 'REVOKED' as const;
  if (t.tokenHash) return 'PAIRED' as const;
  if (t.pairingExpiresAt && t.pairingExpiresAt.getTime() > now) return 'PAIRING' as const;
  return 'NOT_PAIRED' as const;
}

function view(t: Row) {
  return {
    id: t.id,
    name: t.name,
    branchId: t.branchId,
    branchName: t.branch.name,
    businessId: t.branch.businessId,
    businessName: t.branch.business.name,
    status: terminalStatus(t),
    tokenPrefix: t.tokenPrefix,
    pairingExpiresAt: t.tokenHash ? null : t.pairingExpiresAt,
    pairedAt: t.pairedAt,
    queue: t.tokenHash && !t.revokedAt ? terminalQueue(t) : null,
    lastSeenAt: t.lastSeenAt,
    lastStaffName: t.lastStaffName,
    createdAt: t.createdAt,
    // POS-3
    profileId: t.profile && !t.profile.archivedAt ? t.profile.id : null,
    profileName: t.profile && !t.profile.archivedAt ? t.profile.name : null,
    role: t.profile && !t.profile.archivedAt ? t.profile.role : 'CASHIER',
    settings: readLayer(t.settings),
    bridgeTerminalId: t.bridge && !t.bridge.revokedAt ? t.bridge.id : null,
    revenueCenterId: t.revenueCenterId,
    /** Boş: Ana kasa. */
    drawerId: t.drawerId,
    bridgeTerminalName: t.bridge && !t.bridge.revokedAt ? t.bridge.name : null,
    // POS-10a
    lastSyncAt: t.lastSyncAt,
    lastSync: t.syncReports[0] ?? null,
  };
}

@Injectable()
export class PosTerminalsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private async load(tx: Tx, access: Access, id: string) {
    const t = await tx.posTerminal.findUnique({ where: { id }, include: INCLUDE });
    if (!t) throw new NotFoundException('Terminal bulunamadı.');
    if (!access.coversBranch(PERM, { id: t.branchId, businessId: t.branch.businessId })) throw new ForbiddenException('Bu şubenin terminallerini yönetme yetkiniz yok.');
    return t;
  }

  private async issueCode(tx: Tx, id: string) {
    const code = newPairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
    await tx.posTerminal.update({
      where: { id },
      data: { pairingCodeHash: sha256(code), pairingExpiresAt: expiresAt, tokenHash: null, tokenPrefix: null, pairedAt: null },
    });
    return { code: formatPairingCode(code), expiresAt };
  }

  list(access: Access, branchId?: string) {
    return this.db.run(access, async (tx) => {
      // Başka hesabın şubesi RLS yüzünden görünmez: boş liste yerine 404.
      if (branchId) await loadBranch(tx, branchId);
      const rows = await tx.posTerminal.findMany({ where: { accountId: access.accountId, revokedAt: null, ...(branchId ? { branchId } : {}) }, include: INCLUDE, orderBy: [{ createdAt: 'asc' }] });
      const visible = rows.filter(t => access.coversBranch(PERM, { id: t.branchId, businessId: t.branch.businessId }));
      const accountId = access.accountId;
      const branches = await tx.branch.findMany({
        where: { accountId, id: { in: [...new Set(visible.map(t => t.branchId))] } },
        select: {
          id: true, timezone: true, dayCutoffHour: true, business: { select: { timezone: true } },
          salesTarget: { select: { openHour: true, closeHour: true } },
          posDeliverySettingsRows: { where: { accountId }, select: { settings: true } },
          posPrinters: { where: { accountId, archivedAt: null, kind: 'PRINTER', deviceType: { not: 'LABEL' } },
            select: { id: true, name: true, isDefault: true, connection: true, bridgeTerminalId: true } },
        },
      });
      const byId = new Map(branches.map(b => [b.id, b]));
      return visible.map(t => {
        const b = byId.get(t.branchId)!;
        const delivery = b.posDeliverySettingsRows[0]?.settings as { qr?: { kiosk?: boolean; published?: boolean } } | undefined;
        const printer = b.posPrinters.find(p => p.id === t.billPrinterId);
        const fallback = b.posPrinters.find(p => p.isDefault);
        const bill = printer ?? fallback;
        const printId = bill?.bridgeTerminalId ?? t.printBridgeId;
        const printBridge = bill?.connection === 'CLOUD' ? 'Bulut'
          : printId ? visible.find(x => x.branchId === t.branchId && x.id === printId)?.name ?? 'Erişilemiyor' : null;
        return { ...view(t), summary: {
          timezone: b.timezone ?? b.business.timezone,
          cutoff: b.dayCutoffHour ?? (b.salesTarget ? businessDayShift(b.salesTarget) / 60 : 0),
          kiosk: delivery?.qr?.kiosk === true, published: delivery?.qr?.published === true,
          defaultPrinter: fallback?.name ?? null,
          terminalPrinter: printer?.name ?? null, printBridge,
          paymentDrawer: t.paymentDrawerEnabled,
        } };
      });
    });
  }

  private async createRow(tx: Tx, access: Access, dto: CreateTerminalDto) {
    const branch = await loadBranch(tx, dto.branchId, { active: true });
    if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubeye terminal ekleme yetkiniz yok.');
    await requirePosBranch(tx, access.accountId, branch.id);
    const name = dto.name.trim();
    const dup = await tx.posTerminal.findFirst({ where: { branchId: branch.id, revokedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' } }, select: { id: true } });
    if (dup) throw new BadRequestException('Bu şubede aynı adlı bir terminal var.');
    const t = await tx.posTerminal.create({ data: { accountId: access.accountId, branchId: branch.id, name, createdById: access.userId } });
    await audit(tx, access, { action: 'pos.terminal_created', entityType: 'PosTerminal', entityId: t.id, meta: { branchId: branch.id, name } });
    return t;
  }

  create(access: Access, dto: CreateTerminalDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.createRow(tx, access, dto);
      const pairing = await this.issueCode(tx, t.id);
      const row = await tx.posTerminal.findUniqueOrThrow({ where: { id: t.id }, include: INCLUDE });
      return { terminal: view(row), pairingCode: pairing.code, pairingExpiresAt: pairing.expiresAt };
    });
  }

  /** Paneldeki tarayıcıyı doğrudan terminal yapar: anahtar bu yanıtta bir kez döner. */
  pairHere(access: Access, dto: CreateTerminalDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.createRow(tx, access, dto);
      const token = newTerminalToken();
      const now = new Date();
      await tx.posTerminal.update({ where: { id: t.id }, data: { tokenHash: sha256(token), tokenPrefix: token.slice(0, TERMINAL_TOKEN_PREFIX.length + 6), pairedAt: now, lastSeenAt: now } });
      await audit(tx, access, { action: 'pos.terminal_paired', entityType: 'PosTerminal', entityId: t.id, meta: { branchId: t.branchId, here: true } });
      const row = await tx.posTerminal.findUniqueOrThrow({ where: { id: t.id }, include: INCLUDE });
      return { terminal: view(row), deviceToken: token };
    });
  }

  async update(access: Access, id: string, dto: UpdateTerminalDto) {
    const settings = dto.settings === undefined ? undefined : parseLayer(dto.settings, 'terminal');
    const res = await this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (t.revokedAt) throw new BadRequestException('Bu terminal kaldırılmış.');
      const data: Prisma.PosTerminalUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      // POS-3: profil, terminale özel ayar, köprü terminal.
      if (dto.profileId !== undefined) {
        if (dto.profileId) {
          const p = await tx.posTerminalProfile.findUnique({ where: { id: dto.profileId }, select: { businessId: true, archivedAt: true } });
          if (!p || p.archivedAt || p.businessId !== t.branch.businessId) throw new BadRequestException({ statusCode: 400, code: 'POS_PROFILE_INVALID', message: 'Profil bulunamadı ya da bu işletmenin değil.' });
        }
        data.profileId = dto.profileId;
      }
      if (settings !== undefined) data.settings = settings as Prisma.InputJsonValue;
      if (dto.bridgeTerminalId !== undefined) {
        if (dto.bridgeTerminalId) {
          const b = await tx.posTerminal.findUnique({ where: { id: dto.bridgeTerminalId }, select: { branchId: true, revokedAt: true } });
          if (dto.bridgeTerminalId === id || !b || b.revokedAt || b.branchId !== t.branchId) throw new BadRequestException({ statusCode: 400, code: 'POS_BRIDGE_INVALID', message: 'Köprü terminali aynı şubedeki başka bir terminal olmalı.' });
        }
        data.bridgeTerminalId = dto.bridgeTerminalId;
      }
      if (dto.revenueCenterId !== undefined) data.revenueCenterId = await centerFor(tx, t.branchId, dto.revenueCenterId);
      if (dto.drawerId !== undefined) data.drawerId = await moveTerminal(tx, t, dto.drawerId);
      const row = await trackCustomItemsOff(tx, { id }, () => tx.posTerminal.update({ where: { id }, data, include: INCLUDE }));
      await audit(tx, access, { action: 'pos.terminal_updated', entityType: 'PosTerminal', entityId: id, meta: { before: t.name, after: row.name, changes: Object.keys(dto) } });
      return { view: view(row), branchId: t.branchId, settingsChanged: dto.profileId !== undefined || settings !== undefined || dto.bridgeTerminalId !== undefined || dto.drawerId !== undefined };
    });
    if (res.settingsChanged) this.events.publish(res.branchId, { type: 'settings' });
    // Merkez değişince kasada satılan kategoriler de değişebilir.
    if (dto.revenueCenterId !== undefined) {
      this.events.publish(res.branchId, { type: 'menu' });
      // Merkezin kendi hazırlık yeri yazdırma paketindedir.
      this.events.publish(res.branchId, { type: 'settings' });
    }
    return res.view;
  }

  pairingCode(access: Access, id: string, expected: RenewPairingDto = {}) {
    return this.db.run(access, async (tx) => {
      // Serialize device replacement against incoming reports and other code requests.
      await tx.$queryRaw`SELECT id FROM pos_terminals WHERE id=${id}::uuid AND account_id=${access.accountId}::uuid FOR UPDATE`;
      const t = await this.load(tx, access, id);
      if (t.revokedAt) throw new BadRequestException('Bu terminal kaldırılmış.');
      await requirePosBranch(tx, access.accountId, t.branchId);
      const stale = (date:Date|null, value:string|null|undefined) =>
        value !== undefined && (date?.getTime() ?? null) !== (value === null ? null : Date.parse(value));
      if (stale(t.pairedAt, expected.expectedPairedAt) || stale(t.tokenHash ? null : t.pairingExpiresAt, expected.expectedExpiresAt))
        throw new ConflictException('Terminal eşlemesi değişti. Listeyi yenileyip cihazı tekrar kontrol edin.');
      if (t.tokenHash && (t.queuePending || t.queuePayments) && (!t.pairedAt || !t.queueReportedAt || t.queueReportedAt >= t.pairedAt)) {
        throw new ConflictException('Kasada gönderilmeyen işlemler var. Eski cihazı internete bağlayıp kuyruğu eşitleyin. Cihaz kayıpsa erişimi kaldırın ve destek ekibiyle kayıtları kontrol edin.');
      }
      const pairing = await this.issueCode(tx, id);
      await audit(tx, access, { action: 'pos.terminal_pairing_code', entityType: 'PosTerminal', entityId: id, meta: { wasPaired: t.tokenHash !== null } });
      const row = await tx.posTerminal.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      return { terminal: view(row), pairingCode: pairing.code, pairingExpiresAt: pairing.expiresAt };
    });
  }

  revoke(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      // Capture the last queue report in the same serialization order as revocation.
      await tx.$queryRaw`SELECT id FROM pos_terminals WHERE id=${id}::uuid AND account_id=${access.accountId}::uuid FOR UPDATE`;
      const t = await this.load(tx, access, id);
      if (t.revokedAt) return view(t);
      const row = await tx.posTerminal.update({
        where: { id },
        data: { revokedAt: new Date(), tokenHash: null, pairingCodeHash: null, pairingExpiresAt: null },
        include: INCLUDE,
      });
      // Yerel merkez: şube sırları hemen yenilenir; iptalden sonraki dönem iptal anından sonra başlar (§23.6).
      await refreshBranchHub(tx, access.accountId, t.branchId, access.userId);
      const queue = terminalQueue(row, row.revokedAt!);
      await audit(tx, access, { action: 'pos.terminal_revoked', entityType: 'PosTerminal', entityId: id,
        meta: { branchId: t.branchId, name: t.name, ...(queue?.pending ? {
          queueReportedAt: queue.reportedAt.toISOString(), queuePending: queue.pending, queuePayments: queue.payments,
        } : {}) } });
      return view(row);
    });
  }

  private readonly devices = new DevicePairing();

  deviceCode() {
    return this.devices.start();
  }

  attachDevice(access: Access, dto: AttachDeviceDto) {
    return this.db.run(access, async tx => {
      const terminal = await this.createRow(tx, access, dto);
      const { digest, expiresAt } = this.devices.take(dto.code);
      await tx.posTerminal.update({
        where: { id: terminal.id, accountId: access.accountId, branchId: dto.branchId },
        data: { pairingCodeHash: digest, pairingExpiresAt: expiresAt },
      });
      return { id: terminal.id, expiresAt };
    });
  }

  async deviceTarget(proof: string) {
    const digest = deviceDigest(proof);
    const hit = await this.resolvePairing(digest, true);
    return this.db.run({ accountId: hit.account_id }, async tx => {
      const row = await tx.posTerminal.findFirst({
        where: { id: hit.terminal_id, accountId: hit.account_id, pairingCodeHash: digest, pairingExpiresAt: { gt: new Date() }, revokedAt: null, branch: { archivedAt: null, business: { archivedAt: null } } },
        select: { branchId: true, name: true, branch: { select: { name: true, business: { select: { name: true } } } } },
      });
      if (!row) throw invalidPairing();
      await requirePairingBranch(tx, hit.account_id, row.branchId);
      return { name: row.name, branchName: row.branch.name, businessName: row.branch.business.name };
    });
  }

  devicePair(proof: string) {
    return this.exchange(deviceDigest(proof));
  }

  /** Hesap seçilmeden önce cihazın başlattığı beş dakikalık istek. */
  startActivation(code: string) {
    const deviceToken = newTerminalToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 300_000);
    return this.db.run({}, async tx => {
      await tx.posActivation.deleteMany({ where: { expiresAt: { lte: now } } });
      const inserted = await tx.posActivation.createMany({
        data: [{ codeHash: sha256(code), tokenHash: sha256(deviceToken), expiresAt }], skipDuplicates: true,
      });
      if (!inserted.count) throw new BadRequestException('Başka bir kod üretin.');
      return { deviceToken, expiresAt };
    });
  }

  activationStatus(token: string) {
    return this.db.run({}, async tx => {
      const request = await tx.posActivation.findUnique({
        where: { tokenHash: sha256(token) }, select: { used: true, expiresAt: true },
      });
      return { status: !request || request.expiresAt <= new Date() ? 'expired' : request.used ? 'paired' : 'pending' };
    });
  }

  activate(access: Access, dto: CreateTerminalDto, code: string) {
    return this.db.run(access, async tx => {
      // createRow şube ve yetkiyi denetler. Kod kullanılamazsa oluşturma da geri alınır.
      const t = await this.createRow(tx, access, dto);
      const codeHash = sha256(code);
      const now = new Date();
      const claim = await tx.posActivation.updateMany({
        where: { codeHash, used: false, expiresAt: { gt: now } }, data: { used: true },
      });
      if (!claim.count) throw new BadRequestException('Aktivasyon kodu geçersiz, kullanılmış veya süresi dolmuş.');
      const { tokenHash } = await tx.posActivation.findUniqueOrThrow({ where: { codeHash }, select: { tokenHash: true } });
      await tx.posTerminal.update({ where: { id: t.id, accountId: access.accountId }, data: { tokenHash, pairedAt: now } });
      await audit(tx, access, { action: 'pos.terminal_paired', entityType: 'PosTerminal', entityId: t.id, meta: { branchId: t.branchId, deviceInitiated: true } });
      return { id: t.id };
    });
  }

  /** Cihaz: eşleme kodunu anahtarla değiştirir. */
  async pair(rawCode: string) {
    const code = normalizePairingCode(rawCode);
    if (code.length !== CODE_LENGTH) throw new BadRequestException({ statusCode: 400, code: 'POS_PAIRING_INVALID', message: 'Eşleme kodu 8 karakter olmalı.' });
    return this.exchange(sha256(code));
  }

  private async resolvePairing(digest: string, checkingDevice = false) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ terminal_id: string; account_id: string; expires_at: Date | null }[]>(
        Prisma.sql`SELECT terminal_id, account_id, expires_at FROM pos_terminal_pairing_resolve(${digest})`,
      ),
    );
    const hit = rows[0];
    if (!hit || !hit.expires_at || new Date(hit.expires_at).getTime() <= Date.now()) {
      if (checkingDevice) throw new BadRequestException('Panelde cihaz kodunu onaylayın. Süre dolduysa bu cihazdan yeni kod alın.');
      throw new BadRequestException({ statusCode: 400, code: 'POS_PAIRING_INVALID', message: 'Kod geçersiz ya da süresi dolmuş. Panelden yeni kod alın.' });
    }
    return hit;
  }

  private async exchange(digest: string) {
    const hit = await this.resolvePairing(digest);
    const token = newTerminalToken();
    return this.db.run({ accountId: hit.account_id }, async (tx) => {
      const now = new Date();
      const where = { id: hit.terminal_id, accountId: hit.account_id };
      const target = await tx.posTerminal.findFirst({
        where: { ...where, pairingCodeHash: digest, revokedAt: null, branch: { archivedAt: null, business: { archivedAt: null } } },
        select: { branchId: true },
      });
      if (!target) throw invalidPairing();
      await requirePairingBranch(tx, hit.account_id, target.branchId);
      const claimed = await tx.posTerminal.updateMany({
        where: { ...where, branchId: target.branchId, pairingCodeHash: digest, pairingExpiresAt: { gt: new Date() }, revokedAt: null },
        data: { tokenHash: sha256(token), tokenPrefix: token.slice(0, TERMINAL_TOKEN_PREFIX.length + 6), pairedAt: now, lastSeenAt: now, pairingCodeHash: null, pairingExpiresAt: null },
      });
      if (!claimed.count) throw invalidPairing();
      const t = await tx.posTerminal.findUniqueOrThrow({ where, include: INCLUDE });
      await audit(tx, { accountId: hit.account_id }, { action: 'pos.terminal_paired', entityType: 'PosTerminal', entityId: t.id, meta: { branchId: t.branchId } });
      return { deviceToken: token, terminal: { id: t.id, name: t.name, branchName: t.branch.name, businessName: t.branch.business.name } };
    });
  }
}
