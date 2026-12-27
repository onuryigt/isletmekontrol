/**
 * Şikâyet ekleri (qr2): şube şikâyet ayarları, yanıt şablonları ve süre
 * aşımında devir.
 *
 * - Ayarlar şube başınadır; satır yoksa varsayılanlar geçerlidir. Açıklama
 *   süresi şikâyet açılırken hesaplanır; ayar sonradan değişirse açık
 *   şikâyetlerin süresi değişmez (kural geriye işlemez).
 * - Şablonlar işletmenin bütün şubelerinde (işletmeyi yönetme yetkisiyle)
 *   ya da yalnız bir şubede geçerlidir. Metinde yalnız kişisel veri içermeyen
 *   yer tutucular olabilir: {şube}, {işletme}, {şikâyet no}, {tarih}.
 * - Devir: açıklama süresi dolan "açıklama bekleyen" şikâyet bir kez
 *   devredilir. Çok şubeli hesapta hedef genel merkezdir (hesabın tamamında
 *   şube yönetme yetkisi olanlar ve sahip), tek işletmede sahip; ayarda belirli
 *   bir kişi seçilebilir. Devir zaman çizelgesine ve denetim kaydına yazılır,
 *   alıcılara uygulama içi bildirim gider. Hem zamanlayıcı hem okuma anı
 *   çalıştırır; koşullu güncelleme sayesinde ikisi aynı şikâyeti iki kez
 *   devretmez.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import type { NewNotification } from '../../notifications/notifications.service';
import { membersWithAccess } from '../members';
import type { BranchScope } from '../delivery/settings';
import { CATEGORIES, type ComplaintSettingsDto, type ComplaintTemplateDto, type ComplaintTemplatePatchDto } from './complaints.dto';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { recipientsByLanguage } from '../../sales/notify-language';
import { escapeLike } from '../../db/tr-search';

/** Süre aşımı bildiriminin başlığı (alıcının dilinde; Türkçede eski metinle aynı). */
export function escalatedTitle(lang: Lang, number: number | string, branchName: string | null) {
  return branchName === null
    ? t(lang, 'Şikâyet #{no} süresinde açıklanmadı', { no: number })
    : t(lang, 'Şikâyet #{no} ({sube}) süresinde açıklanmadı', { no: number, sube: branchName });
}

export type Notifier = (tx: Tx, accountId: string, n: NewNotification) => Promise<unknown>;
export type BusinessModel = 'SINGLE' | 'MULTI_BRANCH' | 'FRANCHISE';

export interface ComplaintSettings {
  responseHours: number;
  criticalHours: number | null;
  autoEscalate: boolean;
  escalateTo: 'HQ' | 'MEMBER';
  escalateMemberId: string | null;
  defaultAssignees: Record<string, string>;
}
export const DEFAULT_SETTINGS: ComplaintSettings = {
  responseHours: 24, criticalHours: 4, autoEscalate: true, escalateTo: 'HQ', escalateMemberId: null, defaultAssignees: {},
};

const HOUR = 3600_000;
/** Kritik (gıda güvenliği dahil) şikâyette daha kısa süre ayarlıysa o geçerlidir. */
export function hoursFor(s: ComplaintSettings, critical: boolean) {
  return critical && s.criticalHours ? Math.min(s.criticalHours, s.responseHours) : s.responseHours;
}
export const dueAt = (s: ComplaintSettings, from: Date, critical: boolean) => new Date(from.getTime() + hoursFor(s, critical) * HOUR);

export async function complaintSettings(tx: Tx, s: { accountId: string; branchId: string }): Promise<ComplaintSettings> {
  const row = await tx.posComplaintSettings.findFirst({ where: { accountId: s.accountId, branchId: s.branchId } });
  if (!row) return { ...DEFAULT_SETTINGS, defaultAssignees: {} };
  return {
    responseHours: row.responseHours, criticalHours: row.criticalHours, autoEscalate: row.autoEscalate,
    escalateTo: row.escalateTo === 'MEMBER' ? 'MEMBER' : 'HQ', escalateMemberId: row.escalateMemberId,
    defaultAssignees: (row.defaultAssignees && typeof row.defaultAssignees === 'object' ? row.defaultAssignees : {}) as Record<string, string>,
  };
}

