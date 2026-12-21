/**
 * Gün sonu sayım ekranının saf hesapları: tekrarlayan farklar, kişiye göre
 * özet, sayımı girilmemiş günler, arama. Nakit tutarları TL, kalemler kendi biriminde.
 */
import type { CountItemKind, CountSessionView, CountTemplate } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { t } from '../../i18n';

const active = (s: CountSessionView) => s.status === 'ACTIVE';

export interface RepeatedDifference {
  key: string;
  branchId: string;
  branchName: string;
  itemId: string;
  name: string;
  kind: CountItemKind;
  unit: string | null;
  /** Kaç sayımda farklı çıktı. */
  times: number;
  /** Bu kalemin sayıldığı sayım sayısı. */
  counted: number;
  /** Farkların toplamı (işaretli). */
  total: number;
  lastDay: string;
}

/**
 * Aynı şubede aynı kalem birden çok sayımda farklı çıktıysa tek seferlik bir
 * hata değil, düzenli bir sızıntı olabilir: en sık tekrarlayan en üstte.
 */
export function repeatedDifferences(sessions: CountSessionView[], minTimes = 2): RepeatedDifference[] {
  const map = new Map<string, RepeatedDifference>();
  for (const s of sessions.filter(active)) {
    for (const e of s.entries) {
      const key = `${s.branchId}|${e.itemId}`;
      let r = map.get(key);
      if (!r) {
        r = { key, branchId: s.branchId, branchName: s.branchName, itemId: e.itemId, name: e.name, kind: e.kind, unit: e.unit, times: 0, counted: 0, total: 0, lastDay: '' };
        map.set(key, r);
      }
      r.counted += 1;
      if (e.flagged) {
        r.times += 1;
        r.total += e.difference ?? 0;
        if (s.businessDate > r.lastDay) r.lastDay = s.businessDate;
      }
    }
  }
  return [...map.values()]
    .filter((r) => r.times >= minTimes)
    .sort((a, b) => b.times - a.times || Math.abs(b.total) - Math.abs(a.total) || a.name.localeCompare(b.name, 'tr'));
}

export interface CounterSummary {
  id: string;
  name: string;
  sessions: number;
  flagged: number;
  /** Nakit farklarının toplamı (TL); nakit kalemi yoksa null. */
  cash: number | null;
}

/** Sayan kişiye göre: kaç sayım, kaçı farklı, toplam nakit farkı. */
export function byCounter(sessions: CountSessionView[]): CounterSummary[] {
  const map = new Map<string, CounterSummary>();
  for (const s of sessions.filter(active)) {
    let c = map.get(s.countedBy.id);
    if (!c) {
      c = { id: s.countedBy.id, name: s.countedBy.name, sessions: 0, flagged: 0, cash: null };
      map.set(s.countedBy.id, c);
    }
    c.sessions += 1;
    if (s.summary.flagged > 0) c.flagged += 1;
    if (s.summary.cashDifference !== null) c.cash = Math.round(((c.cash ?? 0) + s.summary.cashDifference) * 100) / 100;
  }
  return [...map.values()].sort((a, b) => b.flagged - a.flagged || Math.abs(b.cash ?? 0) - Math.abs(a.cash ?? 0) || a.name.localeCompare(b.name, 'tr'));
}

export interface MissingCounts {
  branchId: string;
  branchName: string;
  days: string[];
}

/**
 * Şablonu olan şubelerde sayımı girilmemiş günler. Bugün sayılmaz; gün sonu
 * sayımı akşam girilir. Şubesiz şablon işletmenin bütün şubelerine geçer.
 */
export function missingCounts(
  templates: Pick<CountTemplate, 'businessId' | 'branchId'>[],
  branches: { id: string; name: string; businessId: string }[],
  sessions: CountSessionView[],
  range: { from: string; to: string },
  today = dayKey(new Date()),
  branchFilter?: string,
): MissingCounts[] {
  const yesterday = dayKey(addDays(new Date(`${today}T12:00:00`), -1));
  const last = range.to < yesterday ? range.to : yesterday;
  if (range.from > last) return [];
  const wanted = new Set<string>();
  for (const t of templates) {
    for (const b of branches) {
      if (t.branchId ? b.id === t.branchId : b.businessId === t.businessId) wanted.add(b.id);
    }
  }
  const done = new Set(sessions.filter(active).map((s) => `${s.branchId}|${s.businessDate}`));
  const out: MissingCounts[] = [];
  for (const b of branches) {
    if (!wanted.has(b.id) || (branchFilter && b.id !== branchFilter)) continue;
    const days: string[] = [];
    for (let d = range.from; d <= last; d = dayKey(addDays(new Date(`${d}T12:00:00`), 1))) {
      if (!done.has(`${b.id}|${d}`)) days.push(d);
    }
    if (days.length) out.push({ branchId: b.id, branchName: b.name, days });
  }
  return out.sort((a, b) => b.days.length - a.days.length || a.branchName.localeCompare(b.branchName, 'tr'));
}

/** Şube, sayım adı, sayan kişi ya da farklı çıkan kalem adında arar. */
export function filterSessions(sessions: CountSessionView[], q: string): CountSessionView[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  if (!needle) return sessions;
  return sessions.filter((s) =>
    [s.branchName, s.templateName, s.countedBy.name, ...s.entries.filter((e) => e.flagged).map((e) => e.name)].some((t) => t.toLocaleLowerCase('tr').includes(needle)),
  );
}

/** Farklı çıkan kalemlerin adları: "Süt, Kasa ve 2 kalem daha". */
export function flaggedNames(s: CountSessionView, max = 2): string {
  const names = s.entries.filter((e) => e.flagged).map((e) => e.name);
  if (names.length <= max) return names.join(', ');
  return t('{kalemler} ve {n} kalem daha', { kalemler: names.slice(0, max).join(', '), n: names.length - max });
}
