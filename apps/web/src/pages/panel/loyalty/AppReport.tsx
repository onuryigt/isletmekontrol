/**
 * Müşteri uygulaması raporu (docs/sozlesme/uygulama-raporu.md): serbest tarih, gün/hafta/ay/yıl dağılımı,
 * uygulama siparişlerinin satışı, uygulamadan alınan ödemeler, ilk satışı yapan personel ve dosya.
 * `maxDays` gelirse iki yıla kadar dönem ve yıl görünümü vardır.
 * Yanıtta `customRange` yoksa sunucu eskidir: yalnız 7/30/90 gün gösterilir, yeni alan gönderilmez.
 */
import { Alert, Box, Button, Divider, Grid, Stack, Table, TableBody, TableCell, TableFooter, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { DateRangeField, DEFAULT_PRESETS } from '../../../components/table/DateRangeField';
import { SectionCard, StatTile } from '../../../components/ui';
import { dateFormat, t as translate, tx } from '../../../i18n';
import { type DayRange, parseDay, type RangePreset, rangeText } from '../../../lib/dateRange';
import { saveBlob } from '../../../lib/download';
import { addDays, fmtDate, fmtMoney, fmtNumber, fmtPct, fmtSignedPct } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';

/** Eski sunucu yalnız bu alanları gönderir; geri kalanı `customRange` ile gelir. */
interface Figures {
  activeMembers: number; installs: number; notificationsSent: number; notificationsOpened: number; storyViews: number;
  inAppOrders: number; inAppOrderTotal: number; giftsRedeemed: number; ratings: number;
  newUsers?: number; cancelledOrders?: number; inAppSales?: number; inAppRefunds?: number; openOrders?: number; openOrderTotal?: number;
}
interface Period extends Figures { openRate: number | null; ratingAvg: number | null }
interface Payments { count: number; total: number; payers: number; average: number; refunds: number; refundTotal: number; net: number; pendingRefunds: number; pendingRefundTotal: number }
interface CardLoad { method: string | null; label: string; loads: number; amount: number }
export interface AppReport {
  customRange?: boolean; maxDays?: number; fromDay?: string; toDay?: string;
  current: Period; previous: Period; devices: number;
  daily: (Partial<Figures> & { day: string; activeMembers: number; storyViews: number; inAppOrders: number })[];
  groups?: (Figures & { key: string; from: string; to: string; ratingAvg: number | null })[];
  payments?: Payments;
  /** Dönemin kart hareketi ve bugün kartlarda duran para; eski sunucu göndermez. */
  prepaid?: { loads: number; loaded: number; granted: number; spent: number; balance: number; cards: number };
  /** Kart yüklemeleri ödeme yöntemine göre, seçilen dağılımla; eski sunucu göndermez. */
  cardLoads?: { methods: CardLoad[]; groups: { key: string; from: string; to: string; loads: number; amount: number; methods: Omit<CardLoad, 'label'>[] }[] };
  /** Uygulama siparişlerinde bırakılan bahşiş. */
  tips?: { total: number; count: number; branches: { branchId: string; name: string; total: number; count: number }[] };
  firstSaleStaff?: { total: number; items: { membershipId: string | null; staffName: string | null; count: number }[] };
  topContents: { id: string; title: string; kind: string | null; views: number }[];
}
type Group = 'day' | 'week' | 'month' | 'year';
const GROUPS: { value: Group; label: string }[] = [{ value: 'day', label: tx('Gün') }, { value: 'week', label: tx('Hafta') }, { value: 'month', label: tx('Ay') }, { value: 'year', label: tx('Yıl') }];
const GROUP_TITLE: Record<Group, string> = { day: tx('Günlük seyir'), week: tx('Haftalık seyir'), month: tx('Aylık seyir'), year: tx('Yıllık seyir') };
const PRESETS: RangePreset[] = [...DEFAULT_PRESETS, 'last12m', 'last24m'];
/** `maxDays` göndermeyen sunucunun sınırı. */
const MAX_DAYS = 366;
/** Uzun aralıkta liste kısa açılır; toplam satırı yine bütün dönemindir. */
const SHORT = 14;

const change = (cur: number, prev: number) => (cur === prev ? '±0' : prev === 0 ? translate('yeni') : fmtSignedPct(((cur - prev) / prev) * 100, 0));
/** Eksi yazılan tutar; sıfırsa işaretsiz. */
const minus = (kurus: number, currency?: string) => fmtMoney(kurus ? -kurus : 0, currency);
const netOf = (f: Figures) => (f.inAppSales ?? 0) - (f.inAppRefunds ?? 0);

interface Span { from: string; to: string }
interface Row extends Figures, Span { key: string }
/** Dönem adı: ay ya da yıl tamsa yalnız adı, dönemin kenarında kalan hafta, ay ve yıl için gün aralığı. */
function rowTitle(r: Span, group: Group) {
  if (group === 'day') return fmtDate(r.from);
  if (group === 'year' && r.from.endsWith('-01-01') && r.to.endsWith('-12-31')) return r.from.slice(0, 4);
  const whole = group === 'month' && r.from.endsWith('-01') && addDays(parseDay(r.to), 1).getDate() === 1;
  return whole ? dateFormat({ month: 'long', year: 'numeric' }).format(parseDay(r.from)) : rangeText(r);
}

export function ReportsTab({ businessId }: { businessId: string }) {
  const { api, accountId } = useSession();
  const [days, setDays] = useState(30);
  const [range, setRange] = useState<DayRange | null>(null);
  const [group, setGroup] = useState<Group>('day');
  const read = (extra: Record<string, string>) => {
    const qs = new URLSearchParams({ businessId, ...extra }).toString();
    return { queryKey: ['mobile-reports', accountId, qs], queryFn: () => api.get<AppReport>(`/mobile-admin/reports?${qs}`), enabled: !!businessId };
  };
  // İlk okuma eski uçla aynıdır; yeni alanlar ancak yanıt bayrağı bildirdikten sonra gönderilir.
  const base = useQuery(read({ days: String(days) }));
  const fresh = base.data?.customRange === true && !!base.data.fromDay && !!base.data.toDay;
  const period = range ?? (fresh ? { from: base.data!.fromDay!, to: base.data!.toDay! } : null);
  const custom = fresh && (!!range || group !== 'day');
  const picked = useQuery({ ...read(period ? { from: period.from, to: period.to, group } : {}), enabled: custom });
  const q = custom ? picked : base;

  if (!base.data) return base.isPending ? <Loading /> : <ErrorAlert error={base.error} />;
  return (
    <Stack spacing={2} data-tour="k-mobil-rapor">
      {fresh && period ? (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', md: 'center' }}>
          <DateRangeField value={period} presets={PRESETS} maxDays={base.data.maxDays ?? MAX_DAYS} maxDay={base.data.toDay} onChange={setRange} size="medium" />
          <ToggleButtonGroup exclusive value={group} onChange={(_, v: Group | null) => v && setGroup(v)} aria-label={translate('Dağılım')}>
            {GROUPS.filter((g) => g.value !== 'year' || base.data.maxDays).map((g) => <ToggleButton key={g.value} value={g.value} sx={{ minHeight: 44, px: 2, flex: { xs: 1, md: 'none' } }}>{translate(g.label)}</ToggleButton>)}
          </ToggleButtonGroup>
          <Box sx={{ flexGrow: 1 }} />
          <ReportFile businessId={businessId} period={period} group={group} />
        </Stack>
      ) : (
        <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, v) => v && setDays(v)} aria-label={translate('Dönem')}>
          <ToggleButton value={7}>{translate('7 gün')}</ToggleButton>
          <ToggleButton value={30}>{translate('30 gün')}</ToggleButton>
          <ToggleButton value={90}>{translate('90 gün')}</ToggleButton>
        </ToggleButtonGroup>
      )}
      {q.isPending ? <Loading /> : <ErrorAlert error={q.error} />}
      {/* Liste kısaltması yeni dönemde baştan başlar. */}
      {q.data && <ReportBody key={`${businessId}-${period?.from}-${period?.to}-${group}`} r={q.data} group={group} full={fresh} />}
    </Stack>
  );
}

