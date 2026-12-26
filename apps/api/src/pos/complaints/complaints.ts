import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { membersWithAccess } from '../members';
import type { BranchScope } from '../delivery/settings';
import type { ComplaintActionDto, ComplaintCreateDto } from './complaints.dto';
import { listAttachments } from './complaint-attachments';
import { businessModel, complaintSettings, defaultAssignee, dueAt as dueFor, hoursFor, useTemplate } from './complaint-extras';
import { trContains } from '../../db/tr-search';

/** Varsayılan açıklama süresi; şube ayarından okunur (complaint-extras). Süre dolunca şikâyet devredilir. */
export const RESPONSE_HOURS = 24;
export const TABS = ['NEW', 'IN_PROGRESS', 'AWAITING_CLOSURE', 'CRITICAL', 'OVERDUE', 'ESCALATED', 'CLOSED', 'ALL'] as const;
export type Tab = typeof TABS[number];
export type Actor = { membershipId: string; accountId: string };

const sealId = (s: { accountId: string; branchId: string }, id: string) => ['complaint', s.accountId, s.branchId, id].join(':');
const clean = (v?: string | null) => v?.trim() ? v.trim() : null;

function tabWhere(tab: Tab, now: Date): Prisma.PosComplaintWhereInput {
  switch (tab) {
    case 'NEW': case 'IN_PROGRESS': case 'AWAITING_CLOSURE': case 'CLOSED': return { status: tab };
    case 'CRITICAL': return { critical: true, status: { not: 'CLOSED' } };
    case 'OVERDUE': return { status: 'NEW', dueAt: { lt: now } };
    case 'ESCALATED': return { escalatedAt: { not: null }, status: { not: 'CLOSED' } };
    default: return {};
  }
}

async function actorName(tx: Tx, a: Actor) {
  const members = await membersWithAccess(tx, a.accountId);
  return members.find(m => m.membershipId === a.membershipId)?.fullName ?? null;
}

async function event(tx: Tx, a: Actor, complaintId: string, kind: string, note?: string | null, data?: object) {
  await record(tx, a.accountId, a, complaintId, kind, note, data);
}
async function record(tx: Tx, accountId: string, a: Actor | null, complaintId: string, kind: string, note?: string | null, data?: object) {
  await tx.posComplaintEvent.create({ data: {
    accountId, complaintId, kind, note: note ?? null, data: data ? (data as Prisma.InputJsonValue) : undefined,
    actorId: a?.membershipId ?? null, actorName: a ? await actorName(tx, a) : null,
  } });
}

async function nextNumber(tx: Tx, s: { accountId: string; branchId: string }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-complaint:' + s.branchId},0))`;
  const last = await tx.posComplaint.aggregate({ where: { accountId: s.accountId, branchId: s.branchId }, _max: { number: true } });
  return (last._max.number ?? 0) + 1;
}

/** Eski ekran APP türünü tanımaz: ona "Diğer" görünür, yeni ekran `fromApp` alanına bakar. */
const sourceView = (source: string) => ({ source: source === 'APP' ? 'OTHER' : source, fromApp: source === 'APP' });

async function tableNames(tx: Tx, branchId: string, ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  const rows = await tx.posTable.findMany({ where: { branchId, id: { in: list } }, select: { id: true, name: true } });
  return new Map(rows.map(r => [r.id, r.name]));
}

