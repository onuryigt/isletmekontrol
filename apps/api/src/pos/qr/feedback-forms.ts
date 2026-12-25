// qr2: şubeye özel QR geri bildirim formları. Panelde form ve sıralı sorular yönetilir,
// misafir menüsü etkin formu gösterir, yanıtlar soru bazında saklanır ve raporlanır.
// Etkin form yoksa misafir eski sabit formu (yıldız, ruh hali, tavsiye, yorum) görür.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { localClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { I18nError, i18nOf, mergeI18n, type I18nNames } from '../catalog-extras';
import { deliveryReportRange } from '../delivery/reports';
import type { BranchScope } from '../delivery/settings';
import { seenView } from './feedback-seen';
import type { FeedbackFormDto, FormAnswerDto, FormOptionDto, QuestionKind } from './feedback-forms.dto';

type Scope = { accountId: string; branchId: string };
export type FormOption = { id: string; label: string; i18n?: I18nNames; archived?: boolean };

const changed = () => new ConflictException('Geri bildirim formu güncellendi. Sayfayı yenileyip tekrar deneyin.');
const lockForm = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-qr-form:' + key},0))`;
const optionsOf = (v: unknown): FormOption[] => Array.isArray(v)
  ? v.flatMap(o => o && typeof o === 'object' && typeof (o as FormOption).id === 'string' && typeof (o as FormOption).label === 'string'
    ? [{ id: (o as FormOption).id, label: (o as FormOption).label, i18n: i18nOf((o as FormOption).i18n), ...((o as FormOption).archived ? { archived: true } : {}) }] : [])
  : [];
/** Düzenlemede kayıtlı çeviriyle birleşir; hiç gönderilmeyen alan, bildiği dilleri boş gönderen eski ekran sayılır. */
function i18n(input: unknown, max: number, saved?: unknown) {
  try { return mergeI18n(saved, input === undefined ? {} : input, max); }
  catch (e) { if (e instanceof I18nError) throw new BadRequestException(e.message); throw e; }
}
const json = (v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull => v == null ? Prisma.DbNull : v as Prisma.InputJsonValue;

async function findForm(tx: Tx, s: Scope, id: string) {
  const form = await tx.posQrFeedbackForm.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId, archivedAt: null } });
  if (!form) throw new NotFoundException('Form bulunamadı.');
  return form;
}

/** Soru ve seçenek başına yanıt sayıları; yanıtı olan soru silinmez, arşivlenir. */
async function answerCounts(tx: Tx, s: Scope, formId: string) {
  const rows = await tx.posQrFeedbackAnswer.groupBy({
    by: ['questionId', 'optionId'], where: { accountId: s.accountId, question: { formId } }, _count: { _all: true },
  });
  const questions = new Map<string, number>();
  const options = new Map<string, number>();
  for (const r of rows) {
    questions.set(r.questionId, (questions.get(r.questionId) ?? 0) + r._count._all);
    if (r.optionId) options.set(r.questionId + ':' + r.optionId, r._count._all);
  }
  return { questions, options };
}

export async function listForms(tx: Tx, s: BranchScope) {
  const forms = await tx.posQrFeedbackForm.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, archivedAt: null }, orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
    include: { _count: { select: { questions: { where: { archivedAt: null } }, feedback: true } } },
  });
  const last = forms.length ? await tx.posQrFeedback.groupBy({
    by: ['formId'], where: { accountId: s.accountId, branchId: s.branchId, formId: { in: forms.map(f => f.id) } }, _max: { createdAt: true },
  }) : [];
  const lastAt = new Map(last.map(r => [r.formId, r._max.createdAt]));
  const waiting = await tx.posQrFeedback.groupBy({ by: ['formId'], where: { accountId: s.accountId, branchId: s.branchId, seenAt: null }, _count: { _all: true } });
  const unseenOf = new Map(waiting.map(r => [r.formId, r._count._all]));
  return {
    timezone: s.timezone,
    // Şubenin görülmemiş bütün görüşleri; sabit formdan gelenler de sayılır.
    unseen: waiting.reduce((n, r) => n + r._count._all, 0),
    forms: forms.map(f => ({
      id: f.id, name: f.name, welcome: f.welcome, active: f.active, updatedAt: f.updatedAt,
      questions: f._count.questions, responses: f._count.feedback, lastResponseAt: lastAt.get(f.id) ?? null, unseen: unseenOf.get(f.id) ?? 0,
    })),
  };
}

