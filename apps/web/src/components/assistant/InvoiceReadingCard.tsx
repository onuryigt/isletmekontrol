/** Sohbette okunan faturanın özeti (docs/sozlesme/asistan-fatura-taslak-karti.md). */
import { Alert, Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { t } from '../../i18n';
import { type AiModel, fmtSeconds, type InvoiceReading } from '../../lib/ai';
import { fmtRecordedMoney } from '../../lib/format';

export function InvoiceReadingCard({ reading: r, models }: { reading: InvoiceReading; models: AiModel[] }) {
  const rows: [string, ReactNode][] = [
    [t('Tedarikçi'), r.supplierName],
    [t('Fatura no'), r.documentNo],
    [t('Ödenecek tutar'), r.documentTotal != null && fmtRecordedMoney(r.documentTotal, r.currency)],
    [t('Kalem'), String(r.lineCount)],
    // null: bakılmadı (satış faturası ya da stok kapalı); sıfır diye gösterilmez.
    [t('Stokla eşleşmeyen'), r.unmatchedLineCount != null && String(r.unmatchedLineCount)],
    [t('Model'), r.model && (models.find((m) => m.key === r.model)?.label ?? r.model)],
    [t('Okuma süresi'), fmtSeconds(r.durationMs)],
  ];
  return (
    <Box role="group" aria-label={t('Okunan fatura')} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
      <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 2, rowGap: 0.5 }}>
        {rows.filter(([, v]) => v).map(([label, value]) => (
          <Box key={label} sx={{ display: 'contents' }}>
            <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
      {r.uncertainFields.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1 }}>{t('{n} alan kesin okunamadı. Taslakta kontrol edin.', { n: r.uncertainFields.length })}</Alert>
      )}
    </Box>
  );
}
