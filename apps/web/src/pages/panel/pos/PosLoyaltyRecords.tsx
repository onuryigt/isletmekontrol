import DownloadIcon from '@mui/icons-material/Download';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow, TableSortLabel, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
import { fmtDateTime, fmtDay, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { presetRange, RANGE_PRESETS, type RangePreset } from './loyaltyRange';

const labels: Record<string, string> = {
  POINTS: 'Para puan', PRODUCT: 'Ürün puanı', STAMP: 'Damga', DISCOUNT: 'Yüzde indirim',
  EARN: 'Kazanım', REDEEM: 'Harcama', EXPIRE: 'Süre dolumu', ADJUST: 'Düzeltme',
  PENDING: 'Beklemede', SUCCESS: 'Tamamlandı', REJECTED: 'Reddedildi', REVERSED: 'Geri alındı (iade)',
  OPEN: 'Açık', PAID: 'Kapandı', CANCELLED: 'İptal', MERGED: 'Birleştirildi',
};
interface Row {
  id: string;
  name: string;
  number: number;
  createdAt: string;
  status: string;
  total: number;
  amount: number | null;
  refundedTotal: number;
  points?: number;
  mode?: string;
  kind: string;
  balance: number;
  code: string;
  visitCount?: number;
  lastVisitAt?: string | null;
  archivedAt?: string | null;
  posWallet?: { email: string | null; verifiedAt: string | null; consentAt: string | null };
}
interface ProductRow { itemId: string | null; name: string; category: string | null; quantity: number; uses: number; discount: number }
interface ProductReport { items: ProductRow[]; total: number; categories: { id: string; name: string }[] }

type Sort = 'name' | 'balance' | 'visits' | 'lastVisit' | 'createdAt';
/** Kart başlıkları: sıralanabilenler sunucu sıralama anahtarını taşır. */
const cardColumns: { label: string; sort?: Sort }[] = [
  { label: 'Müşteri', sort: 'name' }, { label: 'Kod' }, { label: 'Bakiye', sort: 'balance' }, { label: 'Ziyaret', sort: 'visits' },
  { label: 'Son ziyaret', sort: 'lastVisit' }, { label: 'E-posta' }, { label: 'Kampanya izni' }, { label: 'Kart durumu' },
  { label: 'Kayıt', sort: 'createdAt' }, { label: 'İşlemler' },
];
const headers = {
  history: ['Tarih', 'Müşteri', 'Tür', 'Puan', 'Tutar', 'Durum'],
  tickets: ['Adisyon no', 'Tarih', 'Müşteri', 'Mod', 'İndirim', 'İşlemler'],
};
const searchLabel: Record<string, string> = {
  tickets: 'Adisyon no veya müşteri', cards: 'Ad, telefon, kod veya izinli e-posta', history: 'Müşteri adı veya telefon',
};
const rangeLabel: Record<string, string> = { cards: 'Kayıt tarihi', products: 'Ödeme tarihi' };
const empty: Record<string, string> = {
  products: 'Seçilen aralıkta sadakatle indirim uygulanmış ürün yok.',
  cards: 'Bu süzgeçlere uyan kart yok.',
  history: 'Bu süzgeçlere uyan hareket yok.',
  tickets: 'Bu süzgeçlere uyan sadakat adisyonu yok.',
};

export function PosLoyaltyRecords({ businessId, view }: { businessId: string; view: string }) {
  const { api, accountId } = useSession();
  const [filters, setFilters] = useState({ q: '', cardState: '', consent: '', verified: '', status: '', kind: '', categoryId: '', offset: 0 });
  const [preset, setPreset] = useState<RangePreset>(view === 'products' ? '30d' : '');
  const [order, setOrder] = useState<{ sort: Sort; dir: 'asc' | 'desc' }>({ sort: 'name', dir: 'asc' });
  const [selected, select] = useState<Row | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; row: Row } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const archive = useAccountMutation((api, row: Row) => api.post('/loyalty/members/' + row.id + (row.archivedAt ? '/restore' : '/archive')),
    ['pos-loyalty-records', 'pos-loyalty', 'loyalty-members']);
  const cards = view === 'cards';
  const tickets = view === 'tickets';
  const products = view === 'products';
  // Hazır aralık, seçildiği an sabitlenir; sorgu anahtarı her çizimde değişmesin.
  const range = useMemo(() => presetRange(preset), [preset]);
  const query = { businessId, view, ...filters, ...range, ...(cards ? order : {}) };
  const path = '/pos-admin/loyalty/records' + financeQs(query);
  const records = useQuery({ queryKey: ['pos-loyalty-records', accountId, path], queryFn: () => api.get<{ items: Row[] } & Partial<ProductReport>>(path) });
  const rows = records.data?.items ?? [];
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch, offset: 0 });
  const sortBy = (sort: Sort) => {
    setOrder(order.sort === sort ? { sort, dir: order.dir === 'asc' ? 'desc' : 'asc' } : { sort, dir: sort === 'name' ? 'asc' : 'desc' });
    set({});
  };
  async function download() {
    setExporting(true);
    setExportError(null);
    try {
      const { offset: _offset, ...rest } = query as typeof query & { offset?: number };
      saveBlob((await api.download('/pos-admin/loyalty/records/export' + financeQs(rest), 'sadakat-kartlari.csv')).blob, 'sadakat-kartlari.csv');
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  }
  const cells = (r: Row) => {
    if (cards) return [r.name, r.code, r.balance, r.visitCount ?? 0, r.lastVisitAt ? fmtDay(r.lastVisitAt) : '—',
      r.posWallet?.email ? r.posWallet.email + (r.posWallet.verifiedAt ? ' ✓' : ' · Doğrulanmadı') : '—', r.posWallet?.consentAt ? 'Var' : 'Yok',
      r.archivedAt ? 'Arşivde' : 'Etkin', r.createdAt ? fmtDay(r.createdAt) : '—',
      <Stack direction="row">
        {!r.archivedAt && <Button onClick={() => select(r)}>{r.posWallet ? 'Düzenle' : 'Cüzdana kaydet'}</Button>}
        <Button aria-haspopup="menu" aria-label={r.name + ' kart işlemleri'} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}>⋮</Button>
      </Stack>];
    const amount = r.amount === null ? '—' : fmtMoney(r.amount);
    if (tickets) return ['#' + r.number, fmtDateTime(r.createdAt), r.name, r.mode ? labels[r.mode] : '—', amount, <Button onClick={() => select(r)}>Ayrıntı</Button>];
    return [fmtDateTime(r.createdAt), r.name, labels[r.kind], r.points, amount, labels[r.status]];
  };
  return <SectionCard>
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="Süzgeçler">
        {!products && <TextField sx={{ flex: 1, minWidth: 220 }} size="small" label={searchLabel[view]}
          value={filters.q} onChange={(e) => set({ q: e.target.value })} />}
        <TextField select size="small" sx={{ minWidth: 160 }} label={rangeLabel[view] ?? 'Tarih'} value={preset}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          onChange={(e) => { setPreset(e.target.value as RangePreset); set({}); }}>
          {RANGE_PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
        </TextField>
        {products && <TextField select size="small" sx={{ minWidth: 180 }} label="Kategori" value={filters.categoryId}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ categoryId: e.target.value })}>
          <MenuItem value="">Tüm kategoriler</MenuItem>
          {(records.data?.categories ?? []).map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>}
        {cards && <TextField select size="small" sx={{ minWidth: 145 }} label="Kart durumu" value={filters.cardState} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          onChange={(e) => set({ cardState: e.target.value })}>
          <MenuItem value="">Etkin</MenuItem><MenuItem value="archived">Arşivde</MenuItem><MenuItem value="all">Tümü</MenuItem>
        </TextField>}
        {cards && (['verified', 'consent'] as const).map((key) => (
          <TextField select size="small" sx={{ minWidth: 185 }} key={key} value={filters[key]} label={key === 'verified' ? 'E-posta doğrulaması' : 'Kampanya izni'}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ [key]: e.target.value })}>
            <MenuItem value="">Tümü</MenuItem><MenuItem value="yes">Var</MenuItem><MenuItem value="no">Yok</MenuItem>
          </TextField>
        ))}
        {view === 'history' && <TextField select size="small" sx={{ minWidth: 160 }} label="Tür" value={filters.kind}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ kind: e.target.value })}>
          <MenuItem value="">Tüm türler</MenuItem>
          {['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'].map((k) => <MenuItem key={k} value={k}>{labels[k]}</MenuItem>)}
        </TextField>}
        {view === 'history' && <TextField select size="small" sx={{ minWidth: 220 }} label="Durum" value={filters.status}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ status: e.target.value })}>
          <MenuItem value="">Defter hareketleri</MenuItem>
          {['PENDING', 'SUCCESS', 'REJECTED', 'REVERSED'].map((s) => <MenuItem key={s} value={s}>{labels[s]}</MenuItem>)}
        </TextField>}
        {cards && <Button variant="outlined" startIcon={<DownloadIcon />} disabled={exporting} onClick={download}>Dışa aktar (Excel)</Button>}
      </Stack>
      {cards && <Typography variant="body2" color="text.secondary">Dosyaya e-posta yalnız kampanya izni veren üyeler için yazılır.</Typography>}
      <ErrorAlert error={records.error ?? archive.error ?? exportError} />
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu && !menu.row.archivedAt && <MenuItem onClick={() => { select(menu.row); setMenu(null); }}>Cüzdanı düzenle</MenuItem>}
        {menu && <MenuItem disabled={archive.isPending} onClick={() => { archive.mutate(menu.row); setMenu(null); }}>
          {menu.row.archivedAt ? 'Kartı etkinleştir' : 'Kartı arşivle'}
        </MenuItem>}
      </Menu>
      {records.isPending ? <Loading /> : products ? <Products report={records.data as ProductReport} /> : !rows.length ? <Typography>{empty[view]}</Typography> : (
        <TableContainer>
          <Table size="small" aria-label={cards ? 'Sadakat kartları' : tickets ? 'Sadakat adisyonları' : 'Sadakat hareketleri'}>
            <TableHead><TableRow>{cards
              ? cardColumns.map((c) => <TableCell key={c.label} sortDirection={c.sort && order.sort === c.sort ? order.dir : false}>
                {c.sort ? <TableSortLabel active={order.sort === c.sort} direction={order.sort === c.sort ? order.dir : 'asc'} onClick={() => sortBy(c.sort!)}>{c.label}</TableSortLabel> : c.label}
              </TableCell>)
              : headers[view as keyof typeof headers].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.slice(0, 50).map((r) => <TableRow key={r.id}>{cells(r).map((c, i) => <TableCell key={i}>{c}</TableCell>)}</TableRow>)}</TableBody>
          </Table>
        </TableContainer>
      )}
      {!products && <Box>
        <Button disabled={!filters.offset} onClick={() => setFilters({ ...filters, offset: filters.offset - 50 })}>Önceki</Button>
        <Button disabled={rows.length <= 50} onClick={() => setFilters({ ...filters, offset: filters.offset + 50 })}>Sonraki</Button>
      </Box>}
    </Stack>
    {selected && (cards ? <Wallet row={selected} businessId={businessId} close={() => select(null)} /> : (
      <Dialog open onClose={() => select(null)}>
        <DialogTitle>Adisyon #{selected.number} · {labels[selected.status]}</DialogTitle>
        <DialogContent>
          <Typography>{selected.name} · {fmtDateTime(selected.createdAt)}</Typography>
          <Typography>Adisyon {fmtMoney(selected.total)} · İade {fmtMoney(selected.refundedTotal)}</Typography>
          <Typography>Sadakat indirimi {fmtMoney(selected.amount ?? 0)} · Kapanışta kazanılan {selected.points ?? '—'}</Typography>
        </DialogContent>
        <DialogActions><Button onClick={() => select(null)}>Kapat</Button></DialogActions>
      </Dialog>
    ))}
  </SectionCard>;
}

