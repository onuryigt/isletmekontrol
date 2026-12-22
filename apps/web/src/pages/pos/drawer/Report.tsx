import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { paymentCurrency, reportCurrency, salesCurrency } from './types';
import { useLanguage as usePanelLanguage } from '../../../i18n';
import { CourierSales, ProductSales } from './ReportLists';
import { ReportPrint, type Printing } from './ReportPrint';
import type { ReportSection, Selection, Translate } from './ReportLists.types';
import { Alert, Box, Button, Card, Chip, MenuItem, Stack, TableSortLabel, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { fmtMoney } from '../../../lib/format';
import { useLanguage } from '../terminalLanguage';
import { Count, Entry, FiscalZ, localInput, OpenTicket, Stats } from './types';

export const wrap = { display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' } as const;
const labels: Record<string, string> = {
  OPEN: 'Kasa açılışı', HANDOVER: 'Vardiya devri', IN: 'Giriş', OUT: 'Çıkış', DROP: 'Ara çekim', NO_SALE: 'Satışsız açılış',
  X: 'X raporu', Z: 'Z raporu', EXPENSE: 'Gider', EXPENSE_DELETE: 'Gider silindi', EXPENSE_EDIT: 'Gider düzeltildi', RESOLVE: 'Uzlaştırma',
  TREAT: 'İkram', VOID_LINE: 'Ürün iptali', WASTE_LINE: 'Zayi', DISCOUNT: 'İndirim', PRICE_OVERRIDE: 'Fiyat değişikliği',
  APPLY_PROMOTION: 'Kampanya / kupon', CANCEL_TICKET: 'Adisyon iptali',
};

export function Timeline({ rows, tz, currency }: { currency?: string; rows: Entry[]; tz: string }) {
  const [person, setPerson] = useState('');
  return <Stack spacing={1}>
    <TextField select label="Kasiyer" value={person} onChange={e => setPerson(e.target.value)}>
      <MenuItem value="">Tüm kasiyerler</MenuItem>
      {[...new Set(rows.map(r => r.actor).filter(Boolean))].map(n => <MenuItem key={n} value={n}>{n}</MenuItem>)}
    </TextField>
    {!rows.length && <Alert severity="info">Bu aralıkta kasa hareketi yok.</Alert>}
    {rows.filter(r => !person || r.actor === person).map(r => <Box key={r.id} sx={{ ...wrap, py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">{localInput(r.createdAt, tz).replace('T', ' ')}</Typography>
      <Chip label={labels[r.kind] ?? r.kind}/><b>{r.actor}</b><span>{r.reason}</span>
      {!!r.amount && <Box sx={{ ml: 'auto' }}>{fmtMoney(r.amount, currency)}</Box>}
    </Box>)}
  </Stack>;
}

export function OpenList({ rows, currency }: { rows: OpenTicket[]; currency?: string | null }) {
  return <Stack spacing={1}>
    {!rows.length && <Typography>Açık adisyon yok.</Typography>}
    {rows.map(r => <Alert key={r.id} severity={r.stale ? 'warning' : 'info'}>
      {r.name} · {fmtMoney(r.total, currency)} · Kalan {fmtMoney(r.unpaid, currency)} {r.stale && '· Uzun süredir açık'}
    </Alert>)}
  </Stack>;
}

export function ZReport({ z, retry, currency }: { currency?: string; z: FiscalZ; retry?: () => void }) {
  const money = (amount: number) => fmtMoney(amount, currency);
  const pending = z.status !== 'OK';
  const mismatch = z.devices.some(d => d.difference);
  return <Alert severity={z.status === 'ERROR' ? 'error' : pending || mismatch ? 'warning' : 'success'}>
    <Typography variant="subtitle1">
      {pending ? 'Kasa kapandı · Z bekliyor' : mismatch ? 'Z alındı · Tutar uyuşmazlığı' : 'Z alındı · Tutarlar eşleşti'}
    </Typography>
    {z.message && <Typography variant="body2">{z.message}</Typography>}
    {z.devices.map(d => <Typography variant="body2" key={d.deviceId}>
      {d.name} · {d.status === 'OK' ? d.number : d.status === 'ERROR' ? 'Cihaz hatası' : 'Bekliyor'}
      {d.message && ' · ' + d.message}
      {d.amount != null && ' · ' + money(d.amount)}
      {!!d.difference && ' · Fark ' + money(d.difference)}
    </Typography>)}
    <Typography variant="body2">Net fiş toplamı {money(z.expected)}
      {z.amount != null && ' · ÖKC ' + money(z.amount)}
      {z.difference != null && ' · ÖKC farkı ' + money(z.difference)}
    </Typography>
    {pending && retry && <Button onClick={retry}>Z raporunu yeniden dene</Button>}
  </Alert>;
}

export function Result({ data, retry, currency }: { currency?: string; data: Count; retry?: () => void }) {
  const money = (amount: number) => fmtMoney(amount, currency);
  return <Stack spacing={1}>
    {data.fiscalZ ? <ZReport currency={currency} z={data.fiscalZ} retry={retry}/> : data.zNo && <Typography variant="subtitle1">Z · {data.zNo}</Typography>}
    <Alert severity={Object.values(data.diff).some(Boolean) ? 'warning' : 'success'}>Toplam fark {money(data.totalDiff)} {data.note && ' · ' + data.note}</Alert>
    {(['cash','card','mobile'] as const).map((k,i) => <Typography key={k}>
      <b>{['Nakit','Kart','Mobil'][i]}</b> · Sayılan {money(data[k])} · Beklenen {money(data.system[k])} · Fark {money(data.diff[k])}
    </Typography>)}
    {data.banks.map(b => <Typography key={b.name}>{b.name} · {money(b.amount)}</Typography>)}
    <Typography variant="body2">Cari tahsilat {money(data.system.collections)} · Kurye nakdi {money(data.system.courier)} · Kasadan bahşiş {money(data.system.cashPayout)} · Gider {money(data.system.expenses)} · İade {money(data.system.refund)} · Net giriş {money(data.system.flow)}</Typography>
  </Stack>;
}

const groups = {
  categories: 'Kategoriler', methods: 'Ödeme türleri', platforms: 'Paket platformları', hours: 'Saatler', staff: 'Personel',
  tables: 'Masalar', covers: 'Kuver', channels: 'Kanallar', waste: 'Zayi', reasons: 'Sebepler',
};

function useStaffSort<T>() {
  const [order, setOrder] = useState<{ key: keyof T; desc: boolean }>();
  const header = (label: string, key: keyof T) => {
    const active = order?.key === key;
    const desc = active && order?.desc;
    return <th key={String(key)} aria-sort={active ? desc ? 'descending' : 'ascending' : undefined}>
      <TableSortLabel active={active} direction={desc ? 'desc' : 'asc'}
        onClick={() => setOrder({ key, desc: active ? !desc : key !== 'name' })}>{label}</TableSortLabel>
    </th>;
  };
  const sorted = (rows: T[]) => order ? [...rows].sort((a,b) => {
    const x = a[order.key], y = b[order.key];
    return (order.desc ? -1 : 1) * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr'));
  }) : rows;
  return { header, sorted };
}

function CashierPayments({ payments, currency }: { payments: Stats['payments']; currency: string }) {
  const rows = new Map<string | number, { name: string; count: number; amount: number; tip: number }>();
  for (const p of payments) {
    const name = p.takenByName || 'Belirtilmedi';
    // Eski Z raporlarında yalnız ad saklanıyor.
    const key = p.cashierIndex ?? name;
    const row = rows.get(key) ?? { name, count: 0, amount: 0, tip: 0 };
    row.count++;
    row.amount += p.amount;
    row.tip += p.tip;
    rows.set(key, row);
  }
  if (!rows.size) return null;
  return <Box sx={{ mt: 2 }}>
    <Typography variant="subtitle1">Ödemeyi alan personele göre</Typography>
    <Typography variant="body2" color="text.secondary">
      Her parçalı ödeme ayrı sayılır. Bahşiş tutara dahil edilmez.
    </Typography>
    <table aria-label="Kasiyer tahsilatları">
      <thead><tr><th>Kasiyer</th><th>Ödeme</th><th>Tutar</th><th>Bahşiş</th></tr></thead>
      <tbody>{[...rows].sort(([,a],[,b]) => b.amount - a.amount).map(([key, r]) =>
        <tr key={key}><td>{r.name}</td><td>{r.count}</td><td>{fmtMoney(r.amount, currency)}</td><td>{fmtMoney(r.tip, currency)}</td></tr>)}</tbody>
    </table>
  </Box>;
}

export function useReportView() {
  const [section, setSection] = useState<ReportSection>('SUMMARY');
  const [selection, setSelection] = useState<Selection>({ categories: [], options: true });
  const [search, setSearch] = useState('');
  return { section, setSection, selection, setSelection, search, setSearch };
}

export function Report({ data, panel = false, printing, view }: {
  data: Stats; panel?: boolean; printing?: Printing; view?: ReturnType<typeof useReportView>;
}) {
  const terminal = useLanguage();
  const panelLanguage = usePanelLanguage();
  const t: Translate = panel ? tr => panelLanguage.t(tr) : terminal.t;
  const localView = useReportView();
  const { section, setSection, selection, setSelection, search, setSearch } = view ?? localView;
  const courierView = !!data.couriers?.rows.length;
  const active = (section === 'PRODUCTS' && !data.products) || (section === 'COURIERS' && !courierView) ? 'SUMMARY' : section;
  const currency = salesCurrency(data);
  const common = { t, locale: panel ? panelLanguage.locale : terminal.language, currency };
  const [key, setKey] = useState<keyof typeof groups>('categories');
  const [open, setOpen] = useState(false);
  const [op, setOp] = useState('');
  const summary = useStaffSort<Stats['staff'][number]>();
  const detail = useStaffSort<Stats['staffDetail'][number]>();
  const openCurrency = data.openCurrency ?? currency ?? '';
  const payment = paymentCurrency(data);
  const voidUnit = reportCurrency({ currencies: data.voidCurrencies }, undefined, currency);
  const money = (amount: number, unit = currency) =>
    unit === null || !Number.isSafeInteger(amount) ? '—' : fmtMoney(amount, unit);
  const cardUnit = (label: string) => label === 'Ödeme tutarı' ? payment
    : label === 'İptal ve iade tutarı' ? voidUnit : currency;
  // Sebep toplamları iptallerle diğer işlemleri birlikte içerir.
  const groupUnit = key === 'methods' ? payment : key === 'reasons' && voidUnit !== currency ? null : currency;
  const affected = [...(payment === null ? data.paymentCurrencies ?? [] : []),
    ...(voidUnit === null || key === 'reasons' && voidUnit !== currency ? data.voidCurrencies ?? [] : [])];
  const scope = data.applied?.scope ?? printing?.query.scope;
  const member = data.applied?.memberName;
  const device = data.applied?.terminalName;
  return <Stack spacing={2} sx={{ minWidth: 0 }}>
    <Box sx={{ ...wrap, justifyContent: 'space-between' }}>
      <Box sx={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2">{t('İş günü','Business day')} · {localInput(data.from, data.timezone).replace('T',' ')} – {localInput(new Date(+new Date(data.to) - 60000).toISOString(), data.timezone).replace('T',' ')} · {data.timezone}</Typography>
        {scope && <Typography variant="body2" color="text.secondary">
          {[scope === 'shift' ? t('Vardiyam', 'My shift') : t('Şube', 'Branch'), member, device].filter(Boolean).join(' · ')}
        </Typography>}
      </Box>
      {printing && data.products && <ReportPrint {...printing} products={data.products} couriers={courierView}
        active={active} selection={selection} change={setSelection} search={search}/>}
    </Box>
    {(data.products || courierView) && <Box sx={{
      display: 'flex', displayPrint: 'none', gap: 0.5, borderBottom: 1, borderColor: 'divider', overflowX: 'auto',
      '& button': { minHeight: 46, minWidth: 'max-content', px: 2, flex: { xs: 1, sm: 'none' },
        borderRadius: 0, borderBottom: '3px solid transparent', color: 'text.secondary' },
      '& [aria-pressed=true]': { color: 'primary.main', borderBottomColor: 'currentColor' },
    }}>
      {data.products && <Button aria-pressed={active === 'PRODUCTS'} onClick={() => setSection('PRODUCTS')}>{t('Ürünler', 'Products')}</Button>}
      <Button aria-pressed={active === 'SUMMARY'} onClick={() => setSection('SUMMARY')}>{t('Özet', 'Summary')}</Button>
      {courierView && <Button aria-pressed={active === 'COURIERS'} onClick={() => setSection('COURIERS')}>{t('Kuryeler', 'Couriers')}</Button>}
    </Box>}
    {active === 'SUMMARY' && (currency === null ? <>
      <MixedCurrencyNotice currencies={data.currencies}/>
      {!!data.currencyTotals?.length && <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' }}>
        {data.currencyTotals.map(row => <Card variant="outlined" key={row.currency} sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
          <Typography color="text.secondary" variant="body2">{t('Ciro', 'Revenue')} · <bdi>{row.currency}</bdi></Typography>
          <Typography variant="h6"><bdi>{money(row.total, row.currency)}</bdi></Typography>
        </Card>)}
      </Box>}
      <Typography>{data.open.length} açık adisyon</Typography>
      <OpenList rows={data.open} currency={openCurrency}/>
    </> : <>
    {!!affected.length && <MixedCurrencyNotice compact currencies={[...affected, currency]}/>}
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(5,1fr)' } }}>
      {data.cards.map((c,i) => <Card variant="outlined" key={c.label} sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
        <Typography color="text.secondary" variant="body2">{c.label}</Typography>
        {i === 1 ? <Button aria-expanded={open} onClick={() => setOpen(!open)}>{fmtMoney(c.value, openCurrency)} ›</Button> :
          <Typography variant="h6">{c.count ? c.value : money(c.value, cardUnit(c.label))}</Typography>}
      </Card>)}
    </Box>
    {!!data.open?.length && <Alert severity={data.open.some(o => o.stale) ? 'warning' : 'info'}
      action={<Button color="inherit" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Gizle' : 'Göster'}</Button>}>
      {data.open.length} açık adisyon · Kalan {fmtMoney(data.open.reduce((sum,o) => sum + o.unpaid, 0), openCurrency)}
    </Alert>}
    {open && <OpenList rows={data.open} currency={openCurrency}/>}
    <Typography>Ortalama adisyon · {money(data.average)} · Tartılı ürün {data.kg ?? 0} kg</Typography>
    </>)}
    {currency !== null && active === 'SUMMARY' && <Box sx={{ ...wrap, displayPrint: 'none', '& button': { minHeight: 44 } }}>
      {(Object.keys(groups) as (keyof typeof groups)[]).map(k =>
        <Button key={k} aria-pressed={key === k} variant={key === k ? 'contained' : 'outlined'}
          onClick={() => setKey(k)}>{groups[k]}</Button>)}
    </Box>}
    {active === 'PRODUCTS' && data.products && <ProductSales {...common} data={data.products}
      personal={!!member || scope === 'shift' || !!printing?.query.memberId} selection={selection} change={setSelection}
      search={search} onSearch={setSearch}/>}
    {active === 'COURIERS' && data.couriers && <CourierSales {...common} data={data.couriers}
      shift={scope === 'shift'} terminal={!!device || !!printing?.query.terminalId}/>}
    {currency !== null && active === 'SUMMARY' && <>
    <Box sx={{ overflow: 'auto', '& table': { width: '100%', textAlign: 'left' }, '& td, & th': { p: 1, borderBottom: 1, borderColor: 'divider' } }}>
      {key === 'staff' && data.duplicateStaffNames && <Typography variant="body2" color="text.secondary">
        Aynı isimli çalışanların sıra numaraları bu rapora özeldir.
      </Typography>}
      <table aria-label={groups[key]}><thead><tr>{key === 'staff' ? <>
          {summary.header('Oran','percent')}{summary.header('Personel','name')}{summary.header('Adet','quantity')}{summary.header('Tutar','total')}
        </> : <><th>Oran</th><th>{key === 'covers' ? 'Kişi başı ücret' : groups[key]}</th><th>{key === 'covers' ? 'Kişi' : 'Adet'}</th><th>Tutar</th></>}</tr></thead>
        <tbody>{(key === 'staff' ? summary.sorted(data.staff) : data[key]).map(r => <tr key={r.name}>
          <td>{groupUnit === null ? '—' : '%' + r.percent}</td>
          <td>{key === 'covers' ? money(Number(r.name)) : r.name}</td><td>{r.quantity}</td>
          <td>{money(r.total, groupUnit)}</td>
        </tr>)}</tbody>
      </table>
      {key === 'staff' && <table aria-label="Personel ayrıntısı">
        <thead><tr>
          {detail.header('Personel','name')}{detail.header('Adisyon','receipts')}{detail.header('Ürün','items')}
          {detail.header('Ciro','total')}{detail.header('Ortalama sepet','average')}{detail.header('Ürün / fiş','perReceipt')}
          {detail.header('İkram','treat')}{detail.header('Zayi','waste')}{detail.header('İndirim','discount')}
        </tr></thead>
        <tbody>{detail.sorted(data.staffDetail).map(r => <tr key={r.name}><td>{r.name}</td><td>{r.receipts}</td><td>{r.items}</td><td>{money(r.total)}</td>
          <td>{money(r.average)}</td><td>{r.perReceipt}</td><td>{money(r.treat)}</td><td>{money(r.waste)}</td><td>{money(r.discount)}</td></tr>)}</tbody>
      </table>}
      {key === 'staff' && payment !== null && <CashierPayments currency={payment} payments={data.payments ?? []}/>}
      {key === 'covers' && data.coverHours.map(h => <Typography key={h.name}>{h.name} · {h.quantity} kişi · Kişi başı ciro {money(h.average)}</Typography>)}
      {key === 'tables' && data.seating.map(r => <Typography key={r.name} color={data.tableMinutes && r.minutes >= data.tableMinutes ? 'warning.main' : 'text.primary'}>
        {r.name} · Ortalama oturma {r.minutes} dk {data.tableMinutes && '· İlk renk eşiği ' + data.tableMinutes + ' dk'}
      </Typography>)}
      {!data[key].length && !(key === 'staff' && (data.staffDetail.length || data.payments?.length)) && <Typography sx={{ py: 2 }}>Bu aralıkta kayıt yok.</Typography>}
    </Box>
    <TextField select label="İşlem raporu" value={op} onChange={e => setOp(e.target.value)}>
      <MenuItem value="">Tüm işlemler</MenuItem>
      {['TREAT','PRICE_OVERRIDE','VOID_LINE','WASTE_LINE','DISCOUNT','APPLY_PROMOTION','CANCEL_TICKET'].map(k => <MenuItem key={k} value={k}>{labels[k]}</MenuItem>)}
    </TextField>
    {data.operations.filter(o => !op || o.type === op).map((o,i) => <Box key={i} sx={wrap}>
      <Chip label={labels[o.type]}/><b>{o.staff}</b> {o.quantity} × {o.name} · {o.reason} · {money(o.total, o.type === 'VOID_LINE' || o.type === 'CANCEL_TICKET' ? voidUnit : currency)}
      {o.type === 'TREAT' && ' · Maliyet ' + (o.cost === null ? 'bilinmiyor' : money(o.cost))}
    </Box>)}
    </>}
  </Stack>;
}