export async function formDetail(tx: Tx, s: BranchScope, id: string) {
  const form = await findForm(tx, s, id);
  const questions = await tx.posQrFeedbackQuestion.findMany({ where: { accountId: s.accountId, formId: id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  const counts = await answerCounts(tx, s, id);
  const names = (form.i18n ?? {}) as { name?: unknown; welcome?: unknown };
  return {
    id: form.id, name: form.name, welcome: form.welcome ?? '', active: form.active,
    i18n: { name: i18nOf(names.name), welcome: i18nOf(names.welcome) },
    questions: questions.filter(q => !q.archivedAt).map(q => ({
      id: q.id, kind: q.kind as QuestionKind, label: q.label, i18n: i18nOf(q.i18n), required: q.required,
      options: optionsOf(q.options).filter(o => !o.archived).map(o => ({ ...o, answers: counts.options.get(q.id + ':' + o.id) ?? 0 })),
      answers: counts.questions.get(q.id) ?? 0,
    })),
    archived: questions.filter(q => q.archivedAt).map(q => ({ id: q.id, kind: q.kind, label: q.label, answers: counts.questions.get(q.id) ?? 0 })),
  };
}

function cleanOptions(input: FormOptionDto[] | undefined, previous: FormOption[], used: (id: string) => number) {
  const out: FormOption[] = [];
  const labels = new Set<string>();
  for (const o of input ?? []) {
    const label = o.label.trim();
    if (!label) continue;
    const key = label.toLocaleLowerCase('tr');
    if (labels.has(key)) throw new BadRequestException(tmsg('“{secenek}” seçeneği iki kez yazılmış.', { secenek: label }));
    labels.add(key);
    const saved = previous.find(p => p.id === o.id);
    const id = saved?.id ?? 'o' + randomBytes(5).toString('hex');
    const names = i18n(o.i18n, 80, saved?.i18n);
    out.push({ id, label, ...(names ? { i18n: names } : {}) });
  }
  if (out.length < 2) throw new BadRequestException('Çoktan seçmeli soruya en az iki seçenek yazın.');
  // Yanıtı olan seçenek listeden çıkarılsa da raporda adıyla görünmeye devam eder.
  for (const p of previous) if (!out.some(o => o.id === p.id) && used(p.id)) out.push({ ...p, archived: true });
  return out;
}

export async function saveForm(tx: Tx, s: BranchScope, a: Access, dto: FeedbackFormDto, id?: string) {
  const name = dto.name.trim();
  if (!name) throw new BadRequestException('Form adını yazın.');
  const live = dto.questions.filter(q => q.label.trim());
  if (live.length !== dto.questions.length) throw new BadRequestException('Her sorunun metnini yazın.');
  if (!live.length) throw new BadRequestException('En az bir soru ekleyin.');
  const dataOf = (saved: unknown) => {
    const old = (saved ?? {}) as { name?: unknown; welcome?: unknown };
    const names = i18n(dto.i18n === null ? null : dto.i18n?.name, 80, old.name), welcome = i18n(dto.i18n === null ? null : dto.i18n?.welcome, 500, old.welcome);
    return {
      name, welcome: dto.welcome?.trim() || null,
      i18n: json(names || welcome ? { name: names ?? undefined, welcome: welcome ?? undefined } : null),
    };
  };
  let formId = id;
  if (id) {
    await lockForm(tx, id);
    const form = await findForm(tx, s, id);
    await tx.posQrFeedbackForm.update({ where: { id }, data: { ...dataOf(form.i18n), updatedAt: new Date() } });
  } else {
    formId = (await tx.posQrFeedbackForm.create({ data: { ...dataOf(null), accountId: s.accountId, branchId: s.branchId } })).id;
  }
  const existing = id ? await tx.posQrFeedbackQuestion.findMany({ where: { accountId: s.accountId, formId: id, archivedAt: null } }) : [];
  const counts = id ? await answerCounts(tx, s, id) : { questions: new Map<string, number>(), options: new Map<string, number>() };
  const seen = new Set<string>();
  for (const [index, q] of live.entries()) {
    const prev = q.id ? existing.find(e => e.id === q.id) : undefined;
    if (q.id && !prev) throw new BadRequestException('Soru bulunamadı. Formu yenileyin.');
    if (q.id && seen.has(q.id)) throw new BadRequestException('Aynı soru iki kez gönderildi.');
    if (q.id) seen.add(q.id);
    const answered = prev ? counts.questions.get(prev.id) ?? 0 : 0;
    if (prev && prev.kind !== q.kind && answered) {
      throw new BadRequestException(tmsg('“{soru}” sorusunun yanıtları var; türü değiştirilemez. Soruyu kaldırıp yeni soru ekleyin.', { soru: prev.label }));
    }
    const options = q.kind === 'CHOICE'
      ? cleanOptions(q.options, prev?.kind === 'CHOICE' ? optionsOf(prev.options) : [], oid => prev ? counts.options.get(prev.id + ':' + oid) ?? 0 : 0)
      : null;
    const row = {
      kind: q.kind, label: q.label.trim(), i18n: json(i18n(q.i18n, 200, prev?.i18n)), options: json(options), required: !!q.required, sortOrder: index,
    };
    if (prev) await tx.posQrFeedbackQuestion.update({ where: { id: prev.id }, data: row });
    else await tx.posQrFeedbackQuestion.create({ data: { ...row, accountId: s.accountId, formId: formId! } });
  }
  let archivedQuestions = 0;
  for (const e of existing.filter(e => !seen.has(e.id))) {
    // Yanıtı olan soru raporu bozmamak için arşive alınır; yanıtsız soru silinir.
    if (counts.questions.get(e.id)) { await tx.posQrFeedbackQuestion.update({ where: { id: e.id }, data: { archivedAt: new Date() } }); archivedQuestions++; }
    else await tx.posQrFeedbackQuestion.delete({ where: { id: e.id } });
  }
  await audit(tx, a, {
    action: id ? 'pos.qr_form_updated' : 'pos.qr_form_created', entityType: 'pos_qr_feedback_form', entityId: formId!,
    meta: { branchId: s.branchId, name, questions: live.length, archivedQuestions },
  });
  return formDetail(tx, s, formId!);
}

export async function setFormActive(tx: Tx, s: BranchScope, a: Access, id: string, active: boolean) {
  await lockForm(tx, 'branch:' + s.branchId);
  const form = await findForm(tx, s, id);
  if (active) {
    const questions = await tx.posQrFeedbackQuestion.count({ where: { accountId: s.accountId, formId: id, archivedAt: null } });
    if (!questions) throw new BadRequestException('Soru içermeyen form açılamaz.');
    // Şube başına tek etkin form: öncekini kapatıp bunu açar.
    const previous = await tx.posQrFeedbackForm.findMany({ where: { accountId: s.accountId, branchId: s.branchId, active: true, id: { not: id } }, select: { id: true, name: true } });
    if (previous.length) await tx.posQrFeedbackForm.updateMany({ where: { id: { in: previous.map(p => p.id) } }, data: { active: false } });
    if (!form.active) await tx.posQrFeedbackForm.update({ where: { id }, data: { active: true } });
    await audit(tx, a, { action: 'pos.qr_form_activated', entityType: 'pos_qr_feedback_form', entityId: id, meta: { branchId: s.branchId, name: form.name, replaced: previous.map(p => p.id) } });
  } else if (form.active) {
    await tx.posQrFeedbackForm.update({ where: { id }, data: { active: false } });
    await audit(tx, a, { action: 'pos.qr_form_deactivated', entityType: 'pos_qr_feedback_form', entityId: id, meta: { branchId: s.branchId, name: form.name } });
  }
  return listForms(tx, s);
}

export async function archiveForm(tx: Tx, s: BranchScope, a: Access, id: string) {
  await lockForm(tx, 'branch:' + s.branchId);
  const form = await findForm(tx, s, id);
  await tx.posQrFeedbackForm.update({ where: { id }, data: { active: false, archivedAt: new Date() } });
  await audit(tx, a, { action: 'pos.qr_form_archived', entityType: 'pos_qr_feedback_form', entityId: id, meta: { branchId: s.branchId, name: form.name, wasActive: form.active } });
  return listForms(tx, s);
}

/** Misafir menüsüne giden etkin form; yoksa null ve misafir sabit formu görür. */
export async function guestForm(tx: Tx, s: Scope) {
  const form = await tx.posQrFeedbackForm.findFirst({
    where: { accountId: s.accountId, branchId: s.branchId, active: true, archivedAt: null },
    include: { questions: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
  });
  if (!form?.questions.length) return null;
  const names = (form.i18n ?? {}) as { name?: unknown; welcome?: unknown };
  return {
    id: form.id, name: form.name, welcome: form.welcome, i18n: { name: i18nOf(names.name), welcome: i18nOf(names.welcome) },
    questions: form.questions.map(q => ({
      id: q.id, kind: q.kind, label: q.label, i18n: i18nOf(q.i18n), required: q.required,
      options: q.kind === 'CHOICE' ? optionsOf(q.options).filter(o => !o.archived).map(({ archived: _a, ...o }) => o) : undefined,
    })),
  };
}

type Parsed = { questionId: string; numberValue?: number; boolValue?: boolean; optionId?: string; textValue?: string };

/** Misafir yanıtlarını etkin forma göre doğrular; eski sütunlara (yıldız, yorum) özet çıkarır. */
export async function formFeedback(tx: Tx, s: Scope, formId: string, answers: FormAnswerDto[] | undefined) {
  const form = await tx.posQrFeedbackForm.findFirst({
    where: { id: formId, accountId: s.accountId, branchId: s.branchId, active: true, archivedAt: null },
    include: { questions: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
  });
  if (!form) throw changed();
  const byId = new Map(form.questions.map(q => [q.id, q]));
  const parsed = new Map<string, Parsed>();
  for (const answer of answers ?? []) {
    const q = byId.get(answer.questionId);
    if (!q) throw changed();
    if (parsed.has(q.id)) throw new BadRequestException('Her soruya bir kez yanıt verin.');
    const v = answer.value;
    if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) continue;
    const bad = () => new BadRequestException(tmsg('“{soru}” sorusunun yanıtı geçersiz.', { soru: q.label }));
    if (q.kind === 'STARS') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw bad();
      parsed.set(q.id, { questionId: q.id, numberValue: v });
    } else if (q.kind === 'YES_NO') {
      if (typeof v !== 'boolean') throw bad();
      parsed.set(q.id, { questionId: q.id, boolValue: v });
    } else if (q.kind === 'CHOICE') {
      if (typeof v !== 'string' || !optionsOf(q.options).some(o => o.id === v && !o.archived)) throw bad();
      parsed.set(q.id, { questionId: q.id, optionId: v });
    } else {
      if (typeof v !== 'string' || v.trim().length > 500) throw bad();
      parsed.set(q.id, { questionId: q.id, textValue: v.trim() });
    }
  }
  const missing = form.questions.find(q => q.required && !parsed.has(q.id));
  if (missing) throw new BadRequestException(tmsg('“{soru}” sorusu zorunlu.', { soru: missing.label }));
  if (!parsed.size) throw new BadRequestException('En az bir yanıt verin.');
  const rows = form.questions.flatMap(q => parsed.has(q.id) ? [{ q, a: parsed.get(q.id)! }] : []);
  const stars = rows.filter(r => r.a.numberValue != null).map(r => r.a.numberValue!);
  const texts = rows.filter(r => r.a.textValue);
  // Yorumlu olumsuz görüşün şikâyete dönmesi için eski sütunlar doldurulur.
  const comment = texts.length === 1 ? texts[0].a.textValue! : texts.map(r => r.q.label + ': ' + r.a.textValue).join('\n') || null;
  return {
    data: { formId, stars: stars.length ? Math.round(stars.reduce((n, v) => n + v, 0) / stars.length) : null, mood: null, recommend: null, comment },
    answers: [...parsed.values()],
  };
}

type FeedbackData = { formId: string | null; stars: number | null; mood: string | null; recommend: boolean | null; comment: string | null };
const answerKey = (a: { questionId: string; numberValue?: number | null; boolValue?: boolean | null; optionId?: string | null; textValue?: string | null }) =>
  JSON.stringify([a.questionId, a.numberValue ?? null, a.boolValue ?? null, a.optionId ?? null, a.textValue ?? null]);

/** Kayıtlı görüş ile yeni gelen aynı mı (tekrar gönderim). */
export function sameFeedback(old: FeedbackData & { answers: Parameters<typeof answerKey>[0][] }, data: FeedbackData, answers: Parsed[]) {
  return (['formId', 'stars', 'mood', 'recommend', 'comment'] as const).every(k => old[k] === data[k])
    && old.answers.map(answerKey).sort().join() === answers.map(answerKey).sort().join();
}

export async function writeAnswers(tx: Tx, s: Scope, feedbackId: string, answers: Parsed[]) {
  await tx.posQrFeedbackAnswer.deleteMany({ where: { accountId: s.accountId, feedbackId } });
  await tx.posQrFeedbackAnswer.createMany({ data: answers.map(a => ({ ...a, accountId: s.accountId, feedbackId })) });
}

const share = (n: number, total: number) => total ? Math.round(n * 10000 / total) : 0;

/** Soru bazlı sonuç: yıldızda ortalama ve dağılım, evet/hayır oranı, seçenek dağılımı, metin sayısı. */
export async function formReport(tx: Tx, s: BranchScope, id: string, from?: string, to?: string, seen?: boolean) {
  const asOf = new Date();
  const form = await tx.posQrFeedbackForm.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId } });
  if (!form) throw new NotFoundException('Form bulunamadı.');
  const today = localClock(new Date(), s.timezone).day;
  const [y, m, d] = today.split('-').map(Number);
  const range = deliveryReportRange(from ?? (to ? undefined : new Date(Date.UTC(y, m - 1, d - 29)).toISOString().slice(0, 10)), to, s.timezone);
  const createdAt = { gte: range.fromAt, lt: range.until };
  const questions = await tx.posQrFeedbackQuestion.findMany({ where: { accountId: s.accountId, formId: id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  const feedback = await tx.posQrFeedback.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, formId: id, createdAt }, orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, tableId: true, seenAt: true, seenByName: true, answers: { select: { questionId: true, numberValue: true, boolValue: true, optionId: true, textValue: true } } },
  });
  const tableIds = [...new Set(feedback.flatMap(f => f.tableId ? [f.tableId] : []))];
  const tables = new Map((tableIds.length ? await tx.posTable.findMany({ where: { branchId: s.branchId, id: { in: tableIds } }, select: { id: true, name: true } }) : []).map(t => [t.id, t.name]));
  const answers = feedback.flatMap(f => f.answers.map(a => ({ ...a, createdAt: f.createdAt })));
  const ordered = [...questions.filter(q => !q.archivedAt), ...questions.filter(q => q.archivedAt)];
  const results = ordered.map(q => {
    const mine = answers.filter(a => a.questionId === q.id);
    const base = { id: q.id, kind: q.kind, label: q.label, required: q.required, archived: !!q.archivedAt, count: mine.length };
    if (q.kind === 'STARS') {
      const values = mine.map(a => a.numberValue!).filter(v => v != null);
      const distribution = [1, 2, 3, 4, 5].map(star => ({ star, count: values.filter(v => v === star).length, shareBp: share(values.filter(v => v === star).length, values.length) }));
      return { ...base, average: values.length ? Math.round(values.reduce((n, v) => n + v, 0) * 10 / values.length) / 10 : null, distribution };
    }
    if (q.kind === 'YES_NO') {
      const yes = mine.filter(a => a.boolValue === true).length;
      return { ...base, yes, no: mine.length - yes, yesBp: mine.length ? share(yes, mine.length) : null };
    }
    if (q.kind === 'CHOICE') {
      const options = optionsOf(q.options);
      return { ...base, options: options.map(o => {
        const n = mine.filter(a => a.optionId === o.id).length;
        return { id: o.id, label: o.label, archived: !!o.archived, count: n, shareBp: share(n, mine.length) };
      }) };
    }
    return { ...base, latest: mine.filter(a => a.textValue).slice(0, 20).map(a => ({ text: a.textValue!, createdAt: a.createdAt })) };
  });
  const label = (q: (typeof questions)[number], a: Omit<(typeof answers)[number], 'createdAt'>) => {
    if (a.numberValue != null) return String(a.numberValue);
    if (a.boolValue != null) return a.boolValue ? 'Evet' : 'Hayır';
    if (a.optionId) return optionsOf(q.options).find(o => o.id === a.optionId)?.label ?? '';
    return a.textValue ?? '';
  };
  return {
    form: { id: form.id, name: form.name, active: form.active, archived: !!form.archivedAt },
    range: { from: range.from, to: range.to }, timezone: s.timezone, responses: feedback.length, questions: results,
    asOf, unseen: feedback.filter(f => !f.seenAt).length,
    // Dışa aktarma için yanıt başına bir satır (en çok 2000). Görüldü süzgeci yalnız satırları daraltır.
    rows: feedback.filter(f => seen === undefined || !!f.seenAt === seen).slice(0, 2000).map(f => ({
      id: f.id, createdAt: f.createdAt, table: f.tableId ? tables.get(f.tableId) ?? null : null, ...seenView(f),
      answers: Object.fromEntries(f.answers.map(a => [a.questionId, label(questions.find(q => q.id === a.questionId)!, a)])),
    })),
  };
}
