/** Sınırı aşarak alınan nakit: adisyon ve cari tahsilat. */
import { Alert, Box, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, type Theme, Typography, useMediaQuery } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { DateRangeField } from '../../../../components/table/DateRangeField';
import { SectionCard } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { BREACH_MAX_DAYS, type CashBreach, useCashBreaches, useReportBranches } from '../../../../lib/cashLimits';
import { shiftDay } from '../../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../../lib/format';
import { todayKey } from '../../../../lib/personnel';
import { useSharedBranch } from '../../../../lib/sharedBranch';
import { BranchPicker } from '../common';

const what = (b: CashBreach) => (b.source === 'TICKET' ? (b.ticketNumber == null ? t('Adisyon') : t('Adisyon {no}', { no: b.ticketNumber })) : [t('Cari tahsilat'), b.accountName].filter(Boolean).join(' · '));

function Marks({ b }: { b: CashBreach }) {
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      <Chip size="small" variant="outlined" label={b.mode === 'BLOCK' ? t('Engelle') : t('Uyar')} />
      {b.offline && <Chip size="small" color="warning" variant="outlined" label={t('Bağlantı yokken')} />}
      {!b.active && <Chip size="small" variant="outlined" label={t('Sonradan geri alındı')} />}
    </Stack>
  );
}

export function CashBreaches() {
  const units = useReportBranches(true);
  const [stored, setBranchId] = useSharedBranch(units.data);
  const branches = units.data ?? [];
  const branch = branches.find((b) => b.id === stored) ?? branches[0];
  const today = todayKey();
  const [range, setRange] = useState(() => ({ from: shiftDay(today, -29), to: today }));
  const q = useCashBreaches(branch?.id, range);
  const items = q.data?.items ?? [];
  const narrow = useMediaQuery((th: Theme) => th.breakpoints.down('md'));
  if (units.isPending) return <Loading rows={2} />;
  if (units.isError) return <ErrorAlert error={units.error} onRetry={() => void units.refetch()} />;
  if (!branch) return null;
  const label = t('Sınırı aşan nakit');
  return (
    <Box data-tour="g-nakit-asim" sx={{ mt: 2 }}>
      <SectionCard title={label} subtitle={t('Uyarıya rağmen ya da bağlantı yokken sınırın üstünde alınan nakit. En yenisi üstte.')}>
        <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
          <Box>
            <BranchPicker branches={branches} value={branch.id} onChange={setBranchId} />
          </Box>
          <DateRangeField value={range} onChange={setRange} maxDays={BREACH_MAX_DAYS} />
        </Stack>
        <ResponsiveTable
          label={label}
          // Yedi sütun tablet genişliğine sığmaz; kartlar orada da kullanılır.
          narrow={narrow}
          rows={items}
          rowKey={(b) => b.id}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          empty={t('Bu tarihlerde sınırı aşan nakit yok')}
          card={(b) => ({
            title: what(b),
            subtitle: fmtDateTime(b.at),
            amount: fmtMoney(b.cashTotal),
            amountLabel: t('Alınan nakit'),
            badge: <Marks b={b} />,
            fields: [
              { label: t('Sınır'), value: fmtMoney(b.limit) },
              { label: t('Aşan tutar'), value: fmtMoney(b.over) },
              { label: t('Alan kişi'), value: b.byName ?? '–' },
            ],
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={label}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Zaman')}</TableCell>
                  <TableCell>{t('İşlem')}</TableCell>
                  <TableCell align="right">{t('Sınır')}</TableCell>
                  <TableCell align="right">{t('Alınan nakit')}</TableCell>
                  <TableCell align="right">{t('Aşan tutar')}</TableCell>
                  <TableCell>{t('Alan kişi')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(b.at)}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{what(b)}</TableCell>
                    <TableCell align="right">{fmtMoney(b.limit)}</TableCell>
                    <TableCell align="right">{fmtMoney(b.cashTotal)}</TableCell>
                    <TableCell align="right">{fmtMoney(b.over)}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{b.byName ?? '–'}</TableCell>
                    <TableCell>
                      <Marks b={b} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
        {q.data?.truncated && (
          <Alert severity="info" sx={{ mt: 1 }}>
            {t('Yalnız en yeni {n} kayıt gösterildi. Tarih aralığını daraltın.', { n: items.length })}
          </Alert>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Sınır, işlemin yapıldığı andaki tutardır.')}
        </Typography>
      </SectionCard>
    </Box>
  );
}
