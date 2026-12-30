/**
 * POS-6: yazıcı ve mutfak ekranı (KDS) yönetimi, yazdırma işleri listesi
 * ve köprüler (panel, POS_MANAGE şube kapsamında). Kardo E·P-02'nin
 * üstüne: son başarılı basım ve son hata, bekleyen/hatalı iş sayısı, sağlık,
 * köprü bağlantısı, deneme çıktısı, arşivlenen yazıcıya bağlı yönlendirmeleri
 * "yenisine taşı", yedek yazıcı.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPrinter } from '@prisma/client';

import { isDeepStrictEqual } from 'node:util';
import { reopenDeviceChecks } from '../onboarding/device-check';
import { Access } from '../../access/access';
import { audit, AUDIT_ACTIONS, type AuditAction } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { loadBranch } from '../../workforce/workplace';
import { PosEventsService } from '../events.service';
import { PosBridgeRegistry } from './bridge-registry';
import { BRIDGE_CONNECTIONS, jobView, PosPrintQueueService, printerHealth } from './print-queue.service';
import { testDocument } from './print-queue-docs';
import { hideWifiPasswords, parseWifi } from './receipts.service';
import { TerminalPrintDto, CreatePrinterDto, PRINTER_COLUMNS, PrinterOrderDto, PrinterQueryDto, PrintJobQueryDto, UpdatePrinterDto } from './printers.dto';
import { tmsg } from '../../i18n/msg';
import { escapeLike } from '../../db/tr-search';

const PERM = 'POS_MANAGE';

function reopenPrinter(tx: Tx, p: PosPrinter, previous?: PosPrinter) {
  const devices = previous ? [p, previous] : [p];
  return reopenDeviceChecks(tx, p.accountId, p.branchId, [
    ...(devices.some(d => d.kind === 'PRINTER') ? ['printer' as const] : []),
    ...(devices.some(d => d.kind === 'KDS' || d.stationId) ? ['kitchen' as const] : []),
  ]);
}

/**
 * İşlem kaydı: `pos.printer_*` eylemleri audit.ts'deki listeye eklenince
 * yazılır (liste paylaşılan dosyada; eklenene dek kayıt atlanır).
 */
async function auditPrinter(
  tx: Tx,
  access: Access,
  e: {
    action: string;
    entityType: string;
    entityId: string;
    meta?: Record<string, unknown>;
  },
) {
  if (!(e.action in AUDIT_ACTIONS)) return;
  await audit(tx, access, { ...e, action: e.action as AuditAction });
}
const bad = (message: string, code = 'POS_PRINTER_INVALID') => new BadRequestException({ statusCode: 400, code, message });

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOSTNAME = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

export function validHost(h: string): boolean {
  if (/^\d+(\.\d+)*$/.test(h)) return IPV4.test(h);
  return HOSTNAME.test(h);
}

type Fields = {
  name: string;
  kind: string;
  deviceType: string;
  connection: string;
  host: string | null;
  port: number | null;
  usbName: string | null;
  bridgeTerminalId: string | null;
  columns: number;
  stationId: string | null;
  backupPrinterId: string | null;
  isDefault: boolean;
  copies: number;
  settings: Record<string, unknown> | null;
};

