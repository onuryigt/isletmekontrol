/**
 * POS-6: yazdırma ayarları ve kural tablosu (panel, POS_MANAGE işletme kapsamında).
 *
 * Kardo'nun 14 anahtarı + "hızlı satışta ürün yazdır" tek kural tablosunun
 * hazır satırlarıdır (`print-settings.ts`). Kural tablosu saklanmamışsa
 * ayarlardan türetilir; elle düzenlenen tablo saklanır ve anahtarlar tablodan
 * yeniden hesaplanır (ikisi hep tutarlı). Senaryo başına hazır setler (kafe,
 * restoran, paket mutfağı), "bu kural şu fişleri basar" ön izlemesi ve
 * numaratörü etkileyen ayarın uyarısı (Kardo'da numaratör sayfasında var).
 * Her değişiklik işlem geçmişine yazılır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { PosEventsService } from '../events.service';
import { PRINT_CHANNELS, PRINT_EVENTS, type PrintChannel, type PrintEvent, type PrintRule, type ReceiptKind } from './print-types';
import {
  applyPreset,
  CHANNEL_LABEL,
  DEFAULT_PRINT_SETTINGS,
  diffFromDefaults,
  effectivePrintSettings,
  effectiveRules,
  EVENT_LABEL,
  KARDO_RULE_KEYS,
  keysFromRules,
  LABEL_MM,
  LABEL_ORIENTATIONS,
  normalizePrintSettings,
  normalizeRules,
  PRESET_INFO,
  PRINT_PRESETS,
  PrintSettingsError,
  TARGET_LABEL,
  targetsFor,
  type PrintPreset,
  type PrintSettingsValues,
  LABEL_TEXT,
} from './print-settings';
import { KIND_LABEL } from './receipt-blocks';
import { tmsg } from '../../i18n/msg';
import { labelText } from '../../i18n/label-text';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** Olay → basılan fiş türü. */
export const EVENT_RECEIPT: Record<PrintEvent, ReceiptKind> = {
  ORDER: 'KITCHEN',
  TAKEAWAY: 'KITCHEN',
  DELIVERY_CONFIRM: 'KITCHEN',
  NEW_COVER: 'KITCHEN',
  VOID: 'VOID',
  MOVE_TABLE: 'MOVE',
  MERGE: 'MOVE',
  CLOSE_TABLE: 'BILL',
  CLOSE_QUICK: 'BILL',
  BILL: 'BILL',
};

export interface Warning {
  code: string;
  message: string;
}

