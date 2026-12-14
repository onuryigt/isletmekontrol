/**
 * POS-6: terminalden cihaz komutları: tartı okuma (SCALE_READ) ve zil / sesli
 * uyarı / müşteri ekranı (BELL, BEEP, DISPLAY). Hepsi köprü komutudur
 * (bridge.service.ts `sendCommand`): yanıt zorunlu, 5 sn'de TIMEOUT.
 */
import { Injectable } from '@nestjs/common';

import type { StaffCtx } from '../pos-auth.service';
import { PosBridgeRegistry } from './bridge-registry';
import { PosBridgeService } from './bridge.service';
import type { DeviceCommandDto } from './drawer.dto';

@Injectable()
export class PosDeviceService {
  constructor(
    private readonly bridge: PosBridgeService,
    private readonly registry: PosBridgeRegistry,
  ) {}

  /**
   * Tartıdan ağırlık. Dengede olmayan okuma işaretlenir (`stable: false`,
   * `canAdd: false`): web "Ekle"yi kapatır, ağırlık oturunca yeniden okunur.
   */
  async readScale(ctx: StaffCtx) {
    if (process.env.NODE_ENV !== 'production' && process.env.SCALE_DRIVER === 'fake') {
      const weightKg = Number(process.env.SCALE_FAKE_KG ?? '0.35');
      const stable = process.env.SCALE_FAKE_STABLE !== 'false' && Number.isFinite(weightKg) && weightKg > 0;
      return { weightKg: stable ? weightKg : null, stable, canAdd: stable, warning: stable ? null : 'Tartı dengede değil.' };
    }
    const c = await this.bridge.sendCommand({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      type: 'SCALE_READ',
      requestedByMembershipId: ctx.membershipId,
      requestedByName: ctx.staffName,
      requestedTerminalId: ctx.terminalId,
    });
    const data = (c.result && typeof c.result === 'object' ? c.result : {}) as Record<string, unknown>;
    const weightKg = Number(data.weightKg);
    const valid = c.ok && Number.isFinite(weightKg) && weightKg >= 0;
    const stable = valid && data.stable === true;
    let warning: string | null = null;
    if (!c.ok)
      warning =
        c.errorCode === 'NO_BRIDGE'
          ? 'Tartı bağlı değil (köprü yok).'
          : c.errorCode === 'UNSUPPORTED'
            ? 'Köprüde tartı yok.'
            : c.errorCode === 'TIMEOUT'
              ? 'Tartı yanıt vermedi.'
              : (c.error ?? 'Tartı okunamadı.');
    else if (!valid) warning = 'Tartı geçersiz değer gönderdi.';
    else if (!stable) warning = 'Tartı dengede değil; ağırlık oturunca yeniden okuyun.';
    else if (weightKg <= 0) warning = 'Tartı boş.';
    return {
      commandId: c.id,
      ok: c.ok,
      status: c.status,
      errorCode: c.errorCode,
      weightKg: valid ? Math.round(weightKg * 1000) / 1000 : null,
      stable,
      canAdd: valid && stable && weightKg > 0,
      warning,
    };
  }

  command(ctx: StaffCtx, dto: DeviceCommandDto) {
    return this.bridge.sendCommand({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      type: dto.type,
      payload: dto.payload ?? null,
      requestedByMembershipId: ctx.membershipId,
      requestedByName: ctx.staffName,
      requestedTerminalId: ctx.terminalId,
      clientRequestId: dto.clientRequestId ?? null,
    });
  }

  /** Köprünün SCALE olayıyla bildirdiği son okuma (anlık okuma yapılamazsa yedek). */
  lastScale(ctx: StaffCtx) {
    const mine = [...this.registry.forBranch(ctx.branchId)].map((c) => this.registry.lastScale.get(c.terminalId)).filter(Boolean);
    return mine.sort((a, b) => (a!.at < b!.at ? 1 : -1))[0] ?? null;
  }
}
