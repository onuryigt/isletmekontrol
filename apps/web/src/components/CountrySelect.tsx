/** Ülke seçimi: Türkiye dışında o ülkenin KDV oranlarını ve kasada neyin çalışmadığını söyler. */
import { Alert, MenuItem, TextField } from '@mui/material';

import { t } from '../i18n';
import { countryName, type CountryRules } from '../lib/countries';
import { taxLabel } from '../lib/pos';

export function CountrySelect({ value, saved, countries, onChange }: { value: string; /** Kayıtlı ülke; yeni işletmede boş. */ saved?: string; countries: CountryRules[]; onChange(code: string): void }) {
  const rules = countries.find((c) => c.code === value);
  const fractions = rules?.rates.filter((r) => r % 100) ?? [];
  // Türkiye başta, ötekiler ekran dilindeki ada göre.
  const list = [...countries].map((c) => ({ ...c, name: countryName(c.code) })).sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
  return (
    <>
      <TextField select label={t('Ülke')} value={value} onChange={(e) => onChange(e.target.value)}>
        {list.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
      </TextField>
      {rules && !rules.local && (
        <Alert severity="info" variant="outlined">
          {t('KDV oranları {oranlar} olarak gelir.', { oranlar: rules.rates.filter((r) => r > 0).map(taxLabel).join(', ') })}{' '}
          {t('Oran yazmadan eklediğiniz ürün %{oran} ile açılır. Yemeğe indirimli oran uygulanıyorsa ürünü eklerken o oranı seçin.', { oran: taxLabel(rules.defaultRate).slice(1) })}{' '}
          {t('Kasa şimdilik Türk lirasıyla çalışır; e-Fatura, e-Arşiv ve yazarkasa yalnız Türkiye’de kullanılır.')}
          {fractions.length > 0 && <>{' '}{t('Alış faturası kalemine şimdilik yalnız tam oran yazılır; {oranlar} oranlı kalemleri kontrol edin.', { oranlar: fractions.map(taxLabel).join(', ') })}</>}
        </Alert>
      )}
      {saved && saved !== value && (
        <Alert severity="warning">
          {t('Menüdeki ürünlerin KDV oranı kendiliğinden değişmez. Kaydettikten sonra oranları kontrol edin.')}{' '}
          {t('Saat dilimini elle değiştirmediyseniz yeni ülkenin saat dilimi gelir.')}
          {rules && !rules.local && <>{' '}{t('Vergi dairesi ve şirket türü yalnız Türkiye’de kullanılır; kaydedince silinir.')}</>}
        </Alert>
      )}
    </>
  );
}
