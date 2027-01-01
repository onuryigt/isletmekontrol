/** İşletmenin ülkesi ve vergi kuralları (docs/sozlesme/ulke-secimi.md). Kurallar sunucudan gelir; burada kopyası yoktur. */
import { currentLocale, t } from '../i18n';
import { useAccountQuery } from './queries';

export interface CountryRules {
  code: string;
  timezone: string;
  /** On binde. */
  rates: number[];
  standard: number;
  /** Oran yazılmadan eklenen ürünün oranı. */
  defaultRate: number;
  taxId: string;
  taxPattern: string;
  taxExample: string;
  /** Vergi dairesi ve şirket türü sorulur (Türkiye). */
  local: boolean;
}

export const useCountries = (enabled = true) => useAccountQuery<CountryRules[]>('countries', '/countries', enabled);

export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames([currentLocale()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Türkiye dışındaki vergi numarası için uyarı; boşsa ya da biçime uyuyorsa null. */
export function foreignTaxProblem(v: string, rules: CountryRules): string | null {
  const s = v.replace(/[\s.\-/]/g, '').toUpperCase();
  return !s || new RegExp(`^(?:${rules.taxPattern})$`).test(s) ? null : t('Bu numara {ad} biçimine uymuyor. Örnek: {ornek}', { ad: rules.taxId, ornek: rules.taxExample });
}