/** Alanları birleştirip doğrular ve tutarlı hâle getirir (KDS → bağlantı NONE …). */
export function normalizePrinter(prev: Partial<Fields> | null, dto: Partial<Fields>): Fields {
  const pick = <K extends keyof Fields>(k: K, d: Fields[K]): Fields[K] => (dto[k] !== undefined ? (dto[k] as Fields[K]) : prev && prev[k] !== undefined ? (prev[k] as Fields[K]) : d);
  const f: Fields = {
    name: (pick('name', '') ?? '').trim(),
    kind: pick('kind', 'PRINTER'),
    deviceType: pick('deviceType', 'THERMAL'),
    connection: pick('connection', 'NETWORK'),
    host: pick('host', null),
    port: pick('port', null),
    usbName: pick('usbName', null),
    bridgeTerminalId: pick('bridgeTerminalId', null),
    columns: pick('columns', 48),
    stationId: pick('stationId', null),
    backupPrinterId: pick('backupPrinterId', null),
    isDefault: pick('isDefault', false),
    copies: pick('copies', 1),
    settings: pick('settings', null),
  };
  if (!f.name) throw bad(tmsg('Yazıcı adı boş olamaz.'), 'POS_PRINTER_NAME_REQUIRED');
  if (!(PRINTER_COLUMNS as readonly number[]).includes(f.columns)) throw bad(tmsg('Satır genişliği 32, 42 ya da 48 karakter olmalı.'));
  if (f.kind === 'KDS') {
    if (dto.isDefault === true) throw bad(tmsg('Mutfak ekranı (KDS) varsayılan yazıcı olamaz.'), 'POS_PRINTER_DEFAULT_INVALID');
    // Mutfak ekranı basılmaz: bağlantı yok, varsayılan olamaz, yedeği yok.
    return {
      ...f,
      connection: 'NONE',
      deviceType: 'THERMAL',
      host: null,
      port: null,
      usbName: null,
      bridgeTerminalId: null,
      backupPrinterId: null,
      isDefault: false,
      copies: 1,
    };
  }
  if (f.connection === 'NONE') throw bad(tmsg('Yazıcının bağlantı türünü seçin (ağ, USB ya da bulut).'));
  if (f.connection === 'NETWORK') {
    const host = (f.host ?? '').trim();
    if (!host) throw bad(tmsg('Ağ yazıcısı için IP adresi ya da ad girin.'), 'POS_PRINTER_HOST_REQUIRED');
    if (!validHost(host)) throw bad(tmsg('IP adresi ya da ad geçersiz.'), 'POS_PRINTER_HOST_INVALID');
    f.host = host;
    f.port = f.port ?? 9100;
    f.usbName = null;
  } else if (f.connection === 'USB') {
    const usb = (f.usbName ?? '').trim();
    if (!usb) throw bad(tmsg('USB yazıcının adını girin (köprüdeki yazıcı adı).'), 'POS_PRINTER_USB_REQUIRED');
    f.usbName = usb;
    f.host = null;
    f.port = null;
  } else {
    f.host = null;
    f.port = null;
    f.usbName = null;
    f.bridgeTerminalId = null;
  }
  if (f.isDefault && f.deviceType === 'LABEL') throw bad(tmsg('Etiket yazıcısı varsayılan (adisyon) yazıcısı olamaz.'), 'POS_PRINTER_DEFAULT_INVALID');
  return f;
}

