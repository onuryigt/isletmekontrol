import DownloadIcon from '@mui/icons-material/Download';
import SearchIcon from '@mui/icons-material/Search';
import { Alert, Box, Button, Chip, Grid, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import type { LeaveBalanceRow } from '../../../api/leaveTerms';
import { ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate } from '../../../lib/format';
import { BalanceFilter, balancesCsv, balanceTone, filterBalances, fmtDays, fmtNum, useLeaveBalances } from '../../../lib/leaveTerms';
import { useBranches } from '../../../lib/queries';
import { LeaveBacklog } from './LeaveBacklog';
import { Row, SimpleTable } from '../SalesInsights';
import { t as translate } from '../../../i18n';

const TONE_COLOR = { negative: 'error', low: 'warning', high: 'info', ok: 'default', unknown: 'default' } as const;

/** Ekip izin bakiyesi (P29): kıdeme göre hak, devreden, kullanılan, bekleyen ve kalan. */
export function LeaveBalancesTab({ onOpen }: { onOpen?: (membershipId: string) => void }) {
  const balances = useLeaveBalances();
  const branches = useBranches();
  const [f, setF] = useState<BalanceFilter>({ q: '', branchId: '', only: '' });
  const rows = useMemo(() => filterBalances(balances.data?.rows ?? [], f), [balances.data, f]);
  if (balances.isPending) return <Loading />;
  if (balances.error) return <ErrorAlert error={balances.error} />;
  const t = balances.data!.totals;
  return (
    <>
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Ekipte kalan')} value={fmtDays(t.remaining)} note={translate('{people} kişi · {fmtDays} kullanıldı', { people: t.people, fmtDays: fmtDays(t.used) })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Onay bekleyen')} value={fmtDays(t.pending)} note={translate('bakiyeden düşecek talepler')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Eksi bakiye')} value={translate('{n} kişi', { n: t.negative })} trend={t.negative ? 'bad' : 'neutral'} note={translate('avans izin kullanmış')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Biriken izin')} value={translate('{n} kişi', { n: t.highRemaining })} note={translate('kalanı yıllık hakkın 1,5 katını aşıyor')} />
        </Grid>
      </Grid>
      {t.noHireDate > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('{n} kişinin işe giriş tarihi girilmemiş; bu kişilerin bakiyesi hesaplanamıyor. Personel kartından işe giriş tarihini girin.', { n: t.noHireDate })}
        </Alert>
      )}
      <LeaveBacklog branchId={f.branchId} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 1.5 }} alignItems={{ md: 'center' }}>
        <TextField
          size="small"
          label={translate('Kişi ara')}
          value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
        />
        <TextField select size="small" label={translate('Şube')} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
          {(branches.data ?? []).map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Göster')} value={f.only} onChange={(e) => setF({ ...f, only: e.target.value as BalanceFilter['only'] })} sx={{ minWidth: 200 }}>
          <MenuItem value="">{translate('Herkes')}</MenuItem>
          <MenuItem value="negative">{translate('Eksi bakiye')}</MenuItem>
          <MenuItem value="high">{translate('Biriken izin')}</MenuItem>
          <MenuItem value="noHire">{translate('İşe giriş tarihi yok')}</MenuItem>
          <MenuItem value="onLeave">{translate('Bugün izinde')}</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button startIcon={<DownloadIcon />} onClick={() => saveBlob(new Blob([balancesCsv(rows)], { type: 'text/csv;charset=utf-8' }), `izin-bakiyesi-${balances.data!.asOf}.csv`)} disabled={!rows.length}>
          {translate('CSV indir')}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {translate('İzin yılı işe giriş yıl dönümünde başlar. Hak kıdeme göre hesap ayarındaki günlerden gelir; kalan gün sonraki yıla devreder. Gün sayıları iş günüdür.')}
      </Typography>
      <SimpleTable
        label={translate('İzin bakiyeleri')}
        head={[translate('Kişi'), translate('Kıdem'), translate('Hak'), translate('Devreden'), translate('Düzeltme'), translate('Kullanılan'), translate('Bekleyen'), translate('Kalan'), translate('Sonraki hak')]}
        empty={rows.length === 0}
        emptyText={balances.data!.rows.length ? translate('Bu süzgece uyan kişi yok.') : translate('Bakiyesini görebileceğiniz kişi yok.')}
      >
        {rows.map((r) => (
          <BalanceRow key={r.membershipId} r={r} onOpen={onOpen} />
        ))}
      </SimpleTable>
    </>
  );
}

function BalanceRow({ r, onOpen }: { r: LeaveBalanceRow; onOpen?: (id: string) => void }) {
  const tone = balanceTone(r);
  const known = r.status === 'OK';
  return (
    <Row
      onClick={onOpen ? () => onOpen(r.membershipId) : undefined}
      cells={[
        <Box key="p">
          <Typography fontWeight={600} fontSize={14}>
            {r.personName}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {[r.branchNames.join(', ') || translate('Bütün şubeler'), r.onLeaveToday ? translate('bugün izinde ({fmtDate} tarihine kadar)', { fmtDate: fmtDate(r.onLeaveToday.until) }) : null].filter(Boolean).join(' · ')}
          </Typography>
        </Box>,
        known ? translate('{serviceYears} yıl', { serviceYears: r.serviceYears ?? '' }) : translate('Girilmemiş'),
        known ? `${fmtNum(r.entitled ?? 0)}${r.personalEntitlement ? ' ' + translate('(kişiye özel)') : ''}` : '–',
        known ? fmtNum(r.carriedIn ?? 0) : '–',
        known ? fmtNum(r.adjustments ?? 0) : '–',
        known ? fmtNum(r.used ?? 0) : '–',
        r.pending ? fmtNum(r.pending) : '0',
        known ? <Chip key="k" size="small" color={TONE_COLOR[tone]} variant={tone === 'ok' ? 'outlined' : 'filled'} label={fmtDays(r.remaining)} /> : '–',
        r.nextAccrual ? translate('{fmtDate} · {fmtNum} gün', { fmtDate: fmtDate(r.nextAccrual.date), fmtNum: fmtNum(r.nextAccrual.days) }) : '–',
      ]}
    />
  );
}
