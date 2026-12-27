/**
 * Personel kartının "Ödemeler" sekmesi (46. aşama): kişinin bakiyesi, son
 * ödemesi, banka ve maaş günü; altında Personel ödemeleri listesinin bu
 * kişiye süzülü hâli. Tam ekran için aynı liste `?kisi=` ile açılır.
 */
import { Button, Grid, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { CATEGORY_LABEL, ESTIMATE_PATH, PAYMENTS_PATH, type StaffFilter, useStaffPerson } from '../../../lib/staffPayments';
import { StaffLedgerList } from '../staffPayments/StaffLedger';
import type { PersonTabProps } from './parts';
import { t } from '../../../i18n';

export function PaymentsTab({ id }: PersonTabProps) {
  const summary = useStaffPerson(id);
  const s = summary.data;
  const [filter, setFilter] = useState<StaffFilter>({ membershipId: id });
  return (
    <>
      <ErrorAlert error={summary.error} />
      {s && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 12, sm: 4 }}>
            <StatTile label={s.balance >= 0 ? t('Kalan (ödenecek)') : t('Fazla ödenen')} value={fmtMoney(Math.abs(s.balance))} note={t('Hak ediş {hakedis} · Ödeme {odeme}', { hakedis: fmtMoney(s.accrued), odeme: fmtMoney(s.paid) })} />
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <StatTile
              label={t('Son ödeme')}
              value={s.lastPayment ? fmtMoney(s.lastPayment.amount) : '–'}
              note={s.lastPayment ? `${fmtDate(s.lastPayment.date)} · ${t(CATEGORY_LABEL[s.lastPayment.category])}` : t('Ödeme kaydı yok')}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <StatTile label={t('Banka')} value={s.bankName ?? '–'} note={s.salaryDay ? t('Maaş günü: ayın {salaryDay}. günü', { salaryDay: s.salaryDay }) : t('Maaş günü girilmemiş')} />
          </Grid>
        </Grid>
      )}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} alignItems="center">
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 240px' }}>
          {t('Bu kişiye yazılan hak edişler ve yapılan ödemeler.')}
        </Typography>
        <Button size="small" component={RouterLink} to={`${PAYMENTS_PATH}?kisi=${id}`}>
          {t('Personel ödemelerinde aç')}
        </Button>
        <Button size="small" component={RouterLink} to={ESTIMATE_PATH}>
          {t('Tahmini maaş')}
        </Button>
      </Stack>
      <StaffLedgerList
        filter={filter}
        onFilter={(p) => setFilter((f) => ({ ...f, ...p, membershipId: id }))}
        fixedMembershipId={id}
        exportName={`personel-odemeleri_${s?.personName ?? 'kisi'}`}
        compact
      />
    </>
  );
}