export async function businessModel(tx: Tx, accountId: string): Promise<BusinessModel> {
  const a = await tx.account.findUnique({ where: { id: accountId }, select: { businessModel: true } });
  return (a?.businessModel ?? 'SINGLE') as BusinessModel;
}

/** Şube kapsamında şikâyetleri yönetebilen ve hesabın tamamını gören kişi mi (genel merkez)? */
export const isHq = (a: Pick<Access, 'isOwner' | 'scopeOf'>) => a.isOwner || a.scopeOf('POS_MANAGE') === 'ACCOUNT';

/** Sınıfa göre varsayılan görevli (hâlâ şubede çalışıyorsa). */
export async function defaultAssignee(tx: Tx, s: BranchScope, settings: ComplaintSettings, category: string) {
  const id = settings.defaultAssignees[category];
  if (!id) return null;
  const m = (await membersWithAccess(tx, s.accountId, { ids: [id] }))
    .find(x => x.access.coversBranch('POS_SELL', { id: s.branchId, businessId: s.businessId }));
  return m ? { id: m.membershipId, name: m.fullName } : null;
}

// ---------------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------------

export async function readSettings(tx: Tx, s: BranchScope) {
  const [settings, members, model] = await Promise.all([complaintSettings(tx, s), membersWithAccess(tx, s.accountId), businessModel(tx, s.accountId)]);
  const branch = { id: s.branchId, businessId: s.businessId };
  return {
    settings, model,
    staff: members.filter(m => m.access.coversBranch('POS_SELL', branch)).map(m => ({ membershipId: m.membershipId, name: m.fullName })),
    managers: members.filter(m => m.access.coversBranch('POS_MANAGE', branch)).map(m => ({ membershipId: m.membershipId, name: m.fullName, hq: isHq(m.access) })),
  };
}

export async function saveSettings(tx: Tx, s: BranchScope, a: Access, dto: ComplaintSettingsDto) {
  const branch = { id: s.branchId, businessId: s.businessId };
  const criticalHours = dto.criticalHours ?? null;
  if (criticalHours != null && criticalHours > dto.responseHours) throw new BadRequestException('Kritik şikâyet süresi genel süreden uzun olamaz.');
  const ids = [...new Set([...Object.values(dto.defaultAssignees ?? {}).filter(Boolean), ...(dto.escalateMemberId ? [dto.escalateMemberId] : [])])];
  for (const id of ids) if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Geçersiz kişi.');
  const members = ids.length ? await membersWithAccess(tx, s.accountId, { ids }) : [];
  const assignees: Record<string, string> = {};
  for (const [category, id] of Object.entries(dto.defaultAssignees ?? {})) {
    if (!id) continue;
    if (!(CATEGORIES as readonly string[]).includes(category) || category === 'UNCLASSIFIED') throw new BadRequestException('Geçersiz şikâyet sınıfı.');
    if (!members.some(m => m.membershipId === id && m.access.coversBranch('POS_SELL', branch))) throw new BadRequestException('Varsayılan görevli bu şubede çalışmıyor.');
    assignees[category] = id;
  }
  let escalateMemberId: string | null = null;
  if (dto.escalateTo === 'MEMBER') {
    if (!dto.escalateMemberId) throw new BadRequestException('Devredilecek kişiyi seçin.');
    if (!members.some(m => m.membershipId === dto.escalateMemberId && m.access.coversBranch('POS_MANAGE', branch))) {
      throw new BadRequestException('Devredilecek kişinin bu şubeyi yönetme yetkisi yok.');
    }
    escalateMemberId = dto.escalateMemberId;
  }
  const data = {
    responseHours: dto.responseHours, criticalHours, autoEscalate: dto.autoEscalate, escalateTo: dto.escalateTo, escalateMemberId,
    defaultAssignees: assignees as Prisma.InputJsonValue, updatedBy: a.membershipId,
  };
  const before = await complaintSettings(tx, s);
  const row = await tx.posComplaintSettings.findFirst({ where: { accountId: s.accountId, branchId: s.branchId }, select: { id: true } });
  if (row) await tx.posComplaintSettings.update({ where: { id: row.id }, data });
  else await tx.posComplaintSettings.create({ data: { id: randomUUID(), accountId: s.accountId, branchId: s.branchId, ...data } });
  // Denetim kaydına kişi adı değil, yalnız neyin değiştiği yazılır.
  const changed = (['responseHours', 'criticalHours', 'autoEscalate', 'escalateTo', 'escalateMemberId'] as const).filter(k => before[k] !== data[k]);
  if (JSON.stringify(before.defaultAssignees) !== JSON.stringify(assignees)) changed.push('defaultAssignees' as never);
  await audit(tx, { accountId: a.accountId, userId: a.userId }, { action: 'pos.complaint_settings_updated', entityType: 'BRANCH', entityId: s.branchId,
    meta: { changed, responseHours: dto.responseHours, criticalHours, autoEscalate: dto.autoEscalate, escalateTo: dto.escalateTo } });
  return readSettings(tx, s);
}

