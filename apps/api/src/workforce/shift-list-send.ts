/**
 * Vardiya listesini personele gönderme (üstünlük turu, u-personel): saf kurallar.
 *
 * Her kişiye yalnız kendi satırı gider (başkasının saatini görmez); dönemin
 * günleri ve kapsam başlığı korunur, günlük toplamlar kişinin kendisinden
 * hesaplanır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { hoursText, ShiftListForPdf } from './shift-list-pdf';

type Row = ShiftListForPdf['rows'][number];

/** Listeden tek kişilik liste (PDF eki için). */
export function personalList(r: ShiftListForPdf, row: Row): ShiftListForPdf {
  return {
    ...r,
    rows: [row],
    dayTotals: Object.fromEntries(r.days.map((d) => [d, { people: row.cells[d] ? 1 : 0, minutes: row.cells[d]?.minutes ?? 0 }])),
    totals: { people: 1, shiftCount: row.shiftCount, totalMinutes: row.totalMinutes },
  };
}

const dayText = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Dönem metni: "05.04.2027 – 11.04.2027". */
export function periodText(r: Pick<ShiftListForPdf, 'from' | 'to'>): string {
  return r.from === r.to ? dayText(r.from) : `${dayText(r.from)} – ${dayText(r.to)}`;
}

/** Bildirim ve e-posta özeti: "3 vardiya, toplam 22,5 sa". */
export function summaryText(row: Pick<Row, 'shiftCount' | 'totalMinutes'>, lang: Lang = 'tr'): string {
  return t(lang, '{adet} vardiya, toplam {sure}', { adet: row.shiftCount, sure: hoursText(row.totalMinutes) || '0 sa' });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Kişiye giden e-posta: düz metin ve sade HTML; liste PDF ekinde. */
export function shiftListMail(
  p: { name: string; title: string; period: string; summary: string; days: { label: string; text: string }[]; note?: string | null },
  lang: Lang = 'tr',
) {
  const subject = t(lang, 'Vardiya listeniz: {donem}', { donem: p.period });
  const lines = p.days.map((d) => `${d.label}: ${d.text}`);
  const hello = (name: string) => t(lang, 'Merhaba {ad},', { ad: name });
  const noteText = (note: string) => t(lang, 'Yöneticinizin notu: {not}', { not: note });
  const footer = t(lang, 'Değişiklik olursa uygulamadaki Vardiyam ekranı güncel kalır.');
  const text =
    `${hello(p.name)}\n\n` +
    `${t(lang, '{baslik} için {donem} vardiya listeniz ekte (PDF).', { baslik: p.title, donem: p.period })}\n${p.summary}.\n\n` +
    (lines.length ? `${lines.join('\n')}\n\n` : '') +
    (p.note ? `${noteText(p.note)}\n\n` : '') +
    footer;
  const html =
    `<p>${hello(esc(p.name))}</p>` +
    `<p>${t(lang, '{baslik} için <strong>{donem}</strong> vardiya listeniz ekte (PDF).', { baslik: esc(p.title), donem: esc(p.period) })} ${esc(p.summary)}.</p>` +
    (lines.length ? `<ul>${p.days.map((d) => `<li><strong>${esc(d.label)}</strong>: ${esc(d.text)}</li>`).join('')}</ul>` : '') +
    (p.note ? `<p>${noteText(esc(p.note))}</p>` : '') +
    `<p>${footer}</p>`;
  return { subject, text, html };
}

const WEEKDAY = [
  tmsg('Pazar'),
  tmsg('Pazartesi'),
  tmsg('Salı'),
  tmsg('Çarşamba'),
  tmsg('Perşembe'),
  tmsg('Cuma'),
  tmsg('Cumartesi'),
];

/** Kişinin çalıştığı günler: "Pazartesi 05.04: 09:00–17:00". */
export function workDays(r: Pick<ShiftListForPdf, 'days'>, row: Pick<Row, 'cells'>, lang: Lang = 'tr'): { label: string; text: string }[] {
  return r.days
    .filter((d) => row.cells[d])
    .map((d) => ({ label: `${t(lang, WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()])} ${d.slice(8, 10)}.${d.slice(5, 7)}`, text: row.cells[d].text }));
}
