import { Box, Button, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { fmtMoney } from '../src/lib/format';
import { localDay, shiftDay } from '../src/lib/posD1a';

type Line = { name: string; quantity: number; total: number };
type Ticket = {
  status: string; closedAt?: string; closedByName?: string; total: number; remaining: number;
  orderType: string; lines: Line[];
  payments: { name: string; status: string; amount: number; tip?: number }[];
};
type Order = {
  status: string; timeline: { by?: string; at: string }[]; orderType: string;
  total: number; collected: boolean; paymentChannel: string; lines: Line[];
};
type Records = { tickets?: Ticket[]; orders?: Order[] };
type Row = { name: string; count: number; amount: number; tip: number };
const channels: Record<string, string> = { DELIVERY: 'Paket servis', PICKUP: 'Gel al', TAKEAWAY: 'Paket satış', DINE_IN: 'Masa' };
const methods: Record<string, string> = { CASH: 'Nakit', CARD: 'Kart', ONLINE: 'Çevrimiçi' };
const dayOf = (date: Date) => localDay(date, 'Europe/Istanbul');

export function summarizeDay({ tickets = [], orders = [] }: Records, day: string) {
  const groups = { channels: new Map<string, Row>(), products: new Map<string, Row>(),
    methods: new Map<string, Row>(), staff: new Map<string, Row>() };
  const add = (group: Map<string, Row>, name: string, amount: number, count = 1, tip = 0) => {
    const row = group.get(name) ?? { name, count: 0, amount: 0, tip: 0 };
    row.amount += amount;
    row.count += count;
    row.tip += tip;
    group.set(name, row);
  };
  let sales = 0, total = 0, tips = 0, cancelled = 0, open = 0, outstanding = 0;
  const sale = (record: Ticket | Order, staff?: string) => {
    sales++;
    total += record.total;
    const channel = 'timeline' in record && record.orderType === 'TAKEAWAY' ? 'Gel al' : channels[record.orderType];
    add(groups.channels, channel ?? 'Diğer', record.total);
    add(groups.staff, staff || 'Belirtilmedi', record.total);
    for (const line of record.lines) add(groups.products, line.name, line.total, line.quantity);
  };
  // Tüm kırılımlar kapanış gününe ait. Açık hesaplar ayrıca gösterilir.
  for (const t of tickets) {
    if (t.status === 'OPEN') { open++; outstanding += t.remaining; continue; }
    if (!t.closedAt || dayOf(new Date(t.closedAt)) !== day) continue;
    if (t.status === 'CANCELLED') cancelled++;
    if (t.status !== 'PAID') continue;
    sale(t, t.closedByName);
    for (const p of t.payments) {
      if (p.status !== 'SUCCESS') continue;
      add(groups.methods, p.name, p.amount, 1, p.tip);
      tips += p.tip ?? 0;
    }
  }
  for (const o of orders) {
    const last = o.timeline.at(-1);
    if (['CANCELLED', 'FAILED', 'REJECTED'].includes(o.status)) {
      if (last && dayOf(new Date(last.at)) === day) cancelled++;
      continue;
    }
    if (o.status !== 'DELIVERED') { open++; if (!o.collected) outstanding += o.total; continue; }
    if (!last || dayOf(new Date(last.at)) !== day) continue;
    sale(o, last.by);
    if (o.collected) add(groups.methods, methods[o.paymentChannel] ?? 'Diğer', o.total);
  }
  return { groups, sales, total, tips, cancelled, open, outstanding };
}

const views = {
  channels: ['Kanallar', 'satış'], products: ['Ürünler', 'adet'],
  methods: ['Ödemeler', 'ödeme'], staff: ['Personel', 'satış'],
};
type View = keyof typeof views;

export function DemoReports() {
  const today = dayOf(new Date());
  const [day, setDay] = useState(today);
  const [view, setView] = useState<View>('channels');
  const result = summarizeDay(JSON.parse(sessionStorage.getItem('rc6-state') || 'null') ?? {}, day);
  const { total, sales, tips, cancelled, open, outstanding } = result;
  const rows = [...result.groups[view].values()].sort((a,b) => b.amount - a.amount);
  return <Stack spacing={2} sx={{ mx: 'auto', width: '100%', maxWidth: 860, p: { xs: 1.5, sm: 3 }, fontVariantNumeric: 'tabular-nums' }}>
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
      <TextField type="date" size="small" label="Kapanış günü" value={day}
        slotProps={{ htmlInput: { max: today }, inputLabel: { shrink: true } }}
        onChange={e => { if (e.target.value && e.target.value <= today) setDay(e.target.value); }} />
      <Button onClick={() => setDay(today)}>Bugün</Button>
      <Button onClick={() => setDay(shiftDay(today, -1))}>Dün</Button>
    </Stack>
    <Box>
      <Typography color="text.secondary">Tamamlanan satışlar · {sales}</Typography>
      <Typography variant="h4" color="primary.main" fontWeight={700}>{fmtMoney(total)}</Typography>
      <Typography variant="body2">Ortalama sepet {sales ? fmtMoney(Math.round(total / sales)) : '–'} · Bahşiş {fmtMoney(tips)}</Typography>
      {!!cancelled && <Typography variant="body2">{cancelled} iptal, ret veya başarısız teslimat</Typography>}
    </Box>
    {day === today && !!open && <Typography variant="body2" sx={{ borderLeft: 3, borderColor: 'warning.main', pl: 1 }}>
      Şu anda {open} açık sipariş var. Kalan tutar {fmtMoney(outstanding)}.
    </Typography>}
    <Tabs aria-label="Satış ayrıntıları" value={view} onChange={(_, v: View) => setView(v)} variant="fullWidth"
      sx={{ '& .MuiTab-root': { minWidth: 0, mr: 0, px: 0.25, fontSize: { xs: 13, sm: 15 } } }}>
      {(Object.keys(views) as View[]).map(k => <Tab key={k} value={k} label={views[k][0]} />)}
    </Tabs>
    {view === 'staff' && <Typography variant="body2">Satışı kapatan veya teslimatı tamamlayan personele göre</Typography>}
    {!rows.length && <Typography>{sales ? 'Bu bölümde kayıt yok.' : 'Bu gün için tamamlanmış satış yok.'}</Typography>}
    {rows.map(row => <Box key={row.name} sx={{ borderBottom: 1, borderColor: 'divider', pb: 1.5 }}>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Typography sx={{ overflowWrap: 'anywhere' }}>{row.name}</Typography>
        <Typography fontWeight={650}>{fmtMoney(row.amount)}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {row.count.toLocaleString('tr-TR')} {views[view][1]}
        {view === 'staff' && ' · Ortalama sepet ' + fmtMoney(Math.round(row.amount / row.count))}
        {!!row.tip && ' · Bahşiş ' + fmtMoney(row.tip)}
      </Typography>
    </Box>)}
    <Typography variant="caption" color="text.secondary">
      Bu sekmedeki kapanmış adisyonlar ve teslim edilen siparişler İstanbul saatine göre gösterilir.
      Bahşişler satış tutarına dahil edilmez. Örnek kasada maliyet kaydı olmadığı için kâr hesaplanmaz.
    </Typography>
  </Stack>;
}