export async function listComplaints(tx: Tx, s: BranchScope, tab: string = 'ALL', query = '', now = new Date()) {
  const t: Tab = (TABS as readonly string[]).includes(tab) ? tab as Tab : 'ALL';
  const base = { accountId: s.accountId, branchId: s.branchId };
  const q = query.trim().slice(0, 100);
  const search: Prisma.PosComplaintWhereInput = q
    ? /^\d{1,7}$/.test(q) ? { OR: [{ number: Number(q) }, trContains('summary', q)] } : trContains('summary', q)
    : {};
  const rows = await tx.posComplaint.findMany({
    where: { ...base, ...tabWhere(t, now), ...search },
    // Açıklar önce, en yeni üstte.
    orderBy: [{ closedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }], take: 200,
  });
  const counts = Object.fromEntries(await Promise.all(TABS.map(async k => [k, await tx.posComplaint.count({ where: { ...base, ...tabWhere(k, now) } })])));
  const tables = await tableNames(tx, s.branchId, rows.map(r => r.tableId));
  const members = new Map((await membersWithAccess(tx, s.accountId)).map(m => [m.membershipId, m.fullName]));
  const settings = await complaintSettings(tx, s);
  return {
    counts, responseHours: settings.responseHours, criticalHours: hoursFor(settings, true), model: await businessModel(tx, s.accountId),
    items: rows.map(r => ({
      id: r.id, number: r.number, ...sourceView(r.source), category: r.category, critical: r.critical, status: r.status, summary: r.summary,
      stars: r.stars, table: r.tableId ? tables.get(r.tableId) ?? null : null, assignee: r.assigneeId ? members.get(r.assigneeId) ?? null : null,
      createdAt: r.createdAt, dueAt: r.dueAt, overdue: r.status === 'NEW' && r.dueAt < now, escalatedAt: r.escalatedAt, escalatedTo: r.escalatedTo,
      responseMinutes: r.firstResponseAt ? Math.round((r.firstResponseAt.getTime() - r.createdAt.getTime()) / 60000) : null,
    })),
  };
}

export async function complaintDetail(tx: Tx, s: BranchScope, id: string, now = new Date()) {
  const r = await tx.posComplaint.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId }, include: { events: { orderBy: { createdAt: 'asc' } } } });
  if (!r) throw new NotFoundException('Şikâyet bulunamadı.');
  const tables = await tableNames(tx, s.branchId, [r.tableId]);
  let contact: string | null = null;
  if (r.contactCipher) {
    try { contact = openConnectionSecret<string>(sealId(s, r.id), r.contactCipher); } catch { contact = null; }
  }
  const members = await membersWithAccess(tx, s.accountId);
  const branch = await tx.branch.findFirst({ where: { id: s.branchId }, select: { name: true, business: { select: { name: true } } } });
  const { contactCipher: _c, events, memberId, ...rest } = r;
  const member = memberId ? await tx.loyaltyMember.findFirst({ where: { id: memberId, deletedAt: null }, select: { name: true } }) : null;
  return {
    ...rest, ...sourceView(r.source), memberName: member?.name ?? null, canReplyInApp: !!member, contact, branchName: branch?.name ?? '', businessName: branch?.business.name ?? '', model: await businessModel(tx, s.accountId),
    attachments: await listAttachments(tx, s.accountId, r.id), table: r.tableId ? tables.get(r.tableId) ?? null : null, overdue: r.status === 'NEW' && r.dueAt < now,
    assignee: r.assigneeId ? members.find(m => m.membershipId === r.assigneeId)?.fullName ?? null : null,
    events: events.map(e => ({ id: e.id, kind: e.kind, note: e.note, data: e.data, actor: e.actorName, createdAt: e.createdAt })),
  };
}

