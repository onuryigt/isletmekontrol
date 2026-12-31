/**
 * Üye raporu: dönemde çok harcayan, çok gelen ve bir kez gelen üyeler
 * (docs/sozlesme/uye-raporlari.md, 1 ve 2. bölüm). Harcama satış raporunun net
 * tutarıyla aynıdır; elle işlenen tutar kasada olmadığı için ayrı gösterilir.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { BarChart } from '../../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { isMixedCurrency, MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { dateFormat, t, tx } from '../../../i18n';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtDay, fmtMoney, fmtMoneyCompact, fmtNumber, fmtPct } from '../../../lib/format';
import { LOYALTY_PATHS, type MemberReport, type MemberReportList, type MemberReportRow, type MemberReportSort, type MemberSeriesSize, pointsText, type ProgramType, useMemberReport, useMemberSeries } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { can, type PermissionKey, scopeOf } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { useDebounced } from '../../../lib/useDebounced';
import { ExportButtons } from '../finance/common';
import { NUM } from '../finance/ledgerCommon';
import { chosenState, type ChosenReason } from './chosenMembers';

const PAGE = 50;
const SIZES: Record<MemberSeriesSize, string> = { day: tx('Gün'), week: tx('Hafta'), month: tx('Ay') };

export interface MemberPeriod { businessId?: string; branchId?: string; from?: string; to?: string }

const noon = (day: string) => new Date(`${day}T12:00:00`);

const shortDay = (day: string) => dateFormat({ day: 'numeric', month: 'short' }).format(noon(day));

function pointLabel(size: MemberSeriesSize, p: { from: string; to: string }) {
  if (size === 'day') return fmtDay(noon(p.from));
  if (size === 'month') return dateFormat({ month: 'long', year: 'numeric' }).format(noon(p.from));
  return p.from === p.to ? shortDay(p.from) : `${shortDay(p.from)} – ${shortDay(p.to)}`;
}

/** Üyenin gün, hafta ya da ay ziyaret ve harcaması. Aralık verilmezse sunucunun varsayılanı (30 gün, 8 hafta, 3 ay). */
export function MemberSeries({ memberId, type, period = {} }: { memberId: string; type: ProgramType | null | undefined; period?: Omit<MemberPeriod, 'businessId'> }) {
  const [size, setSize] = useState<MemberSeriesSize>(period.from ? 'day' : 'week');
  const q = useMemberSeries(memberId, { size, ...period });
  const s = q.data;
  const rows = (s?.points ?? []).filter((p) => p.visits || p.spend || p.manualSpend || p.earned || p.redeemed);
  const points = type !== 'DISCOUNT';
  return (
    <Stack spacing={1.5}>
      <ToggleButtonGroup exclusive size="small" value={size} onChange={(_, v: MemberSeriesSize | null) => v && setSize(v)} aria-label={t('Dönem uzunluğu')}>
        {(Object.keys(SIZES) as MemberSeriesSize[]).map((k) => <ToggleButton key={k} value={k}>{t(SIZES[k])}</ToggleButton>)}
      </ToggleButtonGroup>
      {q.isPending && <Loading />}
      {isMixedCurrency(q.error) ? <MixedCurrencyNotice error={q.error} /> : <ErrorAlert error={q.error} />}
      {s && (
        <>
          <Typography variant="body2" color="text.secondary">{fmtDate(s.from)} – {fmtDate(s.to)}</Typography>
          {rows.length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t('Bu aralıkta ziyaret yok.')}</Typography>
          ) : (
            <>
              <BarChart
                title={t('Net harcama')}
                total={fmtMoney(s.totals.spend, s.currency)}
                axis={(v) => fmtMoneyCompact(v, s.currency)}
                points={s.points.map((p) => ({
                  key: p.key,
                  label: size === 'month' ? dateFormat({ month: 'short' }).format(noon(p.from)) : dateFormat({ day: 'numeric' }).format(noon(p.from)),
                  value: p.spend,
                  title: pointLabel(size, p),
                  detail: `${fmtMoney(p.spend, s.currency)} · ${t('{n} ziyaret', { n: fmtNumber(p.visits) })}`,
                }))}
              />
              <TableContainer>
                <Table size="small" aria-label={t('Dönem dökümü')} sx={{ minWidth: 0, '& th, & td': { px: { xs: 0.5, sm: 2 } } }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Dönem')}</TableCell>
                      <TableCell align="right">{t('Ziyaret')}</TableCell>
                      <TableCell align="right">{t('Net harcama')}</TableCell>
                      {points && <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Kazanılan')}</TableCell>}
                      {points && <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Kullanılan')}</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((p) => (
                      <TableRow key={p.key}>
                        <TableCell>{size === 'day' ? shortDay(p.from) : pointLabel(size, p)}</TableCell>
                        <TableCell align="right" sx={NUM}>{fmtNumber(p.visits)}</TableCell>
                        <TableCell align="right" sx={NUM}>
                          {fmtMoney(p.spend, s.currency)}
                          {!!p.manualSpend && <Typography variant="caption" color="text.secondary" component="div" sx={{ whiteSpace: 'normal' }}>{t('Elle işlenen {tutar}', { tutar: fmtMoney(p.manualSpend, s.currency) })}</Typography>}
                        </TableCell>
                        {points && <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>{pointsText(type, p.earned, s.currency)}</TableCell>}
                        {points && <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>{pointsText(type, p.redeemed, s.currency)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              {rows.length < s.points.length && <Typography variant="caption" color="text.secondary">{t('Hareket olmayan dönemler tabloda gösterilmez.')}</Typography>}
            </>
          )}
        </>
      )}
    </Stack>
  );
}

function MemberDetailDialog({ row, type, currency, period, onClose }: { row: MemberReportRow; type: ProgramType | null | undefined; currency: string; period: Omit<MemberPeriod, 'businessId'>; onClose(): void }) {
  const facts: [string, string][] = [
    [t('Ziyaret'), fmtNumber(row.visits)],
    [t('Net harcama'), fmtMoney(row.spend, currency)],
    [t('Fiş ortalaması'), fmtMoney(row.average, currency)],
    [t('İade edilen'), fmtMoney(row.refunds, currency)],
    ...(row.manualSpend ? [[t('Elle işlenen tutar'), fmtMoney(row.manualSpend, currency)] as [string, string]] : []),
    ...(type !== 'DISCOUNT'
      ? ([
        [t('Kazanılan'), pointsText(type, row.earned, currency)],
        [t('Kullanılan'), pointsText(type, row.redeemed, currency)],
        ...(row.adjusted ? [[t('Düzeltme'), pointsText(type, row.adjusted, currency)]] : []),
        ...(row.expired ? [[t('Süre dolumu'), pointsText(type, row.expired, currency)]] : []),
        [t('Bugünkü bakiye'), pointsText(type, row.balance, currency)],
      ] as [string, string][])
      : []),
    [t('Bugüne kadarki ziyaret'), fmtNumber(row.lifetimeVisits)],
  ];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="member-report-title">
      <DialogTitle id="member-report-title">{row.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary"><bdi>{row.code}</bdi>{row.phone && <> · <bdi>{row.phone}</bdi></>}</Typography>
          <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
            {facts.map(([label, value]) => (
              <Box key={label} sx={{ minWidth: 0 }}>
                <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
                <Typography component="dd" sx={{ m: 0, fontWeight: 600, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{value}</Typography>
              </Box>
            ))}
          </Box>
          <MemberSeries memberId={row.id} type={type} period={period} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button component={RouterLink} to={`${LOYALTY_PATHS.members}?uye=${row.id}`}>{t('Üye kartını aç')}</Button>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Kampanya en çok 200, bildirim en çok 1000 üye alır (sunucunun sınırı). Rapor bir istekte en çok 200 satır verir. */
const PROMO_MAX = 200;
const NOTIFY_MAX = 1000;
const STEP = 200;

/** Ayda bir gelenin dört gelişi ve üç aylık yokluğu bu kadar güne sığar. */
const LOST_ENOUGH_DAYS = 185;

/** Listedeki üyeleri seçili olarak indirim ya da bildirim taslağına taşır; burada hiçbir şey kaydedilmez, gönderilmez. */
function ReachMembers({ businessId, reason, total, filter }: { businessId: string; reason: ChosenReason; total: number; filter: Record<string, string | undefined> }) {
  const { api } = useSession();
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // İki sayfa da işletmenin bütününde yetki ister; yetkisi tek şubede olana açılmaz. Bildirimde üye seçmek ayrıca sadakat yönetimi ister.
  const whole = (key: PermissionKey) => can(access, key) && scopeOf(access, key) !== 'BRANCH';
  const discount = whole('POS_MANAGE') && moduleOn(access, 'POS');
  const notify = whole('MOBILE_NOTIFY') && whole('LOYALTY_MANAGE') && moduleOn(access, 'LOYALTY');
  // Liste okunurken başka sayfaya geçen kişi oradan alınmaz.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  if (!total || (!discount && !notify)) return null;
  const go = async (to: string, max: number) => {
    setBusy(true);
    setError(null);
    try {
      const found = new Map<string, { id: string; name: string; code: string }>();
      for (let offset = 0; offset < Math.min(total, max); offset += STEP) {
        const page = await api.get<MemberReport>(`/loyalty/member-report${financeQs({ ...filter, limit: STEP, offset })}`);
        if (!here.current) return;
        for (const m of page.items) found.set(m.id, { id: m.id, name: m.name, code: m.code });
        if (page.items.length < STEP) break;
      }
      void navigate(to, { state: chosenState({ businessId, reason, members: [...found.values()].slice(0, max) }) });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {discount && <Button variant="outlined" disabled={busy} onClick={() => void go(`/panel/satis-ekrani/promosyonlar?isletme=${businessId}`, PROMO_MAX)}>{t('İndirim tanımla')}</Button>}
        {notify && <Button variant="outlined" disabled={busy} onClick={() => void go(`${LOYALTY_PATHS.app}?isletme=${businessId}&sekme=bildirimler`, NOTIFY_MAX)}>{t('Bildirim hazırla')}</Button>}
        <Typography variant="body2" color="text.secondary">{t('Bu üyeler seçili taslak açılır; siz kaydetmeden uygulanmaz, gönderilmez.')}</Typography>
      </Stack>
      {discount && total > PROMO_MAX && <Typography variant="body2" color="text.secondary">{t('İndirim bir seferde listenin ilk {n} üyesine tanımlanır.', { n: fmtNumber(PROMO_MAX) })}</Typography>}
      {notify && total > NOTIFY_MAX && <Typography variant="body2" color="text.secondary">{t('Bildirim bir seferde listenin ilk {n} üyesine hazırlanır.', { n: fmtNumber(NOTIFY_MAX) })}</Typography>}
      <ErrorAlert error={error} />
    </Stack>
  );
}

export function MemberReportSection({ period, type, enabled, canFindLost = false }: { period: MemberPeriod; type: ProgramType | null | undefined; enabled: boolean; canFindLost?: boolean }) {
  const [list, setList] = useState<MemberReportList>('all');
  const [order, setOrder] = useState<{ sort: MemberReportSort; dir: 'asc' | 'desc' }>({ sort: 'spend', dir: 'desc' });
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<MemberReportRow | null>(null);
  const term = useDebounced(q.trim(), 300);
  const filter = { ...period, list, ...order, q: term };
  // Süzgeç değişince ilk sayfaya dönülür.
  const scope = JSON.stringify(filter);
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setOffset(0);
  }
  const report = useMemberReport({ ...filter, limit: PAGE, offset: seen === scope ? offset : 0 }, enabled);
  const d = enabled ? report.data : undefined;
  const points = type !== 'DISCOUNT';
  const sortBy = (sort: MemberReportSort) => setOrder((o) => (o.sort === sort ? { sort, dir: o.dir === 'asc' ? 'desc' : 'asc' } : { sort, dir: sort === 'name' ? 'asc' : 'desc' }));
  const lost = d?.list === 'lost';
  /** Gelmeyi bırakanlar bir yıla bakar: öteki listelerin sayısı başka aralığındır, yazılmaz. */
  const pick = (v: MemberReportList | null) => {
    if (!v) return;
    if ((v === 'lost') !== (list === 'lost')) setOrder({ sort: v === 'lost' ? 'monthly' : 'spend', dir: 'desc' });
    setList(v);
  };
  const columns: { key: MemberReportSort; label: string }[] = [
    { key: 'name', label: t('Üye') },
    ...(lost ? [{ key: 'away' as const, label: t('Kaç gündür yok') }, { key: 'monthly' as const, label: t('Ayda harcadığı') }] : []),
    { key: 'visits', label: t('Ziyaret') },
    { key: 'spend', label: t('Net harcama') },
    ...(lost ? [] : [{ key: 'average' as const, label: t('Fiş ortalaması') }]),
    ...(points && !lost ? [{ key: 'earned' as const, label: t('Kazanılan') }, { key: 'redeemed' as const, label: t('Kullanılan') }] : []),
    { key: 'lastVisit', label: t('Son ziyaret') },
  ];
  const money = (v: number) => fmtMoney(v, d?.currency);
  const unit = (v: number) => pointsText(type, v, d?.currency);
  const away = (r: MemberReportRow) => t('{n} gün', { n: fmtNumber(r.awayDays ?? 0) });
  const usual = (r: MemberReportRow) => t('{n} günde bir', { n: fmtNumber(r.usualGapDays ?? 0) });
  const last = (r: MemberReportRow) => (r.lastVisitAt ? fmtDay(r.lastVisitAt) : '–');
  const share = d?.sales.net && d.sales.net > 0 ? fmtPct((d.sales.members.net / d.sales.net) * 100) : null;
  const receipts = (n: number) => t('{n} fiş', { n: fmtNumber(n) });

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" data-tour="c-sadakat-uye-raporu">
        <ToggleButtonGroup exclusive size="small" value={list} onChange={(_, v: MemberReportList | null) => pick(v)} aria-label={t('Üye listesi')}>
          <ToggleButton value="all">{d && !lost ? t('Bütün üyeler ({n})', { n: fmtNumber(d.counts.all) }) : t('Bütün üyeler')}</ToggleButton>
          <ToggleButton value="once">{d && !lost ? t('Bir kez gelenler ({n})', { n: fmtNumber(d.counts.once) }) : t('Bir kez gelenler')}</ToggleButton>
          {canFindLost && <ToggleButton value="lost">{lost ? t('Gelmeyi bırakanlar ({n})', { n: fmtNumber(d.counts.lost ?? d.total) }) : t('Gelmeyi bırakanlar')}</ToggleButton>}
        </ToggleButtonGroup>
        <TextField size="small" label={t('Ara')} placeholder={t('Ad, telefon ya da kart kodu')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, maxWidth: { sm: 360 } }} slotProps={{ htmlInput: { maxLength: 60 } }} />
        <ExportButtons path={`/loyalty/member-report/export${financeQs(filter)}`} name="uye-raporu" disabled={!d || report.isPlaceholderData || d.total === 0} />
      </Stack>
      {enabled && report.isPending && <Loading />}
      {isMixedCurrency(report.error) ? <MixedCurrencyNotice error={report.error} /> : <ErrorAlert error={report.error} />}
      {d && (
        <>
          <Typography variant="body2" color="text.secondary">{fmtDate(d.from)} – {fmtDate(d.to)}</Typography>
          {lost && <Typography variant="body2">{t('En az üç haftaya yayılan dört ayrı gün gelmiş, sonra kendi sıklığının üç katı kadar gelmemiş üyeler. Her hafta gelen üç hafta, ayda bir gelen üç ay gelmeyince listeye girer.')}</Typography>}
          {lost && Date.parse(d.to) - Date.parse(d.from) < (LOST_ENOUGH_DAYS - 1) * 86_400_000 && <Typography variant="body2" color="text.secondary">{t('Seçtiğiniz aralık kısa: seyrek gelen üyeler görünmez. En az {n} gün seçin.', { n: LOST_ENOUGH_DAYS })}</Typography>}
          {d.list !== 'all' && period.businessId && !report.isPlaceholderData && <ReachMembers businessId={period.businessId} reason={d.list} total={d.total} filter={filter} />}
          <Grid container spacing={2}>
            {lost && <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <StatTile label={t('Düzenli gelirken ayda harcadıkları')} value={money(d.totals.monthlySpend ?? 0)} note={t('{n} üye', { n: fmtNumber(d.total) })} />
            </Grid>}
            {!lost && <>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <StatTile label={t('Üyelerin harcaması')} value={money(d.sales.members.net)} note={receipts(d.sales.members.receipts)} />
            </Grid>
            {d.sales.others && (
              <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                <StatTile label={t('Üye olmayanların harcaması')} value={money(d.sales.others.net)} note={receipts(d.sales.others.receipts)} />
              </Grid>
            )}
            {share && (
              <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                <StatTile label={t('Üyelerin cirodaki payı')} value={share} note={d.sales.net !== undefined ? t('Toplam ciro {tutar}', { tutar: money(d.sales.net) }) : undefined} />
              </Grid>
            )}
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <StatTile
                label={list === 'once' ? t('Bir kez gelenlerin harcaması') : t('Listedeki ziyaret')}
                value={list === 'once' ? money(d.totals.spend) : fmtNumber(d.totals.visits)}
                note={points ? t('Kazanılan {kazanilan} · kullanılan {kullanilan}', { kazanilan: unit(d.totals.earned), kullanilan: unit(d.totals.redeemed) }) : undefined}
              />
            </Grid>
            </>}
          </Grid>
          {d.totals.manualSpend > 0 && (
            <Alert severity="info">{t('Elle puan verilen {tutar} kasa cirosunda olmadığı için net harcamaya eklenmez.', { tutar: money(d.totals.manualSpend) })}</Alert>
          )}
          <ResponsiveTable
            label={t('Üye raporu')}
            rows={d.items}
            rowKey={(r) => r.id}
            empty={<EmptyState title={term ? t('Aramaya uyan üye yok') : lost ? t('Bu aralıkta gelmeyi bırakan düzenli üye yok') : list === 'once' ? t('Bu aralıkta bir kez gelen üye yok') : t('Bu aralıkta alışveriş yapan üye yok')} />}
            toolbar={<CardSortControl options={columns} value={order.sort} dir={order.dir} onSort={sortBy} />}
            card={(r) => ({
              title: r.name,
              subtitle: <bdi>{lost && r.phone ? r.phone : r.code}</bdi>,
              amount: money(lost ? r.monthlySpend ?? 0 : r.spend),
              fields: [
                lost && { label: t('Kaç gündür yok'), value: away(r) },
                lost && { label: t('Eskiden'), value: usual(r) },
                lost && { label: t('Net harcama'), value: money(r.spend) },
                { label: t('Ziyaret'), value: fmtNumber(r.visits) },
                !lost && { label: t('Fiş ortalaması'), value: money(r.average) },
                !!r.manualSpend && { label: t('Elle işlenen tutar'), value: money(r.manualSpend) },
                points && !lost && { label: t('Kazanılan'), value: unit(r.earned) },
                points && !lost && { label: t('Kullanılan'), value: unit(r.redeemed) },
                { label: t('Son ziyaret'), value: last(r) },
              ],
              onOpen: () => setOpen(r),
            })}
          >
            <TableContainer component={Card}>
              <Table size="small" aria-label={t('Üye raporu')}>
                <TableHead>
                  <TableRow>
                    {columns.map((c) => (
                      <TableCell key={c.key} align={c.key === 'name' || c.key === 'lastVisit' ? 'left' : 'right'} sortDirection={order.sort === c.key ? order.dir : false}>
                        <TableSortLabel active={order.sort === c.key} direction={order.sort === c.key ? order.dir : c.key === 'name' ? 'asc' : 'desc'} onClick={() => sortBy(c.key)}>{c.label}</TableSortLabel>
                      </TableCell>
                    ))}
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.items.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>
                        {r.name}
                        <Typography variant="caption" color="text.secondary" component="div"><bdi>{lost && r.phone ? r.phone : r.code}</bdi></Typography>
                      </TableCell>
                      {lost && <TableCell align="right" sx={NUM}>{away(r)}<Typography variant="caption" color="text.secondary" component="div">{usual(r)}</Typography></TableCell>}
                      {lost && <TableCell align="right" sx={NUM}>{money(r.monthlySpend ?? 0)}</TableCell>}
                      <TableCell align="right" sx={NUM}>{fmtNumber(r.visits)}</TableCell>
                      <TableCell align="right" sx={NUM}>
                        {money(r.spend)}
                        {!!r.manualSpend && <Typography variant="caption" color="text.secondary" component="div">{t('Elle işlenen {tutar}', { tutar: money(r.manualSpend) })}</Typography>}
                      </TableCell>
                      {!lost && <TableCell align="right" sx={NUM}>{money(r.average)}</TableCell>}
                      {points && !lost && <TableCell align="right" sx={NUM}>{unit(r.earned)}</TableCell>}
                      {points && !lost && <TableCell align="right" sx={NUM}>{unit(r.redeemed)}</TableCell>}
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{last(r)}</TableCell>
                      <TableCell align="right"><Button size="small" onClick={() => setOpen(r)} aria-label={t('{ad} dönem dökümü', { ad: r.name })}>{t('Ayrıntı')}</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
          {d.total > PAGE && (
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('Önceki')}</Button>
              <Typography variant="body2" color="text.secondary">{t('{ilk}–{son} / {toplam}', { ilk: fmtNumber(offset + 1), son: fmtNumber(Math.min(offset + PAGE, d.total)), toplam: fmtNumber(d.total) })}</Typography>
              <Button disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>{t('Sonraki')}</Button>
            </Stack>
          )}
          {open && <MemberDetailDialog row={open} type={type} currency={d.currency} period={{ from: d.from, to: d.to, branchId: period.branchId }} onClose={() => setOpen(null)} />}
        </>
      )}
    </Stack>
  );
}