// ---------------------------------------------------------------------------
// Yanıt şablonları
// ---------------------------------------------------------------------------

/** Şablonda izin verilen yer tutucular: hiçbiri kişisel veri değildir. */
export const PLACEHOLDERS = ['şube', 'işletme', 'şikâyet no', 'tarih'] as const;
const norm = (v: string) => v.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');

export function checkTemplateBody(body: string) {
  const text = body.trim();
  if (!text) throw new BadRequestException('Şablon metnini yazın.');
  for (const token of text.match(/\{[^{}]*\}/g) ?? []) {
    if (!(PLACEHOLDERS as readonly string[]).includes(norm(token.slice(1, -1)))) {
      throw new BadRequestException(tmsg('“{ifade}” kullanılamaz. Yer tutucu yalnız şunlar olabilir: {liste}.', { ifade: token.slice(0, 40), liste: PLACEHOLDERS.map(p => '{' + p + '}').join(', ') }));
    }
  }
  return text;
}

const visible = (s: BranchScope): Prisma.PosComplaintTemplateWhereInput =>
  ({ accountId: s.accountId, businessId: s.businessId, OR: [{ branchId: null }, { branchId: s.branchId }] });

function templateOut(t: { id: string; name: string; usage: string; category: string | null; body: string; branchId: string | null; usedCount: number; archivedAt: Date | null; updatedAt: Date }) {
  return { id: t.id, name: t.name, usage: t.usage, category: t.category, body: t.body, scope: t.branchId ? 'BRANCH' : 'BUSINESS',
    usedCount: t.usedCount, archived: !!t.archivedAt, updatedAt: t.updatedAt };
}

export async function listTemplates(tx: Tx, s: BranchScope, a: Access) {
  const rows = await tx.posComplaintTemplate.findMany({ where: visible(s), orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { usedCount: 'desc' }, { name: 'asc' }] });
  return { canBusiness: a.coversBusiness('POS_MANAGE', s.businessId), placeholders: PLACEHOLDERS, items: rows.map(templateOut) };
}

function requireScope(s: BranchScope, a: Access, scope: 'BRANCH' | 'BUSINESS') {
  if (scope === 'BUSINESS' && !a.coversBusiness('POS_MANAGE', s.businessId)) {
    throw new ForbiddenException('İşletmenin bütün şubelerinde geçerli şablon için işletmeyi yönetme yetkisi gerekir.');
  }
}

async function uniqueName(tx: Tx, s: BranchScope, name: string, except?: string) {
  const same = await tx.posComplaintTemplate.findFirst({ where: { ...visible(s), archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(except ? { id: { not: except } } : {}) }, select: { id: true } });
  if (same) throw new ConflictException('Bu adla bir şablon zaten var.');
}

export async function createTemplate(tx: Tx, s: BranchScope, a: Access, dto: ComplaintTemplateDto) {
  const scope = dto.scope ?? 'BRANCH';
  requireScope(s, a, scope);
  const name = dto.name.trim();
  if (!name) throw new BadRequestException('Şablona bir ad verin.');
  const body = checkTemplateBody(dto.body);
  await uniqueName(tx, s, name);
  const row = await tx.posComplaintTemplate.create({ data: {
    id: randomUUID(), accountId: s.accountId, businessId: s.businessId, branchId: scope === 'BRANCH' ? s.branchId : null,
    name, body, usage: dto.usage ?? 'ANY', category: dto.category ?? null, createdBy: a.membershipId,
  } });
  await audit(tx, { accountId: a.accountId, userId: a.userId }, { action: 'pos.complaint_template_created', entityType: 'POS_COMPLAINT_TEMPLATE', entityId: row.id, meta: { scope, branchId: s.branchId } });
  return templateOut(row);
}

