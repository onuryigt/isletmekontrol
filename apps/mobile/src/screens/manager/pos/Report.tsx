import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { fmtDuration, fmtMoney as formatMoney } from '../../../lib/format';
import { qs, useMyBranches } from '../../../lib/queries';
import { ApiError } from '../../../api/client';
import { useSession } from '../../../lib/session';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, SectionTitle } from '../../../ui/components';
import { Screen } from '../../../ui/Screen';
import { colors, space } from '../../../ui/theme';
import { branchLabel, ChoiceChips } from '../TeamTasksScreen';
import { paymentLabels } from './Approvals';

/** Sunucu birim vermediyse lira varsayılmaz, yalnız sayı yazılır. */
const fmtMoney = (kurus: number, currency: string | null | undefined) => formatMoney(kurus, currency ?? null);

type Unit = { currency?: string | null };
type Period = { period: string; from?: string; to?: string };
type Dates = { localFrom: string; localTo: string; timezone: string };
type Ref = Unit & { ticketId: string; number: number };
type Group = Unit & { name: string; quantity: number; total: number; percent: number };
type Attendance = Dates & { rows: {
  id: string; name: string; start: string; end?: string; missing: boolean; minutes: number; pause: number; resting: boolean; late?: number; early?: number;
}[] };
type Sales = Dates & Unit & {
  currencyTotals?: CurrencyTotal[]; revenue: number | null; receipts: number; perReceipt: number; cost: { amount: number; missing: number; untracked: number } | null;
  open: (Ref & { name: string; total: number; unpaid: number; at: string; staff: string })[];
  losses: (Ref & { at: string; kind: string; name: string; staff: string; quantity: number; total: number; note: string; reason: string })[];
  payments: (Ref & { name: string; status: string; kind: string; amount: number; card?: string; bankName?: string; staffName?: string;
    createdAt: string; settledAt?: string; refundedAmount: number })[];
  orders: (Ref & { channel: string; total: number; status: string; paymentChannel: string; courier: string; collected: boolean;
    createdAt: string; promisedAt?: string; completedAt?: string; note?: string; reason?: string })[];
  lossTotals: Group[]; breakdowns: Record<string, Group[]>;
};
type CurrencyTotal = { currency: string; revenue: number; receipts: number };
type Ticket = {
  number: number; tableName?: string; openedByName: string; serviceChargeTotal: number; total: number; paidTotal: number; remaining: number;
  pendingTotal: number; discountTotal: number; promoTotal: number; treatTotal: number; ticketNote?: string;
  lines: { id: string; name: string; quantity: number; netTotal: number; note?: string; children: { name: string }[] }[];
  payments: { id: string; name: string; status: string; amount: number; bankName?: string; cardLast4?: string; staffName?: string;
    takenByName: string; createdAt: string; voidReason?: string; refundedAmount: number }[];
  removed: { id: string; name: string; quantity: number; kind: string; byName: string; reason?: string; note?: string }[];
};

