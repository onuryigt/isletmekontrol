import { HttpException, Injectable } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import { Actor, FiscalService } from '../edocument/fiscal.service';
import { receiptAmount, type report } from './report';
import { sum } from './rules';
import { tmsg } from '../../i18n/msg';

type Status = 'OK' | 'PENDING' | 'ERROR';
type Target = { deviceId: string; name: string; expected: number };
type DeviceZ = Target & {
  status: Status;
  documentId?: string;
  number?: string;
  amount?: number;
  difference?: number;
  message?: string;
};
export interface FiscalZ {
  from: string;
  to: string;
  expected: number;
  /** NOT_CONFIGURED: şubede tanımlı yazar kasa yoktu; Z beklenmez, hata ya da eksik değildir. */
  status: Status | 'NOT_CONFIGURED';
  devices: DeviceZ[];
  amount?: number;
  difference?: number;
  message?: string;
}

const NO_DEVICE = tmsg('Şubede tanımlı yazar kasa (ÖKC) yok; Z raporu beklenmiyor.');

export const zNumber = (z: FiscalZ) => z.status === 'OK' ? z.devices.map(d => d.number).join(', ') : null;
/** Kasa fişindeki ÖKC satırı. */
export const zLabel = (z: FiscalZ) => zNumber(z) ?? (z.status === 'NOT_CONFIGURED' ? 'Cihaz yok' : 'Z bekliyor');

@Injectable()
export class FiscalEnd {
  constructor(private readonly fiscal: FiscalService) {}

  /** Yazar kasası olmayan şube: bağlantı kapalı ya da cihaz yok ve dönemde mali belge kesilmemiş. */
  private async unconfigured(tx: Tx, { accountId, branchId }: Pick<Actor, 'accountId' | 'branchId'>, from: Date, to: Date) {
    const scope = { accountId, branchId };
    const cfg = await tx.posFiscalConfig.findUnique({ where: scope });
    if (cfg && cfg.integration !== 'NONE' && await tx.posFiscalDevice.count({ where: scope })) return false;
    return !await tx.posFiscalDocument.count({ where: { ...scope, status: 'OK', kind: { in: ['RECEIPT', 'REFUND'] }, createdAt: { gte: from, lt: to } } });
  }

  /** `earlier`: yeniden açılan günde önceki bölümler. Z yalnız onlardan sonra kalan satışı bekler. */
  async close(tx: Tx, ctx: Actor, { stats, rows }: Awaited<ReturnType<typeof report>>, earlier?: { from: Date | null; total: number; plans: FiscalZ[] }): Promise<FiscalZ> {
    const { accountId, branchId } = ctx;
    const { to } = stats;
    const from = earlier?.from ?? stats.from;
    const expected = stats.receiptTotal - (earlier?.total ?? 0);
    const scope = { accountId, branchId };
    const cfg = await tx.posFiscalConfig.findUnique({ where: scope });
    const targets = new Map<string, Target>();
    if (cfg && cfg.integration !== 'NONE') {
      const route = await this.fiscal.route(tx, ctx, cfg);
      // Birden çok terminal aynı cihazı kullanabilir. İade, asıl adisyonun cihazına aittir.
      const ticketId = (id: string) => id.split(':')[0];
      const ids = [...new Set(rows.map(s => ticketId(s.externalId)))];
      const tickets = await tx.posFiscalTicket.findMany({ where: { ...scope, ticketId: { in: ids } },
        select: { ticketId: true, deviceId: true } });
      const byTicket = new Map(tickets.map(t => [t.ticketId, t.deviceId]));
      const used = await tx.posFiscalDocument.groupBy({ by: ['deviceId'], where: { ...scope, status: 'OK',
        kind: { in: ['RECEIPT', 'REFUND'] }, createdAt: { gte: from, lt: to } } });
      const devices = await tx.posFiscalDevice.findMany({ where: scope, select: { id: true, name: true }, orderBy: { id: 'asc' } });
      const names = new Map(devices.map(d => [d.id, d.name]));
      const fallback = route.device?.id ?? (used.length === 1 ? used[0].deviceId : null);
      const include = (id?: string | null) => {
        if (!id || !names.has(id)) return;
        if (!targets.has(id)) targets.set(id, { deviceId: id, name: names.get(id)!, expected: 0 });
        return targets.get(id);
      };
      const usedIds = new Set(used.map(d => d.deviceId));
      for (const d of devices) if (usedIds.has(d.id)) include(d.id);
      for (const row of rows) {
        const target = include(byTicket.get(ticketId(row.externalId)) ?? fallback);
        if (target) target.expected += receiptAmount(row);
      }
      if (earlier?.plans.length) {
        for (const d of earlier.plans.flatMap(p => p.devices)) if (targets.has(d.deviceId)) targets.get(d.deviceId)!.expected -= d.expected;
        // Bu bölümde satışı olmayan cihazdan ikinci Z istenmez.
        for (const [id, t] of targets) if (!t.expected && !usedIds.has(id)) targets.delete(id);
        // Önceki bölümün payı hiçbir cihaza yazılamadıysa tek cihaz bu bölümün tamamını alır.
        if (targets.size === 1) for (const t of targets.values()) t.expected = expected;
      }
      if (!targets.size) include(fallback);
    }
    const devices: DeviceZ[] = [...targets.values()].map(t => ({ ...t, status: 'PENDING' }));
    const plan: FiscalZ = { from: from.toISOString(), to: to.toISOString(), expected, status: 'PENDING', devices };
    if (await this.unconfigured(tx, ctx, from, to)) return { ...plan, status: 'NOT_CONFIGURED', message: NO_DEVICE };
    if (!devices.length || sum(devices, d => d.expected) !== expected) {
      return { ...plan, message: 'ÖKC eşlemesini kontrol edin.' };
    }
    return this.run(tx, ctx, plan);
  }

