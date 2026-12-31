/**
 * Sadakat hareketleri ve raporu (55. aşama). Şube kapsamındaki yönetici
 * yalnızca kendi şubelerindeki hareketleri görür. Günler İstanbul saatine
 * göre sayılır.
 */
import { Box, Card, FormControlLabel, Grid, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { FilterRow, Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { balanceLabel, kindText, type LoyaltyTx, pointsLabel, SOURCE_LABEL, TX_KIND_LABEL, type TxKind, type TxSource, useLoyaltyReport, useLoyaltyTransactions } from '../../../lib/loyalty';
import { useDebounced } from '../../../lib/useDebounced';
import { LoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { DayField } from '../finance/common';
import { NUM } from '../finance/ledgerCommon';
import { UnitSelects, useLoyaltyUnits } from './common';
import { MemberActivitySection } from './MemberActivity';
import { MemberReportSection } from './MemberReport';
import { t as translate } from '../../../i18n';

function useBranchFilter(units: ReturnType<typeof useLoyaltyUnits>) {
  const [all, setAll] = useState(true);
  return { all, setAll, branchId: all ? undefined : units.branch?.id };
}

const itemsText = (items: NonNullable<LoyaltyTx['items']>) => items.map((x) => (x.quantity === 1 ? x.name : `${x.name} × ${fmtNumber(x.quantity)}`)).join(', ');

/** "Kazanım · Satış #12 · Kart kodu"; kaynağı bilmeyen eski sunucuda "Kazanım (satıştan)". */
export function LoyaltyTransactionsPage() {
  const units = useLoyaltyUnits();
  const currency = units.business?.currency;
  const scope = useBranchFilter(units);
  const [params, setParams] = useSearchParams();
  const hasActivity = !!units.scope.data?.memberActivity;
  const activity = hasActivity && params.get('gorunum') === 'paket-kart';
  const [kind, setKind] = useState('');
  const [source, setSource] = useState('');
  const sources = !!units.scope.data?.memberReport;
  const member = params.get('uye') || undefined;
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 300);
  const searchable = !!units.scope.data?.movementSearch && !(activity && member);
  const search = searchable && term ? { q: term } : {};
  const [range, setRange] = useState({ from: '', to: '' });
  const rangeError = range.from && range.to && range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const list = useLoyaltyTransactions({ businessId: units.businessId, branchId: scope.branchId, ...search, kind, ...(sources ? { source } : {}), from: range.from, to: range.to }, !rangeError && !activity);
  const type = units.business?.programType;
  const show = (activities: boolean) => {
    const next = new URLSearchParams(params);
    next.delete('uye');
    if (activities) next.set('gorunum', 'paket-kart');
    else next.delete('gorunum');
    setParams(next, { replace: true });
  };
  return (
    <LoyaltyCurrency.Provider value={currency}>
      <PageHeader title={translate('Sadakat hareketleri')} subtitle={translate('Kazanım, kullanım, düzeltme ve süre dolumu. Satış iptal edilince kazanım geri alınır.')} />
      {hasActivity && (
        <Tabs value={activity ? 'paket-kart' : 'puan'} onChange={(_, v: string) => show(v === 'paket-kart')} aria-label={translate('Hareket türü')} sx={{ mb: 2 }}>
          <Tab value="puan" label={translate('Puan')} />
          <Tab value="paket-kart" label={translate('Paket ve hediye kartı')} />
        </Tabs>
      )}
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')} data-tour="c-sadakat-hareket-suzgec">
        <UnitSelects units={units} showBranch={!scope.all} />
        {units.businessBranches.length > 1 && <FormControlLabel control={<Switch checked={scope.all} onChange={(e) => scope.setAll(e.target.checked)} />} label={translate('Bütün şubeler')} />}
        {searchable && <TextField size="small" label={translate('Üye ara')} placeholder={translate('Ad, telefon ya da kart kodu')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} slotProps={{ htmlInput: { maxLength: 60 } }} />}
        {!activity && (
          <TextField select size="small" label={translate('İşlem')} value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            {(Object.keys(TX_KIND_LABEL) as TxKind[]).map((k) => (
              <MenuItem key={k} value={k}>
                {translate(TX_KIND_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
        )}
        {sources && !activity && (
          <TextField select size="small" label={translate('Kaynak')} value={source} onChange={(e) => setSource(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            {(Object.keys(SOURCE_LABEL) as TxSource[]).map((k) => (
              <MenuItem key={k} value={k}>
                {translate(SOURCE_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
        )}
        <DayField label={translate('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={translate('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
      </FilterRow>
      {rangeError && <Typography color="error">{rangeError}</Typography>}
      {(units.scope.isPending || (!activity && list.isPending)) && !rangeError && <Loading />}
      <ErrorAlert error={units.scope.error ?? (activity ? null : list.error)} />
      {activity && <MemberActivitySection period={{ businessId: units.businessId, branchId: scope.branchId, ...range }} memberId={member} {...search} onAllMembers={() => show(true)} currency={currency} enabled={!rangeError} />}
      {!activity && list.data && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {fmtDate(list.data.from)} – {fmtDate(list.data.to)} · {translate('{n} hareket', { n: fmtNumber(list.data.total) })}
          </Typography>
          {list.data.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta hareket yok')} />
          ) : (
            <ResponsiveTable
              label={translate('Sadakat hareketleri')}
              rows={list.data.items}
              rowKey={(t) => t.id}
              card={(t) => ({
                title: t.memberName ?? '–',
                subtitle: fmtDateTime(t.createdAt),
                amount: pointsLabel(type, t.points, currency),
                badge: t.reversed ? <StatusBadge status="info" label={translate('Geri alındı')} /> : undefined,
                fields: [
                  { label: translate('İşlem'), value: kindText(t) },
                  !!t.items?.length && { label: translate('Ürünler'), value: itemsText(t.items) },
                  t.amount !== null && { label: translate('Tutar'), value: fmtMoney(t.amount, currency) },
                  !!t.branchName && { label: translate('Şube'), value: t.branchName },
                  !!t.note && { label: translate('Not'), value: t.note },
                ],
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Sadakat hareketleri')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Zaman')}</TableCell>
                    <TableCell>{translate('Üye')}</TableCell>
                    <TableCell>{translate('İşlem')}</TableCell>
                    <TableCell align="right">{translate('Puan')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Tutar')}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Şube')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Giren|kişi')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {list.data.items.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(t.createdAt)}</TableCell>
                      <TableCell>{t.memberName}</TableCell>
                      <TableCell>
                        {kindText(t)}
                        {t.reversed && (
                          <Box component="span" sx={{ ml: 1 }}>
                            <StatusBadge status="info" label={translate('Geri alındı')} />
                          </Box>
                        )}
                        {!!t.items?.length && (
                          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                            {itemsText(t.items)}
                          </Typography>
                        )}
                        {t.note && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {t.note}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {pointsLabel(type, t.points, currency)}
                      </TableCell>
                      <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                        {t.amount !== null ? fmtMoney(t.amount, currency) : '–'}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.branchName ?? '–'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.fromSale ? translate('Satış alımı') : (t.createdByName ?? '–')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </ResponsiveTable>
          )}
        </>
      )}
    </LoyaltyCurrency.Provider>
  );
}

export function LoyaltyReportPage() {
  const units = useLoyaltyUnits();
  const currency = units.business?.currency;
  const scope = useBranchFilter(units);
  const [range, setRange] = useState({ from: '', to: '' });
  const rangeError = range.from && range.to && range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const [params, setParams] = useSearchParams();
  const hasMembers = !!units.scope.data?.memberReport;
  const members = hasMembers && params.get('gorunum') === 'uyeler';
  const period = { businessId: units.businessId, branchId: scope.branchId, from: range.from, to: range.to };
  const report = useLoyaltyReport(period, !rangeError && !members);
  const r = members ? undefined : report.data;
  const type = r?.programType;
  const unit = (n: number) => (type === 'POINTS' ? fmtMoney(n, currency) : type === 'STAMP' ? translate('{n} damga', { n: fmtNumber(n) }) : String(n));
  const maxDay = Math.max(1, ...(r?.daily ?? []).map((d) => d.visits));
  return (
    <LoyaltyCurrency.Provider value={currency}>
      <PageHeader title={translate('Sadakat raporu')} subtitle={translate('Etkin üye, kazanılan ve kullanılan puan, verilen indirim ve geri gelme oranı. Varsayılan aralık son 30 gün.')} />
      {hasMembers && (
        <Tabs
          value={members ? 'uyeler' : 'ozet'}
          onChange={(_, v: string) => {
            const next = new URLSearchParams(params);
            if (v === 'uyeler') next.set('gorunum', v);
            else next.delete('gorunum');
            setParams(next, { replace: true });
          }}
          aria-label={translate('Rapor bölümleri')}
          sx={{ mb: 2 }}
          data-tour="c-sadakat-rapor-bolum"
        >
          <Tab value="ozet" label={translate('Özet')} />
          <Tab value="uyeler" label={translate('Üye raporu')} />
        </Tabs>
      )}
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')} data-tour="c-sadakat-rapor-suzgec">
        <UnitSelects units={units} showBranch={!scope.all} />
        {units.businessBranches.length > 1 && <FormControlLabel control={<Switch checked={scope.all} onChange={(e) => scope.setAll(e.target.checked)} />} label={translate('Bütün şubeler')} />}
        <DayField label={translate('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={translate('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
      </FilterRow>
      {rangeError && <Typography color="error">{rangeError}</Typography>}
      {(units.scope.isPending || (!members && report.isPending)) && !rangeError && <Loading />}
      <ErrorAlert error={units.scope.error ?? (members ? null : report.error)} />
      {members && !rangeError && <MemberReportSection key={units.businessId} canFindLost={!!units.scope.data?.lostMembers} period={period} type={units.business?.programType} enabled={!!units.businessId} />}
      {r && (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(r.from)} – {fmtDate(r.to)}
            {!r.programActive ? translate(' · Program şu an kapalı') : ''}
          </Typography>
          <Grid container spacing={2} data-tour="c-sadakat-rapor-ozet">
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Etkin üye')} value={String(r.activeMembers)} note={translate('{n} üyeden', { n: fmtNumber(r.totalMembers) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Yeni üye')} value={String(r.newMembers)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Geri gelme oranı')} value={r.returnRate === null ? '–' : fmtPct(r.returnRate * 100)} note={translate('{n} üye birden çok geldi', { n: fmtNumber(r.returningMembers) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Ziyaret')} value={String(r.visits)} note={r.memberSpend ? translate('Üye harcaması {tutar}', { tutar: fmtMoney(r.memberSpend, currency) }) : undefined} />
            </Grid>
            {type !== 'DISCOUNT' && (
              <>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label={translate('Kazanılan')} value={unit(r.earned)} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label={translate('Kullanılan')} value={unit(r.redeemed)} note={translate('{n} kullanım', { n: fmtNumber(r.redemptions) })} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label={translate('Bekleyen bakiye')} value={unit(r.outstandingBalance)} note={r.expired ? translate('{miktar} süre dolumuyla düştü', { miktar: unit(r.expired) }) : undefined} />
                </Grid>
              </>
            )}
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Verilen indirim')} value={fmtMoney(r.discountGiven, currency)} note={type === 'DISCOUNT' ? translate('{n} kullanım', { n: fmtNumber(r.redemptions) }) : translate('puanla ödenen')} />
            </Grid>
          </Grid>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, md: 7 }}>
              <SectionCard title={translate('Günlük ziyaret')}>
                {r.daily.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {translate('Bu aralıkta ziyaret yok.')}
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {r.daily.map((d) => (
                      <Stack key={d.day} direction="row" spacing={1.5} alignItems="center">
                        <Typography variant="body2" sx={{ width: 90, ...NUM }}>
                          {fmtDate(d.day)}
                        </Typography>
                        <Box sx={{ flex: 1 }}>
                          <Meter value={d.visits} max={maxDay} label={translate('{tarih} ziyaret', { tarih: fmtDate(d.day) })} />
                        </Box>
                        <Typography variant="body2" sx={{ width: 110, textAlign: 'right', ...NUM }}>
                          {translate('{n} ziyaret', { n: fmtNumber(d.visits) })}{d.redemptions ? translate(' · {n} ödül', { n: fmtNumber(d.redemptions) }) : ''}
                        </Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </SectionCard>
            </Grid>
            <Grid size={{ xs: 12, md: 5 }} data-tour="c-sadakat-rapor-sik">
              <SectionCard title={translate('En sık gelen üyeler')}>
                {r.topMembers.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {translate('Henüz yok.')}
                  </Typography>
                ) : (
                  <Table size="small" aria-label={translate('En sık gelen üyeler')}>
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
                            {translate('{n} ziyaret', { n: fmtNumber(m.visits) })}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {balanceLabel(type, m.balance, currency)}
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
    </LoyaltyCurrency.Provider>
  );
}
