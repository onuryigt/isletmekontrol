/**
 * Yapay zekâ kredisi (saf mantık, 56. aşama).
 *
 * Kredi defteri `ai_credit_entries` tablosudur; bakiye bütün hareketlerin
 * toplamıdır. Hareketler:
 *  - MONTHLY_GRANT (+): modül açık hesaba her ay verilen ücretsiz kredi.
 *  - USAGE (−): asistanın, belge okumanın, açıklamanın harcadığı kredi.
 *  - EXPIRY (−): ay bitince kullanılmayan ücretsiz kredi düşer (devretmez).
 *  - ADJUSTMENT (±): platformun düzeltmesi (bu aşamada uç yok).
 *
 * Kullanım önce ayın ücretsiz kredisinden düşer. Ay hesabı Türkiye saatiyle.
 */
export const AI_PERIOD_TZ = 'Europe/Istanbul';

/** YYYY-AA (Türkiye saatiyle). */
export function creditPeriod(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: AI_PERIOD_TZ, year: 'numeric', month: '2-digit' }).formatToParts(at);
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  return `${y}-${m}`;
}

export function previousPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Bir yanıtın kredisi: her başlayan 400 birim (girdi + 3 × çıktı) bir kredi,
 * modelin çarpanıyla çarpılır; en az 1.
 */
export function completionCredits(inputUnits: number, outputUnits: number, multiplier: number): number {
  const units = Math.max(0, inputUnits) + 3 * Math.max(0, outputUnits);
  return Math.max(1, Math.ceil((Math.ceil(units / 400) || 1) * multiplier));
}

export interface PeriodTotals {
  granted: number;
  /** Bu ayın kullanımı (pozitif sayı). */
  used: number;
  adjusted: number;
}

/** Ayın bitiminde düşecek ücretsiz kredi: verilen − kullanılan (en az 0). */
export function expiringFree(t: PeriodTotals): number {
  return Math.max(0, t.granted - t.used);
}

export interface BalanceView {
  balance: number;
  /** Bu ayın ücretsiz kredisi: verilen, kullanılan, kalan. */
  monthly: { granted: number; used: number; remaining: number };
  /** Ücretsiz krediden sonra kalan (düzeltmelerden gelen) kredi. */
  extra: number;
  /** Bakiye uyarı eşiğinin altında mı? */
  low: boolean;
  exhausted: boolean;
}

export function balanceView(totalBalance: number, current: PeriodTotals, warnPercent: number): BalanceView {
  const balance = Math.max(0, totalBalance);
  const remaining = Math.min(balance, Math.max(0, current.granted - current.used));
  const threshold = Math.floor((current.granted * warnPercent) / 100);
  return {
    balance,
    monthly: { granted: current.granted, used: current.used, remaining },
    extra: Math.max(0, balance - remaining),
    low: balance > 0 && balance <= threshold,
    exhausted: balance <= 0,
  };
}

/** Uyarı gitmeli mi: eşik altına inildi ve bu ay henüz gitmedi. */
export function shouldWarn(view: BalanceView, granted: number, warnPercent: number, warnedPeriod: string | null, period: string): boolean {
  if (warnedPeriod === period || granted <= 0 || warnPercent <= 0) return false;
  return view.balance <= Math.floor((granted * warnPercent) / 100);
}
