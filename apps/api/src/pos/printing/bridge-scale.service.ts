/**
 * Köprüye bağlı terazi panelden kurulur (docs/sozlesme/terazi-baglantisi.md):
 * köprü takılı seri bağlantı noktalarını bildirir, yönetici birini seçer,
 * seçim köprüye hemen gider ve ağırlık panelden okunarak denenir. Köprü o an
 * bağlı değilse seçim saklanır, bağlanınca `hello` yanıtıyla uygulanır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { loadBranch } from '../../workforce/workplace';
import { PrismaService, type Tx } from '../../db/prisma.service';
import type { DeviceCommandType } from './bridge.service';
import { PosBridgeService } from './bridge.service';
import { parseCapabilities, PosBridgeRegistry } from './bridge-registry';
import type { BridgeScaleDto } from './printers.dto';

@Injectable()
export class PosBridgeScaleService {
  constructor(
    private readonly db: PrismaService,
    private readonly bridge: PosBridgeService,
    private readonly registry: PosBridgeRegistry,
  ) {}

  private async load(tx: Tx, access: Access, terminalId: string) {
    const row = await tx.posBridge.findUnique({ where: { terminalId } });
    if (!row || !(await tx.posTerminal.count({ where: { id: terminalId, revokedAt: null } }))) throw new NotFoundException('Köprü bulunamadı.');
    if (!access.coversBranch('POS_MANAGE', await loadBranch(tx, row.branchId))) throw new ForbiddenException('Bu şubenin yazıcılarını yönetme yetkiniz yok.');
    return row;
  }

  async save(access: Access, terminalId: string, dto: BridgeScaleDto) {
    const scale = dto.port ? { port: dto.port, baud: dto.baud ?? 9600, dataBits: dto.dataBits ?? 8, parity: dto.parity ?? 'NONE', stopBits: dto.stopBits ?? 1 } : null;
    const branchId = await this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, terminalId);
      const caps = this.registry.get(terminalId)?.capabilities ?? parseCapabilities(row.capabilities);
      if (scale && !caps.scaleSetup) throw new BadRequestException('Bu köprünün sürümü tartı seçimini desteklemiyor. Kasa ajanını güncelleyin.');
      if (scale && !caps.scalePorts?.includes(scale.port)) throw new BadRequestException('Seçilen bağlantı noktası köprü bilgisayarında bulunamadı. Listeyi yenileyin.');
      await tx.posBridge.update({ where: { terminalId }, data: { scaleConfig: scale ?? Prisma.DbNull } });
      await audit(tx, access, { action: 'pos.settings_updated', entityType: 'PosTerminal', entityId: terminalId, meta: { section: 'scale', ...(scale ?? { port: null }) } });
      return row.branchId;
    });
    const sent = await this.command(access, branchId, terminalId, 'SCALE_SETUP', { scale });
    return { scale, applied: sent.ok, errorCode: sent.errorCode };
  }

  /** Terazi neyi okuyorsa o döner; satışa bir şey yazılmaz. */
  async read(access: Access, terminalId: string) {
    const branchId = await this.db.run(access, async (tx) => (await this.load(tx, access, terminalId)).branchId);
    const c = await this.command(access, branchId, terminalId, 'SCALE_READ');
    const data = (c.result && typeof c.result === 'object' ? c.result : {}) as Record<string, unknown>;
    const weightKg = Number(data.weightKg);
    const ok = c.ok && data.weightKg !== null && Number.isFinite(weightKg);
    return { ok, weightKg: ok ? Math.round(weightKg * 1000) / 1000 : null, stable: ok && data.stable === true, errorCode: ok ? null : (c.errorCode ?? 'DRIVER_ERROR') };
  }

  /** Köprü takılı bağlantı noktalarını yeniden tarar; sonuç köprü listesinde görünür. */
  async scan(access: Access, terminalId: string) {
    const branchId = await this.db.run(access, async (tx) => (await this.load(tx, access, terminalId)).branchId);
    const c = await this.command(access, branchId, terminalId, 'SCALE_PORTS');
    return { ok: c.ok, errorCode: c.errorCode };
  }

  private command(access: Access, branchId: string, terminalId: string, type: DeviceCommandType, payload?: Record<string, unknown>) {
    return this.bridge.sendCommand({ accountId: access.accountId, branchId, type, payload, targetTerminalId: terminalId, requestedByMembershipId: access.membershipId });
  }
}