@Injectable()
export class PosPrintSettingsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private async business(tx: Tx, access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin yazdırma ayarlarını yönetme yetkiniz yok.');
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
  }

  private async boardsActive(tx: Tx, businessId: string) {
    return tx.posOrderBoard.count({ where: { businessId, active: true, archivedAt: null } });
  }

  private async build(tx: Tx, businessId: string, warnings: Warning[] = []) {
    const row = await tx.posPrintSettings.findUnique({ where: { businessId } });
    const values = effectivePrintSettings(row?.settings);
    const { rules, custom } = effectiveRules(row?.rules, values);
    if (!values.quickSaleKitchen && !warnings.some((w) => w.code === 'POS_ORDER_BOARD_AFFECTED') && (await this.boardsActive(tx, businessId))) {
      warnings.push(boardWarning());
    }
    return {
      businessId,
      values,
      stored: diffFromDefaults(values),
      defaults: DEFAULT_PRINT_SETTINGS,
      rules,
      rulesCustom: custom,
      kardoKeys: KARDO_RULE_KEYS.map((k) => ({ key: k.key, label: k.kardo, event: k.event, channels: k.channels, target: k.target, enabled: !!values[k.key] })),
      events: PRINT_EVENTS.map((e) => ({ key: e, label: labelText(EVENT_LABEL[e]), receipt: EVENT_RECEIPT[e] })),
      channels: PRINT_CHANNELS.map((c) => ({ key: c, label: labelText(CHANNEL_LABEL[c]) })),
      targets: Object.entries(TARGET_LABEL).map(([key, label]) => ({ key, label })),
      presets: PRINT_PRESETS.map((p) => ({ key: p, label: PRESET_INFO[p].label, description: PRESET_INFO[p].description })),
      /** Yetenek bayrağı: serbest etiket ölçüsü ve yön kabul edilir. */
      labelLimits: { ...LABEL_MM, orientations: LABEL_ORIENTATIONS },
      /** Yetenek bayrağı: etiket PDF'i `textSize` kabul eder. */
      labelTextLimits: LABEL_TEXT,
      updatedByName: row?.updatedByName ?? null,
      updatedAt: row?.updatedAt ?? null,
      warnings,
    };
  }

  get(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      return this.build(tx, businessId);
    });
  }

  /**
   * `values`: değiştirilen anahtarlar (null: varsayılana döner). `rules`:
   * tam tablo; `null` tabloyu ayarlardan türetilene döndürür; verilmezse
   * saklı tablo korunur (anahtar değişikliği o olayın satırlarına yansır).
   */
  async put(access: Access, dto: { businessId: string; values?: Record<string, unknown>; rules?: unknown[] | null }) {
    const ids = await this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const row = await tx.posPrintSettings.findUnique({ where: { businessId: dto.businessId } });
      const before = effectivePrintSettings(row?.settings);
      let patch: Partial<PrintSettingsValues>;
      try {
        patch = normalizePrintSettings(Object.fromEntries(Object.entries(dto.values ?? {}).filter(([, v]) => v !== null)));
      } catch (e) {
        if (e instanceof PrintSettingsError) throw bad('POS_PRINT_SETTINGS_INVALID', e.message);
        throw e;
      }
      const reset = Object.entries(dto.values ?? {}).filter(([, v]) => v === null).map(([k]) => k);
      for (const k of reset) if (!(k in DEFAULT_PRINT_SETTINGS)) throw bad('POS_PRINT_SETTINGS_INVALID', tmsg('Bilinmeyen ayar: {ayar}.', { ayar: k }));
      let values: PrintSettingsValues = { ...before, ...patch };
      for (const k of reset) (values as unknown as Record<string, unknown>)[k] = DEFAULT_PRINT_SETTINGS[k as keyof PrintSettingsValues];

      let rules: PrintRule[] | null;
      if (dto.rules === null) rules = null;
      else if (dto.rules !== undefined) {
        try {
          rules = normalizeRules(dto.rules);
        } catch (e) {
          if (e instanceof PrintSettingsError) throw bad('POS_PRINT_RULES_INVALID', e.message);
          throw e;
        }
        await this.assertPrinters(tx, dto.businessId, rules);
      } else {
        const current = effectiveRules(row?.rules, before);
        rules = current.custom ? syncRules(current.rules, values, before) : null;
      }
      if (rules) values = keysFromRules(rules, values);
      const stored = diffFromDefaults(values);
      const by = await actorName(tx, access);
      await tx.posPrintSettings.upsert({
        where: { businessId: dto.businessId },
        create: { accountId: access.accountId, businessId: dto.businessId, settings: stored as Prisma.InputJsonValue, rules: rules ? (rules as unknown as Prisma.InputJsonValue) : Prisma.DbNull, updatedByName: by },
        update: { settings: stored as Prisma.InputJsonValue, rules: rules ? (rules as unknown as Prisma.InputJsonValue) : Prisma.DbNull, updatedByName: by },
      });
      await audit(tx, access, {
        action: 'pos.settings_updated',
        entityType: 'PosPrintSettings',
        entityId: dto.businessId,
        meta: { section: 'print_settings', before: diffFromDefaults(before) as Prisma.InputJsonValue, after: stored as Prisma.InputJsonValue, rulesCustom: !!rules },
      });
      const warnings: Warning[] = [];
      if (before.quickSaleKitchen && !values.quickSaleKitchen) warnings.push(boardWarning());
      return { branchIds: (await tx.branch.findMany({ where: { businessId: dto.businessId }, select: { id: true } })).map((b) => b.id), warnings };
    });
    if (ids.branchIds.length) this.events.publish(ids.branchIds, { type: 'settings' });
    return this.db.run(access, (tx) => this.build(tx, dto.businessId, ids.warnings));
  }

  private async assertPrinters(tx: Tx, businessId: string, rules: PrintRule[]) {
    const ids = [...new Set(rules.map((r) => r.printerId).filter((x): x is string => !!x))];
    if (!ids.length) return;
    const n = await tx.posPrinter.count({ where: { id: { in: ids }, businessId, archivedAt: null } });
    if (n !== ids.length) throw bad('POS_PRINT_RULES_INVALID', tmsg('Kuraldaki yazıcı bu işletmenin değil ya da arşivde.'));
  }

  /** Hazır set: anahtarlar setin değerleriyle, kural tablosu ayarlardan türetilene döner. */
  async preset(access: Access, businessId: string, preset: PrintPreset) {
    const current = await this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const row = await tx.posPrintSettings.findUnique({ where: { businessId }, select: { settings: true } });
      return effectivePrintSettings(row?.settings);
    });
    const next = applyPreset(current, preset);
    const res = await this.put(access, { businessId, values: next as unknown as Record<string, unknown>, rules: null });
    return { ...res, preset };
  }

  /**
   * "Bu kural şu fişleri basar": olay × kanal için şubenin yazıcılarıyla
   * hangi fişin hangi yazıcıdan kaç kopya çıkacağı.
   */
  previewRule(access: Access, dto: { businessId: string; branchId: string; event: PrintEvent; channel: PrintChannel; rules?: unknown[] }) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const br = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { id: true, businessId: true, name: true } });
      if (!br || br.businessId !== dto.businessId) throw bad('POS_BRANCH_INVALID', tmsg('Şube bu işletmenin değil.'));
      const row = await tx.posPrintSettings.findUnique({ where: { businessId: dto.businessId } });
      const values = effectivePrintSettings(row?.settings);
      let rules: PrintRule[];
      if (dto.rules) {
        try {
          rules = normalizeRules(dto.rules);
        } catch (e) {
          if (e instanceof PrintSettingsError) throw bad('POS_PRINT_RULES_INVALID', e.message);
          throw e;
        }
      } else rules = effectiveRules(row?.rules, values).rules;
      const printers = await tx.posPrinter.findMany({
        where: { branchId: br.id, archivedAt: null },
        select: { id: true, name: true, kind: true, deviceType: true, isDefault: true, copies: true, stationId: true, station: { select: { name: true, archivedAt: true } } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const receipt = EVENT_RECEIPT[dto.event];
      const matched = targetsFor(rules, dto.event, dto.channel);
      const slips = matched.map((r) => {
        let list: typeof printers = [];
        let note: string | null = null;
        if (r.target === 'STATIONS') {
          list = printers.filter((p) => p.stationId && !p.station?.archivedAt && p.deviceType !== 'LABEL');
          if (!list.length) note = 'Bu şubede istasyona bağlı yazıcı ya da mutfak ekranı yok.';
          else note = 'Her kalem kendi istasyonunun yazıcısına gider; burada istasyonlu bütün yazıcılar listelenir.';
        } else if (r.target === 'BILL_PRINTER') {
          list = printers.filter((p) => p.isDefault && p.kind === 'PRINTER');
          if (!list.length) note = 'Şubede varsayılan adisyon yazıcısı yok; terminalin yazıcısı kullanılır.';
        } else {
          list = printers.filter((p) => p.id === r.printerId);
          if (!list.length) note = 'Kuraldaki yazıcı bu şubede yok.';
        }
        return {
          ruleId: r.id,
          target: r.target,
          receipt,
          receiptLabel: labelText(KIND_LABEL[receipt]),
          copies: r.copies,
          printers: list.map((p) => ({ id: p.id, name: p.name, kind: p.kind, stationName: p.station?.name ?? null, copies: p.kind === 'KDS' ? 0 : r.copies * Math.max(1, p.copies), screen: p.kind === 'KDS' })),
          note,
        };
      });
      const total = slips.reduce((a, s) => a + s.printers.reduce((b, p) => b + p.copies, 0), 0);
      const summary = slips.length
        ? `${EVENT_LABEL[dto.event]} (${CHANNEL_LABEL[dto.channel]}): ${slips
            .map((s) => `${s.receiptLabel} → ${s.printers.length ? s.printers.map((p) => (p.screen ? `${p.name} (ekran)` : `${p.name} ×${p.copies}`)).join(', ') : 'yazıcı yok'}`)
            .join('; ')}.`
        : `${EVENT_LABEL[dto.event]} (${CHANNEL_LABEL[dto.channel]}): hiçbir fiş basılmaz.`;
      return { event: dto.event, channel: dto.channel, branchId: br.id, branchName: br.name, rules: matched, slips, totalCopies: total, summary };
    });
  }
}

