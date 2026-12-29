import { POS_LANGUAGES, type PosLanguage } from '../../../lib/posFloor';
import type { ReportQuery, ReportSection, Selection } from './ReportLists.types';

export type ReportJob = ReportQuery & Selection & {
  clientRequestId: string;
  printerId?: string;
  sections: ReportSection[];
  language: PosLanguage;
};

// Yalnız bu sekmedeki doğrulanmamış baskının numarası ve seçimleri tutulur.
// Rapor satırları, tutarlar, hata metni ve oturum bilgileri buraya yazılmaz.
export function reportPrintKey(memberId: string | undefined, drawer: string, day: string, shift?: string) {
  if (!memberId || !drawer || !day) return undefined;
  return 'pos.x-print.' + JSON.stringify([memberId, drawer, day, shift ?? null]);
}

export function readPrint(key?: string): ReportJob | undefined {
  if (!key) return;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 65536) return;
    const job: ReportJob = JSON.parse(raw);
    const { clientRequestId, scope, sections, language, categories, options } = job;
    if (typeof clientRequestId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(clientRequestId) ||
        (scope !== 'shift' && scope !== 'branch') || !POS_LANGUAGES.includes(language) || typeof options !== 'boolean' ||
        !Array.isArray(categories) || categories.length > 50 || categories.some(v => typeof v !== 'string' || v.length > 200) ||
        !Array.isArray(sections) || !sections.length || sections.length > 3 ||
        sections.some(v => !['PRODUCTS', 'SUMMARY', 'COURIERS'].includes(v))) return;
    const value: ReportJob = { clientRequestId, scope, sections, language, categories, options };
    if (job.ticketState !== undefined) {
      if (scope !== 'branch' || (job.ticketState !== 'OPEN' && job.ticketState !== 'CLOSED')) return;
      value.ticketState = job.ticketState;
    }
    for (const field of ['from', 'to', 'terminalId', 'memberId', 'areaId', 'printerId'] as const) {
      const v = job[field];
      if (v === undefined) continue;
      if ((field !== 'printerId' && scope !== 'branch') || typeof v !== 'string' || v.length > 128) return;
      value[field] = v;
    }
    return value;
  } catch {
    return;
  }
}

export function startPrint(key: string | undefined, job: ReportJob) {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(job));
  } catch { /* Sekme deposu kapalıysa açık rapordaki tekrar korunur. */ }
}

export function clearPrint(key: string | undefined, requestId: string) {
  // Önceki ekrandan geç dönen yanıt yeni bir baskı isteğini silmesin.
  if (!key || readPrint(key)?.clientRequestId !== requestId) return;
  try {
    sessionStorage.removeItem(key);
  } catch { /* Aynı numarayla yeniden denemek ikinci baskı oluşturmaz. */ }
}