  async retry(tx: Tx, ctx: Actor, plan: FiscalZ, terminalId: string): Promise<FiscalZ> {
    const { accountId, branchId } = ctx;
    // Eskiden "Z bekliyor" kalan cihazsız gün de burada yansız duruma geçer.
    if (!plan.devices.length && await this.unconfigured(tx, ctx, new Date(plan.from), new Date(plan.to)))
      return { ...plan, status: 'NOT_CONFIGURED', message: NO_DEVICE };
    if (plan.status === 'NOT_CONFIGURED') plan = { ...plan, status: 'PENDING', message: undefined };
    const cfg = await tx.posFiscalConfig.findUnique({ where: { accountId, branchId } });
    if (!cfg || cfg.integration === 'NONE') return { ...plan, message: 'ÖKC bağlantısını etkinleştirin.' };
    // Kapanışta cihaz atanmamışsa sonradan eşlenen terminal yalnız eksik payı alır.
    const remaining = plan.expected - sum(plan.devices, d => d.expected);
    if (!plan.devices.length || remaining) {
      const { device } = await this.fiscal.route(tx, { ...ctx, terminalId }, cfg);
      if (!device) return { ...plan, message: 'ÖKC eşlemesini kontrol edin.' };
      const assigned = plan.devices.find(d => d.deviceId === device.id);
      const devices = plan.devices.filter(d => d.deviceId !== device.id);
      devices.push({ deviceId: device.id, name: device.name, expected: (assigned?.expected ?? 0) + remaining, status: 'PENDING' });
      plan = { ...plan, devices };
    }
    return this.run(tx, ctx, plan);
  }

  private async run(tx: Tx, ctx: Actor, plan: FiscalZ): Promise<FiscalZ> {
    const { from, to, expected } = plan;
    if (!ctx.access.coversBranch('POS_MANAGE', { id: ctx.branchId, businessId: ctx.businessId })) {
      return { ...plan, message: 'Z raporunu şube yöneticisi tamamlamalı.' };
    }
    const devices: DeviceZ[] = [];
    for (const row of plan.devices) {
      if (row.status === 'OK') {
        devices.push(row);
        continue;
      }
      const { deviceId, name, expected: share } = row;
      const target = { deviceId, name, expected: share };
      try {
        const doc = await this.fiscal.zReport(tx, ctx, deviceId, new Date(from), new Date(to), share);
        if (doc.status === 'OK' && doc.number) {
          devices.push({ ...target, status: 'OK', documentId: doc.id, number: doc.number, amount: doc.amount,
            difference: doc.amount - share });
        } else {
          devices.push({ ...target, documentId: doc.id, status: doc.status === 'PENDING' ? 'PENDING' : 'ERROR',
            message: doc.error ?? 'ÖKC belge numarası vermedi.' });
        }
      } catch (e) {
        // Ödeme, yetki ve veritabanı hataları kapanışı durdurmaya devam eder.
        if (!(e instanceof HttpException)) throw e;
        const { code, message } = e.getResponse() as { code?: string; message?: string };
        if (code !== 'FISCAL_UNAVAILABLE' && code !== 'FISCAL_BUSY') throw e;
        devices.push({ ...target, status: code === 'FISCAL_BUSY' ? 'PENDING' : 'ERROR', message });
      }
    }
    const status = devices.some(d => d.status === 'ERROR') ? 'ERROR' :
      devices.some(d => d.status === 'PENDING') ? 'PENDING' : 'OK';
    const amount = sum(devices, d => d.amount ?? 0);
    return { from, to, expected, status, devices, ...(status === 'OK' && { amount, difference: amount - expected }) };
  }
}
