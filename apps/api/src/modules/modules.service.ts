import { lockPosPolicy } from './pos-operation-lock';
import { marketTariff } from '../billing/market-tariff';
import { ConflictException, Inject, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BILLING_PRICING } from '../billing/branch-limit';
import { modulePriceKurus, type PricingConfig } from '../billing/pricing';
import { PrismaService } from '../db/prisma.service';
import type { Tx } from '../db/prisma.service';
import { COMMISSION_PLATFORMS } from '../pos/delivery/commission';
import { unfinishedDays } from '../pos/drawer/days';
import { moduleNotPurchased } from './errors';
import { expandBlocked } from './branch-policy';
import { assertNotMandatory } from './franchise-rules';
import { loadModuleState } from './module-state';
import { currentLanguage } from '../i18n/language';
import { t } from '../i18n/dictionary';
import { moduleText } from './module-text';
import { getModule, isStandardModule, ModuleKey, moduleCategoryLabel, MODULES } from './modules';

/** Süren işi yarıda bırakacak modül kapanmaz: açık platform siparişi ya da bekleyen rezervasyon. */
async function assertIdle(tx: Tx, accountId: string, key: ModuleKey) {
  if (key === 'CHANNELS') {
    const open = await tx.posDelivery.findFirst({
      where: { accountId, channel: { in: COMMISSION_PLATFORMS }, status: { notIn: ['DELIVERED', 'FAILED', 'CANCELLED', 'REJECTED'] } }, select: { id: true },
    });
    if (open) throw new ConflictException('Önce açık platform siparişlerini tamamlayın.');
  }
  if (key === 'RESERVATION') {
    const waiting = await tx.posReservation.findFirst({
      where: { accountId, status: { in: ['PENDING', 'WAITING', 'CONFIRMED'] }, endsAt: { gt: new Date() } }, select: { id: true },
    });
    if (waiting) throw new ConflictException('Önce bekleyen rezervasyonları tamamlayın ya da iptal edin.');
  }
}

@Injectable()
export class ModulesService {
  constructor(
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  async list(access: Access) {
    return this.db.run(access, (tx) => this.read(tx, access.accountId));
  }

  /**
   * Modülü açar ya da kapatır. Değişmediyse kayıt yazılmaz. Satın alınmamış
   * modül açılamaz (aboneliği olmayan hesapta, denemede, hepsi açılabilir).
   */
  async set(access: Access, key: ModuleKey, enabled: boolean) {
    return this.db.run(access, async (tx) => {
      if (key === 'POS' || key === 'SALES') await lockPosPolicy(tx,access.accountId);
      const state = await loadModuleState(tx, access.accountId);
      if (enabled && !state.entitlement.keys.includes(key)) throw moduleNotPurchased(key);
      if (enabled && getModule(key)!.requires.includes('POS') && !state.active.includes('POS')) {
        throw new ConflictException('Önce Satış ekranı modülünü açın.');
      }
      if (!enabled && state.active.includes(key)) await assertIdle(tx, access.accountId, key);
      if (state.switchedOn.includes(key) !== enabled) {
        // Hesap anahtarı her şubede kapatır: bir şubede zorunlu olan modül (ya da onu durduran modül) kapanmaz. Zaten kapalı olan sayılmaz.
        if (!enabled) {
          const branches = await tx.branch.findMany({ where: { archivedAt: null, business: { archivedAt: null } }, select: { id: true } });
          await assertNotMandatory(tx, access.accountId, branches.map((b) => b.id), expandBlocked([key]).filter((k) => state.switchedOn.includes(k)));
        }
        // Hesap anahtarı tüm şubeleri etkiler. Şube ayarındaki kapanış
        // koruması burada da geçerli olmalı, SALES kapanınca POS da durur.
        if (!enabled && (key === 'POS' || key === 'SALES') &&
            state.active.includes('POS') && state.active.includes('SALES')) {
          const [row] = await tx.$queryRaw<{ busy: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pos_tickets WHERE account_id=${access.accountId}::uuid AND status='OPEN')
              OR EXISTS (SELECT 1 FROM pos_deliveries WHERE account_id=${access.accountId}::uuid
                AND status NOT IN ('DELIVERED','FAILED','CANCELLED','REJECTED'))
              OR EXISTS (SELECT 1 FROM pos_drawer_sessions WHERE account_id=${access.accountId}::uuid AND closed_at IS NULL)
              AS busy`;
          if (row.busy) throw new ConflictException('Önce tüm şubelerde açık adisyon, paket siparişi ve kasa oturumlarını tamamlayın.');
          if ((await unfinishedDays(tx, access.accountId)).length) throw new ConflictException('Kasa sayıldı ama gün sonu alınmadı. Önce satış ekranında gün sonunu alın.');
        }
        await tx.accountModule.upsert({
          where: { accountId_module: { accountId: access.accountId, module: key } },
          create: { accountId: access.accountId, module: key, enabled, updatedById: access.userId },
          update: { enabled, updatedById: access.userId },
        });
        await audit(tx, access, {
          action: enabled ? 'module.enabled' : 'module.disabled',
          entityType: 'MODULE',
          entityId: key,
        });
      }
      return this.read(tx, access.accountId);
    });
  }

  private async read(tx: Tx, accountId: string) {
    const state = await loadModuleState(tx, accountId);
    const { pricing, closed } = await marketTariff(tx, this.pricing);
    const rows = await tx.accountModule.findMany({ select: { module: true, updatedAt: true } });
    const saved = new Map(rows.map((r) => [r.module, r]));
    const entitled = new Set<string>(state.entitlement.keys);
    const active = new Set<string>(state.active);
    const on = new Set<string>(state.switchedOn);
    return MODULES.map((m) => ({
      key: m.key,
      ...moduleText(m),
      category: m.category,
      categoryLabel: t(currentLanguage(), moduleCategoryLabel(m.category)),
      /** Çalışıyor mu (açık ve hakkı var). */
      enabled: active.has(m.key),
      /** Hesap sahibi açmış mı (hakkı olmasa bile; abonelikten çıkınca kapalı görünür ama ayar saklıdır). */
      switchedOn: on.has(m.key),
      /** Hesabın bu modüle hakkı var mı (satın alınmış ya da denemede). */
      available: entitled.has(m.key),
      /** Hakkın kaynağı: SUBSCRIPTION (satın alındı), TRIAL (deneme), ACCOUNT (aboneliksiz hesap). */
      basis: entitled.has(m.key) ? state.entitlement.basis : null,
      purchased: state.entitlement.basis === 'SUBSCRIPTION' && entitled.has(m.key),
      /** Her aboneliğe dahil; ayrıca satılmaz. */
      standard: isStandardModule(m.key),
      requires: [...m.requires],
      open: isStandardModule(m.key) || !closed.includes(m.key),
      monthlyPerBranchKurus: modulePriceKurus(pricing, m.key),
      defaultEnabled: m.defaultEnabled,
      updatedAt: saved.get(m.key)?.updatedAt ?? null,
    }));
  }
}
