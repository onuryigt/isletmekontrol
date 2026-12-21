/**
 * Vardiya listesini personele gönderme (üstünlük turu, u-personel): saf kurallar.
 *
 * Her kişiye yalnız kendi satırı gider (başkasının saatini görmez); dönemin
 * günleri ve kapsam başlığı korunur, günlük toplamlar kişinin kendisinden
 * hesaplanır.
 */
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
export function summaryText(row: Pick<Row, 'shiftCount' | 'totalMinutes'>): string {
  return `${row.shiftCount} vardiya, toplam ${hoursText(row.totalMinutes) || '0 sa'}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Kişiye giden e-posta: düz metin ve sade HTML; liste PDF ekinde. */
export function shiftListMail(p: { name: string; title: string; period: string; summary: string; days: { label: string; text: string }[]; note?: string | null }) {
  const subject = `Vardiya listeniz: ${p.period}`;
  const lines = p.days.map((d) => `${d.label}: ${d.text}`);
  const text =
    `Merhaba ${p.name},\n\n` +
    `${p.title} için ${p.period} vardiya listeniz ekte (PDF).\n${p.summary}.\n\n` +
    (lines.length ? `${lines.join('\n')}\n\n` : '') +
    (p.note ? `Yöneticinizin notu: ${p.note}\n\n` : '') +
    'Değişiklik olursa uygulamadaki Vardiyam ekranı güncel kalır.';
  const html =
    `<p>Merhaba ${esc(p.name)},</p>` +
    `<p>${esc(p.title)} için <strong>${esc(p.period)}</strong> vardiya listeniz ekte (PDF). ${esc(p.summary)}.</p>` +
    (lines.length ? `<ul>${p.days.map((d) => `<li><strong>${esc(d.label)}</strong>: ${esc(d.text)}</li>`).join('')}</ul>` : '') +
    (p.note ? `<p>Yöneticinizin notu: ${esc(p.note)}</p>` : '') +
    '<p>Değişiklik olursa uygulamadaki Vardiyam ekranı güncel kalır.</p>';
  return { subject, text, html };
}

const WEEKDAY = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** Kişinin çalıştığı günler: "Pazartesi 05.04: 09:00–17:00". */
export function workDays(r: Pick<ShiftListForPdf, 'days'>, row: Pick<Row, 'cells'>): { label: string; text: string }[] {
  return r.days
    .filter((d) => row.cells[d])
    .map((d) => ({ label: `${WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${d.slice(8, 10)}.${d.slice(5, 7)}`, text: row.cells[d].text }));
}