export async function createComplaint(tx: Tx, s: BranchScope, a: Actor, dto: ComplaintCreateDto) {
  const summary = clean(dto.summary);
  if (!summary) throw new BadRequestException('Şikâyetin özetini yazın.');
  const contact = clean(dto.contact);
  if (contact && dto.consent === 'NONE') throw new BadRequestException('İletişim bilgisini saklamak için hukuki dayanağı seçin.');
  if (dto.tableId && !await tx.posTable.findFirst({ where: { id: dto.tableId, branchId: s.branchId }, select: { id: true } })) {
    throw new BadRequestException('Masa bu şubede bulunamadı.');
  }
  const id = randomUUID();
  const now = new Date();
  const category = dto.category ?? 'UNCLASSIFIED';
  const critical = !!dto.critical || category === 'FOOD_SAFETY';
  const settings = await complaintSettings(tx, s);
  const assignee = category !== 'UNCLASSIFIED' ? await defaultAssignee(tx, s, settings, category) : null;
  await tx.posComplaint.create({ data: {
    id, accountId: s.accountId, branchId: s.branchId, number: await nextNumber(tx, s), source: dto.source, category,
    critical, summary, stars: dto.stars ?? null, tableId: dto.tableId ?? null,
    contactCipher: contact ? sealConnectionSecret(sealId(s, id), contact) : null, consent: contact ? dto.consent ?? 'NONE' : 'NONE',
    dueAt: dueFor(settings, now, critical), createdBy: a.membershipId, createdAt: now, assigneeId: assignee?.id ?? null,
  } });
  await event(tx, a, id, 'OPENED', null, { source: dto.source, category, hours: hoursFor(settings, critical) });
  if (assignee) await event(tx, a, id, 'ASSIGNED', null, { assignee: assignee.name, automatic: true });
  return { id };
}