function boardWarning(): Warning {
  return {
    code: 'POS_ORDER_BOARD_AFFECTED',
    message: '"Hızlı satışta ürün yazdır" kapalı: hızlı satış siparişleri mutfak ekranına ve numaratöre düşmez.',
  };
}

/** Anahtar değişince saklı tablonun o olaya ait satırları da açılır/kapanır. */
function syncRules(rules: PrintRule[], values: PrintSettingsValues, before: PrintSettingsValues): PrintRule[] {
  let next = rules.map((r) => ({ ...r, channels: [...r.channels] }));
  for (const m of KARDO_RULE_KEYS) {
    if (values[m.key] === before[m.key]) continue;
    const has = next.some((r) => r.event === m.event);
    if (has) next = next.map((r) => (r.event === m.event ? { ...r, enabled: !!values[m.key] } : r));
    else if (values[m.key]) next.push({ id: `rule-${m.event}`, event: m.event, channels: [...m.channels], target: m.target, printerId: null, copies: 1, enabled: true });
  }
  if (values.quickSaleKitchen !== before.quickSaleKitchen) {
    next = next.map((r) => {
      if (r.event !== 'ORDER') return r;
      const all = r.channels.length ? r.channels : [...PRINT_CHANNELS];
      const channels = values.quickSaleKitchen ? [...new Set([...all, 'QUICK' as const])] : all.filter((c) => c !== 'QUICK');
      return { ...r, channels: channels.length === PRINT_CHANNELS.length ? [] : channels };
    });
  }
  return next;
}
