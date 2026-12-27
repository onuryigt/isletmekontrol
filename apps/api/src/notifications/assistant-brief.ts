import { BadRequestException } from '@nestjs/common';
import type { NotificationPreference } from '@prisma/client';
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { dailyRisks, type FranchiseDailyRow } from '../franchise-office/franchise-daily';
import { t, type Lang } from '../i18n/dictionary';
import { localParts, nextRunAt, periodFor, validTimeZone } from '../report-delivery/digest';

export const BRIEF_KIND = 'ASSISTANT_BRIEF';
export interface BriefInput {
  enabled: boolean;
  branchId?: string | null;
  sendHour: number;
  risksOnly: boolean;
}

type BriefPref = Pick<NotificationPreference,
  'assistantBriefBranchId' | 'assistantBriefHour' | 'assistantBriefRisksOnly' | 'assistantBriefNextAt' | 'assistantBriefLastDay'>;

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

export function briefView(pref: BriefPref | null, branches: BriefBranch[]) {
  const branchId = branches.find(b => b.id === pref?.assistantBriefBranchId)?.id ?? null;
  return {
    /** Kayıtlı bir şube var ama şu an ulaşılamıyor (modül, izin, arşiv, asistan ayarı). Hangi şube olduğu dönmez. */
    assistantBriefPaused: !!pref?.assistantBriefBranchId && !branchId,
    assistantBriefBranches: branches,
    assistantBrief: {
      enabled: !!branchId, branchId,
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
  return {
    assistantBriefBranchId: branch?.id ?? kept ?? null,
    assistantBriefHour: input.sendHour,
    assistantBriefRisksOnly: input.risksOnly,
    assistantBriefNextAt: branch ? nextBrief(branch, input.sendHour, now, previous?.assistantBriefLastDay)
      : kept ? previous?.assistantBriefNextAt ?? null : null,
  };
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
    new Intl.NumberFormat(lang, { style: 'currency', currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : 'TRY' }).format(n / 100);
  // Farklı para birimleri toplanmaz, yan yana yazılır.
  const parts = row.currencyTotals.length ? row.currencyTotals : [row];
  const each = (value: (p: (typeof parts)[number]) => number | null) => parts.map(p => money(value(p) ?? 0, p.currency)).join(' + ');
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const date = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day));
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