/** Ürün bazında sadakat indirimi: hangi ürünler ödül ya da indirimle verildi. */
function Products({ report }: { report?: ProductReport }) {
  const items = report?.items ?? [];
  if (!items.length) return <Typography>{empty.products}</Typography>;
  return <TableContainer>
    <Table size="small" aria-label="Ürün bazında sadakat indirimi">
      <TableHead><TableRow>
        <TableCell>Ürün</TableCell><TableCell>Kategori</TableCell><TableCell align="right">Adet</TableCell>
        <TableCell align="right">Kullanım</TableCell><TableCell align="right">Toplam indirim</TableCell>
      </TableRow></TableHead>
      <TableBody>{items.map((r) => <TableRow key={r.itemId ?? 'genel'}>
        <TableCell>{r.name}</TableCell><TableCell>{r.category ?? '—'}</TableCell>
        <TableCell align="right">{r.quantity ? r.quantity.toLocaleString('tr-TR') : '—'}</TableCell>
        <TableCell align="right">{r.uses}</TableCell><TableCell align="right">{fmtMoney(r.discount)}</TableCell>
      </TableRow>)}</TableBody>
      <TableFooter><TableRow>
        <TableCell colSpan={4}>Toplam</TableCell><TableCell align="right">{fmtMoney(report?.total ?? 0)}</TableCell>
      </TableRow></TableFooter>
    </Table>
    {items.some((r) => !r.itemId) && <Alert severity="info" sx={{ mt: 1 }}>"Adisyon geneli" satırı, ürüne dağıtılmadan tüm adisyona uygulanan yüzde indirimleri toplar.</Alert>}
  </TableContainer>;
}

function Wallet({ row, businessId, close }: { row: Row; businessId: string; close(): void }) {
  const [email, setEmail] = useState(row.posWallet?.email ?? '');
  const [consent, allow] = useState(!!row.posWallet?.consentAt);
  const save = useAccountMutation((api) => api.put('/pos-admin/loyalty/wallet', { businessId, memberId: row.id, email: email.trim() || null, consent }), ['pos-loyalty-records']);
  return <Dialog open onClose={close}>
    <DialogTitle>{row.name} · Üye cüzdanı</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <TextField label="E-posta" type="email" value={email} onChange={(e) => { setEmail(e.target.value); allow(false); }} />
        <FormControlLabel label="Üye kampanya iletilerine izin verdi" control={<Checkbox checked={consent} disabled={!email.trim()} onChange={(_, v) => allow(v)} />} />
        <Alert severity="info">Adres değişince önceki izin ve doğrulama kaldırılır.</Alert>
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close}>İptal</Button>
      <Button variant="contained" onClick={() => save.mutate(undefined, { onSuccess: close })} disabled={save.isPending}>Kaydet</Button>
    </DialogActions>
  </Dialog>;
}