async function loadTemplate(tx: Tx, s: BranchScope, a: Access, id: string) {
  const t = await tx.posComplaintTemplate.findFirst({ where: { ...visible(s), id } });
  if (!t) throw new NotFoundException('Şablon bulunamadı.');
  requireScope(s, a, t.branchId ? 'BRANCH' : 'BUSINESS');
  return t;
}

export async function updateTemplate(tx: Tx, s: BranchScope, a: Access, id: string, dto: ComplaintTemplatePatchDto) {
  const t = await loadTemplate(tx, s, a, id);
  const data: Prisma.PosComplaintTemplateUpdateInput = {};
  if (dto.scope) { requireScope(s, a, dto.scope); data.branchId = dto.scope === 'BRANCH' ? s.branchId : null; }
  if (dto.name !== undefined) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Şablona bir ad verin.');
    data.name = name;
  }
  if (dto.body !== undefined) data.body = checkTemplateBody(dto.body);
  if (dto.usage) data.usage = dto.usage;
  if (dto.category !== undefined) data.category = dto.category ?? null;
  const archiving = dto.archived !== undefined && dto.archived !== !!t.archivedAt;
  if (archiving) data.archivedAt = dto.archived ? new Date() : null;
  // Sonuç arşivde değilse ad, görünen arşivsiz şablonlar arasında tek olmalı.
  const activeAfter = archiving ? !dto.archived : !t.archivedAt;
  if (activeAfter && (data.name || archiving)) await uniqueName(tx, s, (data.name as string | undefined) ?? t.name, id);
  const row = await tx.posComplaintTemplate.update({ where: { id }, data });
  const actor = { accountId: a.accountId, userId: a.userId };
  const fields = Object.keys(data).filter(k => k !== 'archivedAt');
  if (fields.length) await audit(tx, actor, { action: 'pos.complaint_template_updated', entityType: 'POS_COMPLAINT_TEMPLATE', entityId: id, meta: { fields } });
  if (archiving) await audit(tx, actor, { action: 'pos.complaint_template_archived', entityType: 'POS_COMPLAINT_TEMPLATE', entityId: id, meta: { archived: !!dto.archived } });
  return templateOut(row);
}

export async function deleteTemplate(tx: Tx, s: BranchScope, a: Access, id: string) {
  const t = await loadTemplate(tx, s, a, id);
  await tx.posComplaintTemplate.delete({ where: { id } });
  await audit(tx, { accountId: a.accountId, userId: a.userId }, { action: 'pos.complaint_template_deleted', entityType: 'POS_COMPLAINT_TEMPLATE', entityId: id,
    meta: { scope: t.branchId ? 'BRANCH' : 'BUSINESS', usedCount: t.usedCount } });
  return { deleted: true };
}

/** Şikâyet işleminde kullanılan şablon: görünür ve arşivsiz olmalı; kullanım sayısı artar. */
export async function useTemplate(tx: Tx, s: BranchScope, id: string) {
  const t = await tx.posComplaintTemplate.findFirst({ where: { ...visible(s), id, archivedAt: null }, select: { id: true, name: true } });
  if (!t) throw new BadRequestException('Şablon bulunamadı ya da arşivde.');
  await tx.posComplaintTemplate.update({ where: { id }, data: { usedCount: { increment: 1 } } });
  return t;
}

// ---------------------------------------------------------------------------
// Süre aşımında devir
// ---------------------------------------------------------------------------

const link = (id: string) => '/panel/satis-ekrani/sikayetler?tab=ESCALATED&id=' + id;

/**
 * Süresi dolmuş, açıklama bekleyen şikâyetleri devreder. `branchId`
 * verilirse yalnız o şube. Devredilen şikâyet sayısını döner.
 */
