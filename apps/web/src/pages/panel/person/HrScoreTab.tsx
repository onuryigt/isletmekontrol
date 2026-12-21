/** Kişi kartında İK karnesi (54. aşama): seçilen dönemde kişinin puanı ve dökümü. */
import { Box, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { fmtScore, HR_METRIC_ORDER, HR_PERIOD_LABEL, hrPeriod, useHrScore } from '../../../lib/phase54';
import { factText, ScoreChip } from '../HrScorePage';
import type { PersonTabProps } from './parts';
import { t } from '../../../i18n';

type PeriodKey = keyof typeof HR_PERIOD_LABEL;

export function HrScoreTab({ id }: PersonTabProps) {
  const [period, setPeriod] = useState<PeriodKey>('last30');
  const range = hrPeriod(period);
  const report = useHrScore({ membershipId: id, ...range });
  const row = report.data?.rows[0];
  return (
    <Box sx={{ maxWidth: 760 }}>
      <TextField select size="small" label={t('Dönem')} value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} sx={{ mb: 2, minWidth: 160 }}>
        {Object.entries(HR_PERIOD_LABEL).map(([k, v]) => (
          <MenuItem key={k} value={k}>
            {v}
          </MenuItem>
        ))}
      </TextField>
      <ErrorAlert error={report.error} />
      {report.isPending ? (
        <Loading rows={2} />
      ) : row ? (
        <Card sx={{ p: 2 }} component="section" aria-label={t('Karne')}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="h6" component="h2">
              {t('Genel puan')}
            </Typography>
            <ScoreChip value={row.score} />
            {report.data?.best?.membershipId === id && <Typography color="warning.main">{t('Dönemin en iyisi')}</Typography>}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {fmtDate(report.data!.from)} - {fmtDate(report.data!.to)} · {factText(row)}
          </Typography>
          <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'max-content max-content', columnGap: 3, rowGap: 0.5 }}>
            {HR_METRIC_ORDER.map((m) => (
              <Box key={m} sx={{ display: 'contents' }}>
                <Typography component="dt">{report.data!.metricLabels[m]}</Typography>
                <Typography component="dd" sx={{ m: 0, fontWeight: 600 }}>
                  {fmtScore(row.metrics[m])}
                </Typography>
              </Box>
            ))}
          </Box>
        </Card>
      ) : (
        <Typography color="text.secondary">{t('Bu kişi için karne yok.')}</Typography>
      )}
    </Box>
  );
}
