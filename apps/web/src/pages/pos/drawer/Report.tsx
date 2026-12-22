import { t as panelText } from '../../../i18n';
import { CountSummary } from './DayClosing';
import { countMoney } from './countMoney';
import { Alert, Box, Button, Card, Chip, MenuItem, Stack, TableSortLabel, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { fmtMoney } from '../../../lib/format';
import { useLanguage } from '../terminalLanguage';
import { Count, Entry, FiscalZ, localInput, OpenTicket, Stats } from './types';

export const wrap = { display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' } as const;
const labels: Record<string, string> = {
  TILL_CLOSE: 'Kasa sayıldı', OPEN: 'Kasa açılışı', HANDOVER: 'Vardiya devri', IN: 'Giriş', OUT: 'Çıkış', DROP: 'Ara çekim', NO_SALE: 'Satışsız açılış',
  X: 'X raporu', Z: 'Z raporu', EXPENSE: 'Gider', EXPENSE_DELETE: 'Gider silindi', EXPENSE_EDIT: 'Gider düzeltildi', RESOLVE: 'Uzlaştırma',
  TREAT: 'İkram', VOID_LINE: 'Ürün iptali', WASTE_LINE: 'Zayi', DISCOUNT: 'İndirim', PRICE_OVERRIDE: 'Fiyat değişikliği',
  APPLY_PROMOTION: 'Kampanya / kupon', CANCEL_TICKET: 'Adisyon iptali',
};

export function Timeline({ rows, tz, currency, terminal }: { rows: Entry[]; tz: string; currency?: string | null; terminal?: boolean }) {
  const { t } = useLanguage();
  const [person, setPerson] = useState('');
  return <Stack spacing={1}>
    <TextField select label="Kasiyer" value={person} onChange={e => setPerson(e.target.value)}>
      <MenuItem value="">Tüm kasiyerler</MenuItem>
      {[...new Set(rows.map(r => r.actor).filter(Boolean))].map(n => <MenuItem key={n} value={n}>{n}</MenuItem>)}
    </TextField>
    {!rows.length && <Alert severity="info">Bu aralıkta kasa hareketi yok.</Alert>}
    {rows.filter(r => !person || r.actor === person).map(r => <Box key={r.id} sx={{ ...wrap, py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">{localInput(r.createdAt, tz).replace('T', ' ')}</Typography>
      <Chip label={r.kind === 'COUNT' ? (terminal ? t('Ara sayım', 'Spot count') : panelText('Ara sayım')) : labels[r.kind] ?? r.kind}/><b>{r.actor}</b><span>{r.reason}</span>
      {r.kind === 'COUNT' ? <Box sx={{ marginInlineStart: 'auto' }}>
        {countMoney(r.amount, currency)}
        {r.diff != null && <> · {terminal ? t('Fark', 'Difference') : panelText('Fark')} {countMoney(r.diff, currency)}</>}
      </Box> : !!r.amount && <Box sx={{ ml: 'auto' }}>{fmtMoney(r.amount)}</Box>}
    </Box>)}
  </Stack>;
}

export function OpenList({ rows }: { rows: OpenTicket[] }) {
  return <Stack spacing={1}>
    {!rows.length && <Typography>Açık adisyon yok.</Typography>}
    {rows.map(r => <Alert key={r.id} severity={r.stale ? 'warning' : 'info'}>
      {r.name} · {fmtMoney(r.total)} · Kalan {fmtMoney(r.unpaid)} {r.stale && '· Uzun süredir açık'}
    </Alert>)}
  </Stack>;
}

export function ZReport({ z, retry }: { z: FiscalZ; retry?: () => void }) {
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
      {d.amount != null && ' · ' + fmtMoney(d.amount)}
      {!!d.difference && ' · Fark ' + fmtMoney(d.difference)}
    </Typography>)}
    <Typography variant="body2">Net fiş toplamı {fmtMoney(z.expected)}
      {z.amount != null && ' · ÖKC ' + fmtMoney(z.amount)}
      {z.difference != null && ' · ÖKC farkı ' + fmtMoney(z.difference)}
    </Typography>
    {pending && retry && <Button onClick={retry}>Z raporunu yeniden dene</Button>}
  </Alert>;
}

export function Result({ data, retry }: { data: Count; retry?: () => void }) {
  const money = (value: number) => value == null ? '–' : countMoney(value, data.currency);
  return <Stack spacing={1}>
    <CountSummary data={data}/>
    {data.fiscalZ ? <ZReport z={data.fiscalZ} retry={retry}/> : data.zNo && <Typography variant="subtitle1">Z · {data.zNo}</Typography>}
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

function CashierPayments({ payments }: { payments: Stats['payments'] }) {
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
        <tr key={key}><td>{r.name}</td><td>{r.count}</td><td>{fmtMoney(r.amount)}</td><td>{fmtMoney(r.tip)}</td></tr>)}</tbody>
    </table>
  </Box>;
}

export function Report({ data }: { data: Stats }) {
  const { t } = useLanguage();
  const [key, setKey] = useState<keyof typeof groups>('categories');
  const [open, setOpen] = useState(false);
  const [op, setOp] = useState('');
  const summary = useStaffSort<Stats['staff'][number]>();
  const detail = useStaffSort<Stats['staffDetail'][number]>();
  return <Stack spacing={2}>
    <Typography variant="subtitle1">{t('İş günü','Business day')} · {localInput(data.from, data.timezone).replace('T',' ')} – {localInput(new Date(+new Date(data.to) - 60000).toISOString(), data.timezone).replace('T',' ')} · {data.timezone}</Typography>
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(5,1fr)' } }}>
      {data.cards.map((c,i) => <Card variant="outlined" key={c.label} sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
        <Typography color="text.secondary" variant="body2">{c.label}</Typography>
        {i === 1 ? <Button aria-expanded={open} onClick={() => setOpen(!open)}>{fmtMoney(c.value)} ›</Button> :
          <Typography variant="h6">{c.count ? c.value : fmtMoney(c.value)}</Typography>}
      </Card>)}
    </Box>
    {!!data.open?.length && <Alert severity={data.open.some(o => o.stale) ? 'warning' : 'info'}
      action={<Button color="inherit" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Gizle' : 'Göster'}</Button>}>
      {data.open.length} açık adisyon · Kalan {fmtMoney(data.open.reduce((sum,o) => sum + o.unpaid, 0))}
    </Alert>}
    {open && <OpenList rows={data.open}/>}
    <Typography>Ortalama adisyon · {fmtMoney(data.average)} · Tartılı ürün {data.kg ?? 0} kg</Typography>
    <Box sx={wrap}>{(Object.keys(groups) as (keyof typeof groups)[]).map(k =>
      <Button key={k} variant={key === k ? 'contained' : 'outlined'} onClick={() => setKey(k)}>{groups[k]}</Button>)}</Box>
    <Box sx={{ overflow: 'auto', '& table': { width: '100%', textAlign: 'left' }, '& td, & th': { p: 1, borderBottom: 1, borderColor: 'divider' } }}>
      {key === 'staff' && data.duplicateStaffNames && <Typography variant="body2" color="text.secondary">
        Aynı isimli çalışanların sıra numaraları bu rapora özeldir.
      </Typography>}
      <table aria-label={groups[key]}><thead><tr>{key === 'staff' ? <>
          {summary.header('Oran','percent')}{summary.header('Personel','name')}{summary.header('Adet','quantity')}{summary.header('Tutar','total')}
        </> : <><th>Oran</th><th>{key === 'covers' ? 'Kişi başı ücret' : groups[key]}</th><th>{key === 'covers' ? 'Kişi' : 'Adet'}</th><th>Tutar</th></>}</tr></thead>
        <tbody>{(key === 'staff' ? summary.sorted(data.staff) : data[key]).map(r => <tr key={r.name}><td>%{r.percent}</td><td>{key === 'covers' ? fmtMoney(Number(r.name)) : r.name}</td><td>{r.quantity}</td><td>{fmtMoney(r.total)}</td></tr>)}</tbody>
      </table>
      {key === 'staff' && <table aria-label="Personel ayrıntısı">
        <thead><tr>
          {detail.header('Personel','name')}{detail.header('Adisyon','receipts')}{detail.header('Ürün','items')}
          {detail.header('Ciro','total')}{detail.header('Ortalama sepet','average')}{detail.header('Ürün / fiş','perReceipt')}
          {detail.header('İkram','treat')}{detail.header('Zayi','waste')}{detail.header('İndirim','discount')}
        </tr></thead>
        <tbody>{detail.sorted(data.staffDetail).map(r => <tr key={r.name}><td>{r.name}</td><td>{r.receipts}</td><td>{r.items}</td><td>{fmtMoney(r.total)}</td>
          <td>{fmtMoney(r.average)}</td><td>{r.perReceipt}</td><td>{fmtMoney(r.treat)}</td><td>{fmtMoney(r.waste)}</td><td>{fmtMoney(r.discount)}</td></tr>)}</tbody>
      </table>}
      {key === 'staff' && <CashierPayments payments={data.payments ?? []}/>}
      {key === 'covers' && data.coverHours.map(h => <Typography key={h.name}>{h.name} · {h.quantity} kişi · Kişi başı ciro {fmtMoney(h.average)}</Typography>)}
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
      <Chip label={labels[o.type]}/><b>{o.staff}</b> {o.quantity} × {o.name} · {o.reason} · {fmtMoney(o.total)}
      {o.type === 'TREAT' && ' · Maliyet ' + (o.cost === null ? 'bilinmiyor' : fmtMoney(o.cost))}
    </Box>)}
  </Stack>;
}
