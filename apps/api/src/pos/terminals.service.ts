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
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomInt } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { loadBranch } from '../workforce/workplace';
import { CreateTerminalDto, UpdateTerminalDto } from './pos.dto';
import { sha256, TERMINAL_TOKEN_PREFIX } from './pos-auth.service';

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

const INCLUDE = { branch: { select: { name: true, businessId: true, business: { select: { name: true } } } } } as const;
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
    lastSeenAt: t.lastSeenAt,
    lastStaffName: t.lastStaffName,
    createdAt: t.createdAt,
  };
}

@Injectable()
export class PosTerminalsService {
  constructor(private readonly db: PrismaService) {}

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
      const rows = await tx.posTerminal.findMany({ where: { revokedAt: null, ...(branchId ? { branchId } : {}) }, include: INCLUDE, orderBy: [{ createdAt: 'asc' }] });
      return rows.filter((t) => access.coversBranch(PERM, { id: t.branchId, businessId: t.branch.businessId })).map(view);
    });
  }

  private async createRow(tx: Tx, access: Access, dto: CreateTerminalDto) {
    const branch = await loadBranch(tx, dto.branchId, { active: true });
    if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubeye terminal ekleme yetkiniz yok.');
    const name = dto.name.trim();
    const dup = await tx.posTerminal.findFirst({ where: { branchId: branch.id, revokedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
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

  update(access: Access, id: string, dto: UpdateTerminalDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (t.revokedAt) throw new BadRequestException('Bu terminal kaldırılmış.');
      const row = await tx.posTerminal.update({ where: { id }, data: { name: dto.name.trim() }, include: INCLUDE });
      await audit(tx, access, { action: 'pos.terminal_updated', entityType: 'PosTerminal', entityId: id, meta: { before: t.name, after: row.name } });
      return view(row);
    });
  }

  pairingCode(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (t.revokedAt) throw new BadRequestException('Bu terminal kaldırılmış.');
      const pairing = await this.issueCode(tx, id);
      await audit(tx, access, { action: 'pos.terminal_pairing_code', entityType: 'PosTerminal', entityId: id, meta: { wasPaired: t.tokenHash !== null } });
      const row = await tx.posTerminal.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      return { terminal: view(row), pairingCode: pairing.code, pairingExpiresAt: pairing.expiresAt };
    });
  }

  revoke(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (t.revokedAt) return view(t);
      const row = await tx.posTerminal.update({
        where: { id },
        data: { revokedAt: new Date(), tokenHash: null, pairingCodeHash: null, pairingExpiresAt: null },
        include: INCLUDE,
      });
      await audit(tx, access, { action: 'pos.terminal_revoked', entityType: 'PosTerminal', entityId: id, meta: { branchId: t.branchId, name: t.name } });
      return view(row);
    });
  }

  /** Cihaz: eşleme kodunu anahtarla değiştirir. */
  async pair(rawCode: string) {
    const code = normalizePairingCode(rawCode);
    if (code.length !== CODE_LENGTH) throw new BadRequestException({ statusCode: 400, code: 'POS_PAIRING_INVALID', message: 'Eşleme kodu 8 karakter olmalı.' });
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ terminal_id: string; account_id: string; expires_at: Date | null }[]>(
        Prisma.sql`SELECT terminal_id, account_id, expires_at FROM pos_terminal_pairing_resolve(${sha256(code)})`,
      ),
    );
    const hit = rows[0];
    if (!hit || !hit.expires_at || new Date(hit.expires_at).getTime() <= Date.now()) {
      throw new BadRequestException({ statusCode: 400, code: 'POS_PAIRING_INVALID', message: 'Kod geçersiz ya da süresi dolmuş. Panelden yeni kod alın.' });
    }
    const token = newTerminalToken();
    return this.db.run({ accountId: hit.account_id }, async (tx) => {
      const now = new Date();
      const t = await tx.posTerminal.update({
        where: { id: hit.terminal_id },
        data: { tokenHash: sha256(token), tokenPrefix: token.slice(0, TERMINAL_TOKEN_PREFIX.length + 6), pairedAt: now, lastSeenAt: now, pairingCodeHash: null, pairingExpiresAt: null },
        include: INCLUDE,
      });
      await audit(tx, { accountId: hit.account_id }, { action: 'pos.terminal_paired', entityType: 'PosTerminal', entityId: t.id, meta: { branchId: t.branchId } });
      return { deviceToken: token, terminal: { id: t.id, name: t.name, branchName: t.branch.name, businessName: t.branch.business.name } };
    });
  }
}
