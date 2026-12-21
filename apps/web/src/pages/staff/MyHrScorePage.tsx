/** Personelin kendi İK karnesi (54. aşama): işletme açtıysa görünür. */
import { Alert, Box, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDate } from '../../lib/format';
import { fmtScore, HR_METRIC_ORDER, HR_PERIOD_LABEL, hrPeriod, useMyHrScore } from '../../lib/phase54';
import { factText, ScoreChip } from '../panel/HrScorePage';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

type PeriodKey = keyof typeof HR_PERIOD_LABEL;

export function MyHrScorePage() {
  const [period, setPeriod] = useState<PeriodKey>('lastMonth');
  const report = useMyHrScore(hrPeriod(period));
  const row = report.data?.rows[0];
  const closed = report.error instanceof ApiError && report.error.status === 403;
  return (
    <StaffShell title={t('Karnem')}>
      <TextField select size="small" label={t('Dönem')} value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} sx={{ mb: 2, minWidth: 160 }}>
        {Object.entries(HR_PERIOD_LABEL).map(([k, v]) => (
          <MenuItem key={k} value={k}>
            {t(v)}
          </MenuItem>
        ))}
      </TextField>
      {closed ? (
        <Alert severity="info">{t('İşletmeniz çalışanların kendi karnesini görmesini açmamış.')}</Alert>
      ) : (
        <ErrorAlert error={report.error} />
      )}
      {report.isPending ? (
        <Loading rows={2} />
      ) : (
        row && (
          <Card sx={{ p: 2 }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="h6" component="h2">
                {t('Genel puanım')}
              </Typography>
              <ScoreChip value={row.score} />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {fmtDate(report.data!.from)} - {fmtDate(report.data!.to)} · {factText(row)}
            </Typography>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr max-content', columnGap: 2, rowGap: 0.5 }}>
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
        )
      )}
    </StaffShell>
  );
}
