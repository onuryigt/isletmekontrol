/** Abonelikle dosya olarak giden satış raporu: hangi rapor, hangi biçim, hangi süzgeçler. */
import { Alert, Autocomplete, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';

import { t } from '../../../i18n';
import { useBranches, useBusinesses } from '../../../lib/queries';
import { FORMAT_LABEL, type ReportFormat, type SubscriptionCatalog, type SubscriptionDraft } from '../../../lib/reportDelivery';
import { reportText } from '../../../lib/reportTexts';
import { productKeys, useSalesReportOptions } from '../../../lib/salesReports';
import { ActiveFilters } from '../sales-reports/ActiveFilters';

type Report = NonNullable<SubscriptionDraft['report']>;

export function ReportFields({ value, reports, formats = ['xlsx', 'csv'], onChange }: { value: Report | null; reports: NonNullable<SubscriptionCatalog['reports']>; formats?: ReportFormat[]; onChange(v: Report | null): void }) {
  const branches = useBranches();
  const businesses = useBusinesses();
  const filtered = !!value && Object.keys(value.params).length > 0;
  // Çiplerdeki personel, bölge ve şube adları için.
  const options = useSalesReportOptions('', filtered);
  const selected = reports.find((r) => r.slug === value?.slug) ?? null;
  const columns = productKeys(value?.params.columns).length;
  return (
    <Box role="group" aria-label={t('Rapor dosyası')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <Autocomplete
          options={[...reports].sort((a, b) => a.group.localeCompare(b.group, 'tr'))}
          groupBy={(r) => t(r.group)}
          getOptionLabel={(r) => reportText(r.title)}
          getOptionKey={(r) => r.slug}
          isOptionEqualToValue={(a, b) => a.slug === b.slug}
          value={selected}
          onChange={(_, r) => onChange(r ? { slug: r.slug, format: value?.format ?? 'xlsx', params: {} } : null)}
          renderInput={(p) => <TextField {...p} label={t('Dosya olarak eklenecek rapor')} placeholder={t('Rapor eklenmez')} />}
          sx={{ flex: '1 1 0', minWidth: 0 }}
        />
        {value && (
          <TextField select label={t('Biçim')} value={value.format} onChange={(e) => onChange({ ...value, format: e.target.value as ReportFormat })} sx={{ width: { sm: 130 }, flexShrink: 0 }}>
            {formats.map((f) => (
              <MenuItem key={f} value={f}>
                {t(FORMAT_LABEL[f])}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      {value && !selected && (
        <Alert severity="warning" sx={{ mt: 1 }} action={<Button color="inherit" size="small" onClick={() => onChange(null)}>{t('Raporu kaldır')}</Button>}>
          {t('Abonelikteki raporu görme izniniz yok ya da rapor aboneliğe eklenemiyor.')}
        </Alert>
      )}
      {filtered && (
        <ActiveFilters
          params={new URLSearchParams(value.params)}
          set={(patch) => onChange({ ...value, params: Object.fromEntries(Object.entries({ ...value.params, ...patch }).filter((e): e is [string, string] => !!e[1])) })}
          options={options.data}
          branches={branches.data}
          businesses={businesses.data}
        />
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
        {value
          ? [columns > 0 && t('{n} sütun seçili.', { n: columns }), t('Raporun tarihini sıklık, şubesini aşağıdaki kapsam belirler.')].filter(Boolean).join(' ')
          : t('Süzgeçli bir raporu düzenli almak için raporu açıp süzgeçleri seçin ve "Düzenli gönder"e basın.')}
      </Typography>
    </Box>
  );
}
