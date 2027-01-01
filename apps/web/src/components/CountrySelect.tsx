/** Ülke seçimi: Türkiye dışında o ülkenin KDV oranlarını ve kasada neyin çalışmadığını söyler. */
import { Alert, MenuItem, TextField } from '@mui/material';

import { t } from '../i18n';
import { countryName, type CountryRules } from '../lib/countries';
import { taxLabel } from '../lib/pos';

export function CountrySelect({ value, saved, countries, onChange }: { value: string; /** Kayıtlı ülke; yeni işletmede boş. */ saved?: string; countries: CountryRules[]; onChange(code: string): void }) {
  const rules = countries.find((c) => c.code === value);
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
          {t('Kasa şimdilik Türk lirasıyla çalışır; e-Fatura, e-Arşiv ve yazarkasa yalnız Türkiye’de kullanılır.')}
        </Alert>
      )}
      {saved && saved !== value && <Alert severity="warning">{t('Menüdeki ürünlerin KDV oranı kendiliğinden değişmez. Kaydettikten sonra oranları kontrol edin.')}</Alert>}
    </>
  );
}
