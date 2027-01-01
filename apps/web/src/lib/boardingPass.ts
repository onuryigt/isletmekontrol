/** Biniş kartı barkodu (IATA 792, "M1…"). Yolcunun adı ve rezervasyon kodu okunmaz. */
export interface BoardingPass {
  flight: string;
  from?: string;
  to?: string;
  /** YYYY-MM-DD */
  date?: string;
  seat?: string;
}

const FLIGHT = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** Kart yalnız yılın gününü taşır: bugüne en yakın yıl alınır. */
function dayOf(julian: string, now: Date): string | undefined {
  const day = Number(julian);
  if (!/^\d{3}$/.test(julian) || day < 1 || day > 366) return undefined;
  const near = [-1, 0, 1].map(y => new Date(now.getFullYear() + y, 0, day))
    .sort((a, b) => Math.abs(a.getTime() - now.getTime()) - Math.abs(b.getTime() - now.getTime()))[0];
  return `${near.getFullYear()}-${pad(near.getMonth() + 1)}-${pad(near.getDate())}`;
}

/** Okutulan kod biniş kartı mı. Uçuşu anlaşılmasa da yolcunun adını taşır: ürün barkodu gibi aranmaz, hiçbir yere gönderilmez. */
export const isBoardingPass = (text: string) => /^\s*M[1-4]/i.test(text) && text.trim().length > 40;

/** Okutulan kart ya da elle yazılan uçuş numarası. Aktarmalı kartta her uçuş ayrı döner; anlaşılmazsa boş. */
export function readBoardingPass(text: string, now = new Date()): BoardingPass[] {
  // Türkçe düzenli klavye okuyucusu I yerine ı ya da İ yazabilir.
  const code = text.replace(/[ıİ]/g, 'I').toUpperCase().replace(/^\s+/, '');
  const legs = /^M([1-4])/.exec(code);
  if (!legs || code.length < 58) {
    const typed = code.replace(/\s/g, '');
    return FLIGHT.test(typed) && /[A-Z]/.test(typed.slice(0, 2)) ? [{ flight: typed }] : [];
  }
  const out: BoardingPass[] = [];
  let at = 23; // ilk uçuşun rezervasyon kodu
  for (let i = 0; i < Number(legs[1]) && code.length >= at + 35; i++) {
    const part = (from: number, length: number) => code.slice(at + from, at + from + length).trim();
    const number = /^0*(\d{1,4}[A-Z]?)$/.exec(part(16, 5));
    const flight = part(13, 3) + (number?.[1] ?? '');
    const [from, to] = [part(7, 3), part(10, 3)];
    if (!number || !FLIGHT.test(flight) || !/^[A-Z]{6}$/.test(from + to)) break;
    const date = dayOf(part(21, 3), now);
    const seat = /^0*(\d{1,3}[A-Z])$/.exec(part(25, 4))?.[1];
    out.push({ flight, from, to, ...(date ? { date } : {}), ...(seat ? { seat } : {}) });
    // Uçuşun 37 karakterlik zorunlu bölümünü, uzunluğu onaltılık yazılan ek bölüm izler.
    at += 37 + (parseInt(code.slice(at + 35, at + 37), 16) || 0);
  }
  return out;
}

export const flightText = (p: BoardingPass) => [p.flight, p.from && p.to && `${p.from}-${p.to}`, p.seat].filter(Boolean).join(' · ');