function ReportFile({ businessId, period, group }: { businessId: string; period: DayRange; group: Group }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const download = async (format: 'xlsx' | 'csv') => {
    setBusy(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ businessId, from: period.from, to: period.to, group, format });
      const out = await api.download(`/mobile-admin/reports/export?${qs}`, `uygulama-raporu_${period.from}_${period.to}.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" disabled={busy} onClick={() => void download('xlsx')} sx={{ minHeight: 44, flex: { xs: 1, md: 'none' } }}>{translate('Excel indir')}</Button>
        <Button variant="outlined" disabled={busy} onClick={() => void download('csv')} sx={{ minHeight: 44, flex: { xs: 1, md: 'none' } }}>{translate('CSV indir')}</Button>
      </Stack>
      <ErrorAlert error={error} />
    </Stack>
  );
}

function ReportBody({ r, group, full }: { r: AppReport; group: Group; full: boolean }) {
  const currency = useLoyaltyCurrency();
  const { current: c, previous: p } = r;
  const before = translate('önceki döneme göre');
  const tiles: { label: string; value: string; delta?: string; note?: string }[] = [
    { label: translate('Etkin üye'), value: fmtNumber(c.activeMembers), delta: change(c.activeMembers, p.activeMembers), note: before },
    full && c.newUsers !== undefined
      ? { label: translate('Uygulamayı ilk kez kullanan'), value: fmtNumber(c.newUsers), delta: change(c.newUsers, p.newUsers ?? 0), note: before }
      : { label: translate('Yeni kurulum'), value: fmtNumber(c.installs), delta: change(c.installs, p.installs), note: before },
    { label: translate('Bildirim açılma'), value: c.openRate === null ? '–' : fmtPct(c.openRate * 100, 0), delta: `${fmtNumber(c.notificationsOpened)}/${fmtNumber(c.notificationsSent)}`, note: translate('açıldı / gönderildi') },
    { label: translate('Hikâye görüntülenme'), value: fmtNumber(c.storyViews), delta: change(c.storyViews, p.storyViews), note: before },
    { label: translate('Uygulama siparişi'), value: fmtNumber(c.inAppOrders), delta: change(c.inAppOrders, p.inAppOrders), note: full ? before : fmtMoney(c.inAppOrderTotal, currency) },
    { label: translate('Teslim edilen hediye'), value: fmtNumber(c.giftsRedeemed), delta: change(c.giftsRedeemed, p.giftsRedeemed), note: before },
    { label: translate('Ortalama puan'), value: c.ratingAvg === null ? '–' : fmtNumber(c.ratingAvg, 1), note: translate('{n} değerlendirme', { n: fmtNumber(c.ratings) }) },
    { label: translate('Bildirimi açık cihaz'), value: fmtNumber(r.devices), note: translate('şu an') },
  ];
  return (
    <>
      <Grid container spacing={2}>
        {tiles.map((x) => <Grid key={x.label} size={{ xs: 6, md: 3 }}><StatTile label={x.label} value={x.value} change={x.delta} note={x.note} /></Grid>)}
      </Grid>
      {full && (
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, md: 6 }}><OrderSales c={c} p={p} /></Grid>
          {r.payments && <Grid size={{ xs: 12, md: 6 }}><AppPayments v={r.payments} /></Grid>}
          {r.prepaid && (r.prepaid.cards > 0 || r.prepaid.loads > 0 || !!r.prepaid.spent || !!r.prepaid.granted) && <Grid size={{ xs: 12, md: 6 }}><Prepaid v={r.prepaid} /></Grid>}
          {r.tips && r.tips.count > 0 && <Grid size={{ xs: 12, md: 6 }}><Tips v={r.tips} /></Grid>}
        </Grid>
      )}
      <Breakdown r={r} group={group} full={full} />
      {full && !!r.cardLoads?.methods.length && <CardLoads v={r.cardLoads} group={group} />}
      <Grid container spacing={2}>
        {r.firstSaleStaff && r.firstSaleStaff.items.length > 0 && (
          <Grid size={{ xs: 12, md: 6 }}>
            <SectionCard title={translate('İlk satışı yapan personel')} subtitle={translate('Uygulamayı kullanan üyelerin bu dönemdeki ilk satışını kim yaptı.')}>
              <Lines rows={r.firstSaleStaff.items.map((s) => ({ key: s.membershipId ?? 'yok', label: s.staffName ?? translate('Personel yazılmamış'), value: fmtNumber(s.count) }))} total={{ label: translate('Toplam'), value: fmtNumber(r.firstSaleStaff.total) }} />
            </SectionCard>
          </Grid>
        )}
        {r.topContents.length > 0 && (
          <Grid size={{ xs: 12, md: 6 }}>
            <SectionCard title={translate('En çok izlenen içerik')}>
              <Lines rows={r.topContents.map((x) => ({ key: x.id, label: x.title, value: translate('{n} görüntülenme', { n: fmtNumber(x.views) }) }))} />
            </SectionCard>
          </Grid>
        )}
      </Grid>
    </>
  );
}

interface Line { key: string; label: string; value: string }
function Lines({ rows, total }: { rows: Line[]; total?: { label: string; value: string } }) {
  const line = (x: { label: string; value: string }, strong?: boolean) => (
    <Stack direction="row" spacing={2} justifyContent="space-between" sx={{ py: 0.75 }}>
      <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere', fontWeight: strong ? 600 : 400 }}>{x.label}</Typography>
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: strong ? 600 : 400 }}>{x.value}</Typography>
    </Stack>
  );
  return (
    <Box>
      {rows.map((x) => <Box key={x.key}>{line(x)}</Box>)}
      {total && <><Divider />{line(total, true)}</>}
    </Box>
  );
}

function OrderSales({ c, p }: { c: Period; p: Period }) {
  const currency = useLoyaltyCurrency();
  const net = netOf(c);
  const prev = netOf(p);
  return (
    <SectionCard title={translate('Uygulama siparişlerinin satışı')} subtitle={translate('Satış raporundaki tutarla aynıdır. Önceki dönem: {tutar}', { tutar: fmtMoney(prev, currency) })}>
      <Lines
        rows={[
          { key: 'sales', label: translate('Satış'), value: fmtMoney(c.inAppSales ?? 0, currency) },
          { key: 'refunds', label: translate('İade'), value: minus(c.inAppRefunds ?? 0, currency) },
        ]}
        total={{ label: translate('Net satış'), value: fmtMoney(net, currency) }}
      />
      {!!c.openOrders && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('Henüz ödenmemiş sipariş: {n} · {tutar}. Net satışa girmez.', { n: fmtNumber(c.openOrders), tutar: fmtMoney(c.openOrderTotal ?? 0, currency) })}</Typography>}
      {!!c.cancelledOrders && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('İptal ya da reddedilen sipariş: {n}. Sayıya ve tutara girmez.', { n: fmtNumber(c.cancelledOrders) })}</Typography>}
    </SectionCard>
  );
}

function Prepaid({ v }: { v: NonNullable<AppReport['prepaid']> }) {
  const currency = useLoyaltyCurrency();
  return (
    <SectionCard title={translate('Ön ödemeli ve hediye kart')} subtitle={translate('Bütün kartlar; yalnız uygulamadan kullanılanlar değil.')}>
      <Lines
        rows={[
          { key: 'load', label: translate('Yüklenen ({n} yükleme)', { n: fmtNumber(v.loads) }), value: fmtMoney(v.loaded, currency) },
          ...(v.granted ? [{ key: 'grant', label: translate('Bedelsiz verilen'), value: fmtMoney(v.granted, currency) }] : []),
          { key: 'spent', label: translate('Harcanan'), value: fmtMoney(v.spent, currency) },
        ]}
        total={{ label: translate('Bugün kartlarda duran ({n} kart)', { n: fmtNumber(v.cards) }), value: fmtMoney(v.balance, currency) }}
      />
    </SectionCard>
  );
}

function CardLoads({ v, group }: { v: NonNullable<AppReport['cardLoads']>; group: Group }) {
  const currency = useLoyaltyCurrency();
  const [all, setAll] = useState(false);
  const rows = v.groups.filter((g) => g.methods.some((m) => m.loads || m.amount)).reverse();
  const shown = all ? rows : rows.slice(0, SHORT);
  const title = translate('Ödeme yöntemine göre kart yüklemeleri');
  const cell = (x: { loads: number; amount: number }) => (x.loads || x.amount ? `${fmtMoney(x.amount, currency)} (${fmtNumber(x.loads)})` : '–');
  const total = { loads: v.methods.reduce((a, m) => a + m.loads, 0), amount: v.methods.reduce((a, m) => a + m.amount, 0) };
  return (
    <SectionCard title={title} subtitle={translate('Ayraç içindeki sayı yükleme adedidir. Geri alınan yükleme, geri alındığı günden düşer. Yükleme olmayan dönemler yazılmaz.')}>
      <ResponsiveTable label={title} rows={shown} rowKey={(d) => d.key} card={(d) => ({
        title: rowTitle(d, group),
        amount: fmtMoney(d.amount, currency),
        fields: v.methods.map((m, i) => ({ label: m.label, value: cell(d.methods[i]!) })),
      })}>
        <Table size="small" aria-label={title}>
          <TableHead><TableRow>
            <TableCell>{translate('Dönem')}</TableCell>
            {v.methods.map((m) => <TableCell key={m.method ?? 'yok'} align="right">{m.label}</TableCell>)}
            <TableCell align="right">{translate('Toplam')}</TableCell>
          </TableRow></TableHead>
          <TableBody>{shown.map((d) => (
            <TableRow key={d.key}>
              <TableCell>{rowTitle(d, group)}</TableCell>
              {d.methods.map((m) => <TableCell key={m.method ?? 'yok'} align="right">{cell(m)}</TableCell>)}
              <TableCell align="right">{cell(d)}</TableCell>
            </TableRow>
          ))}</TableBody>
          <TableFooter><TableRow sx={{ '& td': { fontWeight: 600, color: 'text.primary', fontSize: 14 } }}>
            <TableCell>{translate('Bütün dönem')}</TableCell>
            {v.methods.map((m) => <TableCell key={m.method ?? 'yok'} align="right">{cell(m)}</TableCell>)}
            <TableCell align="right">{cell(total)}</TableCell>
          </TableRow></TableFooter>
        </Table>
      </ResponsiveTable>
      {rows.length > shown.length && <Button onClick={() => setAll(true)} sx={{ mt: 1, minHeight: 44 }}>{translate('Kalan satırları göster ({n})', { n: fmtNumber(rows.length - shown.length) })}</Button>}
    </SectionCard>
  );
}

function Tips({ v }: { v: NonNullable<AppReport['tips']> }) {
  const currency = useLoyaltyCurrency();
  return (
    <SectionCard title={translate('Uygulama siparişlerinde bahşiş')} subtitle={translate('{n} adisyonda bahşiş bırakıldı.', { n: fmtNumber(v.count) })}>
      <Lines rows={v.branches.map((b) => ({ key: b.branchId, label: b.name, value: fmtMoney(b.total, currency) }))} total={{ label: translate('Toplam'), value: fmtMoney(v.total, currency) }} />
    </SectionCard>
  );
}

function AppPayments({ v }: { v: Payments }) {
  const currency = useLoyaltyCurrency();
  return (
    <SectionCard title={translate('Uygulamadan alınan ödemeler')} subtitle={translate('Ödeyen kişi: {kisi} · ortalama ödeme: {tutar}', { kisi: fmtNumber(v.payers), tutar: fmtMoney(v.average, currency) })}>
      <Lines
        rows={[
          { key: 'total', label: translate('Ödeme ({n})', { n: fmtNumber(v.count) }), value: fmtMoney(v.total, currency) },
          { key: 'refund', label: translate('İade ({n})', { n: fmtNumber(v.refunds) }), value: minus(v.refundTotal, currency) },
        ]}
        total={{ label: translate('Net tahsilat'), value: fmtMoney(v.net, currency) }}
      />
      {v.pendingRefunds > 0 && <Alert severity="warning" sx={{ mt: 1 }}>{translate('Bankadan sonucu beklenen iade: {n} · {tutar}. Net tahsilattan henüz düşülmedi.', { n: fmtNumber(v.pendingRefunds), tutar: fmtMoney(v.pendingRefundTotal, currency) })}</Alert>}
    </SectionCard>
  );
}

function Breakdown({ r, group, full }: { r: AppReport; group: Group; full: boolean }) {
  const currency = useLoyaltyCurrency();
  const [all, setAll] = useState(false);
  const rows: Row[] = (r.groups ?? r.daily.map((d) => ({ ...(d as Figures), key: d.day, from: d.day, to: d.day }))).slice().reverse();
  const shown = all ? rows : rows.slice(0, SHORT);
  const max = Math.max(1, ...rows.map((d) => d.activeMembers));
  const title = translate(GROUP_TITLE[group]);
  const c = r.current;
  return (
    <SectionCard title={title} subtitle={full ? translate('Etkin üye her satırda ayrı sayılır; bir kişi iki satırda olabileceği için toplam, satırların toplamı değildir.') : translate('Etkin üye (çubuk), hikâye görüntülenmesi ve uygulama siparişi')}>
      <ResponsiveTable label={title} rows={shown} rowKey={(d) => d.key} card={(d) => ({
        title: rowTitle(d, group),
        amount: full ? fmtMoney(netOf(d), currency) : undefined,
        fields: [
          { label: translate('Etkin üye'), value: fmtNumber(d.activeMembers) },
          full && { label: translate('İlk kez kullanan'), value: fmtNumber(d.newUsers ?? 0) },
          { label: translate('Görüntülenme'), value: fmtNumber(d.storyViews) },
          { label: translate('Sipariş'), value: fmtNumber(d.inAppOrders) },
        ],
      })}>
        <Table size="small" aria-label={title}>
          <TableHead><TableRow>
            <TableCell>{translate('Dönem')}</TableCell>
            <TableCell>{translate('Etkin üye')}</TableCell>
            {full && <TableCell align="right">{translate('İlk kez kullanan')}</TableCell>}
            <TableCell align="right">{translate('Görüntülenme')}</TableCell>
            <TableCell align="right">{translate('Sipariş')}</TableCell>
            {full && <TableCell align="right">{translate('Net satış')}</TableCell>}
          </TableRow></TableHead>
          <TableBody>{shown.map((d) => (
            <TableRow key={d.key}>
              <TableCell>{rowTitle(d, group)}</TableCell>
              <TableCell><Stack direction="row" spacing={1} alignItems="center"><Box aria-hidden sx={{ height: 8, width: `${(d.activeMembers / max) * 160}px`, minWidth: 2, bgcolor: 'primary.main', borderRadius: 1 }} /><span>{fmtNumber(d.activeMembers)}</span></Stack></TableCell>
              {full && <TableCell align="right">{fmtNumber(d.newUsers ?? 0)}</TableCell>}
              <TableCell align="right">{fmtNumber(d.storyViews)}</TableCell>
              <TableCell align="right">{fmtNumber(d.inAppOrders)}</TableCell>
              {full && <TableCell align="right">{fmtMoney(netOf(d), currency)}</TableCell>}
            </TableRow>
          ))}</TableBody>
          {full && (
            <TableFooter><TableRow sx={{ '& td': { fontWeight: 600, color: 'text.primary', fontSize: 14 } }}>
              <TableCell>{translate('Bütün dönem')}</TableCell>
              <TableCell>{fmtNumber(c.activeMembers)}</TableCell>
              <TableCell align="right">{fmtNumber(c.newUsers ?? 0)}</TableCell>
              <TableCell align="right">{fmtNumber(c.storyViews)}</TableCell>
              <TableCell align="right">{fmtNumber(c.inAppOrders)}</TableCell>
              <TableCell align="right">{fmtMoney(netOf(c), currency)}</TableCell>
            </TableRow></TableFooter>
          )}
        </Table>
      </ResponsiveTable>
      {rows.length > shown.length && <Button onClick={() => setAll(true)} sx={{ mt: 1, minHeight: 44 }}>{translate('Kalan satırları göster ({n})', { n: fmtNumber(rows.length - shown.length) })}</Button>}
    </SectionCard>
  );
}
