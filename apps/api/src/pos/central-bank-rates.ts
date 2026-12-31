import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { FOREIGN_CODES } from './foreign-cash';

const URL = 'https://www.tcmb.gov.tr/kurlar/today.xml';
const FRESH_MS = 30 * 60_000;
const MAX_BYTES = 200_000;

export interface BankRates { /** Bültenin günü; hafta sonu ve tatilde son iş günüdür. */ date: string; rates: { code: string; rate: number }[] }

/** Merkez Bankası'nın günlük listesi: 1 dövizin lira karşılığı. Kasa kâğıt para aldığı için efektif alış, o yoksa döviz alış kuru. */
export function parseCentralBank(xml: string): BankRates {
  const [, day, month, year] = /<Tarih_Date\b[^>]*\bTarih="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml) ?? [];
  const rates = [...xml.matchAll(/<Currency\b([^>]*)>([\s\S]*?)<\/Currency>/g)].flatMap(([, attributes, body]) => {
    const code = /\bCurrencyCode="([A-Z]{3})"/.exec(attributes)?.[1];
    const field = (name: string) => Number(new RegExp(`<${name}>\\s*([\\d.]+)\\s*</${name}>`).exec(body)?.[1] ?? 0);
    const rate = Number(((field('BanknoteBuying') || field('ForexBuying')) / field('Unit')).toFixed(4));
    return code && (FOREIGN_CODES as readonly string[]).includes(code) && Number.isFinite(rate) && rate > 0 ? [{ code, rate }] : [];
  });
  if (!day || !rates.length) throw new Error('Kur listesi okunamadı.');
  return { date: `${year}-${month}-${day}`, rates };
}

@Injectable()
export class CentralBankRates {
  /** Testler değiştirir. */
  fetch: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init);
  private last?: { at: number; value: BankRates };

  /** Son okunan liste; ağa çıkmaz. */
  seen() { return this.last?.value; }

  forget() { this.last = undefined; }

  async today(now = Date.now()): Promise<BankRates> {
    if (this.last && now - this.last.at < FRESH_MS) return this.last.value;
    try {
      const res = await this.fetch(URL, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      if (xml.length > MAX_BYTES) throw new Error('Kur listesi beklenenden büyük.');
      this.last = { at: now, value: parseCentralBank(xml) };
      return this.last.value;
    } catch {
      throw new ServiceUnavailableException({ statusCode: 503, code: 'CENTRAL_BANK_UNREACHABLE', message: tmsg('Merkez Bankası kurları şu an okunamadı. Biraz sonra yeniden deneyin ya da kuru elle yazın.') });
    }
  }
}