@Injectable()
export class PosPrintersService {
  constructor(
    private readonly db: PrismaService,
    private readonly queue: PosPrintQueueService,
    private readonly registry: PosBridgeRegistry,
    private readonly events: PosEventsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId);
    if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin yazıcılarını yönetme yetkiniz yok.');
    return b;
  }

  terminals(access: Access, branchId: string) {
    return this.db.run(access, async tx => {
      await this.branch(tx, access, branchId);
      const rows = await tx.posTerminal.findMany({
        where: { accountId: access.accountId, branchId, revokedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true, name: true, bridgeTerminalId: true, printBridgeId: true, billPrinterId: true, paymentDrawerEnabled: true, labelPrinterId: true, kitchenScreenId: true,
          profile: { select: { role: true, archivedAt: true } },
        },
      });
      return rows.map(({ profile, ...t }) => ({ ...t, kitchen: profile?.role === 'KDS' && !profile.archivedAt }));
    });
  }

  async saveTerminal(access: Access, id: string, dto: TerminalPrintDto) {
    const { branchId, billPrinterId, printBridgeId, paymentDrawerEnabled, labelPrinterId, kitchenScreenId } = dto;
    await this.db.run(access, async tx => {
      await this.branch(tx, access, branchId);
      const scope = { accountId: access.accountId, branchId };
      if (billPrinterId && !await tx.posPrinter.count({
        where: { ...scope, id: billPrinterId, kind: 'PRINTER', deviceType: { not: 'LABEL' }, archivedAt: null },
      })) throw bad(tmsg('Bu şubedeki etkin bir fiş yazıcısını seçin.'));
      if (labelPrinterId && !await tx.posPrinter.count({ where: { ...scope, id: labelPrinterId, kind: 'PRINTER', deviceType: 'LABEL', archivedAt: null } })) {
        throw bad(tmsg('Etkin bir etiket yazıcısı seçin.'));
      }
      if (kitchenScreenId && !await tx.posPrinter.count({ where: { ...scope, id: kitchenScreenId, kind: 'KDS', archivedAt: null } })) {
        throw bad(tmsg('Bu şubedeki etkin bir mutfak ekranını seçin.'));
      }
      if (printBridgeId && (printBridgeId === id || !await tx.posTerminal.count({ where: { ...scope, id: printBridgeId, revokedAt: null } }))) {
        throw bad(tmsg('Yazdırma köprüsü bu şubede olmalı.'), 'POS_BRIDGE_INVALID');
      }
      const data = { billPrinterId, printBridgeId, paymentDrawerEnabled, labelPrinterId, kitchenScreenId };
      const result = await tx.posTerminal.updateMany({ where: { ...scope, id, revokedAt: null }, data });
      if (!result.count) throw new NotFoundException('Terminal bulunamadı.');
      await audit(tx, access, { action: 'pos.settings_updated', entityType: 'PosTerminal', entityId: id, meta: { section: 'printing', ...data } });
    });
    this.events.publish([branchId], { type: 'settings' });
    return { id, ...dto };
  }

  private async load(tx: Tx, access: Access, id: string) {
    const p = await tx.posPrinter.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Yazıcı bulunamadı.');
    await this.branch(tx, access, p.branchId);
    return p;
  }

  private async views(tx: Tx, rows: PosPrinter[], branchIds: string[]) {
    const now = new Date();
    const counts = await this.queue.printerCounts(tx, branchIds, now);
    const routeCounts = await tx.posStationRoute.groupBy({
      by: ['printerId'],
      where: { printerId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const routes = new Map(routeCounts.map((r) => [r.printerId, r._count._all]));
    const names = new Map(rows.map((r) => [r.id, r.name]));
    const terms = await tx.posTerminal.findMany({
      where: {
        id: {
          in: rows.flatMap((r) => (r.bridgeTerminalId ? [r.bridgeTerminalId] : [])),
        },
      },
      select: { id: true, name: true },
    });
    const tNames = new Map(terms.map((t) => [t.id, t.name]));
    return rows.map((p) => {
      const c = counts.get(p.id) ?? {
        pending: 0,
        failed: 0,
        retrying: 0,
        noBridge: 0,
      };
      const needsBridge = BRIDGE_CONNECTIONS.includes(p.connection) && p.kind !== 'KDS';
      const bridge = needsBridge && !p.archivedAt ? this.registry.findForPrinter(p, now.getTime()) : null;
      return {
        id: p.id,
        branchId: p.branchId,
        name: p.name,
        kind: p.kind,
        deviceType: p.deviceType,
        connection: p.connection,
        host: p.host,
        port: p.port,
        usbName: p.usbName,
        bridgeTerminalId: p.bridgeTerminalId,
        bridgeTerminalName: p.bridgeTerminalId ? (tNames.get(p.bridgeTerminalId) ?? null) : null,
        columns: p.columns,
        stationId: p.stationId,
        backupPrinterId: p.backupPrinterId,
        backupPrinterName: p.backupPrinterId ? (names.get(p.backupPrinterId) ?? null) : null,
        isDefault: p.isDefault,
        copies: p.copies,
        settings: p.settings,
        sortOrder: p.sortOrder,
        archivedAt: p.archivedAt,
        lastPrintedAt: p.lastPrintedAt,
        lastErrorAt: p.lastErrorAt,
        lastErrorCode: p.lastErrorCode,
        lastError: p.lastError,
        routeCount: routes.get(p.id) ?? 0,
        ...c,
        bridge: needsBridge
          ? {
              online: !!bridge,
              terminalId: bridge?.conn.terminalId ?? null,
              terminalName: bridge?.conn.terminalName ?? null,
              streaming: bridge?.push ?? false,
            }
          : null,
        health: printerHealth({
          kind: p.kind,
          archived: !!p.archivedAt,
          lastPrintedAt: p.lastPrintedAt,
          lastErrorAt: p.lastErrorAt,
          ...c,
          needsBridge,
          bridgeOnline: !!bridge,
        }),
        updatedByName: p.updatedByName,
        createdAt: p.createdAt,
      };
    });
  }

  list(access: Access, q: PrinterQueryDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, q.branchId);
      const rows = await tx.posPrinter.findMany({
        where: { branchId: b.id, ...(q.archived ? {} : { archivedAt: null }) },
        orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return this.views(tx, rows, [b.id]);
    });
  }

  private async checkRefs(tx: Tx, branchId: string, f: Fields, selfId: string | null, businessId: string) {
    const dup = await tx.posPrinter.findFirst({
      where: {
        branchId,
        archivedAt: null,
        name: { equals: escapeLike(f.name), mode: 'insensitive' },
        ...(selfId ? { id: { not: selfId } } : {}),
      },
      select: { id: true },
    });
    if (dup) throw bad(tmsg('Bu şubede aynı adlı bir yazıcı var.'), 'POS_PRINTER_NAME_TAKEN');
    if (f.bridgeTerminalId) {
      const t = await tx.posTerminal.findUnique({
        where: { id: f.bridgeTerminalId },
        select: { branchId: true, revokedAt: true },
      });
      if (!t || t.revokedAt || t.branchId !== branchId) throw bad(tmsg('Köprü terminali aynı şubedeki bir terminal olmalı.'), 'POS_BRIDGE_INVALID');
    }
    if (f.backupPrinterId) {
      if (f.backupPrinterId === selfId) throw bad(tmsg('Yazıcı kendi yedeği olamaz.'), 'POS_BACKUP_INVALID');
      const b = await tx.posPrinter.findUnique({
        where: { id: f.backupPrinterId },
        select: { branchId: true, archivedAt: true, kind: true },
      });
      if (!b || b.archivedAt || b.branchId !== branchId || b.kind === 'KDS') throw bad(tmsg('Yedek yazıcı aynı şubedeki etkin bir yazıcı olmalı (KDS olamaz).'), 'POS_BACKUP_INVALID');
    }
    if (f.stationId) {
      const s = await tx.posStation.findUnique({
        where: { id: f.stationId },
        select: { businessId: true, branchId: true, archivedAt: true },
      });
      if (!s || s.archivedAt || s.businessId !== businessId || (s.branchId && s.branchId !== branchId)) throw bad(tmsg('Mutfak istasyonu bulunamadı ya da bu şubenin değil.'), 'POS_STATION_INVALID');
    }
  }

  /** Şubede tek varsayılan: yenisi seçilince öteki düşer. */
  private async clearDefault(tx: Tx, branchId: string, exceptId: string) {
    await tx.posPrinter.updateMany({
      where: { branchId, isDefault: true, id: { not: exceptId } },
      data: { isDefault: false },
    });
  }

  private data(f: Fields): Omit<Prisma.PosPrinterUncheckedCreateInput, 'accountId' | 'businessId' | 'branchId'> {
    return {
      name: f.name,
      kind: f.kind,
      deviceType: f.deviceType,
      connection: f.connection,
      host: f.host,
      port: f.port,
      usbName: f.usbName,
      bridgeTerminalId: f.bridgeTerminalId,
      columns: f.columns,
      stationId: f.stationId,
      backupPrinterId: f.backupPrinterId,
      isDefault: f.isDefault,
      copies: f.copies,
      settings: f.settings === null ? Prisma.DbNull : (f.settings as Prisma.InputJsonValue),
    };
  }

  async create(access: Access, dto: CreatePrinterDto) {
    const { branchId, ...rest } = dto;
    const res = await this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      if (b.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      const f = normalizePrinter(null, rest as Partial<Fields>);
      await this.checkRefs(tx, b.id, f, null, b.businessId);
      const max = await tx.posPrinter.aggregate({
        where: { branchId: b.id },
        _max: { sortOrder: true },
      });
      const p = await tx.posPrinter.create({
        data: {
          ...this.data(f),
          accountId: access.accountId,
          businessId: b.businessId,
          branchId: b.id,
          sortOrder: (max._max.sortOrder ?? -1) + 1,
          updatedByName: null,
        },
      });
      if (f.isDefault) await this.clearDefault(tx, b.id, p.id);
      await reopenPrinter(tx, p);
      await auditPrinter(tx, access, {
        action: 'pos.printer_created',
        entityType: 'PosPrinter',
        entityId: p.id,
        meta: {
          branchId: b.id,
          name: p.name,
          kind: p.kind,
          connection: p.connection,
        },
      });
      return { view: (await this.views(tx, [p], [b.id]))[0], branchId: b.id };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    return res.view;
  }

  async update(access: Access, id: string, dto: UpdatePrinterDto) {
    const res = await this.db.run(access, async (tx) => {
      const prev = await this.load(tx, access, id);
      if (prev.archivedAt) throw bad(tmsg('Arşivdeki yazıcı düzenlenemez; önce geri alın.'), 'POS_PRINTER_ARCHIVED');
      const f = normalizePrinter(
        {
          ...prev,
          settings: (prev.settings as Record<string, unknown> | null) ?? null,
        },
        dto as Partial<Fields>,
      );
      const branchId = dto.branchId ?? prev.branchId;
      if (branchId !== prev.branchId) {
        const target = await this.branch(tx, access, branchId);
        if (target.businessId !== prev.businessId) throw bad(tmsg('Yazıcı yalnız aynı işletme içinde taşınabilir.'));
        const pending = await tx.posPrintJob.count({ where: { printerId: id, status: { in: ['PENDING', 'DISPATCHED', 'FAILED'] } } });
        if (pending) throw bad(tmsg('Önce bekleyen ve hatalı işleri başka yazıcıya aktarın.'));
        f.stationId = null;
        f.backupPrinterId = null;
        f.bridgeTerminalId = null;
        f.isDefault = false;
        await tx.posPrinter.updateMany({ where: { backupPrinterId: id }, data: { backupPrinterId: null } });
      }
      await this.checkRefs(tx, branchId, f, id, prev.businessId);
      const p = await tx.posPrinter.update({
        where: { id },
        data: { ...this.data(f), branchId },
      });
      if (f.isDefault) await this.clearDefault(tx, branchId, id);
      // KDS'e dönen yazıcı başka yazıcının yedeği olamaz.
      if (f.kind === 'KDS')
        await tx.posPrinter.updateMany({
          where: { backupPrinterId: id },
          data: { backupPrinterId: null },
        });
      if (prev.branchId !== branchId) {
        await reopenPrinter(tx, prev);
        await reopenPrinter(tx, p);
      } else {
        const fields = ['kind', 'connection', 'deviceType', 'host', 'port', 'usbName', 'bridgeTerminalId',
          'stationId', 'backupPrinterId', 'isDefault', 'copies', 'columns', 'settings'] as const;
        if (fields.some(key => !isDeepStrictEqual(prev[key], p[key]))) await reopenPrinter(tx, p, prev);
      }
      await auditPrinter(tx, access, {
        action: 'pos.printer_updated',
        entityType: 'PosPrinter',
        entityId: id,
        meta: { changes: Object.keys(dto) },
      });
      return {
        view: (await this.views(tx, [p], [p.branchId]))[0],
        branchId: p.branchId,
      };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    return res.view;
  }

  order(access: Access, dto: PrinterOrderDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, dto.branchId);
      const rows = await tx.posPrinter.findMany({
        where: { branchId: b.id },
        select: { id: true },
      });
      const own = new Set(rows.map((r) => r.id));
      if (dto.ids.some((id) => !own.has(id))) throw bad(tmsg('Listede bu şubenin olmayan yazıcı var.'));
      for (const [i, id] of dto.ids.entries()) await tx.posPrinter.update({ where: { id }, data: { sortOrder: i } });
      const all = await tx.posPrinter.findMany({
        where: { branchId: b.id, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return this.views(tx, all, [b.id]);
    });
  }

  /** Arşivdeki yazıcıya bağlı yönlendirmeler, istasyon ve onu yedek gösteren yazıcılar. */
  private async bindings(tx: Tx, p: PosPrinter) {
    const routes = await tx.posStationRoute.findMany({
      where: { printerId: p.id },
    });
    const items = await tx.posMenuItem.findMany({
      where: {
        id: { in: routes.flatMap((r) => (r.menuItemId ? [r.menuItemId] : [])) },
      },
      select: { id: true, name: true },
    });
    const cats = await tx.posMenuCategory.findMany({
      where: {
        id: {
          in: routes.flatMap((r) => (r.menuCategoryId ? [r.menuCategoryId] : [])),
        },
      },
      select: { id: true, name: true },
    });
    const iName = new Map(items.map((i) => [i.id, i.name]));
    const cName = new Map(cats.map((c) => [c.id, c.name]));
    const backupOf = await tx.posPrinter.findMany({
      where: { backupPrinterId: p.id, archivedAt: null },
      select: { id: true, name: true },
    });
    const station = p.stationId
      ? await tx.posStation.findUnique({
          where: { id: p.stationId },
          select: { id: true, name: true },
        })
      : null;
    return {
      routes: routes.map((r) => ({
        id: r.id,
        menuItemId: r.menuItemId,
        menuItemName: r.menuItemId ? (iName.get(r.menuItemId) ?? null) : null,
        menuCategoryId: r.menuCategoryId,
        menuCategoryName: r.menuCategoryId ? (cName.get(r.menuCategoryId) ?? null) : null,
        stationId: r.stationId,
      })),
      station,
      backupOf,
    };
  }

  async archive(access: Access, id: string) {
    const res = await this.db.run(access, async (tx) => {
      const p0 = await this.load(tx, access, id);
      const p = p0.archivedAt
        ? p0
        : await tx.posPrinter.update({
            where: { id },
            data: { archivedAt: new Date(), isDefault: false },
          });
      if (!p0.archivedAt) await reopenPrinter(tx, p0);
      if (!p0.archivedAt)
        await auditPrinter(tx, access, {
          action: 'pos.printer_archived',
          entityType: 'PosPrinter',
          entityId: id,
          meta: { name: p.name },
        });
      return {
        printer: (await this.views(tx, [p], [p.branchId]))[0],
        ...(await this.bindings(tx, p)),
        branchId: p.branchId,
      };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    const { branchId: _b, ...out } = res;
    return out;
  }

  async restore(access: Access, id: string) {
    const res = await this.db.run(access, async (tx) => {
      const p0 = await this.load(tx, access, id);
      if (!p0.archivedAt)
        return {
          view: (await this.views(tx, [p0], [p0.branchId]))[0],
          branchId: p0.branchId,
        };
      const dup = await tx.posPrinter.findFirst({
        where: {
          branchId: p0.branchId,
          archivedAt: null,
          name: { equals: escapeLike(p0.name), mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (dup) throw bad(tmsg('Bu şubede aynı adlı etkin bir yazıcı var; önce birinin adını değiştirin.'), 'POS_PRINTER_NAME_TAKEN');
      const p = await tx.posPrinter.update({
        where: { id },
        data: { archivedAt: null },
      });
      await reopenPrinter(tx, p);
      await auditPrinter(tx, access, {
        action: 'pos.printer_restored',
        entityType: 'PosPrinter',
        entityId: id,
        meta: { name: p.name },
      });
      return {
        view: (await this.views(tx, [p], [p.branchId]))[0],
        branchId: p.branchId,
      };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    return res.view;
  }

  /** Yönlendirmeleri, istasyonu ve yedek bağlarını başka yazıcıya taşır. */
  async moveRoutes(access: Access, id: string, toPrinterId: string) {
    const res = await this.db.run(access, async (tx) => {
      const from = await this.load(tx, access, id);
      const to = await tx.posPrinter.findUnique({ where: { id: toPrinterId } });
      if (!to || to.id === from.id || to.branchId !== from.branchId || to.archivedAt) throw bad(tmsg('Hedef yazıcı aynı şubedeki başka bir etkin yazıcı olmalı.'), 'POS_PRINTER_TARGET_INVALID');
      const routes = await tx.posStationRoute.updateMany({
        where: { printerId: from.id },
        data: { printerId: to.id },
      });
      const backups = await tx.posPrinter.updateMany({
        where: { backupPrinterId: from.id, id: { not: to.id } },
        data: { backupPrinterId: to.kind === 'KDS' ? null : to.id },
      });
      let stationMoved = false;
      if (from.stationId && !to.stationId) {
        await tx.posPrinter.update({
          where: { id: to.id },
          data: { stationId: from.stationId },
        });
        await tx.posPrinter.update({
          where: { id: from.id },
          data: { stationId: null },
        });
        stationMoved = true;
      }
      if (stationMoved || routes.count || backups.count)
        await reopenPrinter(tx, to, from);
      await auditPrinter(tx, access, {
        action: 'pos.printer_routes_moved',
        entityType: 'PosPrinter',
        entityId: from.id,
        meta: {
          to: to.id,
          routes: routes.count,
          backups: backups.count,
          stationMoved,
        },
      });
      return {
        moved: {
          routes: routes.count,
          backups: backups.count,
          station: stationMoved,
        },
        branchId: from.branchId,
      };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    return res.moved;
  }

  async setDefault(access: Access, id: string) {
    const res = await this.db.run(access, async (tx) => {
      const p0 = await this.load(tx, access, id);
      if (p0.archivedAt) throw bad(tmsg('Arşivdeki yazıcı varsayılan yapılamaz.'), 'POS_PRINTER_ARCHIVED');
      if (p0.kind === 'KDS' || p0.deviceType === 'LABEL') throw bad(tmsg('Mutfak ekranı ya da etiket yazıcısı varsayılan yapılamaz.'), 'POS_PRINTER_DEFAULT_INVALID');
      const p = await tx.posPrinter.update({
        where: { id },
        data: { isDefault: true },
      });
      await this.clearDefault(tx, p.branchId, p.id);
      if (!p0.isDefault) await reopenPrinter(tx, p);
      await auditPrinter(tx, access, {
        action: 'pos.printer_default',
        entityType: 'PosPrinter',
        entityId: id,
        meta: { name: p.name },
      });
      return {
        view: (await this.views(tx, [p], [p.branchId]))[0],
        branchId: p.branchId,
      };
    });
    this.events.publish(res.branchId, { type: 'settings' });
    return res.view;
  }

  /** Deneme çıktısı (TEST işi, örnek metin). */
  test(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await this.load(tx, access, id);
      if (p.archivedAt) throw bad(tmsg('Arşivdeki yazıcı denenemez.'), 'POS_PRINTER_ARCHIVED');
      if (p.kind === 'KDS') throw bad(tmsg('Mutfak ekranına deneme çıktısı gönderilemez.'), 'POS_PRINTER_IS_KDS');
      const b = await loadBranch(tx, p.branchId);
      const me = await tx.user.findUnique({
        where: { id: access.userId },
        select: { fullName: true },
      });
      const doc = testDocument({
        printerName: p.name,
        connection: p.connection,
        columns: p.columns,
        branchName: b.name,
        businessName: b.business.name,
        staffName: me?.fullName ?? null,
        at: new Date(),
        timezone: b.timezone ?? b.business.timezone,
      });
      const r = await this.queue.enqueue(tx, {
        accountId: access.accountId,
        branchId: p.branchId,
        printerId: p.id,
        kind: 'TEST',
        document: doc,
        copies: 1,
        createdByName: me?.fullName ?? null,
      });
      return { jobId: r.id, status: r.status };
    });
  }

  // ---------------------------------------------------------------- işler ve köprüler

  jobs(access: Access, q: PrintJobQueryDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, q.branchId);
      const where: Prisma.PosPrintJobWhereInput = { branchId: b.id };
      if (q.status) where.status = q.status;
      if (q.errorCode) where.errorCode = q.errorCode;
      if (q.printerId) where.OR = [{ printerId: q.printerId }, { originalPrinterId: q.printerId }];
      if (q.from || q.to)
        where.createdAt = {
          ...(q.from ? { gte: new Date(q.from) } : {}),
          ...(q.to ? { lt: new Date(q.to) } : {}),
        };
      const rows = await tx.posPrintJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 300,
      });
      const names = await this.queue.printerNames(
        tx,
        rows.flatMap((r) => [r.printerId, r.originalPrinterId ?? '']),
      );
      const counts = await tx.posPrintJob.groupBy({
        by: ['status'],
        where: {
          branchId: b.id,
          createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) },
        },
        _count: { _all: true },
      });
      return {
        summary: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
        items: rows.map((r) => ({
          ...jobView(r, names.get(r.printerId) ?? null),
          originalPrinterName: r.originalPrinterId ? (names.get(r.originalPrinterId) ?? null) : null,
        })),
      };
    });
  }

  /** İşin ayrıntısı: metin ön izleme ve deneme geçmişi. */
  job(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const j = await tx.posPrintJob.findUnique({ where: { id } });
      if (!j) throw new NotFoundException('Yazdırma işi bulunamadı.');
      const b = await this.branch(tx, access, j.branchId);
      const names = await this.queue.printerNames(tx, [j.printerId]);
      // Kâğıda basılan değişmez; ekranda şifreyi yalnız Wi-Fi izni olan görür.
      const content = access.coversBranch('POS_WIFI', b) ? j.content
        : hideWifiPasswords(j.content, parseWifi((await tx.posBranchInfo.findUnique({ where: { branchId: b.id }, select: { wifi: true } }))?.wifi));
      return {
        ...jobView(j, names.get(j.printerId) ?? null),
        content,
        document: content === j.content ? j.document : null,
        history: j.history ?? [],
      };
    });
  }

  async manual(access: Access, id: string, action: { type: 'RETRY' } | { type: 'REROUTE'; printerId: string } | { type: 'CANCEL' }, expectedRevision?: string) {
    const branchId = await this.db.run(access, async (tx) => {
      const j = await tx.posPrintJob.findUnique({
        where: { id },
        select: { branchId: true },
      });
      if (!j) throw new NotFoundException('Yazdırma işi bulunamadı.');
      await this.branch(tx, access, j.branchId);
      return j.branchId;
    });
    return this.queue.manual(access.accountId, id, action, (job) => {
      if (job.branchId !== branchId) throw new NotFoundException('Yazdırma işi bulunamadı.');
    }, expectedRevision);
  }

  bridges(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      return this.queue.bridges(tx, [b.id]);
    });
  }
}
