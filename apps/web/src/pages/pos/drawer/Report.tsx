import { ticketStateLabel } from './reportTicketState';
import { PaymentSummary } from './PaymentSummary';
import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { paymentCurrency, reportCurrency, salesCurrency } from './types';
import { tx, useLanguage as usePanelLanguage } from '../../../i18n';
import { CourierSales, ProductSales } from './ReportLists';
import { ReportPrint, type Printing } from './ReportPrint';
import type { ReportSection, Selection, Translate } from './ReportLists.types';
import { CountSummary } from './CountSummary';
import { countMoney } from './countMoney';
import { Alert, Box, Button, Card, Chip, MenuItem, Stack, TableSortLabel, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { fmtMoney } from '../../../lib/format';
import { useLanguage, useSharedText } from '../terminalLanguage';
import { Count, Entry, FiscalZ, localInput, OpenTicket, Stats } from './types';

export const wrap = { display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' } as const;
const labels: Record<string, string> = {
  TILL_CLOSE: tx('Kasa sayıldı'), OPEN: tx('Kasa açılışı'), HANDOVER: tx('Vardiya devri'), IN: tx('Giriş'), OUT: tx('Çıkış'), DROP: tx('Ara çekim'), NO_SALE: tx('Satışsız açılış'),
  X: tx('X raporu'), Z: tx('Z raporu'), EXPENSE: tx('Gider'), EXPENSE_DELETE: tx('Gider silindi'), EXPENSE_EDIT: tx('Gider düzeltildi'), RESOLVE: tx('Uzlaştırma'),
  TREAT: tx('İkram'), VOID_LINE: tx('Ürün iptali'), DRAFT: tx('Taslakta vazgeçilen'), WASTE_LINE: tx('Zayi'), DISCOUNT: tx('İndirim'), PRICE_OVERRIDE: tx('Fiyat değişikliği'),
  APPLY_PROMOTION: tx('Kampanya / kupon'), CANCEL_TICKET: tx('Adisyon iptali'),
};

function TransferPath({ row }: { row: Entry }) {
  if (!row.transfer || (row.kind !== 'IN' && row.kind !== 'OUT')) return null;
  const { from, to } = row.transfer;
  if (!from?.drawerId || !to?.drawerId || from.drawerId === to.drawerId ||
    typeof from.name !== 'string' || !from.name.trim() || typeof to.name !== 'string' || !to.name.trim()) return null;
  return <span dir="ltr" style={{ overflowWrap: 'anywhere' }}><bdi>{from.name}</bdi> → <bdi>{to.name}</bdi></span>;
}

export function Timeline({ rows, tz, currency }: { currency?: string | null; rows: Entry[]; tz: string }) {
  const t = useSharedText();
  const movement = (kind: string) => {
    if (kind === 'DAY_REOPEN') return t('Yeniden açıldı', 'Reopened');
    if (kind === 'COUNT') return t('Ara sayım', 'Spot count');
    return t(labels[kind] ?? kind);
  };
  const [person, setPerson] = useState('');
  return <Stack spacing={1}>
    <TextField select label={t('Kasiyer')} value={person} onChange={e => setPerson(e.target.value)}>
      <MenuItem value="">{t('Tüm kasiyerler')}</MenuItem>
      {[...new Set(rows.map(r => r.actor).filter(Boolean))].map(n => <MenuItem key={n} value={n}>{n}</MenuItem>)}
    </TextField>
    {!rows.length && <Alert severity="info">{t('Bu aralıkta kasa hareketi yok.')}</Alert>}
    {rows.filter(r => !person || r.actor === person).map(r => <Box key={r.id} sx={{ ...wrap, py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">{localInput(r.createdAt, tz).replace('T', ' ')}</Typography>
      <Chip label={movement(r.kind)}/><b>{r.actor}</b><TransferPath row={r}/><span>{r.reason}</span>
      {r.kind === 'COUNT' || r.diff != null ? <Box sx={{ marginInlineStart: 'auto' }}>
        {countMoney(r.amount, currency)}
        {r.diff != null && <> · {t('Fark', 'Difference')} {countMoney(r.diff, currency)}</>}
      </Box> : !!r.amount && <Box sx={{ ml: 'auto' }}>{fmtMoney(r.amount, currency)}</Box>}
    </Box>)}
  </Stack>;
}

export function OpenList({ rows, currency, t = tr => tr }: { rows: OpenTicket[]; currency?: string | null; t?: Translate }) {
  return <Stack spacing={1}>
    {!rows.length && <Typography>{t('Açık adisyon yok.', 'No open checks.')}</Typography>}
    {rows.map(r => <Alert key={r.id} severity={r.stale ? 'warning' : 'info'}>
      {r.name} · {r.hidden ? t('Tutar gizli', 'Amount hidden') : <>{fmtMoney(r.total, currency)} · {t('Kalan', 'Balance due')} {fmtMoney(r.unpaid, currency)}</>} {r.stale && '· ' + t('Uzun süredir açık', 'Open for a long time')}
    </Alert>)}
  </Stack>;
}

export function ZReport({ z, retry, currency }: { currency?: string; z: FiscalZ; retry?: () => void }) {
  const t = useSharedText();
  const money = (amount: number) => fmtMoney(amount, currency);
  if (z.status === 'NOT_CONFIGURED') return <Alert severity="info">
    {t('Mali cihaz tanımlı değil. Z raporu alınmadı.', 'No fiscal device configured. No Z report issued.')}
  </Alert>;
  const pending = z.status !== 'OK';
  const mismatch = !!z.difference || z.devices.some(d => d.difference);
  return <Alert severity={z.status === 'ERROR' ? 'error' : pending || mismatch ? 'warning' : 'success'}>
    <Typography variant="subtitle1">
      {pending ? t('Kasa kapandı · Z bekliyor') : mismatch ? t('Z alındı · Tutar uyuşmazlığı') : t('Z alındı · Tutarlar eşleşti')}
    </Typography>
    {z.message && <Typography variant="body2">{z.message}</Typography>}
    {z.devices.map(d => <Typography variant="body2" key={d.deviceId}>
      {d.name} · {d.status === 'OK' ? d.number : d.status === 'ERROR' ? t('Cihaz hatası') : t('Bekliyor')}
      {d.message && ' · ' + d.message}
      {d.amount != null && ' · ' + money(d.amount)}
      {!!d.difference && ' · ' + t('Fark') + ' ' + money(d.difference)}
    </Typography>)}
    <Typography variant="body2">{t('Net fiş toplamı')} {money(z.expected)}
      {z.amount != null && ' · ' + t('ÖKC') + ' ' + money(z.amount)}
      {z.difference != null && ' · ' + t('ÖKC farkı') + ' ' + money(z.difference)}
    </Typography>
    {pending && retry && <Button onClick={retry}>{t('Z raporunu yeniden dene')}</Button>}
  </Alert>;
}

export function Result({ data, retry, currency }: { currency?: string; data: Count; retry?: () => void }) {
  const t = useSharedText();
  const money = (amount: number) => amount == null ? '–' : countMoney(amount, currency ?? data.currency);
  const paymentMethodText = { cash: t('Nakit'), card: t('Kart'), mobile: t('Mobil') };
  const methods = ['cash', 'card', 'mobile'] as const;
  const differences = data.countHidden ? [] : methods.filter(k => data.diff[k]);
  const visible = data.countHidden ? data.tills?.flatMap(({ name, cashier, sessionId, cash, totalDiff }) =>
    cash == null || totalDiff == null ? [] : [{ name, cashier, sessionId, cash, totalDiff }]
  ).sort((a, b) => Number(!!b.totalDiff) - Number(!!a.totalDiff)) : undefined;
  return <Stack spacing={1}>
    {data.countHidden ? visible?.map(row =>
      <Alert key={row.sessionId} severity={row.totalDiff ? 'warning' : 'success'}>
        <strong>{row.name}</strong>
        <div>{row.cashier} · {t('Nakit')} {money(row.cash)} · {t('Toplam fark')} {money(row.totalDiff)}</div>
      </Alert>
    ) : <Alert severity={data.totalDiff || differences.length ? 'warning' : 'success'}>
      <strong>{t('Toplam fark')} {money(data.totalDiff)}</strong>
      {!!differences.length && <div>{differences.map(k =>
        paymentMethodText[k] + ' ' + (data.diff[k] > 0 ? '+' : '') + money(data.diff[k])).join(' · ')}</div>}
    </Alert>}
    <CountSummary data={data}/>
    {data.fiscalZ ? <ZReport currency={currency ?? data.currency} z={data.fiscalZ} retry={retry}/> : data.zNo && <Typography variant="subtitle1">{t('Z')} · {data.zNo}</Typography>}
    <Typography variant="subtitle2">{t('Kasa sayımı', 'Drawer count')}</Typography>
    {data.countHidden ? <>
      <Typography color="text.secondary">{t('Diğer kasaların sayımını yalnız rapor yetkisi olanlar görür.', 'Only people with report access can see the other register counts.')}</Typography>
    </> : <>
    {data.note && <Typography>{data.note}</Typography>}
    {methods.map(k => <Typography key={k}>
      <b>{paymentMethodText[k]}</b> · {t('Sayılan')} {money(data[k])} · {t('Beklenen')} {money(data.system[k])} · {t('Fark')} {money(data.diff[k])}
    </Typography>)}
    {data.banks.map(b => <Typography key={b.name}>{b.name} · {money(b.amount)}</Typography>)}
    <Typography variant="body2">{t('Cari tahsilat')} {money(data.system.collections)} · {t('Kurye nakdi')} {money(data.system.courier)} · {t('Kasadan bahşiş')} {money(data.system.cashPayout)} · {t('Gider')} {money(data.system.expenses)} · {t('İade')} {money(data.system.refund)} · {t('Net giriş')} {money(data.system.flow)}</Typography>
    </>}
    <PaymentSummary data={data.paymentBreakdown} currency={currency ?? data.currency} t={t} closing till={data.dayEnded === false}/>
  </Stack>;
}

const groups = {
  categories: tx('Kategoriler'), methods: tx('Ödeme türleri'), platforms: tx('Paket platformları'), hours: tx('Saatler'), staff: tx('Personel'),
  tables: tx('Masalar'), covers: tx('Kuver'), channels: tx('Kanallar'), waste: tx('Zayi'), reasons: tx('Sebepler'),
};

const reportLabels: Record<string, string> = {
  'Toplam ciro': 'Total revenue',
  'Açık masa tutarı': 'Open table total',
  'Ürün adedi': 'Item count',
  'Ürün tutarı': 'Item total',
  'İkram': 'Complimentary',
  'İptal ve iade adedi': 'Voids and refunds',
  'Taslakta vazgeçilen': 'Dropped before saving',
  'İptal ve iade tutarı': 'Void and refund total',
  'İndirim': 'Discount',
  'Ödeme adedi': 'Payment count',
  'Ödeme tutarı': 'Payment amount',
  'Kategoriler': 'Categories',
  'Ödeme türleri': 'Payment types',
  'Paket platformları': 'Delivery platforms',
  'Saatler': 'Hours',
  'Personel': 'Staff',
  'Masalar': 'Tables',
  'Kuver': 'Cover charges',
  'Kanallar': 'Channels',
  'Zayi': 'Waste',
  'Sebepler': 'Reasons',
  'Ürün iptali': 'Item void',
  'Adisyon iptali': 'Check void',
  'Fiyat değişikliği': 'Price change',
  'Kampanya / kupon': 'Promotion / coupon',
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

function CashierPayments({ payments, currency, t }: { payments: Stats['payments']; currency: string; t: Translate }) {
  const rows = new Map<string | number, { name: string; count: number; amount: number; tip: number }>();
  for (const p of payments) {
    const name = p.takenByName || t('Belirtilmedi', 'Unspecified');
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
    <Typography variant="subtitle1">{t('Ödemeyi alan personele göre', 'By staff member taking payment')}</Typography>
    <Typography variant="body2" color="text.secondary">
      {t('Her parçalı ödeme ayrı sayılır. Bahşiş tutara dahil edilmez.', 'Each split payment counts separately. Tips are excluded.')}
    </Typography>
    <table aria-label={t('Kasiyer tahsilatları', 'Payments by cashier')}>
      <thead><tr><th>{t('Kasiyer', 'Cashier')}</th><th>{t('Ödeme', 'Payment')}</th><th>{t('Tutar', 'Amount')}</th><th>{t('Bahşiş', 'Tip')}</th></tr></thead>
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
  const translate = useSharedText();
  const t: Translate = panel ? tr => panelLanguage.t(tr) : terminal.t;
  // Hesap ve gruplama özgün anahtarı kullanır. Yalnız görünen adı çevir.
  const label = (name: string) => Object.hasOwn(reportLabels, name) ? t(name, reportLabels[name]) : name;
  const localView = useReportView();
  const { section, setSection, selection: previous, setSelection, search, setSearch } = view ?? localView;
  // Aynı seçimi hem listeye hem yeni baskıya ver. Geçersiz filtre sonradan canlanmasın.
  const selection = useMemo(() => {
    if (!previous.categories.length || !data.products) return previous;
    const names = new Set(data.products.categories.map(c => c.name));
    const categories = previous.categories.filter(name => names.has(name));
    return categories.length === previous.categories.length ? previous : { ...previous, categories };
  }, [previous, data.products]);
  useEffect(() => {
    if (selection !== previous) setSelection(current => current === previous ? selection : current);
  }, [selection, previous, setSelection]);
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
        {scope && <Typography variant="subtitle1" fontWeight={700}>
          {[scope === 'shift' ? t('Vardiyam', 'My shift') : t('Şube', 'Branch'), member, device, data.applied?.areaName, data.applied?.ticketState && ticketStateLabel(data.applied.ticketState, t)].filter(Boolean).join(' · ')}
        </Typography>}
        {data.applied?.ticketState === 'OPEN' && <Typography variant="body2">
          {t('Açık adisyonlar ciroya dahil değildir. Ödemeler ön ödemedir.', 'Open tickets are excluded from revenue. Payments are advances.')}
        </Typography>}
        {scope === 'shift' && <Typography variant="body2" color="warning.main">
          {t('Yalnız sizin vardiyanız gösteriliyor. Tüm kasalar için Şube geneli seçin.', 'Only your shift is shown. Select Whole branch for all registers.')}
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
      <Typography>{data.open.length} {t('açık adisyon', 'open checks')}</Typography>
      <OpenList rows={data.open} currency={openCurrency} t={t}/>
    </> : <>
    {!!affected.length && <MixedCurrencyNotice compact currencies={[...affected, currency]}/>}
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(5,1fr)' } }}>
      {data.cards.map((c,i) => <Card variant="outlined" key={c.label} sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
        <Typography color="text.secondary" variant="body2">{label(c.label)}</Typography>
        {c.label === 'Ödeme tutarı' && <Typography variant="caption">{t('Brüt · iadeler düşülmedi', 'Gross · before refunds')}</Typography>}
        {i === 1 ? <Button aria-expanded={open} onClick={() => setOpen(!open)}>{fmtMoney(c.value, openCurrency)} ›</Button> :
          <Typography variant="h6">{c.count ? c.value : money(c.value, cardUnit(c.label))}</Typography>}
      </Card>)}
    </Box>
    {!!data.open?.length && <Alert severity={data.open.some(o => o.stale) ? 'warning' : 'info'}
      action={<Button color="inherit" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? t('Gizle', 'Hide') : t('Göster', 'Show')}</Button>}>
      {data.open.length} {t('açık adisyon', 'open checks')} · {t('Kalan', 'Balance due')} {data.open.some(o => o.hidden) ? t('Tutar gizli', 'Amount hidden') : fmtMoney(data.open.reduce((sum,o) => sum + o.unpaid, 0), openCurrency)}
    </Alert>}
    {open && <OpenList rows={data.open} currency={openCurrency} t={t}/>}
    <Typography>{t('Ortalama adisyon', 'Average check')} · {money(data.average)} · {t('Tartılı ürün', 'Weighed items')} {data.kg ?? 0}{' '}{translate('kg')}</Typography>
    </>)}
    {currency !== null && active === 'SUMMARY' && <Box sx={{ ...wrap, displayPrint: 'none', '& button': { minHeight: 44 } }}>
      {(Object.keys(groups) as (keyof typeof groups)[]).map(k =>
        <Button key={k} aria-pressed={key === k} variant={key === k ? 'contained' : 'outlined'}
          onClick={() => setKey(k)}>{label(groups[k])}</Button>)}
    </Box>}
    {active === 'PRODUCTS' && data.products && <ProductSales {...common} openTickets={data.applied?.ticketState === 'OPEN'} data={data.products}
      personal={!!member || scope === 'shift' || !!printing?.query.memberId} selection={selection} change={setSelection}
      search={search} onSearch={setSearch}/>}
    {active === 'COURIERS' && data.couriers && <CourierSales {...common} data={data.couriers}
      shift={scope === 'shift'} terminal={!!device || !!printing?.query.terminalId}/>}
    {currency !== null && active === 'SUMMARY' && <>
    {key === 'methods' && <>
      <Typography variant="body2" color="text.secondary">
        {t('Ödenmez kayıtları üstteki ödeme tutarına dahildir. Net dökümde yer almaz.', 'The payment amount above includes No charge entries. The net breakdown excludes them.')}
      </Typography>
      <PaymentSummary data={data.paymentBreakdown} currency={payment} t={t} />
      <Typography variant="subtitle2">{t('Brüt ödeme payları · iadeler düşülmedi', 'Gross payment shares · before refunds')}</Typography>
    </>}
    <Box sx={{ overflow: 'auto', '& table': { width: '100%', textAlign: 'left' }, '& td, & th': { p: 1, borderBottom: 1, borderColor: 'divider' } }}>
      {key === 'staff' && data.duplicateStaffNames && <Typography variant="body2" color="text.secondary">
        {t('Aynı isimli çalışanların sıra numaraları bu rapora özeldir.', 'Numbers for staff with identical names apply only to this report.')}
      </Typography>}
      <table aria-label={label(groups[key])}><thead><tr>{key === 'staff' ? <>
          {summary.header(t('Oran', 'Share'),'percent')}{summary.header(t('Personel', 'Staff'),'name')}{summary.header(t('Adet', 'Quantity'),'quantity')}{summary.header(t('Tutar', 'Amount'),'total')}
        </> : <><th>{t('Oran', 'Share')}</th><th>{key === 'covers' ? t('Kişi başı ücret', 'Fee per guest') : label(groups[key])}</th><th>{key === 'covers' ? t('Kişi', 'Guests') : t('Adet', 'Quantity')}</th><th>{t('Tutar', 'Amount')}</th></>}</tr></thead>
        <tbody>{(key === 'staff' ? summary.sorted(data.staff) : data[key]).map(r => <tr key={r.name}>
          <td>{groupUnit === null ? '—' : '%' + r.percent}</td>
          <td>{key === 'covers' ? money(Number(r.name)) : r.name}</td><td>{r.quantity}</td>
          <td>{money(r.total, groupUnit)}</td>
        </tr>)}</tbody>
      </table>
      {key === 'staff' && <table aria-label={t('Personel ayrıntısı', 'Staff details')}>
        <thead><tr>
          {detail.header(t('Personel', 'Staff'),'name')}{detail.header(t('Adisyon', 'Check'),'receipts')}{detail.header(t('Ürün', 'Product'),'items')}
          {detail.header(t('Ciro', 'Revenue'),'total')}{detail.header(t('Ortalama sepet', 'Average order value'),'average')}{detail.header(t('Ürün / fiş', 'Items per receipt'),'perReceipt')}
          {detail.header(t('İkram', 'Complimentary'),'treat')}{detail.header(t('Zayi', 'Waste'),'waste')}{detail.header(t('İndirim', 'Discount'),'discount')}
        </tr></thead>
        <tbody>{detail.sorted(data.staffDetail).map(r => <tr key={r.name}><td>{r.name}</td><td>{r.receipts}</td><td>{r.items}</td><td>{money(r.total)}</td>
          <td>{money(r.average)}</td><td>{r.perReceipt}</td><td>{money(r.treat)}</td><td>{money(r.waste)}</td><td>{money(r.discount)}</td></tr>)}</tbody>
      </table>}
      {key === 'staff' && payment !== null && <CashierPayments currency={payment} payments={data.payments ?? []} t={t}/>}
      {key === 'covers' && data.coverHours.map(h => <Typography key={h.name}>{h.name} · {h.quantity} {t('kişi', 'Guests')} · {t('Kişi başı ciro', 'Revenue per guest')} {money(h.average)}</Typography>)}
      {key === 'tables' && data.seating.map(r => <Typography key={r.name} color={data.tableMinutes && r.minutes >= data.tableMinutes ? 'warning.main' : 'text.primary'}>
        {r.name} · {t('Ortalama oturma', 'Average seating time')} {r.minutes} {t('dk', 'min')} {data.tableMinutes && '· ' + t('İlk renk eşiği', 'First color threshold') + ' ' + data.tableMinutes + ' ' + t('dk', 'min')}
      </Typography>)}
      {!data[key].length && !(key === 'staff' && (data.staffDetail.length || data.payments?.length)) && <Typography sx={{ py: 2 }}>{t('Bu aralıkta kayıt yok.', 'No records in this period.')}</Typography>}
    </Box>
    <TextField select label={t('İşlem raporu', 'Transaction report')} value={op} onChange={e => setOp(e.target.value)}>
      <MenuItem value="">{t('Tüm işlemler', 'All transactions')}</MenuItem>
      {['TREAT','PRICE_OVERRIDE','VOID_LINE','WASTE_LINE','DISCOUNT','APPLY_PROMOTION','CANCEL_TICKET','DRAFT'].map(k => <MenuItem key={k} value={k}>{label(labels[k])}</MenuItem>)}
    </TextField>
    {data.operations.filter(o => !op || o.type === op).map((o,i) => <Box key={i} sx={wrap}>
      <Chip label={label(labels[o.type])}/><b>{o.staff}</b> {o.quantity} × {o.name} · {o.reason} · {money(o.total, o.type === 'VOID_LINE' || o.type === 'CANCEL_TICKET' ? voidUnit : currency)}
      {o.type === 'TREAT' && ' · ' + translate('Maliyet') + ' ' + (o.cost === null ? translate('bilinmiyor') : money(o.cost))}
    </Box>)}
    </>}
  </Stack>;
}
