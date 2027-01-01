import { intlLocale } from '../finance/finance-i18n';
import { BadRequestException } from '@nestjs/common';
import type { NotificationPreference } from '@prisma/client';
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { dailyRisks, type FranchiseDailyResult, type FranchiseDailyRow } from '../franchise-office/franchise-daily';
import { t, translateText, type Lang } from '../i18n/dictionary';
import { localParts, nextRunAt, periodFor, validTimeZone } from '../report-delivery/digest';

export const BRIEF_KIND = 'ASSISTANT_BRIEF';
/** Bir özete giren en çok şube. */
export const MAX_BRIEF_BRANCHES = 50;
export interface BriefInput {
  enabled: boolean;
  branchId?: string | null;
  moreBranchIds?: string[];
  sendHour: number;
  risksOnly: boolean;
}

type BriefPref = Pick<NotificationPreference,
  'assistantBriefBranchId' | 'assistantBriefMoreBranchIds' | 'assistantBriefHour' | 'assistantBriefRisksOnly' | 'assistantBriefNextAt' | 'assistantBriefLastDay'>;

export async function briefBranches(tx: Tx, access: Access, branchId?: string) {
  const ai = access.branchWhere('AI_USE');
  const sales = access.branchWhere('SALES_VIEW');
  if (!ai || !sales) return [];
  const settings = await tx.aiSettings.findUnique({ where: { accountId: access.accountId }, select: { assistantEnabled: true } });
  if (settings?.assistantEnabled === false) return [];
  const rows = await tx.branch.findMany({
    where: { AND: [ai, sales], archivedAt: null, business: { archivedAt: null }, ...(branchId ? { id: branchId } : {}) },
    select: {
      id: true, businessId: true, name: true, timezone: true, dayCutoffHour: true,
      business: { select: { name: true, timezone: true, currency: true } },
      salesTarget: { select: { openHour: true, closeHour: true } },
    },
    orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
  });
  return rows.filter(b => access.coversBranch('AI_USE', b) && access.coversBranch('SALES_VIEW', b))
    .map(b => ({
      id: b.id, name: b.name, businessName: b.business.name, currency: b.business.currency,
      timezone: b.timezone ?? b.business.timezone,
      cutoffHour: b.dayCutoffHour ?? (b.salesTarget && b.salesTarget.closeHour < b.salesTarget.openHour ? b.salesTarget.closeHour : 0),
    })).filter(b => validTimeZone(b.timezone));
}
type BriefBranch = Awaited<ReturnType<typeof briefBranches>>[number];

/**
 * Özete giren şubeler: önce ana şube, sonra aynı saat dilimindeki eklenenler.
 * Ana şubeye ulaşılamıyorsa boştur. Eklenen şubeye ulaşılamıyorsa o atlanır.
 */
export function briefScope(pref: Pick<BriefPref, 'assistantBriefBranchId' | 'assistantBriefMoreBranchIds'> | null, branches: BriefBranch[]) {
  const main = branches.find(b => b.id === pref?.assistantBriefBranchId);
  if (!main) return [];
  const more = new Set(pref!.assistantBriefMoreBranchIds);
  return [main, ...branches.filter(b => b.id !== main.id && more.has(b.id) && b.timezone === main.timezone)];
}

/** Özet, giren şubelerin en geç kapananı kapanınca hazırlanır. */
export const briefClock = (scope: BriefBranch[]) => ({ timezone: scope[0].timezone, cutoffHour: Math.max(...scope.map(b => b.cutoffHour)) });

export function briefView(pref: BriefPref | null, branches: BriefBranch[]) {
  const scope = briefScope(pref, branches);
  const branchId = scope[0]?.id ?? null;
  return {
    /** Kayıtlı bir şube var ama şu an ulaşılamıyor (modül, izin, arşiv, asistan ayarı). Hangi şube olduğu dönmez. */
    assistantBriefPaused: !!pref?.assistantBriefBranchId && !branchId,
    assistantBriefBranches: branches,
    /** Seçili olup şu an özete giremeyen şube sayısı. */
    assistantBriefMissing: branchId ? pref!.assistantBriefMoreBranchIds.length + 1 - scope.length : 0,
    assistantBriefMax: MAX_BRIEF_BRANCHES,
    assistantBrief: {
      enabled: !!branchId, branchId,
      moreBranchIds: scope.slice(1).map(b => b.id),
      sendHour: pref?.assistantBriefHour ?? 9,
      risksOnly: pref?.assistantBriefRisksOnly ?? false,
    },
    assistantBriefNextAt: branchId ? pref?.assistantBriefNextAt?.toISOString() ?? null : null,
  };
}