export async function escalateDue(tx: Tx, accountId: string, now: Date, notify?: Notifier, branchId?: string) {
  const due = await tx.posComplaint.findMany({
    where: { accountId, status: 'NEW', escalatedAt: null, dueAt: { lt: now }, ...(branchId ? { branchId } : {}) },
    orderBy: { dueAt: 'asc' }, take: 200,
    select: { id: true, branchId: true, number: true, summary: true, critical: true },
  });
  if (!due.length) return 0;
  const model = await businessModel(tx, accountId);
  const branches = new Map((await tx.branch.findMany({ where: { id: { in: [...new Set(due.map(d => d.branchId))] } }, select: { id: true, name: true, businessId: true } })).map(b => [b.id, b]));
  const settings = new Map<string, ComplaintSettings>();
  let members: Awaited<ReturnType<typeof membersWithAccess>> | null = null;
  let count = 0;
  for (const c of due) {
    const branch = branches.get(c.branchId);
    if (!branch) continue;
    if (!settings.has(c.branchId)) settings.set(c.branchId, await complaintSettings(tx, { accountId, branchId: c.branchId }));
    const st = settings.get(c.branchId)!;
    if (!st.autoEscalate) continue;
    members ??= await membersWithAccess(tx, accountId);
    const managers = members.filter(m => m.access.coversBranch('POS_MANAGE', branch));
    let to: 'HQ' | 'OWNER' | 'MEMBER' = model === 'SINGLE' ? 'OWNER' : 'HQ';
    let recipients = managers.filter(m => isHq(m.access));
    const chosen = st.escalateTo === 'MEMBER' ? managers.find(m => m.membershipId === st.escalateMemberId) : undefined;
    if (chosen) { to = 'MEMBER'; recipients = [chosen]; }
    // Aynı şikâyeti zamanlayıcı ile okuma aynı anda devretmeye çalışırsa yalnız biri kazanır.
    const won = await tx.posComplaint.updateMany({ where: { id: c.id, status: 'NEW', escalatedAt: null }, data: { escalatedAt: now, escalatedTo: to } });
    if (!won.count) continue;
    count++;
    await tx.posComplaintEvent.create({ data: {
      accountId, complaintId: c.id, kind: 'ESCALATED', note: null, actorId: null, actorName: null,
      data: { to, hours: hoursFor(st, c.critical), recipients: recipients.length, person: chosen ? chosen.fullName : null } as Prisma.InputJsonValue,
    } });
    await audit(tx, { accountId, userId: null }, { action: 'pos.complaint_escalated', entityType: 'POS_COMPLAINT', entityId: c.id, meta: { branchId: c.branchId, to, recipients: recipients.length } });
    if (notify && recipients.length) {
      // Alıcılar dillerine göre gruplanır; her grup kendi dilindeki başlığı alır.
      for (const [lang, ids] of await recipientsByLanguage(tx, accountId, recipients.map(r => r.membershipId))) {
        await notify(tx, accountId, {
          // Uygulama içi + telefon + e-posta (Müşteri şikâyetleri kategorisi; e-postası varsayılan açık, sessiz saate uyar).
          kind: 'POS_COMPLAINT_ESCALATED', branchId: c.branchId, link: link(c.id),
          title: escalatedTitle(lang, c.number, model === 'SINGLE' ? null : branch.name),
          body: c.summary.slice(0, 200), recipients: ids,
        });
      }
    }
  }
  return count;
}

/** Devredilen ve kapanmamış şikâyetler: kişinin yönetebildiği bütün şubelerde. */
export async function escalatedAcrossBranches(tx: Tx, a: Access, now: Date, notify?: Notifier) {
  await escalateDue(tx, a.accountId, now, notify);
  const branchWhere = a.branchWhere('POS_MANAGE');
  if (!branchWhere) return { model: await businessModel(tx, a.accountId), hq: isHq(a), items: [] };
  const branches = await tx.branch.findMany({ where: { ...branchWhere, archivedAt: null }, select: { id: true, name: true } });
  const names = new Map(branches.map(b => [b.id, b.name]));
  const rows = await tx.posComplaint.findMany({
    where: { accountId: a.accountId, branchId: { in: [...names.keys()] }, escalatedAt: { not: null }, status: { not: 'CLOSED' } },
    orderBy: { escalatedAt: 'desc' }, take: 200,
  });
  return {
    model: await businessModel(tx, a.accountId), hq: isHq(a),
    items: rows.map(r => ({
      id: r.id, branchId: r.branchId, branch: names.get(r.branchId) ?? '', number: r.number, source: r.source, fromApp: r.fromApp, category: r.category, critical: r.critical,
      status: r.status, summary: r.summary, createdAt: r.createdAt, dueAt: r.dueAt, escalatedAt: r.escalatedAt, escalatedTo: r.escalatedTo,
    })),
  };
}
