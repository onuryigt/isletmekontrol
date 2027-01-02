import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { LoyaltyMember, LoyaltyProgram, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { changed, changeRows } from '../audit/changes';
import { addDays, zonedInstant } from '../common/clock';
import { DatabaseBusy } from '../db/pool';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, RequestKey, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { actorName, coveredBranch } from '../finance/finance-common';
import { coversAnyBranch, ledgerScope } from '../finance/ledger-common';
import { moduleDisabled } from '../modules/errors';
import { asciiOnly, codeHash, newPhoneCode, smsText } from '../phone/phone-code';
import { SMS_SENDER, SmsSender, SmsSendError } from '../phone/sms';
import { normalizeMemberCode, normalizeMobile, phoneRefHash } from '../sales/customer-ref';
import { lockMemberCards, setCardOwner } from './member-card';
import { dayIn } from '../workforce/dates';
import { AUDITED_RULES, available, discountFor, earnFor, formatMobile, FREQUENCY_LABEL, maskMobile, newMemberCode, PROGRAM_TYPE_LABEL, ProgramRules, ProgramType, qualifies, sameWindow } from './loyalty';
import {
  AdjustDto,
  CreateMemberDto,
  EarnDto,
  MemberQueryDto,
  RedeemDto,
  ReportQueryDto,
  SaveProgramDto,
  SaveTiersDto,
  SendCodeDto,
  TierDto,
  TiersQueryDto,
  TransactionQueryDto,
  UpdateMemberDto,
} from './loyalty.dto';
import { loyaltyProducts, saveScope } from './loyalty-scope';
import { txDetails } from './tx-details';
import { AHEAD_DAYS, loadTierMoves } from './tier-moves';
import { type EarnRule, earnRuleOf, pauseTiers, type Tier, tierChanges, tierIndex, tierRow, tiersApply, tierSetAt, tierSpends, withTier, writeTiers } from './loyalty-tiers';
import { memberWhere } from './member-search';
import { keepOldPhone } from './member-traces';
import { type BranchedProgram, branchBalances, bump, lockedForErase, lockedMember, lockRules, type PooledMember, pooled, programAt, unitLocked, walletTotals } from './loyalty-pool';
import { sourceOf, sourceWhere, type TxSource } from './tx-source';
import { checkRedeemCode, spendRedeemCode } from './redeem-code';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';
import { foldTr } from '../db/tr-search';
import { forgetMemberHomes } from '../mobile-app/mobile-delivery';
import { forgetMemberGuest } from '../pos/reservations/guests';
import { labelText, noteText } from '../i18n/label-text';

export const LOYALTY_ALL = ['LOYALTY_MANAGE', 'LOYALTY_OPERATE'] as const satisfies readonly PermissionKey[];
/** Müşteri uygulaması sayfasını bunlardan biri açar. */
export const MOBILE_APP_ALL = ['MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT', 'LOYALTY_MANAGE'] as const satisfies readonly PermissionKey[];
const MANAGE = ['LOYALTY_MANAGE'] as const satisfies readonly PermissionKey[];

const CODE_TTL_MS = 5 * 60_000;
const CODE_COOLDOWN_MS = 60_000;
const CODES_PER_HOUR = 5;

/** İndirim sıklığı sınırına takılınca dönen ileti (`FREQUENCY_LABEL`'ın küçük harflisiyle aynı metin). */
const FREQUENCY_LIMIT_MESSAGE = {
  DAILY: tmsg('İndirim günde bir kullanılabilir; bu dönemde kullanıldı.'),
  WEEKLY: tmsg('İndirim haftada bir kullanılabilir; bu dönemde kullanıldı.'),
  MONTHLY: tmsg('İndirim ayda bir kullanılabilir; bu dönemde kullanıldı.'),
  UNLIMITED: tmsg('İndirim sınırsız kullanılabilir; bu dönemde kullanıldı.'),
} as const;
/** Şube programları ortak programın türünü kullanır. */
export const UNIT_BRANCH = tmsg('Kendi sadakat programı olan şube varken program türü değiştirilemez. Önce şubeleri ortak programa döndürün.');
export const NO_OWN_PROGRAM = tmsg('Bu şubenin kendi sadakat programı yok.');
const DELETED_NAME = 'Silinmiş üye';
/** Üye silinirken kimliği başka bir kayda yazıldı: işlem geri alınır, baştan yapılır. */
class TraceAdded extends Error {}

/** Sadakat izinlerinden biri yoksa: modül kapalıysa 403 MODULE_DISABLED, değilse 403. */
export function requireLoyalty(access: Access, perms: readonly PermissionKey[]) {
  if (perms.some((p) => access.has(p))) return;
  if (perms.some((p) => access.blockedByModule(p))) throw moduleDisabled('LOYALTY');
  throw new ForbiddenException('Bu işlem için yetkiniz yok.');
}

const DEFAULT_RULES: Omit<LoyaltyProgram, 'id' | 'accountId' | 'businessId' | 'createdAt' | 'updatedAt' | 'updatedById' | 'updatedByName'> = {
  type: 'STAMP',
  active: false,
  name: 'Sadakat kartı',
  stampThreshold: 10,
  stampReward: 'Ücretsiz ürün',
  earnRateBp: 500,
  minSpend: 0,
  discountRateBp: 1_000,
  discountCap: null,
  discountFrequency: 'UNLIMITED',
  expiryDays: null,
  codeFormat: 'QR',
  cardTitle: null,
  adjustApprovalLimit: null,
  receiptClaim: false,
  birthdayEnabled: false,
  birthdayBonus: 0,
  birthdayGiftProductId: null,
  firstLoadGiftProductId: null,
  firstLoadMinAmount: 0,
  birthdayMessage: null,
};

const rulesOf = (p: Pick<LoyaltyProgram, 'type' | 'stampThreshold' | 'earnRateBp' | 'minSpend' | 'discountRateBp' | 'discountCap' | 'discountFrequency'> & { earnCap?: number | null }): ProgramRules => ({
  type: p.type as ProgramType,
  stampThreshold: p.stampThreshold,
  earnRateBp: p.earnRateBp,
  minSpend: p.minSpend,
  discountRateBp: p.discountRateBp,
  discountCap: p.discountCap,
  discountFrequency: p.discountFrequency,
  earnCap: p.earnCap ?? null,
});

/** Üyenin bakiyesini işlemle birlikte günceller. `programBranchId` doluysa o şubenin kendi programındaki bakiyesidir. */
export async function applyTx(
  tx: Tx,
  member: Pick<LoyaltyMember, 'id' | 'accountId' | 'businessId'> & { programBranchId?: string | null },
  data: { id?: string; kind: 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE'; points: number; amount?: number | null; branchId?: string | null; saleId?: string | null; verifiedBy?: string | null; note?: string | null; createdById?: string | null; createdByName: string; at?: Date; source?: TxSource; earnRule?: EarnRule | null },
) {
  const at = data.at ?? new Date();
  // Satışa bağlı kazanım ve süre dolumu kendini belli eder; ötekilerin kaynağını çağıran söyler.
  const source: TxSource = data.source ?? (data.kind === 'EXPIRE' ? 'EXPIRY' : data.kind === 'EARN' && data.saleId ? 'SALE' : 'MANUAL');
  const row = await tx.loyaltyTransaction.create({
    data: {
      id: data.id,
      accountId: member.accountId,
      businessId: member.businessId,
      memberId: member.id,
      branchId: data.branchId ?? null,
      kind: data.kind,
      source,
      points: data.points,
      amount: data.amount ?? null,
      saleId: data.saleId ?? null,
      verifiedBy: data.verifiedBy ?? null,
      note: data.note ?? null,
      ...(data.earnRule ? { earnRule: data.earnRule } : {}),
      ...(member.programBranchId ? { programBranchId: member.programBranchId } : {}),
      createdById: data.createdById ?? null,
      createdByName: data.createdByName,
      createdAt: at,
    },
  });
  await bump(tx, { memberId: member.id, accountId: member.accountId, programBranchId: member.programBranchId }, {
    balance: data.points,
    ...(data.kind === 'EARN' ? { earnedTotal: data.points, visitCount: 1, lastVisitAt: at } : {}),
    ...(data.kind === 'REDEEM' ? { redeemedTotal: -data.points } : {}),
    ...(data.kind !== 'EXPIRE' ? { lastActivityAt: new Date() } : {}),
  });
  return row;
}

/** İşlemi geri alır (satış iptali): kayıt durur, bakiyeden düşer. */
export async function reverseTx(tx: Tx, t: { id: string; memberId: string; accountId: string; programBranchId: string | null; kind: string; points: number; createdAt: Date }) {
  await tx.loyaltyTransaction.update({ where: { id: t.id }, data: { reversedAt: new Date() } });
  // Son ziyaret bu satıştan geldiyse bir önceki alışverişe döner; yoksa hiç gelmemiş üye yeni gelmiş görünür.
  if (t.kind === 'EARN' && (await tx.loyaltyMember.count({ where: { id: t.memberId, lastVisitAt: t.createdAt } }))) {
    const prior = await tx.loyaltyTransaction.findFirst({ where: { memberId: t.memberId, kind: 'EARN', reversedAt: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    await tx.loyaltyMember.update({ where: { id: t.memberId }, data: { lastVisitAt: prior?.createdAt ?? null } });
  }
  await bump(tx, t, { balance: -t.points, ...(t.kind === 'EARN' ? { earnedTotal: -t.points, visitCount: -1 } : {}) });
}

/** Kademeleri sınıra göre sıralar. İlk kademe 0'dan başlar; ad ve sınır yinelenmez. */
function cleanTiers(items: TierDto[]): Tier[] {
  const tiers = items.map((x) => ({ name: x.name.trim(), threshold: x.threshold, rateBp: x.rateBp, minSpend: x.minSpend ?? null, cap: x.cap ?? null })).sort((a, b) => a.threshold - b.threshold);
  if (tiers.some((x) => !x.name)) throw new BadRequestException('Kademe adı yazın.');
  if (tiers[0].threshold !== 0) throw new BadRequestException('İlk kademenin sınırı 0 olmalı; yeni üye bu kademeden başlar.');
  if (new Set(tiers.map((x) => foldTr(x.name))).size !== tiers.length) throw new BadRequestException('Her kademenin adı farklı olmalı.');
  if (new Set(tiers.map((x) => x.threshold)).size !== tiers.length) throw new BadRequestException('Her kademenin sınırı farklı olmalı.');
  return tiers;
}

@Injectable()
export class LoyaltyService {
  constructor(
    private readonly db: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  async assertBusiness(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[] = LOYALTY_ALL) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, timezone: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, perms))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    return b;
  }

  private canManage(access: Access, businessId: string) {
    return access.coversBusiness('LOYALTY_MANAGE', businessId);
  }

  /** Ortak programı işletmenin tamamında yetkili olan, şubenin kendi programını o şubede yetkili olan yönetir. */
  private canManageProgram(access: Access, businessId: string, branchId?: string | null) {
    return branchId ? access.coversBranch('LOYALTY_MANAGE', { id: branchId, businessId }) : this.canManage(access, businessId);
  }

  /**
   * Kişinin sadakat ekranlarında seçebileceği şubeler ve işletmeler (arşivli
   * şubeler hariç), her işletmenin programının özetiyle. `app`: müşteri
   * uygulaması sayfası sorar; yalnız uygulama izni olan kişi de işletmesini seçer.
   */
  scope(access: Access, app = false) {
    const perms = app ? MOBILE_APP_ALL : LOYALTY_ALL;
    requireLoyalty(access, perms);
    return this.db.run(access, async (tx) => {
      const { branches } = await ledgerScope(tx, access, perms);
      const items = branches
        .filter((b) => !b.archived)
        .map((b) => ({ branchId: b.id, branchName: b.name, businessId: b.businessId, businessName: b.businessName, canManage: access.coversBranch('LOYALTY_MANAGE', b) }));
      const ids = [...new Set(items.map((b) => b.businessId))];
      const programs = ids.length ? await tx.loyaltyProgram.findMany({ where: { businessId: { in: ids } }, select: { businessId: true, type: true, active: true, name: true } }) : [];
      const programOf = new Map(programs.map((p) => [p.businessId, p]));
      const owns = new Map((ids.length ? await tx.loyaltyBranchProgram.findMany({ where: { businessId: { in: ids }, endedAt: null }, select: { branchId: true, name: true, active: true } }) : []).map(({ branchId, ...o }) => [branchId, o]));
      const currencyOf = new Map((ids.length ? await tx.business.findMany({ where: { id: { in: ids } }, select: { id: true, currency: true } }) : []).map((b) => [b.id, b.currency]));
      const businesses = ids.map((id) => {
        const p = programOf.get(id);
        return {
          id,
          name: items.find((b) => b.businessId === id)?.businessName ?? '',
          canManage: this.canManage(access, id),
          programActive: !!p?.active,
          programType: p?.type ?? null,
          programName: p?.name ?? null,
          currency: currencyOf.get(id),
        };
      });
      return { items: items.map((i) => ({ ...i, ownProgram: owns.get(i.branchId) ?? null })), businesses, smsEnabled: this.sms.enabled, memberReport: true, lostMembers: true, memberActivity: true, movementSearch: true, tiers: true, branchPrograms: true };
    });
  }

  /** Ortak program; şube verilirse o şubede geçerli olan. */
  private programOf(tx: Tx, businessId: string, branchId: string | null = null) {
    return programAt(tx, businessId, branchId);
  }

  private programView(access: Access, businessId: string, row: LoyaltyProgram | null) {
    const p = row ?? { ...DEFAULT_RULES, updatedByName: null, updatedAt: null };
    return {
      businessId,
      saved: !!row,
      type: p.type,
      typeLabel: labelText(PROGRAM_TYPE_LABEL[p.type as ProgramType]),
      active: p.active,
      name: p.name,
      stampThreshold: p.stampThreshold,
      stampReward: p.stampReward,
      earnRateBp: p.earnRateBp,
      minSpend: p.minSpend,
      discountRateBp: p.discountRateBp,
      discountCap: p.discountCap,
      discountFrequency: p.discountFrequency,
      discountFrequencyLabel: labelText(FREQUENCY_LABEL[p.discountFrequency as keyof typeof FREQUENCY_LABEL]) ?? p.discountFrequency,
      expiryDays: p.expiryDays,
      codeFormat: p.codeFormat,
      cardTitle: p.cardTitle,
      updatedByName: p.updatedByName,
      updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : null,
      canEdit: this.canManage(access, businessId),
      smsEnabled: this.sms.enabled,
    };
  }

  // -------------------------------------------------------------------------
  // Program
  // -------------------------------------------------------------------------

  program(access: Access, businessId: string) {
    requireLoyalty(access, LOYALTY_ALL);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId);
      const row = await this.programOf(tx, businessId);
      return { ...this.programView(access, businessId, row), products: await loyaltyProducts(tx, businessId, row?.type ?? DEFAULT_RULES.type) };
    });
  }

  saveProgram(access: Access, dto: SaveProgramDto) {
    requireLoyalty(access, MANAGE);
    if (!this.canManage(access, dto.businessId)) throw new ForbiddenException('Sadakat programını işletmenin tamamında sadakat yönetme yetkisi olan kişi değiştirir.');
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId, MANAGE);
      const actor = await actorName(tx, access);
      await lockRules(tx, access.accountId, dto.businessId);
      const cur = await this.programOf(tx, dto.businessId);
      const data = {
        type: dto.type,
        active: dto.active,
        name: dto.name.trim(),
        stampThreshold: dto.stampThreshold ?? cur?.stampThreshold ?? DEFAULT_RULES.stampThreshold,
        stampReward: dto.stampReward?.trim() || cur?.stampReward || DEFAULT_RULES.stampReward,
        earnRateBp: dto.earnRateBp ?? cur?.earnRateBp ?? DEFAULT_RULES.earnRateBp,
        minSpend: dto.minSpend ?? cur?.minSpend ?? 0,
        discountRateBp: dto.discountRateBp ?? cur?.discountRateBp ?? DEFAULT_RULES.discountRateBp,
        discountCap: dto.discountCap !== undefined ? dto.discountCap : (cur?.discountCap ?? null),
        discountFrequency: dto.discountFrequency ?? cur?.discountFrequency ?? 'UNLIMITED',
        expiryDays: dto.expiryDays !== undefined ? dto.expiryDays : (cur?.expiryDays ?? null),
        codeFormat: dto.codeFormat ?? cur?.codeFormat ?? 'QR',
        cardTitle: dto.cardTitle !== undefined ? dto.cardTitle?.trim() || null : (cur?.cardTitle ?? null),
        updatedById: access.membershipId,
        updatedByName: actor,
      };
      // Program türü değişince eski bakiyeler başka birimde kalır: üye varken tür değiştirilmez.
      const locked = cur && cur.type !== dto.type ? await unitLocked(tx, dto.businessId) : null;
      if (locked === 'BRANCH') throw new ConflictException(UNIT_BRANCH);
      if (locked) {
        throw new ConflictException('Bakiyesi olan üyeler varken program türü değiştirilemez. Önce bakiyeleri kullandırın ya da sıfırlayın.');
      }
      const row = cur
        ? await tx.loyaltyProgram.update({ where: { id: cur.id }, data })
        : await tx.loyaltyProgram.create({ data: { ...data, accountId: access.accountId, businessId: dto.businessId } });
      if (cur && cur.type !== dto.type) await pauseTiers(tx, { accountId: access.accountId, businessId: dto.businessId, membershipId: access.membershipId, name: actor });
      const scope = await saveScope(tx, { accountId: access.accountId, businessId: dto.businessId, membershipId: access.membershipId, name: actor }, dto);
      await audit(tx, access, { action: 'loyalty.program_saved', entityType: 'LOYALTY_PROGRAM', entityId: row.id, meta: { earnScope: scope.earn, rewardScope: scope.reward, type: row.type, active: row.active, name: row.name, stampThreshold: row.stampThreshold, earnRateBp: row.earnRateBp, minSpend: row.minSpend, discountRateBp: row.discountRateBp, discountCap: row.discountCap, discountFrequency: row.discountFrequency, expiryDays: row.expiryDays, ...(cur ? changed(cur, row, AUDITED_RULES) : {}) } });
      return { ...this.programView(access, dto.businessId, row), products: await loyaltyProducts(tx, dto.businessId, row.type) };
    });
  }

  private async tiersView(tx: Tx, access: Access, businessId: string, program: BranchedProgram | null) {
    const programBranchId = program?.programBranchId ?? null;
    const row = await tierRow(tx, businessId, programBranchId);
    const tiers = (row?.tiers ?? []) as unknown as Tier[];
    const manager = this.canManageProgram(access, businessId, programBranchId);
    const counts = tiers.map(() => 0);
    if (manager && tiers.length) {
      const spends = await tierSpends(tx, { accountId: access.accountId, businessId, programBranchId }, null, row!.resetMonths);
      const members = await tx.loyaltyMember.findMany({ where: { businessId, deletedAt: null, archivedAt: null, ...(programBranchId ? { branchWallets: { some: { branchId: programBranchId } } } : {}) }, select: { id: true } });
      for (const m of members) counts[tierIndex(tiers, spends.get(m.id) ?? 0)]++;
    }
    return {
      businessId,
      branchId: programBranchId,
      programType: program?.type ?? null,
      supported: !!program && tiersApply(program.type),
      enabled: !!row?.enabled,
      resetMonths: row?.resetMonths ?? null,
      items: tiers.map((x, i) => ({ ...x, members: manager ? counts[i] : null })),
      updatedByName: row?.createdByName ?? null,
      updatedAt: row?.validFrom.toISOString() ?? null,
      canEdit: manager,
      /** Kademesi değişmek üzere olan üyeler `tiers/moves` ucundan okunur. */
      moves: manager && !!row?.enabled && !!program && tiersApply(program.type),
    };
  }

  /** Şube verildiyse o şubenin kendi programı; başka işletmenin şubesinde ya da ortak programda program yoktur. */
  private async tierProgram(tx: Tx, businessId: string, branchId?: string) {
    const program = await this.programOf(tx, businessId, branchId);
    if (branchId && program?.programBranchId !== branchId) throw new ConflictException({ statusCode: 409, code: 'NO_OWN_PROGRAM', message: NO_OWN_PROGRAM });
    return program;
  }

  /** Kademeler ve (sadakat yönetene) kademedeki üye sayısı. */
  tiers(access: Access, { businessId, branchId }: TiersQueryDto) {
    requireLoyalty(access, LOYALTY_ALL);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId);
      return this.tiersView(tx, access, businessId, await this.tierProgram(tx, businessId, branchId));
    });
  }

  /** Bir ay içinde kademesi düşecek ve bir alışverişte yükselecek üyeler. */
  tierMoves(access: Access, { businessId, branchId }: TiersQueryDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId, MANAGE);
      const program = await this.tierProgram(tx, businessId, branchId);
      const programBranchId = program?.programBranchId ?? null;
      if (!this.canManageProgram(access, businessId, programBranchId)) throw new ForbiddenException('İşletmenin sadakat yetkisi gerekli.');
      const set = program && tiersApply(program.type) ? await tierSetAt(tx, program) : null;
      if (!set) return { days: AHEAD_DAYS, fallingTotal: 0, nearTotal: 0, falling: [], near: [] };
      const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
      return loadTierMoves(tx, { accountId: access.accountId, businessId, programBranchId }, set, timezone);
    }, { timeoutMs: 20_000 });
  }

  saveTiers(access: Access, dto: SaveTiersDto) {
    requireLoyalty(access, MANAGE);
    if (!this.canManageProgram(access, dto.businessId, dto.branchId)) throw new ForbiddenException('Sadakat programını işletmenin tamamında sadakat yönetme yetkisi olan kişi değiştirir.');
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId, MANAGE);
      // İki yönetici aynı anda kaydederse ikincisi birincinin yazdığını okur; tür ve şube programı arada değişmez.
      await lockRules(tx, access.accountId, dto.businessId);
      const program = await this.tierProgram(tx, dto.businessId, dto.branchId);
      const branchId = program?.programBranchId ?? null;
      const row = await tierRow(tx, dto.businessId, branchId);
      const items = dto.items ? cleanTiers(dto.items) : ((row?.tiers ?? []) as unknown as Tier[]);
      if (dto.enabled) {
        if (!program || !tiersApply(program.type)) throw new ConflictException({ statusCode: 409, code: 'TIERS_NOT_SUPPORTED', message: 'Kademe yalnız para puan ve yüzde indirim programında kullanılır.' });
        if (!items.length) throw new BadRequestException('En az bir kademe yazın.');
        if (program.type === 'POINTS' && items.some((x) => x.rateBp > 5_000)) throw new BadRequestException('Para puanda kademe oranı en çok %50 olabilir.');
      }
      const next = { enabled: dto.enabled, resetMonths: dto.resetMonths !== undefined ? dto.resetMonths : (row?.resetMonths ?? null), tiers: items };
      await writeTiers(tx, { accountId: access.accountId, businessId: dto.businessId, membershipId: access.membershipId, name: await actorName(tx, access) }, branchId, next);
      await audit(tx, access, { action: 'loyalty.tiers_saved', entityType: 'LOYALTY_PROGRAM', entityId: program?.id ?? dto.businessId, meta: { ...next, branchId, ...(row ? { ...changed({ enabled: row.enabled, resetMonths: row.resetMonths }, { enabled: next.enabled, resetMonths: next.resetMonths }), ...changeRows(tierChanges(row.tiers as unknown as Tier[], items)) } : {}) } });
      return this.tiersView(tx, access, dto.businessId, program);
    });
  }

  // -------------------------------------------------------------------------
  // Üyeler
  // -------------------------------------------------------------------------

  /** Süresi dolan bakiyeyi düşer (üye açıldığında, kazanımda, kullanımda ve raporda). */
  private async expire(tx: Tx, program: BranchedProgram | null, raw: LoyaltyMember, now = new Date()): Promise<PooledMember> {
    const due = (m: PooledMember) => !!program?.expiryDays && m.balance > 0 && !!m.lastActivityAt && !m.deletedAt && m.lastActivityAt.getTime() + program.expiryDays * 86_400_000 <= now.getTime();
    let member = await pooled(tx, raw, program?.programBranchId ?? null);
    if (!program || !due(member)) return member;
    // İki ekran aynı anda açılırsa bakiye bir kez düşer.
    member = await pooled(tx, await lockedMember(tx, raw), program.programBranchId);
    if (!due(member)) return member;
    await applyTx(tx, member, { kind: 'EXPIRE', points: -member.balance, note: `${program.expiryDays} gün hareketsiz kaldı`, createdByName: 'Sistem' });
    return pooled(tx, (await tx.loyaltyMember.findUnique({ where: { id: member.id } })) as LoyaltyMember, member.programBranchId);
  }

  private memberView(access: Access, m: LoyaltyMember, program: LoyaltyProgram | null, partyName?: string | null) {
    const full = this.canManage(access, m.businessId) || access.has('LOYALTY_MANAGE');
    const rules = program ? rulesOf(program) : null;
    return {
      id: m.id,
      businessId: m.businessId,
      code: m.code,
      name: m.name,
      // Yalnızca sadakat yöneten tam telefonu görür; kasadaki personel gizli görür.
      phone: full ? formatMobile(m.phone) : maskMobile(m.phone),
      hasPhone: !!m.phone,
      phoneVerifiedAt: m.phoneVerifiedAt?.toISOString() ?? null,
      consentAt: m.consentAt.toISOString(),
      partyId: full ? m.partyId : null,
      partyName: full ? (partyName ?? null) : null,
      balance: m.balance,
      available: rules ? available(rules, m.balance) : 0,
      earnedTotal: m.earnedTotal,
      redeemedTotal: m.redeemedTotal,
      visitCount: m.visitCount,
      lastVisitAt: m.lastVisitAt?.toISOString() ?? null,
      expiresAt: program?.expiryDays && m.lastActivityAt && m.balance > 0 ? new Date(m.lastActivityAt.getTime() + program.expiryDays * 86_400_000).toISOString() : null,
      note: full ? m.note : null,
      archivedAt: m.archivedAt?.toISOString() ?? null,
      frozenAt: m.frozenAt?.toISOString() ?? null,
      frozenReason: full ? m.frozenReason : null,
      deleted: !!m.deletedAt,
      createdByName: m.createdByName,
      createdAt: m.createdAt.toISOString(),
    };
  }

  private async partyNames(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((i): i is string => !!i))];
    if (!list.length) return new Map<string, string>();
    return new Map((await tx.ledgerParty.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  }

  /**
   * Üye listesi. Sadakat yöneten kişi bütün üyeleri görür; yalnızca puan
   * veren personel ad, telefon ya da kart koduyla arar (en az 3 karakter,
   * en çok 10 sonuç): kişisel veriler göz atılarak listelenmez.
   */
  members(access: Access, q: MemberQueryDto) {
    requireLoyalty(access, LOYALTY_ALL);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, q.businessId);
      if (q.branchId && (await coveredBranch(tx, access, q.branchId, LOYALTY_ALL)).businessId !== q.businessId) throw new BadRequestException('Şube bu işletmede değil.');
      const manager = await coversAnyBranch(tx, access, q.businessId, MANAGE);
      const term = q.q?.trim() ?? '';
      if (!manager && term.length < 3) return { total: 0, items: [], searchOnly: true };
      const where: Prisma.LoyaltyMemberWhereInput = {
        businessId: q.businessId,
        deletedAt: null,
        archivedAt: q.archived ? { not: null } : null,
        ...(q.phoneVerified === 'yes' ? { phoneVerifiedAt: { not: null } } : q.phoneVerified === 'no' ? { phoneHash: { not: null }, phoneVerifiedAt: null } : {}),
        ...memberWhere(term),
      };
      const orderBy: Prisma.LoyaltyMemberOrderByWithRelationInput[] =
        q.sort === 'name' ? [{ name: 'asc' }] : q.sort === 'balance' ? [{ balance: 'desc' }] : q.sort === 'visits' ? [{ visitCount: 'desc' }] : [{ lastVisitAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }];
      const limit = manager ? (q.limit ?? 50) : Math.min(q.limit ?? 10, 10);
      const [total, rows, program] = await Promise.all([
        tx.loyaltyMember.count({ where }),
        tx.loyaltyMember.findMany({ where, orderBy, take: limit, skip: manager ? (q.offset ?? 0) : 0 }),
        this.programOf(tx, q.businessId, q.branchId),
      ]);
      const parties = await this.partyNames(tx, rows.map((r) => r.partyId));
      const own = await branchBalances(tx, q.businessId, rows.map((r) => r.id));
      const items = await Promise.all(rows.map(async (r) => ({ ...this.memberView(access, await pooled(tx, r, program?.programBranchId ?? null), program, r.partyId ? parties.get(r.partyId) : null), branchBalances: own.get(r.id) ?? [] })));
      return { total, items, searchOnly: !manager, phoneVerification: true };
    });
  }

  async loadMember(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[] = LOYALTY_ALL) {
    const m = await tx.loyaltyMember.findUnique({ where: { id } });
    if (!m || m.deletedAt) throw new NotFoundException('Üye bulunamadı.');
    await this.assertBusiness(tx, access, m.businessId, perms);
    return m;
  }

  member(access: Access, id: string) {
    requireLoyalty(access, LOYALTY_ALL);
    return this.db.run(access, async (tx) => {
      const program = await this.programOf(tx, (await this.loadMember(tx, access, id)).businessId);
      const m = await this.expire(tx, program, await this.loadMember(tx, access, id));
      // Süresi dolan şube bakiyesi de gösterilmeden düşülür.
      for (const b of (await branchBalances(tx, m.businessId, [id])).get(id) ?? []) await this.expire(tx, await this.programOf(tx, m.businessId, b.branchId), m);
      const manager = await coversAnyBranch(tx, access, m.businessId, MANAGE);
      const txs = await tx.loyaltyTransaction.findMany({ where: { memberId: id }, orderBy: { createdAt: 'desc' }, take: manager ? 50 : 5 });
      const branches = await this.branchNames(tx, txs.map((t) => t.branchId));
      const parties = await this.partyNames(tx, [m.partyId]);
      return {
        ...this.memberView(access, m, program, m.partyId ? parties.get(m.partyId) : null),
        program: this.programView(access, m.businessId, program),
        tier: program ? (await withTier(tx, program, id)).tier : null,
        branchBalances: (await branchBalances(tx, m.businessId, [id])).get(id) ?? [],
        transactions: txs.map((t) => this.txView(t, branches)),
      };
    });
  }

  private async branchNames(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((i): i is string => !!i))];
    if (!list.length) return new Map<string, string>();
    return new Map((await tx.branch.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
  }

  private txView(t: Prisma.LoyaltyTransactionGetPayload<object>, branches: Map<string, string>, memberName?: string) {
    return {
      id: t.id,
      memberId: t.memberId,
      memberName: memberName ?? null,
      kind: t.kind,
      points: t.points,
      amount: t.amount,
      branchId: t.branchId,
      branchName: t.branchId ? (branches.get(t.branchId) ?? null) : null,
      fromSale: !!t.saleId,
      programBranchId: t.programBranchId,
      source: sourceOf(t),
      verifiedBy: t.verifiedBy,
      note: noteText(t.note),
      reversed: !!t.reversedAt,
      createdByName: labelText(t.createdByName),
      createdAt: t.createdAt.toISOString(),
    };
  }

  private async phoneFields(tx: Tx, businessId: string, raw: string | null | undefined, exceptId?: string) {
    if (raw === undefined) return {};
    if (raw === null || !raw.trim()) return { phone: null, phoneHash: null };
    const phone = normalizeMobile(raw);
    if (!phone) throw new BadRequestException('Telefon numarası bir cep telefonu olmalı (05xx xxx xx xx).');
    const phoneHash = phoneRefHash(phone);
    const other = await tx.loyaltyMember.findFirst({ where: { businessId, phoneHash, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (other) throw new ConflictException({ statusCode: 409, code: 'MEMBER_PHONE_IN_USE', message: 'Bu telefonla kayıtlı bir üye var.', memberId: other.id });
    return { phone, phoneHash };
  }

  private async validParty(tx: Tx, businessId: string, partyId: string | null | undefined) {
    if (!partyId) return partyId === undefined ? undefined : null;
    const p = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { businessId: true, isCustomer: true } });
    if (!p || p.businessId !== businessId) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
    if (!p.isCustomer) throw new BadRequestException('Üye yalnızca müşteri cari kartına bağlanır.');
    return partyId;
  }

  /**
   * Üyeliğin açıldığı şube (prim hedefinde şube toplamı için). Verilen şube
   * kişinin yetki alanında ve bu işletmede olmalı. Verilmezse kişinin bu
   * işletmede sadakat yetkisi olan tek bir etkin şubesi varsa o yazılır;
   * birden çoksa ya da hiç yoksa boş kalır (tahmin edilmez).
   */
  private async joinBranch(tx: Tx, access: Access, businessId: string, branchId: string | undefined): Promise<string | null> {
    if (branchId) {
      const b = await coveredBranch(tx, access, branchId, LOYALTY_ALL, { active: true });
      if (b.businessId !== businessId) throw new BadRequestException('Şube bu işletmede değil.');
      return b.id;
    }
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
    const mine = branches.filter((b) => LOYALTY_ALL.some((perm) => access.coversBranch(perm, b)));
    return mine.length === 1 ? mine[0].id : null;
  }

  createMember(access: Access, dto: CreateMemberDto) {
    requireLoyalty(access, LOYALTY_ALL);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      const program = await this.programOf(tx, dto.businessId);
      const phone = await this.phoneFields(tx, dto.businessId, dto.phone ?? null);
      const manager = await coversAnyBranch(tx, access, dto.businessId, MANAGE);
      const partyId = manager ? await this.validParty(tx, dto.businessId, dto.partyId) : null;
      const actor = await actorName(tx, access);
      const branchId = await this.joinBranch(tx, access, dto.businessId, dto.branchId);
      let row: LoyaltyMember | null = null;
      for (let i = 0; i < 5 && !row; i++) {
        const code = newMemberCode();
        if (await tx.loyaltyMember.findUnique({ where: { businessId_code: { businessId: dto.businessId, code } }, select: { id: true } })) continue;
        row = await tx.loyaltyMember.create({
          data: {
            accountId: access.accountId,
            businessId: dto.businessId,
            code,
            name: dto.name.trim(),
            ...phone,
            consentAt: new Date(),
            partyId: partyId ?? null,
            note: manager ? dto.note?.trim() || null : null,
            lastActivityAt: new Date(),
            createdById: access.membershipId,
            createdByName: actor,
            branchId,
          },
        });
      }
      if (!row) throw new ConflictException('Kart kodu üretilemedi, yeniden deneyin.');
      await audit(tx, access, { action: 'loyalty.member_created', entityType: 'LOYALTY_MEMBER', entityId: row.id, meta: { code: row.code, hasPhone: !!row.phone, partyLinked: !!row.partyId } });
      return this.memberView(access, row, program);
    });
  }

  updateMember(access: Access, id: string, dto: UpdateMemberDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      // Numara değişecekse üyeyi adisyona yazmakta olanlar beklenir: yazdıkları, eski numaranın süresinde kalsın.
      const found = await this.loadMember(tx, access, id, MANAGE);
      const cards = dto.phone === undefined ? [] : await lockMemberCards(tx, found);
      const m = await (dto.phone === undefined ? lockedMember : lockedForErase)(tx, found);
      if (m.deletedAt) throw new NotFoundException('Üye bulunamadı.');
      const phone = await this.phoneFields(tx, m.businessId, dto.phone, id);
      if (phone.phoneHash !== undefined && phone.phoneHash !== m.phoneHash) {
        await keepOldPhone(tx, m);
        // Yalnız üye koduyla açılan kart üyenindir; aynı telefonlu öteki kart başkasında olabilir.
        await setCardOwner(tx, cards.filter((c) => c.number === m.code).map((c) => c.id), { phone: phone.phone });
      }
      const partyId = await this.validParty(tx, m.businessId, dto.partyId);
      const row = await tx.loyaltyMember.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...phone,
          ...(phone.phoneHash !== undefined && phone.phoneHash !== m.phoneHash ? { phoneVerifiedAt: null } : {}),
          ...(partyId !== undefined ? { partyId } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
        },
      });
      await audit(tx, access, { action: 'loyalty.member_updated', entityType: 'LOYALTY_MEMBER', entityId: id, meta: { code: row.code, phoneChanged: dto.phone !== undefined, partyChanged: partyId !== undefined } });
      const parties = await this.partyNames(tx, [row.partyId]);
      return this.memberView(access, row, await this.programOf(tx, m.businessId), row.partyId ? parties.get(row.partyId) : null);
    });
  }

  setArchived(access: Access, id: string, archived: boolean) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const m = await this.loadMember(tx, access, id, MANAGE);
      const row = await tx.loyaltyMember.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'loyalty.member_archived', entityType: 'LOYALTY_MEMBER', entityId: id, meta: { code: m.code, archived } });
      return this.memberView(access, row, await this.programOf(tx, m.businessId));
    });
  }

  /**
   * Üyeyi siler: ad, telefon, not ve cari bağlantısı silinir, kayıt
   * anonimleşir; aynı kişinin rezervasyon adları, misafir ve engel notu da silinir; hareketler tutarlarıyla kalır (raporlar bozulmaz), notları
   * silinir. Bu üyeyle eşleşen fişlerin müşteri alanı da boşaltılır.
   */
  async deleteMember(access: Access, id: string) {
    requireLoyalty(access, MANAGE);
    // Üyeyi beklerken başka adisyona yazılan iz, o adisyon üyeden önce kilitlensin diye baştan aranır.
    for (let attempt = 0; attempt < 3; attempt++) {
      const done = await this.eraseMember(access, id).catch((e: unknown) => {
        if (e instanceof TraceAdded) return null;
        throw e;
      });
      if (done) return done;
    }
    throw new DatabaseBusy();
  }

  private eraseMember(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const m = await this.loadMember(tx, access, id, MANAGE);
      // Kilit sırası kasayla aynı: önce rezervasyon ve adisyonlar, sonra satışlar, puan hareketleri, kiosk girişi ve üye (bkz. reservations/guests `lockTrail`).
      const added = await forgetMemberGuest(tx, { accountId: access.accountId, userId: access.userId, name: await actorName(tx, access) }, m);
      await forgetMemberHomes(tx, access.accountId, id);
      await setCardOwner(tx, (await lockMemberCards(tx, m)).map((c) => c.id), { phone: null, holderName: null });
      await tx.loyaltyTransaction.updateMany({ where: { memberId: id }, data: { note: null } });
      const kiosk = { OR: [{ memberId: id }, ...(m.phoneHash ? [{ accountId: m.accountId, phoneHash: m.phoneHash }] : [])] };
      await tx.posKioskMember.deleteMany({ where: kiosk });
      // Puan geri alma hareketten, kiosk girişten sonra üyeyi kilitler; üye bu yüzden ikisinin ardından gelir.
      const held = await lockedForErase(tx, m);
      if (held.deletedAt) throw new NotFoundException('Üye bulunamadı.');
      if (held.phoneHash !== m.phoneHash || (await added()) || (await tx.posKioskMember.count({ where: kiosk })) || (await tx.mobileOrder.count({ where: { memberId: id, homeCipher: { not: null } } }))) throw new TraceAdded();
      await tx.loyaltyMemberPhone.deleteMany({ where: { memberId: id } });
      // Puan kullanma önce üyeyi, sonra kodunu kilitler.
      await tx.loyaltyRedeemCode.deleteMany({ where: { memberId: id } });
      // Doğum günü, doğum yılı ve cinsiyet de kişisel veridir.
      await tx.mobileMemberProfile.deleteMany({ where: { memberId: id } });
      // Uygulamadan gönderdiği öneri şikâyet kaydı olarak kalır, kişiyle bağı kopar.
      await tx.posComplaint.updateMany({ where: { memberId: id }, data: { memberId: null } });
      await tx.loyaltyMember.update({
        where: { id },
        data: { name: DELETED_NAME, phone: null, phoneHash: null, phoneVerifiedAt: null, note: null, partyId: null, deletedAt: new Date(), archivedAt: m.archivedAt ?? new Date() },
      });
      await audit(tx, access, { action: 'loyalty.member_deleted', entityType: 'LOYALTY_MEMBER', entityId: id, meta: { code: m.code } });
      return { id, deleted: true };
    });
  }

  // -------------------------------------------------------------------------
  // Puan verme ve ödül
  // -------------------------------------------------------------------------

  /** İşlemi yapanın üye ve şube üstündeki yetkisi; üyenin durumuna bakmaz. */
  private async operateScope(tx: Tx, access: Access, memberId: string, branchId: string) {
    const m = await this.loadMember(tx, access, memberId);
    const branch = await coveredBranch(tx, access, branchId, LOYALTY_ALL, { active: true });
    if (branch.businessId !== m.businessId) throw new BadRequestException('Şube bu üyenin işletmesinde değil.');
    return { m, branch };
  }

  private async operateContext(tx: Tx, access: Access, memberId: string, branchId: string) {
    const scope = await this.operateScope(tx, access, memberId, branchId);
    const branch = scope.branch;
    const m = await lockedMember(tx, scope.m);
    if (m.archivedAt) throw new ConflictException('Üye arşivde.');
    if (m.frozenAt) throw new ConflictException({ statusCode: 409, code: 'MEMBER_FROZEN', message: 'Üyenin hesabı donduruldu; puan verilemez ve ödül kullanılamaz.' });
    const base = await this.programOf(tx, m.businessId, branch.id);
    if (!base?.active) throw new ConflictException({ statusCode: 409, code: 'PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
    const member = await this.expire(tx, base, m);
    const program = await withTier(tx, base, m.id);
    return { member, branch, program, rules: rulesOf(program) };
  }

  /** Yanıtı kaybolan kazanım ya da kullanım: ilk hareket ve üyenin şimdiki durumu. */
  private async repeated(tx: Tx, access: Access, memberId: string, branchId: string, request: RequestKey | undefined) {
    if (!request) return null;
    const { m, branch } = await this.operateScope(tx, access, memberId, branchId);
    if (!(await seenRequest(tx, access, request))) return null;
    const old = await tx.loyaltyTransaction.findUnique({ where: { id: request.id } });
    if (!old || old.reversedAt) return requestReused();
    // Üye yeniden okunur: ilk istek beklenirken bakiyesi değişmiştir.
    const base = await this.programOf(tx, m.businessId, branch.id);
    const now = await pooled(tx, await this.loadMember(tx, access, memberId), base?.programBranchId ?? null);
    return { member: this.memberView(access, now, base && (await withTier(tx, base, m.id))), transaction: this.txView(old, new Map([[branch.id, branch.name]])), duplicate: true };
  }

  /** Personel ekranından puan ya da damga verir (kasası bağlı olmayan ya da müşteri alanı gönderilmeyen satış için). */
  earn(access: Access, memberId: string, dto: EarnDto) {
    requireLoyalty(access, LOYALTY_ALL);
    const request = requestKey(access, ['loyalty-earn', memberId], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const old = await this.repeated(tx, access, memberId, dto.branchId, request);
      if (old) return old;
      const { member, branch, program, rules } = await this.operateContext(tx, access, memberId, dto.branchId);
      if (!qualifies(rules, dto.amount)) throw new BadRequestException(tmsg('En az {tutar} TL harcamada puan verilir.', { tutar: (rules.minSpend / 100).toLocaleString('tr-TR') }));
      const points = earnFor(rules, dto.amount);
      const actor = await actorName(tx, access);
      const t = await applyTx(tx, member, { id: request?.id, kind: 'EARN', points, amount: dto.amount, branchId: branch.id, note: dto.note?.trim() || null, createdById: access.membershipId, createdByName: actor, earnRule: earnRuleOf(program) });
      await audit(tx, access, { action: 'loyalty.points_earned', entityType: 'LOYALTY_MEMBER', entityId: member.id, meta: { code: member.code, branchName: branch.name, amount: dto.amount, points, type: program.type }, request });
      const fresh = await pooled(tx, (await tx.loyaltyMember.findUnique({ where: { id: member.id } })) as LoyaltyMember, member.programBranchId);
      return { member: this.memberView(access, fresh, program), transaction: this.txView(t, new Map([[branch.id, branch.name]])) };
    }));
  }

  /** Ödül kullanımı için üyenin telefonuna tek kullanımlık kod gönderir. */
  async sendCode(access: Access, memberId: string, dto: SendCodeDto) {
    requireLoyalty(access, LOYALTY_ALL);
    if (!this.sms.enabled) throw new ConflictException({ statusCode: 409, code: 'SMS_DISABLED', message: 'SMS gönderimi kapalı. Üyenin kart kodunu girerek doğrulayın.' });
    const { phone, code, id, businessName, lang } = await this.db.run(access, async (tx) => {
      const { member } = await this.operateContext(tx, access, memberId, dto.branchId);
      if (!member.phone) throw new BadRequestException('Üyenin telefonu kayıtlı değil. Kart koduyla doğrulayın.');
      const recent = await tx.loyaltyRedeemCode.findMany({ where: { memberId, createdAt: { gte: new Date(Date.now() - 3_600_000) } }, orderBy: { createdAt: 'desc' } });
      const wait = recent[0] ? recent[0].createdAt.getTime() + CODE_COOLDOWN_MS - Date.now() : 0;
      if (wait > 0) throw new HttpException({ statusCode: 429, code: 'CODE_COOLDOWN', message: tmsg('Yeni kod için {saniye} saniye bekleyin.', { saniye: Math.ceil(wait / 1000) }) }, HttpStatus.TOO_MANY_REQUESTS);
      if (recent.length >= CODES_PER_HOUR) throw new HttpException({ statusCode: 429, code: 'CODE_LIMIT', message: 'Bu üyeye bir saatte en fazla 5 kod gönderilir. Kart koduyla doğrulayın.' }, HttpStatus.TOO_MANY_REQUESTS);
      const row = await tx.loyaltyRedeemCode.create({ data: { accountId: access.accountId, memberId, codeHash: 'pending', expiresAt: new Date(Date.now() + CODE_TTL_MS) } });
      const code = newPhoneCode();
      await tx.loyaltyRedeemCode.update({ where: { id: row.id }, data: { codeHash: codeHash(row.id, code) } });
      await audit(tx, access, { action: 'loyalty.code_sent', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: member.code } });
      const business = await tx.business.findUnique({ where: { id: member.businessId }, select: { name: true } });
      return { phone: member.phone, code, id: row.id, businessName: business?.name ?? '', lang: await accountLanguage(tx, access.accountId) };
    });
    try {
      const name = asciiOnly(businessName).trim().slice(0, 40) || 'Sadakat';
      await this.sms.send({ to: phone, text: smsText(t(lang, '{isletme} odul kodunuz: {kod}. Kod 5 dakika gecerlidir, yalnizca kasada soyleyin.', { isletme: name, kod: code }), lang) });
    } catch (e) {
      await this.db.run(access, (tx) => tx.loyaltyRedeemCode.update({ where: { id }, data: { usedAt: new Date() } }));
      throw new ConflictException({ statusCode: 409, code: 'SMS_FAILED', message: e instanceof SmsSendError ? 'SMS gönderilemedi. Kart koduyla doğrulayın.' : 'SMS gönderilemedi.' });
    }
    return { sent: true, expiresInSeconds: CODE_TTL_MS / 1000 };
  }

  /** Yanlış deneme sayısı yazılsın diye hata fırlatılmaz, döndürülür (işlem geri alınmaz). */
  private async verify(tx: Tx, member: LoyaltyMember, v: RedeemDto['verification']): Promise<'SMS' | 'CARD' | Error> {
    if (v.method === 'CARD') {
      if (normalizeMemberCode(v.code) !== member.code) return new BadRequestException({ statusCode: 400, code: 'WRONG_CODE', message: 'Kart kodu bu üyenin kodu değil.' });
      return 'CARD';
    }
    const row = await checkRedeemCode(tx, member.id, v.code);
    if (row instanceof Error) return row;
    const spent = await spendRedeemCode(tx, member.id, row.id);
    if (spent instanceof Error) return spent;
    return 'SMS';
  }

  /** Ödül ya da indirim kullandırır. Üyenin SMS kodu ya da kart koduyla doğrulanır. */
  async redeem(access: Access, memberId: string, dto: RedeemDto) {
    requireLoyalty(access, LOYALTY_ALL);
    // Doğrulama kodu özete girmez: harcanmış kod işlem geçmişinde iz bırakmaz.
    const request = requestKey(access, ['loyalty-redeem', memberId, dto.verification.method], { ...dto, verification: undefined } as { clientRequestId?: string | null });
    const result = await refuseReused(request, this.db.run(access, async (tx) => {
      const old = await this.repeated(tx, access, memberId, dto.branchId, request);
      if (old) return { ...old, discount: old.transaction.kind === 'REDEEM' && !old.transaction.points ? old.transaction.amount : null };
      const { member, branch, program, rules } = await this.operateContext(tx, access, memberId, dto.branchId);
      // Yanlış kod denemesi sayılsın diye hata burada fırlatılmaz; işlem kaydedildikten sonra döner.
      const verifiedBy = await this.verify(tx, member, dto.verification);
      if (verifiedBy instanceof Error) return verifiedBy;
      let points = 0;
      let amount: number | null = null;
      let note = dto.note?.trim() || null;
      if (rules.type === 'STAMP') {
        if (member.balance < rules.stampThreshold) throw new ConflictException({ statusCode: 409, code: 'NOT_ENOUGH', message: tmsg('Ödül için {gereken} damga gerekir; üyenin {bakiye} damgası var.', { gereken: rules.stampThreshold, bakiye: member.balance }) });
        points = -rules.stampThreshold;
        note = note ?? program.stampReward;
      } else if (rules.type === 'POINTS') {
        const use = dto.points ?? member.balance;
        if (use <= 0 || use > member.balance) throw new ConflictException({ statusCode: 409, code: 'NOT_ENOUGH', message: tmsg('Üyenin kullanılabilir puanı {tutar} TL.', { tutar: (member.balance / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) }) });
        points = -use;
        amount = use;
      } else {
        if (!dto.amount) throw new BadRequestException('İndirim için alışveriş tutarı girilmeli.');
        if (!qualifies(rules, dto.amount)) throw new BadRequestException(tmsg('İndirim en az {tutar} TL harcamada geçerli.', { tutar: (rules.minSpend / 100).toLocaleString('tr-TR') }));
        if (rules.discountFrequency !== 'UNLIMITED') {
          const last = await tx.loyaltyTransaction.findMany({ where: { memberId, programBranchId: member.programBranchId, kind: 'REDEEM', points: 0, reversedAt: null, createdAt: { gte: new Date(Date.now() - 32 * 86_400_000) } }, select: { createdAt: true } });
          if (last.some((t) => sameWindow(rules.discountFrequency, t.createdAt, new Date(), branch.tz))) {
            throw new ConflictException({ statusCode: 409, code: 'FREQUENCY_LIMIT', message: FREQUENCY_LIMIT_MESSAGE[rules.discountFrequency as keyof typeof FREQUENCY_LIMIT_MESSAGE] });
          }
        }
        amount = discountFor(rules, dto.amount);
        note = note ?? `${(dto.amount / 100).toLocaleString('tr-TR')} TL alışverişte %${rules.discountRateBp / 100} indirim`;
      }
      const actor = await actorName(tx, access);
      const t = await applyTx(tx, member, { id: request?.id, kind: 'REDEEM', points, amount, branchId: branch.id, verifiedBy, note, createdById: access.membershipId, createdByName: actor });
      await audit(tx, access, { action: 'loyalty.reward_redeemed', entityType: 'LOYALTY_MEMBER', entityId: member.id, meta: { code: member.code, branchName: branch.name, type: program.type, points, amount, verifiedBy }, request });
      const fresh = await pooled(tx, (await tx.loyaltyMember.findUnique({ where: { id: member.id } })) as LoyaltyMember, member.programBranchId);
      return { member: this.memberView(access, fresh, program), transaction: this.txView(t, new Map([[branch.id, branch.name]])), discount: rules.type === 'DISCOUNT' ? amount : null };
    }));
    if (result instanceof Error) throw result;
    return result;
  }

  adjust(access: Access, memberId: string, dto: AdjustDto) {
    requireLoyalty(access, MANAGE);
    const request = requestKey(access, ['loyalty-adjust', memberId], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const loaded = await this.loadMember(tx, access, memberId, MANAGE);
      if (!this.canManage(access, loaded.businessId)) throw new ForbiddenException('Bakiyeyi işletmenin tamamında sadakat yönetme yetkisi olan kişi düzeltir.');
      const own = dto.branchId ? await this.programOf(tx, loaded.businessId, dto.branchId) : null;
      if (request && (await seenRequest(tx, access, request))) {
        // İlk istek ya hemen işlendi ya da ikinci yöneticinin onayına düştü; tekrar ikisini de değiştirmez.
        const asked = await tx.loyaltyAdjustRequest.findUnique({ where: { id: request.id } });
        const now = await pooled(tx, await this.loadMember(tx, access, memberId, MANAGE), own?.programBranchId ?? null);
        return { ...this.memberView(access, now, own ?? (await this.programOf(tx, loaded.businessId))), ...(asked ? { adjustRequest: { id: asked.id, status: asked.status, points: asked.points } } : {}), duplicate: true };
      }
      if (dto.branchId && !own?.programBranchId) throw new BadRequestException(NO_OWN_PROGRAM);
      const m = await pooled(tx, await lockedMember(tx, loaded), own?.programBranchId ?? null);
      if (dto.points === 0) throw new BadRequestException('Düzeltme sıfır olamaz.');
      if (m.balance + dto.points < 0) throw new BadRequestException('Bakiye eksiye düşemez.');
      const actor = await actorName(tx, access);
      const program = await this.programOf(tx, m.businessId);
      // Eşik üstü düzeltme hemen işlenmez: ikinci bir yöneticinin onayını bekler.
      if (program?.adjustApprovalLimit && Math.abs(dto.points) >= program.adjustApprovalLimit) {
        if (await tx.loyaltyAdjustRequest.count({ where: { memberId, status: 'PENDING' } })) throw new ConflictException('Bu üyenin onay bekleyen bir düzeltmesi var.');
        const asked = await tx.loyaltyAdjustRequest.create({
          data: { id: request?.id, accountId: access.accountId, businessId: m.businessId, memberId, points: dto.points, note: dto.note.trim(), requestedById: access.membershipId, requestedByName: actor, programBranchId: m.programBranchId },
        });
        await audit(tx, access, { action: 'loyalty.adjust_requested', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: m.code, points: dto.points, requestId: asked.id }, request });
        return { ...this.memberView(access, m, program), adjustRequest: { id: asked.id, status: asked.status, points: asked.points } };
      }
      await applyTx(tx, m, { id: request?.id, kind: 'ADJUST', points: dto.points, note: dto.note.trim(), createdById: access.membershipId, createdByName: actor });
      await audit(tx, access, { action: 'loyalty.points_adjusted', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: m.code, points: dto.points, note: dto.note.trim() }, request });
      return this.memberView(access, await pooled(tx, (await tx.loyaltyMember.findUnique({ where: { id: memberId } })) as LoyaltyMember, m.programBranchId), own ?? (await this.programOf(tx, m.businessId)));
    }));
  }

  // -------------------------------------------------------------------------
  // Hareketler ve rapor
  // -------------------------------------------------------------------------

  async managedBranchIds(tx: Tx, access: Access, businessId: string) {
    const branches = await tx.branch.findMany({ where: { businessId }, select: { id: true, businessId: true } });
    return branches.filter((b) => access.coversBranch('LOYALTY_MANAGE', b)).map((b) => b.id);
  }

  /** Günler işletmenin saatindedir. */
  rangeOf(tz: string, from?: string, to?: string) {
    const toDay = to ?? dayIn(new Date(), tz);
    const fromDay = from ?? new Date(new Date(`${toDay}T00:00:00.000Z`).getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
    if (fromDay > toDay) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
    // Kasa kayıtlarıyla aynı sınır: en çok bir yıl (aşırı sorguya karşı).
    if (Date.parse(toDay) - Date.parse(fromDay) > 366 * 86_400_000) throw new BadRequestException('Tarih aralığı en çok bir yıl olabilir.');
    return { fromDay, toDay, gte: zonedInstant(fromDay, 0, tz), lt: zonedInstant(addDays(toDay, 1), 0, tz) };
  }

  /** Şube kapsamındaki yönetici yalnızca kendi şubelerindeki hareketleri (ve şubesiz düzeltmeleri) görür. */
  async txScope(tx: Tx, access: Access, businessId: string, branchId?: string): Promise<Prisma.LoyaltyTransactionWhereInput> {
    // Yönetilen şubeler bu işletmenindir: başka işletmenin şubesi de reddedilir.
    const own = await this.managedBranchIds(tx, access, businessId);
    if (branchId && !own.includes(branchId)) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    if (this.canManage(access, businessId)) return branchId ? { branchId } : {};
    return { branchId: { in: branchId ? [branchId] : own } };
  }

  transactions(access: Access, q: TransactionQueryDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const { timezone } = await this.assertBusiness(tx, access, q.businessId, MANAGE);
      const r = this.rangeOf(timezone, q.from, q.to);
      const search = memberWhere(q.q);
      const where: Prisma.LoyaltyTransactionWhereInput = {
        businessId: q.businessId,
        createdAt: { gte: r.gte, lt: r.lt },
        ...(q.memberId ? { memberId: q.memberId } : {}),
        ...(search ? { member: search } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.source ? { AND: [sourceWhere(q.source)] } : {}),
        ...(await this.txScope(tx, access, q.businessId, q.branchId)),
      };
      const [total, rows] = await Promise.all([
        tx.loyaltyTransaction.count({ where }),
        tx.loyaltyTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, take: q.limit ?? 100, skip: q.offset ?? 0, include: { member: { select: { name: true } } } }),
      ]);
      const branches = await this.branchNames(tx, rows.map((t) => t.branchId));
      const details = await txDetails(tx, rows, { items: true });
      return { total, from: r.fromDay, to: r.toDay, items: rows.map((t) => ({ ...this.txView(t, branches, t.member.name), ...details.get(t.id)! })) };
    });
  }

  /**
   * Rapor: etkin üye (dönemde hareketi olan), yeni üye, kazanılan ve
   * kullanılan puan ya da damga, verilen indirim, ziyaret ve geri gelme
   * oranı (dönemde birden fazla ziyareti olan üyelerin payı).
   */
  report(access: Access, q: ReportQueryDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const { timezone } = await this.assertBusiness(tx, access, q.businessId, MANAGE);
      const program = await this.programOf(tx, q.businessId);
      const owns = await tx.loyaltyBranchProgram.findMany({ where: { businessId: q.businessId, endedAt: null }, select: { branchId: true, expiryDays: true } });
      // Süresi dolan bakiyeler raporda düşülür.
      for (const o of owns.filter((x) => x.expiryDays)) {
        const rules = await this.programOf(tx, q.businessId, o.branchId);
        const stale = await tx.loyaltyMember.findMany({ where: { businessId: q.businessId, deletedAt: null, branchWallets: { some: { branchId: o.branchId, balance: { gt: 0 }, lastActivityAt: { lt: new Date(Date.now() - o.expiryDays! * 86_400_000) } } } }, take: 2000 });
        for (const m of stale) await this.expire(tx, rules, m);
      }
      if (program?.expiryDays) {
        const stale = await tx.loyaltyMember.findMany({ where: { businessId: q.businessId, deletedAt: null, balance: { gt: 0 }, lastActivityAt: { lt: new Date(Date.now() - program.expiryDays * 86_400_000) } }, take: 2000 });
        for (const m of stale) await this.expire(tx, program, m);
      }
      const r = this.rangeOf(timezone, q.from, q.to);
      const scope = await this.txScope(tx, access, q.businessId, q.branchId);
      const where: Prisma.LoyaltyTransactionWhereInput = { businessId: q.businessId, reversedAt: null, createdAt: { gte: r.gte, lt: r.lt }, ...scope };
      const rows = await tx.loyaltyTransaction.findMany({ where, select: { memberId: true, kind: true, points: true, amount: true, createdAt: true } });
      const visits = new Map<string, number>();
      const active = new Set<string>();
      let earned = 0;
      let redeemed = 0;
      let redemptions = 0;
      let discountGiven = 0;
      let spend = 0;
      let expired = 0;
      const daily = new Map<string, { visits: number; redemptions: number }>();
      for (const t of rows) {
        const day = dayIn(t.createdAt, timezone);
        const d = daily.get(day) ?? { visits: 0, redemptions: 0 };
        if (t.kind === 'EARN') {
          visits.set(t.memberId, (visits.get(t.memberId) ?? 0) + 1);
          active.add(t.memberId);
          earned += t.points;
          spend += t.amount ?? 0;
          d.visits += 1;
        } else if (t.kind === 'REDEEM') {
          active.add(t.memberId);
          redeemed += -t.points;
          redemptions += 1;
          // İndirimde tutar, puanda kullanılan puanın TL karşılığı yazılır; damga ödülünde tutar yoktur.
          discountGiven += t.amount ?? 0;
          d.redemptions += 1;
        } else if (t.kind === 'EXPIRE') expired += -t.points;
        daily.set(day, d);
      }
      const visitors = visits.size;
      const returning = [...visits.values()].filter((v) => v >= 2).length;
      const [totalMembers, newMembers, outstanding] = await Promise.all([
        tx.loyaltyMember.count({ where: { businessId: q.businessId, deletedAt: null, archivedAt: null } }),
        tx.loyaltyMember.count({ where: { businessId: q.businessId, deletedAt: null, createdAt: { gte: r.gte, lt: r.lt } } }),
        tx.loyaltyMember.aggregate({ where: { businessId: q.businessId, deletedAt: null }, _sum: { balance: true } }),
      ]);
      const topIds = [...visits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
      const topMembers = topIds.length ? await tx.loyaltyMember.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, name: true, code: true, balance: true } }) : [];
      const topOf = new Map(topMembers.map((m) => [m.id, m]));
      // Toplam bakiye, kendi programı olan şubelerdeki bakiyeyi de içerir.
      const wallets = owns.length ? await walletTotals(tx, q.businessId) : new Map<string, number>();
      return {
        from: r.fromDay,
        to: r.toDay,
        programType: program?.type ?? null,
        programActive: !!program?.active,
        totalMembers,
        newMembers,
        activeMembers: active.size,
        visits: [...visits.values()].reduce((a, b) => a + b, 0),
        returningMembers: returning,
        returnRate: visitors ? returning / visitors : null,
        earned,
        redeemed,
        redemptions,
        expired,
        discountGiven,
        memberSpend: spend,
        outstandingBalance: (outstanding._sum.balance ?? 0) + [...wallets.values()].reduce((a, b) => a + b, 0),
        daily: [...daily.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, v]) => ({ day, ...v })),
        topMembers: topIds.map(([id, n]) => ({ id, name: topOf.get(id)?.name ?? '', code: topOf.get(id)?.code ?? '', balance: (topOf.get(id)?.balance ?? 0) + (wallets.get(id) ?? 0), visits: n })),
      };
    });
  }

  /** Müşteri cari kartının sadakat sekmesi: karta bağlı üye ve son hareketleri. */
  forParty(access: Access, partyId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const party = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { id: true, businessId: true, isCustomer: true, business: { select: { currency: true } } } });
      if (!party) throw new NotFoundException('Cari kart bulunamadı.');
      await this.assertBusiness(tx, access, party.businessId, MANAGE);
      const program = await this.programOf(tx, party.businessId);
      const members = await tx.loyaltyMember.findMany({ where: { partyId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      const txs = members.length ? await tx.loyaltyTransaction.findMany({ where: { memberId: { in: members.map((m) => m.id) } }, orderBy: { createdAt: 'desc' }, take: 20 }) : [];
      const branches = await this.branchNames(tx, txs.map((t) => t.branchId));
      const nameOf = new Map(members.map((m) => [m.id, m.name]));
      return {
        partyId,
        isCustomer: party.isCustomer,
        currency: party.business.currency,
        program: this.programView(access, party.businessId, program),
        members: members.map((m) => this.memberView(access, m, program)),
        transactions: txs.map((t) => this.txView(t, branches, nameOf.get(t.memberId))),
      };
    });
  }
}