/**
 * İstemci başka bir şube, saat dilimi veya gönderim tarihi belirleyemez.
 * Seçim yalnız yeni bir şube açılınca ya da kapatma isteği şubeyi de taşıyınca
 * bırakılır. Şubesiz kapalı değerler, ekranın seçimi göremediğini gösterir
 * (duraklamış ya da eski görünüm): saat ve tercih kaydedilir, seçim kalır.
 * Erişim o arada geri gelmiş olabilir; bu yüzden şu anki duruma bakılmaz.
 */
export function briefUpdate(input: BriefInput, branches: BriefBranch[], previous: BriefPref | null, now: Date) {
  const kept = !input.enabled && !input.branchId ? previous?.assistantBriefBranchId : null;
  const branch = branches.find(b => b.id === (input.enabled ? input.branchId : kept));
  if (input.enabled && !branch) throw new BadRequestException('Asistan özeti için erişebildiğiniz bir şube seçin.');
  const mainId = branch?.id ?? kept ?? null;
  const more = mainId ? moreBranches(input, branches, previous, branch) : [];
  const scope = branch ? briefScope({ assistantBriefBranchId: branch.id, assistantBriefMoreBranchIds: more }, branches) : [];
  return {
    assistantBriefBranchId: mainId,
    assistantBriefMoreBranchIds: more,
    assistantBriefHour: input.sendHour,
    assistantBriefRisksOnly: input.risksOnly,
    assistantBriefNextAt: branch ? nextBrief(briefClock(scope), input.sendHour, now, previous?.assistantBriefLastDay)
      : kept ? previous?.assistantBriefNextAt ?? null : null,
  };
}

/** Kişinin seçtiği şubeler; seçili olup şu an göremediği şube seçimde kalır, erişim dönünce özete yine girer. */
function moreBranches(input: BriefInput, branches: BriefBranch[], previous: BriefPref | null, main?: BriefBranch) {
  const saved = previous?.assistantBriefMoreBranchIds ?? [];
  const chosen = input.enabled ? input.moreBranchIds : undefined;
  if (!chosen) return saved.filter(id => id !== main?.id);
  for (const id of chosen) {
    const b = branches.find(x => x.id === id);
    if (!b) throw new BadRequestException('Asistan özeti için erişebildiğiniz bir şube seçin.');
    if (b.timezone !== main!.timezone) throw new BadRequestException('Aynı özette yalnız aynı saat dilimindeki şubeler olabilir.');
  }
  const hidden = saved.filter(id => !branches.some(b => b.id === id));
  return [...new Set([...chosen, ...hidden])].filter(id => id !== main!.id).slice(0, MAX_BRIEF_BRANCHES - 1);
}

export function nextBrief(branch: Pick<BriefBranch, 'timezone' | 'cutoffHour'>, hour: number, now: Date, lastDay?: Date | null) {
  const schedule = { frequency: 'DAILY' as const, weekday: null, sendHour: Math.max(hour, branch.cutoffHour), timeZone: branch.timezone };
  const next = nextRunAt(schedule, now);
  // Gün içinde saat değiştirilse veya yaz saati geriye alınsa da aynı günün özeti tekrarlanmaz.
  return lastDay && periodFor(schedule, next).to <= lastDay.toISOString().slice(0, 10) ? nextRunAt(schedule, next) : next;
}

/** Kesinti sonrasında eski kuyrukları yağdırmadan yalnız en son kapanan günü değerlendir. */
export function dueBriefDay(branch: Pick<BriefBranch, 'timezone' | 'cutoffHour'>, pref: BriefPref, now: Date) {
  if (localParts(now, branch.timezone).h < Math.max(pref.assistantBriefHour, branch.cutoffHour)) return null;
  const day = periodFor({ frequency: 'DAILY', timeZone: branch.timezone }, now).to;
  return pref.assistantBriefLastDay && day <= pref.assistantBriefLastDay.toISOString().slice(0, 10) ? null : day;
}

