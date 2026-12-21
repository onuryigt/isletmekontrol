/**
 * Sadakat hareketleri ve raporu (55. aşama). Şube kapsamındaki yönetici
 * yalnızca kendi şubelerindeki hareketleri görür. Günler İstanbul saatine
 * göre sayılır.
 */
import { Box, Card, FormControlLabel, Grid, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../../lib/format';
import { balanceLabel, pointsLabel, TX_KIND_LABEL, type TxKind, useLoyaltyReport, useLoyaltyTransactions } from '../../../lib/loyalty';
import { DayField } from '../finance/common';
import { NUM } from '../finance/ledgerCommon';
import { UnitSelects, useLoyaltyUnits } from './common';

function useBranchFilter(units: ReturnType<typeof useLoyaltyUnits>) {
  const [all, setAll] = useState(true);
  return { all, setAll, branchId: all ? undefined : units.branch?.id };
}

export function LoyaltyTransactionsPage() {
  const units = useLoyaltyUnits();
  const scope = useBranchFilter(units);
  const [kind, setKind] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const rangeError = range.from && range.to && range.from > range.to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const list = useLoyaltyTransactions({ businessId: units.businessId, branchId: scope.branchId, kind, from: range.from, to: range.to }, !rangeError);
  const type = units.business?.programType;
  return (
    <>
      <PageHeader title="Sadakat hareketleri" subtitle="Kazanım, kullanım, düzeltme ve süre dolumu. Satış iptal edilince kazanım geri alınır." />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler" data-tour="c-sadakat-hareket-suzgec">
        <UnitSelects units={units} showBranch={!scope.all} />
        {units.businessBranches.length > 1 && <FormControlLabel control={<Switch checked={scope.all} onChange={(e) => scope.setAll(e.target.checked)} />} label="Bütün şubeler" />}
        <TextField select size="small" label="İşlem" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {(Object.keys(TX_KIND_LABEL) as TxKind[]).map((k) => (
            <MenuItem key={k} value={k}>
              {TX_KIND_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <DayField label="Başlangıç" value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label="Bitiş" value={range.to} onChange={(to) => setRange({ ...range, to })} />
      </Stack>
      {rangeError && <Typography color="error">{rangeError}</Typography>}
      {(units.scope.isPending || list.isPending) && !rangeError && <Loading />}
      <ErrorAlert error={units.scope.error ?? list.error} />
      {list.data && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {fmtDate(list.data.from)} – {fmtDate(list.data.to)} · {list.data.total} hareket
          </Typography>
          {list.data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta hareket yok" />
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label="Sadakat hareketleri">
                <TableHead>
                  <TableRow>
                    <TableCell>Zaman</TableCell>
                    <TableCell>Üye</TableCell>
                    <TableCell>İşlem</TableCell>
                    <TableCell align="right">Puan</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      Tutar
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Şube</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Giren</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {list.data.items.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(t.createdAt)}</TableCell>
                      <TableCell>{t.memberName}</TableCell>
                      <TableCell>
                        {TX_KIND_LABEL[t.kind]}
                        {t.fromSale ? ' (satıştan)' : ''}
                        {t.verifiedBy ? ` · ${t.verifiedBy === 'SMS' ? 'SMS kodu' : 'kart kodu'}` : ''}
                        {t.reversed && (
                          <Box component="span" sx={{ ml: 1 }}>
                            <StatusBadge status="info" label="Geri alındı" />
                          </Box>
                        )}
                        {t.note && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {t.note}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {pointsLabel(type, t.points)}
                      </TableCell>
                      <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                        {t.amount !== null ? fmtMoney(t.amount) : '–'}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.branchName ?? '–'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.fromSale ? 'Satış alımı' : (t.createdByName ?? '–')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </>
  );
}

export function LoyaltyReportPage() {
  const units = useLoyaltyUnits();
  const scope = useBranchFilter(units);
  const [range, setRange] = useState({ from: '', to: '' });
  const rangeError = range.from && range.to && range.from > range.to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const report = useLoyaltyReport({ businessId: units.businessId, branchId: scope.branchId, from: range.from, to: range.to }, !rangeError);
  const r = report.data;
  const type = r?.programType;
  const unit = (n: number) => (type === 'POINTS' ? fmtMoney(n) : type === 'STAMP' ? `${n} damga` : String(n));
  const maxDay = Math.max(1, ...(r?.daily ?? []).map((d) => d.visits));
  return (
    <>
      <PageHeader title="Sadakat raporu" subtitle="Etkin üye, kazanılan ve kullanılan puan, verilen indirim ve geri gelme oranı. Varsayılan aralık son 30 gün." />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler" data-tour="c-sadakat-rapor-suzgec">
        <UnitSelects units={units} showBranch={!scope.all} />
        {units.businessBranches.length > 1 && <FormControlLabel control={<Switch checked={scope.all} onChange={(e) => scope.setAll(e.target.checked)} />} label="Bütün şubeler" />}
        <DayField label="Başlangıç" value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label="Bitiş" value={range.to} onChange={(to) => setRange({ ...range, to })} />
      </Stack>
      {rangeError && <Typography color="error">{rangeError}</Typography>}
      {(units.scope.isPending || report.isPending) && !rangeError && <Loading />}
      <ErrorAlert error={units.scope.error ?? report.error} />
      {r && (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(r.from)} – {fmtDate(r.to)}
            {!r.programActive ? ' · Program şu an kapalı' : ''}
          </Typography>
          <Grid container spacing={2} data-tour="c-sadakat-rapor-ozet">
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Etkin üye" value={String(r.activeMembers)} note={`${r.totalMembers} üyeden`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Yeni üye" value={String(r.newMembers)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Geri gelme oranı" value={r.returnRate === null ? '–' : fmtPct(r.returnRate * 100)} note={`${r.returningMembers} üye birden çok geldi`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Ziyaret" value={String(r.visits)} note={r.memberSpend ? `Üye harcaması ${fmtMoney(r.memberSpend)}` : undefined} />
            </Grid>
            {type !== 'DISCOUNT' && (
              <>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label="Kazanılan" value={unit(r.earned)} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label="Kullanılan" value={unit(r.redeemed)} note={`${r.redemptions} kullanım`} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label="Bekleyen bakiye" value={unit(r.outstandingBalance)} note={r.expired ? `${unit(r.expired)} süre dolumuyla düştü` : undefined} />
                </Grid>
              </>
            )}
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Verilen indirim" value={fmtMoney(r.discountGiven)} note={type === 'DISCOUNT' ? `${r.redemptions} kullanım` : 'puanla ödenen'} />
            </Grid>
          </Grid>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, md: 7 }}>
              <SectionCard title="Günlük ziyaret">
                {r.daily.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Bu aralıkta ziyaret yok.
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {r.daily.map((d) => (
                      <Stack key={d.day} direction="row" spacing={1.5} alignItems="center">
                        <Typography variant="body2" sx={{ width: 90, ...NUM }}>
                          {fmtDate(d.day)}
                        </Typography>
                        <Box sx={{ flex: 1 }}>
                          <Meter value={d.visits} max={maxDay} label={`${fmtDate(d.day)} ziyaret`} />
                        </Box>
                        <Typography variant="body2" sx={{ width: 110, textAlign: 'right', ...NUM }}>
                          {d.visits} ziyaret{d.redemptions ? ` · ${d.redemptions} ödül` : ''}
                        </Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </SectionCard>
            </Grid>
            <Grid size={{ xs: 12, md: 5 }} data-tour="c-sadakat-rapor-sik">
              <SectionCard title="En sık gelen üyeler">
                {r.topMembers.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Henüz yok.
                  </Typography>
                ) : (
                  <Table size="small" aria-label="En sık gelen üyeler">
                    <TableBody>
                      {r.topMembers.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell>
                            {m.name}
                            <Typography variant="caption" color="text.secondary" component="div">
                              {m.code}
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {m.visits} ziyaret
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {balanceLabel(type, m.balance)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </SectionCard>
            </Grid>
          </Grid>
        </Stack>
      )}
    </>
  );
}