function clock(s: string, timeZone: string) {
  return new Date(s).toLocaleString('tr-TR', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function TicketDetail({ id, timezone, back }: { id: string; timezone: string; back(): void }) {
  const { api, accountId, user } = useSession();
  const query = useQuery({ queryKey: ['pos-ticket', accountId, user?.id, id], staleTime: 0,
    queryFn: () => api.get<{ ticket: Ticket } & Unit>('/pos-admin/tickets/' + id) });
  const t = query.data?.ticket;
  const money = (kurus: number) => fmtMoney(kurus, query.data?.currency);
  return <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <Button title="Listeye dön" tone="plain" onPress={back} />
    <ErrorBanner error={query.error} />
    {query.isPending && <Loading />}
    {t && <>
      <Card style={{ gap: 6 }}>
        <Text style={{ fontSize: 19, fontWeight: '700' }}>#{t.number} · {t.tableName ?? 'Masasız'} · {t.openedByName}</Text>
        {t.ticketNote && <Text>{t.ticketNote}</Text>}
        {t.lines.map(l => <Text key={l.id}>{l.quantity} × {l.name} · {money(l.netTotal)} {l.children.map(c => c.name).join(', ')} {l.note}</Text>)}
        {t.removed.map(l => <Text key={l.id}>{l.kind === 'WASTE' ? 'Zayi' : 'İptal'} · {l.quantity} × {l.name} · {l.byName} · {l.reason} {l.note}</Text>)}
        <Text>İndirim {money(t.discountTotal)} · Kampanya {money(t.promoTotal)}</Text>
        <Text>İkram {money(t.treatTotal)} · Servis {money(t.serviceChargeTotal)}</Text>
        <Text>Toplam {money(t.total)} · Ödenen {money(t.paidTotal)}</Text>
        <Text style={{ fontWeight: '700' }}>Kalan {money(t.remaining)} · Bekleyen {money(t.pendingTotal)}</Text>
      </Card>
      <SectionTitle>Ödeme geçmişi</SectionTitle>
      {!t.payments.length && <Empty title="Ödeme yok" />}
      {t.payments.map(p => <Card key={p.id} style={{ marginBottom: 8 }}>
        <Text>{p.name} · {money(p.amount)} · {paymentLabels[p.status] ?? p.status}</Text>
        <Text>{clock(p.createdAt, timezone)} · {p.takenByName} {p.voidReason}</Text>
        {!!p.staffName && <Text>Personel alımı · {p.staffName}</Text>}
        {!!p.refundedAmount && <Text>İade {money(p.refundedAmount)}</Text>}
        {(p.bankName || p.cardLast4) && <Text>{p.bankName} {p.cardLast4 && /^\d{4}$/.test(p.cardLast4) && '•••• ' + p.cardLast4}</Text>}
      </Card>)}
    </>}
  </Screen>;
}

const orderStates: Record<string, string> = {
  PENDING: 'Bekliyor', ACCEPTED: 'Hazırlanıyor', READY: 'Hazır', CALLED: 'Kurye çağrıldı', HANDOVER: 'Yolda',
  ARRIVED: 'Adreste', DELIVERED: 'Teslim edildi', REJECTED: 'Reddedildi', CANCELLED: 'İptal', FAILED: 'Teslim edilemedi',
  OWN: 'Kendi kuryemiz', PLATFORM: 'Platform', PICKUP: 'Gel-al', ONLINE: 'Çevrimiçi', CASH: 'Nakit', CARD: 'Kart',
};
const periods = [
  { key: 'today', label: 'Bugün' }, { key: 'yesterday', label: 'Dün' }, { key: 'week', label: 'Bu hafta' },
  { key: 'month', label: 'Bu ay' }, { key: 'custom', label: 'Özel tarih' },
];

function SalesList({ data, show }: { data: Sales; show(id: string): void }) {
  const [tab, setTab] = useState('Açık adisyonlar');
  const [person, setPerson] = useState('');
  const [limit, setLimit] = useState(30);
  const loss = ['İptal', 'Zayi', 'İndirim', 'İkram'];
  const entries = data.losses.filter(l => l.kind === tab);
  const when = (s: string) => clock(s, data.timezone);
  const rows: { key: string; title: string; detail: string; id?: string }[] = [];
  function add(r: Ref, label: string, amount: number, detail: string) {
    rows.push({ id: r.ticketId, key: r.ticketId + '-' + rows.length, title: '#' + r.number + ' · ' + label + ' · ' + fmtMoney(amount, r.currency), detail });
  }
  if (tab === 'Açık adisyonlar') {
    for (const r of data.open) add(r, r.name, r.total, when(r.at) + ' · ' + r.staff + ' · Kalan ' + fmtMoney(r.unpaid, r.currency));
  } else if (tab === 'Paketler') {
    for (const r of data.orders) add(r, r.channel, r.total, [when(r.createdAt), orderStates[r.status] ?? r.status, orderStates[r.courier] ?? r.courier,
      orderStates[r.paymentChannel] ?? r.paymentChannel, r.collected ? 'Tahsil edildi' : 'Tahsil edilmedi', r.promisedAt && 'Söz verilen ' + when(r.promisedAt),
      r.completedAt && 'Bitiş ' + when(r.completedAt), r.note, r.reason].filter(Boolean).join(' · '));
  } else if (loss.includes(tab)) {
    for (const r of entries.filter(r => !person || r.staff === person)) add(r, r.quantity + ' × ' + r.name, r.total,
      [when(r.at), r.staff, r.reason, r.note].filter(Boolean).join(' · '));
  } else if (tab === 'Kartlar' || tab === 'Personel alımı' || tab === 'Ödemeler') {
    for (const p of data.payments) {
      if (tab === 'Kartlar' && !p.card && !['CARD', 'MEAL_CARD'].includes(p.kind)) continue;
      if (tab === 'Personel alımı' && p.kind !== 'STAFF_POINTS') continue;
      add(p, p.name, p.amount, [when(p.settledAt ?? p.createdAt), paymentLabels[p.status] ?? p.status, p.staffName, p.bankName, p.card,
        p.refundedAmount ? 'İade ' + fmtMoney(p.refundedAmount, p.currency) : ''].filter(Boolean).join(' · '));
    }
  } else {
    for (const g of data.breakdowns[tab] ?? []) rows.push({ key: g.name + '-' + g.currency, title: g.name + ' · ' + fmtMoney(g.total, g.currency),
      detail: 'Miktar ' + g.quantity.toLocaleString('tr-TR') + ' · Pay %' + g.percent.toLocaleString('tr-TR') });
  }
  const tabs = ['Açık adisyonlar', ...loss, 'Paketler', 'Ödemeler', 'Kartlar', 'Personel alımı', ...Object.keys(data.breakdowns)];
  return <>
    <Card style={{ gap: 6 }}>
      <Text style={{ fontWeight: '800', fontSize: 24 }}>Net ciro {totalText(data)}</Text>
      <Text>{data.receipts} fiş · Hesap başına {data.perReceipt.toLocaleString('tr-TR')} ürün</Text>
      {data.cost && <Text>Stok hareketi maliyeti {fmtMoney(data.cost.amount, data.currency)} · {data.cost.missing} eksik fiyat · {data.cost.untracked} takipsiz fiş</Text>}
    </Card>
    {data.currency === undefined && <Banner tone="warning">Para birimi bu sunucudan gelmiyor. Tutarlar birimsiz yazıldı.</Banner>}
    <SectionTitle>Satış ayrıntıları</SectionTitle>
    <ScrollView horizontal showsHorizontalScrollIndicator>
      <ChoiceChips label="Görünüm" value={tab} onChange={v => { setTab(v); setLimit(30); setPerson(''); }}
        items={tabs.map(key => {
          const totals = data.lossTotals.filter(l => l.name === key).map(l => fmtMoney(l.total, l.currency));
          return { key, label: [key, totals.join(' + ')].filter(Boolean).join(' ') };
        })} />
    </ScrollView>
    {loss.includes(tab) && entries.length > 0 && <ChoiceChips label="İşlemi yapan" value={person} onChange={setPerson}
      items={[{ key: '', label: 'Tüm ekip' }, ...Array.from(new Set(entries.map(l => l.staff)), key => ({ key, label: key }))]} />}
    <Text style={{ color: colors.muted }}>{tab === 'Açık adisyonlar' ? 'Şu an açık' : tab} · {rows.length} kayıt</Text>
    {!rows.length && <Empty title="Kayıt yok" />}
    {rows.slice(0, limit).map(r => <Pressable key={r.key} accessibilityRole={r.id ? 'button' : undefined} disabled={!r.id} onPress={() => r.id && show(r.id)}>
      <Card style={{ marginTop: 8 }}>
        <Text style={{ fontWeight: '700', color: r.id ? colors.primary : colors.text }}>{r.title}</Text>
        <Text>{r.detail}</Text>
      </Card>
    </Pressable>)}
    {rows.length > limit && <Button title="Daha fazla göster" onPress={() => setLimit(limit + 30)} />}
  </>;
}

type Totals = { currency: string | null; revenue: number | null; receipts: number; currencyTotals: CurrencyTotal[] };
type AllSales = Totals & { branches: (Totals & { branchId: string; branch: string; business: string; localFrom: string; localTo: string })[] };

/** Tutar; birden çok para birimi varsa toplanmaz, her birim ayrı yazılır. */
const totalText = (x: Unit & { revenue: number | null; currencyTotals?: CurrencyTotal[] }) => x.revenue !== null ? fmtMoney(x.revenue, x.currency)
  : (x.currencyTotals ?? []).map(c => fmtMoney(c.revenue, c.currency)).join(' + ');
const span = (b: { localFrom: string; localTo: string }) => b.localFrom.replace('T', ' ') + ' – ' + b.localTo.replace('T', ' ');

/** Kapsamdaki bütün şubelerin toplamı ve şube satırları; satıra dokununca o şubenin ayrıntısı açılır. */
function AllBranches({ data, open }: { data: AllSales; open(id: string): void }) {
  if (!data.branches.length) return <Empty title="Satış ekranı açık şube yok" />;
  const same = data.branches.every(b => span(b) === span(data.branches[0]));
  const mixed = new Set(data.branches.map(b => b.business)).size > 1;
  return <>
    {same && <Text style={{ color: colors.muted, marginBottom: 8 }}>{span(data.branches[0])}</Text>}
    <Card style={{ gap: 6 }}>
      <Text style={{ fontWeight: '800', fontSize: 24 }}>Net ciro {totalText(data)}</Text>
      <Text>{data.receipts} fiş · {data.branches.length} şube</Text>
    </Card>
    <SectionTitle>Şubeler</SectionTitle>
    {data.branches.map(b => <Pressable key={b.branchId} accessibilityRole="button" accessibilityLabel={b.branch + ', ' + totalText(b)} onPress={() => open(b.branchId)}>
      <Card style={{ marginBottom: 8, gap: 4 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ flex: 1, fontWeight: '700', color: colors.primary }}>{mixed ? b.business + ' · ' + b.branch : b.branch}</Text>
          <Text style={{ fontWeight: '700' }}>{totalText(b)}</Text>
        </View>
        <Text style={{ color: colors.muted }}>{b.receipts} fiş{same ? '' : ' · ' + span(b)}</Text>
      </Card>
    </Pressable>)}
  </>;
}

/** Şube seçimindeki "Bütün şubeler" anahtarı. */
const ALL = 'all';

export function PosReport({ attendance, initialBranch, ticketId }: { attendance: boolean; initialBranch?: string; ticketId?: string }) {
  const { api, accountId, user } = useSession();
  const branches = useMyBranches(attendance ? 'ATTENDANCE_VIEW' : 'SALES_VIEW');
  const [selected, setSelected] = useState(initialBranch);
  const branch = selected ?? branches.data?.[0]?.id;
  const all = branch === ALL && !attendance && (branches.data?.length ?? 0) > 1;
  const valid = all || (!!branch && branches.data?.some(b => b.id === branch));
  const [period, setPeriod] = useState<Period>({ period: 'today' });
  const [custom, setCustom] = useState<Period>();
  const [id, show] = useState(ticketId);
  const path = '/pos-admin/mobile/' + (all ? 'total' : branch + (attendance ? '/attendance' : '/sales')) + qs(period);
  const query = useQuery({ queryKey: ['pos-mobile', accountId, user?.id, path], enabled: !!accountId && !!valid,
    queryFn: () => api.get<Attendance | Sales | AllSales>(path) });
  const total = query.data && 'branches' in query.data ? query.data : undefined;
  const data = query.data && !('branches' in query.data) ? query.data : undefined;
  const range = data ?? total?.branches[0];
  const oldServer = all && query.error instanceof ApiError && query.error.status === 404;
  const detail = id && data && valid && !attendance ? { id, timezone: data.timezone } : null;
  return <>
    {detail && <TicketDetail {...detail} back={() => show(undefined)} />}
    <View style={{ flex: 1, display: detail ? 'none' : 'flex' }}>
      <Screen refreshing={query.isRefetching} onRefresh={() => { void branches.refetch(); if (valid) void query.refetch(); }}>
        <ErrorBanner error={branches.error} />
        {branches.isPending && <Loading />}
        {branches.data && !valid && <Empty title="Şubeye erişilemiyor" />}
        {branches.data && <ChoiceChips label="Şube" items={[
          ...(!attendance && branches.data.length > 1 ? [{ key: ALL, label: 'Bütün şubeler' }] : []),
          ...branches.data.map(b => ({ key: b.id, label: branchLabel(b, branches.data) }))]}
          value={branch ?? ''} onChange={v => { setSelected(v); show(undefined); setCustom(undefined); }} />}
        <ChoiceChips label="Dönem" items={periods} value={custom?.period ?? period.period} onChange={v => {
          if (v === 'custom') setCustom({ period: v, from: range?.localFrom, to: range?.localTo });
          else { setCustom(undefined); setPeriod({ period: v }); }
        }} />
        {custom && <Card>
          <Text>{all ? 'Her şubenin kendi saati' : 'Şube saati'} · YYYY-AA-GG SS:DD · En fazla 45 gün</Text>
          <Field label="Başlangıç" value={custom.from?.replace('T', ' ')} onChangeText={v => setCustom({ ...custom, from: v.trimStart().replace(' ', 'T') })} />
          <Field label="Bitiş (hariç)" value={custom.to?.replace('T', ' ')} onChangeText={v => setCustom({ ...custom, to: v.trimStart().replace(' ', 'T') })} />
          <Button title="Dönemi uygula" disabled={!custom.from || !custom.to} onPress={() => { setPeriod(custom); setCustom(undefined); }} />
        </Card>}
        {oldServer ? <Empty title="Bütün şubelerin toplamı bu sunucuda henüz yok. Bir şube seçin." /> : <ErrorBanner error={query.error} />}
        {total && all && !custom && <AllBranches data={total} open={v => { setSelected(v); show(undefined); }} />}
        {valid && query.isPending && <Loading />}
        {data && valid && !custom && <>
          <Text style={{ color: colors.muted, marginBottom: 8 }}>{data.localFrom.replace('T', ' ')} – {data.localTo.replace('T', ' ')} · {data.timezone}</Text>
          {'rows' in data ? <>
            {data.rows.length === 2000 && <Banner tone="warning">Son 2000 kayıt gösteriliyor. Daha kısa dönem seçin.</Banner>}
            {data.rows.length === 0 && <Empty title="Mesai kaydı yok" />}
            {data.rows.map(r => <Card key={r.id} style={{ marginBottom: space(1), gap: 4 }}>
              <Text style={{ fontWeight: '700' }}>{r.name} · Net {fmtDuration(r.minutes)}</Text>
              <Text>Giriş {clock(r.start, data.timezone)} · Çıkış {r.end ? clock(r.end, data.timezone) : '—'}</Text>
              <Text>☕ {r.resting ? 'Molada' : 'Mola'} · {fmtDuration(r.pause)}</Text>
              {r.missing && <Banner tone="warning">Çıkış eksik</Banner>}
              {!!r.late && <Text>Geç giriş {fmtDuration(r.late)}</Text>}
              {!!r.early && <Text>Erken çıkış {fmtDuration(r.early)}</Text>}
            </Card>)}
          </> : <SalesList key={path} data={data} show={show} />}
        </>}
      </Screen>
    </View>
  </>;
}