/** Yalnız doğrulanmış rakamlar kullanılır. İşletme verisi üçüncü tarafa aktarılmaz, kredi tüketilmez. */
export function renderBrief(row: FranchiseDailyRow, day: string, lang: Lang) {
  const money = (n: number, currency: string | null) =>
    new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : 'TRY' }).format(n / 100);
  // Farklı para birimleri toplanmaz, yan yana yazılır.
  const parts = row.currencyTotals.length ? row.currencyTotals : [row];
  const each = (value: (p: (typeof parts)[number]) => number | null) => parts.map(p => money(value(p) ?? 0, p.currency)).join(' + ');
  const percent = new Intl.NumberFormat(intlLocale(lang), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const date = new Intl.DateTimeFormat(intlLocale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day));
  const title = [t(lang, 'Asistan özeti'), row.branch, date].join(' · ');
  const stats = [
    t(lang, 'Net ciro') + ' ' + each(p => p.net),
    t(lang, 'Fiş sayısı') + ' ' + row.receipts,
    t(lang, 'Ortalama hesap') + ' ' + each(p => p.avgBasket),
  ];
  // Geçen hafta başka birimdeyse kıyas yazılmaz.
  if (row.prevNet !== null) stats.push(t(lang, 'Geçen hafta') + ' ' + money(row.prevNet, row.currency) + (row.change === null ? '' : ' (' + percent.format(row.change / 100) + ')'));
  if (row.cancelledCount) stats.push(t(lang, 'İptal') + ' ' + row.cancelledCount);
  const advice: string[] = [];
  const risk = dailyRisks(row, row.prevNet, row.prevReceipts);
  if (risk.silent) advice.push(t(lang, 'Satış kaydı yok. Şubenin açık olup olmadığını ve kasa bağlantısını kontrol edin.'));
  else if (risk.drop !== null) advice.push(t(lang, 'Ciro düştü. Fiş sayısını ve ortalama hesabı karşılaştırın.'));
  if (risk.cancellations) {
    advice.push(t(lang, 'İptal oranı yüksek. İptal nedenlerini inceleyin.'));
  }
  return { title, body: [...advice, stats.join(' · ')].join('\n') };
}

/**
 * Birden çok şubenin özeti: önce toplam, sonra sorunlu şubeler, sonra ciroya göre ötekiler.
 * `maxLength` içine sığmayan şubeler yarım yazılmaz, sayısı eklenir.
 */
export function renderBranchesBrief(result: Pick<FranchiseDailyResult, 'rows' | 'totals' | 'currency' | 'currencyTotals'>, day: string, lang: Lang, maxLength: number) {
  const money = (n: number, currency: string | null) =>
    new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : 'TRY' }).format(n / 100);
  const percent = new Intl.NumberFormat(intlLocale(lang), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const net = (r: { net: number | null; currency: string | null; currencyTotals: { net: number; currency: string }[] }) =>
    (r.currencyTotals.length ? r.currencyTotals.map(c => money(c.net, c.currency)) : [money(r.net ?? 0, r.currency)]).join(' + ');
  const change = (r: { change: number | null }) => r.change === null ? '' : ' (' + percent.format(r.change / 100) + ')';
  const { rows, totals } = result;
  const date = new Intl.DateTimeFormat(intlLocale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day));
  const title = [t(lang, 'Asistan özeti · {n} şube', { n: rows.length }), date].join(' · ');
  const total = [t(lang, 'Net ciro') + ' ' + net({ ...result, net: totals.net }), t(lang, 'Fiş sayısı') + ' ' + totals.receipts];
  if (totals.prevNet !== null) total.push(t(lang, 'Geçen hafta') + ' ' + money(totals.prevNet, result.currency) + change(totals));
  // Aynı adlı şubeler işletmesiyle ayrılır.
  const named = (r: FranchiseDailyRow) => rows.some(x => x !== r && x.branch === r.branch) ? r.business + ' ' + r.branch : r.branch;
  const ordered = [...rows.filter(r => r.alerts.length), ...rows.filter(r => !r.alerts.length)];
  const lines = ordered.map(r => named(r) + ': ' + [net(r) + change(r), ...r.alerts.map(a => translateText(lang, a))].join(' · '));
  const body = (listed: number) => [total.join(' · '), ...lines.slice(0, listed),
    ...(listed < lines.length ? [t(lang, '+{n} şube daha', { n: lines.length - listed })] : [])].join('\n');
  let listed = lines.length;
  while (listed > 0 && body(listed).length > maxLength) listed--;
  return { title, body: body(listed) };
}
