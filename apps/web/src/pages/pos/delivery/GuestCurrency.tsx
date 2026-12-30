/** QR menüde fiyatın döviz karşılığı: yalnız gösterim; sipariş ve ödeme işletmenin biriminde kalır (docs/sozlesme/qr-doviz-karsiligi.md). */
import { fmtMoney } from '../../../lib/format';
import { type Rate, validRate } from '../payment/foreignCash';
import { say } from './guestSay';

export const usableRates = (rates?: Rate[]) => (rates ?? []).filter(validRate);

/** İşletme birimindeki kuruşun dövizdeki karşılığı (sent, en yakına yuvarlanır). */
export const inForeign = (amount: number, rate: number) => Math.round((amount * 1e6) / Math.round(rate * 1e6));

const nameOf = (code: string, lang: string) => {
  try { return new Intl.DisplayNames([lang], { type: 'currency' }).of(code) ?? code; } catch { return code; }
};

export function CurrencyPicker({ rates, value, lang, own, onChange }: { rates: Rate[]; value?: Rate; lang: string; own: string; onChange(code: string): void }) {
  if (!rates.length) return null;
  return <div className="stack">
    <label>{say(lang, 'Döviz karşılığı')}
      <select value={value?.code ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">{say(lang, 'Gösterme')}</option>
        {rates.map((r) => <option key={r.code} value={r.code}>{r.code} · {nameOf(r.code, lang)}</option>)}
      </select></label>
    {value && <small role="status">{say(lang, 'Döviz tutarları yaklaşıktır. Hesabınız {birim} olarak kesilir.', { birim: own })}</small>}
  </div>;
}

/** "≈ €5,65"; döviz seçilmemişse hiçbir şey. */
export function Approx({ amount, rate, perKg }: { amount: number; rate?: Rate; perKg?: boolean }) {
  return rate && amount > 0 ? <small><bdi>≈ {fmtMoney(inForeign(amount, rate.rate), rate.code)}</bdi>{perKg && ' / kg'}</small> : null;
}