/** QR görüşünü şikâyete çevirir. Aynı görüş ikinci kez çevrilmez. */
export async function fromFeedback(tx: Tx, s: { accountId: string; branchId: string }, feedbackId: string, a: Actor | null) {
  const f = await tx.posQrFeedback.findFirst({ where: { id: feedbackId, accountId: s.accountId, branchId: s.branchId } });
  if (!f) throw new NotFoundException('Görüş bulunamadı.');
  const existing = await tx.posComplaint.findUnique({ where: { feedbackId }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  const id = randomUUID();
  const now = new Date();
  const summary = clean(f.comment) ?? (f.stars ? `QR menüde ${f.stars} yıldız verildi.` : 'QR menüde olumsuz görüş bırakıldı.');
  await tx.posComplaint.create({ data: {
    id, accountId: s.accountId, branchId: s.branchId, number: await nextNumber(tx, s), source: 'QR', summary: summary.slice(0, 1000),
    stars: f.stars, tableId: f.tableId, feedbackId, dueAt: dueFor(await complaintSettings(tx, s), now, false), createdBy: a?.membershipId ?? null, createdAt: now,
  } });
  await record(tx, s.accountId, a, id, 'OPENED', null, { source: 'QR', automatic: !a });
  return { id, created: true };
}

/** Üyenin uygulamadan gönderdiği öneri. `general`: üye şube seçmedi, şubeyi sunucu belirledi. */
export async function fromMember(tx: Tx, s: { accountId: string; branchId: string }, m: { id?: string; memberId: string; message: string; general: boolean }) {
  const now = new Date();
  const row = await tx.posComplaint.create({ data: {
    id: m.id ?? randomUUID(), accountId: s.accountId, branchId: s.branchId, number: await nextNumber(tx, s), source: 'APP', summary: m.message,
    memberId: m.memberId, dueAt: dueFor(await complaintSettings(tx, s), now, false), createdAt: now,
  } });
  await record(tx, s.accountId, null, row.id, 'OPENED', null, { source: 'APP', automatic: true, general: m.general });
  return { id: row.id, createdAt: row.createdAt };
}

/** Misafirin olumsuz ve yorumlu görüşü kendiliğinden şikâyet olur; aynı oturumdaki güncelleme özeti yeniler. */
export function negative(f: { stars?: number | null; mood?: string | null; comment?: string | null }) {
  return !!clean(f.comment) && ((f.stars != null && f.stars <= 2) || f.mood === 'BAD');
}
export async function syncFeedbackComplaint(tx: Tx, s: { accountId: string; branchId: string }, feedbackId: string) {
  const f = await tx.posQrFeedback.findFirst({ where: { id: feedbackId, accountId: s.accountId } });
  if (!f) return;
  const existing = await tx.posComplaint.findUnique({ where: { feedbackId } });
  if (existing) {
    if (existing.status === 'NEW' && clean(f.comment)) {
      await tx.posComplaint.update({ where: { id: existing.id }, data: { summary: clean(f.comment)!.slice(0, 1000), stars: f.stars } });
    }
    return;
  }
  if (negative(f)) await fromFeedback(tx, s, feedbackId, null);
}

export async function actOnComplaint(tx: Tx, s: BranchScope, a: Actor, id: string, dto: ComplaintActionDto) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-complaint-row:' + id},0))`;
  const r = await tx.posComplaint.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId } });
  if (!r) throw new NotFoundException('Şikâyet bulunamadı.');
  const note = clean(dto.note);
  const now = new Date();
  // Metin bir yanıt şablonundan geldiyse zaman çizelgesinde şablonun adı görünür.
  const template = dto.templateId && ['EXPLAIN', 'REPLY', 'NOTE', 'CLOSE'].includes(dto.action) ? await useTemplate(tx, s, dto.templateId) : null;
  const tpl = template ? { template: template.name } : {};
  const closed = () => new ConflictException('Kapalı şikâyette önce yeniden açın.');
  switch (dto.action) {
    case 'CLASSIFY': {
      if (r.status === 'CLOSED') throw closed();
      if (!dto.category || dto.category === 'UNCLASSIFIED') throw new BadRequestException('Bir sınıf seçin.');
      const critical = dto.category === 'FOOD_SAFETY' ? true : dto.critical ?? r.critical;
      const settings = await complaintSettings(tx, s);
      // Kritikleşen ve henüz açıklanmamış şikâyette kısa süre geçerli olur (süre hiçbir zaman uzamaz).
      const shorter = critical && r.status === 'NEW' && !r.escalatedAt ? dueFor(settings, r.createdAt, true) : null;
      const due = shorter && shorter < r.dueAt ? shorter : null;
      const assignee = !r.assigneeId ? await defaultAssignee(tx, s, settings, dto.category) : null;
      await tx.posComplaint.update({ where: { id }, data: { category: dto.category, critical, ...(due ? { dueAt: due } : {}), ...(assignee ? { assigneeId: assignee.id } : {}) } });
      await event(tx, a, id, 'CLASSIFIED', note, { from: r.category, to: dto.category, critical, ...(due ? { dueAt: due.toISOString() } : {}) });
      if (assignee) await event(tx, a, id, 'ASSIGNED', null, { assignee: assignee.name, automatic: true });
      break;
    }
    case 'EXPLAIN': {
      if (r.status === 'CLOSED') throw closed();
      if (r.category === 'UNCLASSIFIED') throw new BadRequestException('Açıklamadan önce şikâyeti sınıflandırın.');
      if (!note) throw new BadRequestException('Şube açıklamasını yazın.');
      await tx.posComplaint.update({ where: { id }, data: {
        explanation: note, firstResponseAt: r.firstResponseAt ?? now, status: r.status === 'NEW' ? 'IN_PROGRESS' : r.status,
      } });
      await event(tx, a, id, 'EXPLAINED', note, { late: !r.firstResponseAt && r.dueAt < now, ...tpl });
      break;
    }
    case 'ASSIGN': {
      if (r.status === 'CLOSED') throw closed();
      const assignee = dto.assigneeId ?? null;
      let name: string | null = null;
      if (assignee) {
        const m = (await membersWithAccess(tx, s.accountId)).find(x => x.membershipId === assignee && x.access.coversBranch('POS_SELL', { id: s.branchId, businessId: s.businessId }));
        if (!m) throw new BadRequestException('Görevli bu şubede çalışmıyor.');
        name = m.fullName;
      }
      await tx.posComplaint.update({ where: { id }, data: { assigneeId: assignee } });
      await event(tx, a, id, 'ASSIGNED', note, { assignee: name });
      break;
    }
    case 'REPLY': {
      if (r.status === 'CLOSED') throw closed();
      if (dto.channel === 'APP') {
        // Uygulamadan gelen önerinin yanıtı üyenin telefonuna gider; şube açıklaması beklenmez.
        if (!r.memberId || !await tx.loyaltyMember.findFirst({ where: { id: r.memberId, deletedAt: null }, select: { id: true } })) throw new BadRequestException('Uygulamadan yanıt yalnız uygulamadan gelen öneriye verilir.');
        if (!note) throw new BadRequestException('Müşteriye verilen yanıtı kısaca yazın.');
        await tx.posComplaint.update({ where: { id }, data: { status: 'AWAITING_CLOSURE', repliedAt: now, firstResponseAt: r.firstResponseAt ?? now } });
        // Kanal `channel` alanına yazılmaz: eski ekran bu kanalı tanımaz.
        await event(tx, a, id, 'REPLIED', note, { toApp: true, ...tpl });
        break;
      }
      if (!r.explanation) throw new BadRequestException('Müşteriye dönmeden önce şube açıklamasını yazın.');
      if (!dto.channel) throw new BadRequestException('Müşteriye nasıl dönüldüğünü seçin.');
      if (dto.channel !== 'NO_CONTACT' && dto.channel !== 'IN_PERSON' && (!r.contactCipher || r.consent === 'NONE')) {
        throw new BadRequestException('Bu kanal için kayıtlı iletişim bilgisi ve izin gerekli.');
      }
      if (!note) throw new BadRequestException('Müşteriye verilen yanıtı kısaca yazın.');
      await tx.posComplaint.update({ where: { id }, data: { status: 'AWAITING_CLOSURE', repliedAt: now } });
      await event(tx, a, id, 'REPLIED', note, { channel: dto.channel, ...tpl });
      break;
    }
    case 'CLOSE': {
      if (r.status !== 'AWAITING_CLOSURE') throw new ConflictException('Yalnız müşteriye dönülmüş şikâyet kapatılabilir.');
      await tx.posComplaint.update({ where: { id }, data: { status: 'CLOSED', closedAt: now, satisfied: dto.satisfied ?? null } });
      await event(tx, a, id, 'CLOSED', note, { satisfied: dto.satisfied ?? null, ...tpl });
      break;
    }
    case 'REOPEN': {
      if (r.status !== 'CLOSED' && r.status !== 'AWAITING_CLOSURE') throw new ConflictException('Şikâyet zaten açık.');
      if (!note) throw new BadRequestException('Yeniden açma nedenini yazın.');
      await tx.posComplaint.update({ where: { id }, data: { status: 'IN_PROGRESS', closedAt: null, satisfied: null } });
      await event(tx, a, id, 'REOPENED', note);
      break;
    }
    case 'NOTE': {
      if (!note) throw new BadRequestException('Notu yazın.');
      await event(tx, a, id, 'NOTE', note, template ? tpl : undefined);
      break;
    }
    case 'CONTACT': {
      if (r.status === 'CLOSED') throw closed();
      const contact = clean(dto.contact);
      if (contact && (!dto.consent || dto.consent === 'NONE')) throw new BadRequestException('İletişim bilgisini saklamak için hukuki dayanağı seçin.');
      await tx.posComplaint.update({ where: { id }, data: {
        contactCipher: contact ? sealConnectionSecret(sealId(s, id), contact) : null, consent: contact ? dto.consent! : 'NONE',
      } });
      // İletişim bilgisinin kendisi zaman çizelgesine yazılmaz.
      await event(tx, a, id, 'UPDATED', null, { contact: contact ? 'saved' : 'removed', consent: contact ? dto.consent : 'NONE' });
      break;
    }
  }
  return complaintDetail(tx, s, id, now);
}

export async function complaintStaff(tx: Tx, s: BranchScope) {
  return (await membersWithAccess(tx, s.accountId)).filter(m => m.access.coversBranch('POS_SELL', { id: s.branchId, businessId: s.businessId }))
    .map(m => ({ membershipId: m.membershipId, name: m.fullName }));
}
