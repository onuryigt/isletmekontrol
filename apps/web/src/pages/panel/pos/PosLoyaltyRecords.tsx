import DownloadIcon from '@mui/icons-material/Download';
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow, TableSortLabel, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { FilterRow, SectionCard } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
import { fmtDateTime, fmtDay, fmtMoney, fmtNumber } from '../../../lib/format';
import { useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { pointsLabel, type ProgramType, SOURCE_LABEL, type TxSource } from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { LoyaltyTicketDialog } from './LoyaltyTicketDialog';
import { presetRange, RANGE_PRESETS, type RangePreset } from './loyaltyRange';
import { currentLocale, t, tx } from '../../../i18n';

const labels: Record<string, string> = {
  POINTS: tx('Para puan|sadakat'), PRODUCT: tx('Ürün puanı'), STAMP: tx('Damga'), DISCOUNT: tx('Yüzde indirim'),
  EARN: tx('Kazanım|sadakat'), REDEEM: tx('Harcama'), EXPIRE: tx('Süre dolumu'), ADJUST: tx('Düzeltme'),
  PENDING: tx('Beklemede'), SUCCESS: tx('Tamamlandı'), REJECTED: tx('Reddedildi'), REVERSED: tx('Geri alındı (iade)'),
  OPEN: tx('Açık|durum'), PAID: tx('Kapandı'), CANCELLED: tx('İptal|durum'), MERGED: tx('Birleştirildi'),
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
  frozenAt?: string | null;
  frozenReason?: string | null;
  campaignReady?: boolean;
  /** docs/sozlesme/uye-raporlari.md, 4. bölüm; eski sunucuda yok. */
  source?: TxSource;
  branchName?: string | null;
  ticketId?: string | null;
  ticketNumber?: number | null;
  items?: { name: string; quantity: number; total: number }[];
  /** u-sadakat-qr 17-18 */
  memberId?: string;
  missingPoints?: boolean;
  correction?: 'PENDING' | 'APPROVED' | null;
  posWallet?: { email: string | null; verifiedAt: string | null; consentAt: string | null };
}
interface ProductRow { itemId: string | null; name: string; category: string | null; quantity: number; uses: number; discount: number }
interface ProductReport { items: ProductRow[]; total: number; categories: { id: string; name: string }[] }

type Sort = 'name' | 'balance' | 'visits' | 'lastVisit' | 'createdAt';
/** Kart başlıkları: sıralanabilenler sunucu sıralama anahtarını taşır. */
const cardColumns: { label: string; sort?: Sort }[] = [
  { label: tx('Müşteri'), sort: 'name' }, { label: tx('Kod') }, { label: tx('Bakiye'), sort: 'balance' }, { label: tx('Ziyaret'), sort: 'visits' },
  { label: tx('Son ziyaret'), sort: 'lastVisit' }, { label: tx('E-posta') }, { label: tx('Kampanya izni') }, { label: tx('Kart durumu') },
  { label: tx('Kayıt'), sort: 'createdAt' }, { label: tx('İşlemler|eylem') },
];
const headers = {
  ticketsFull: [tx('Adisyon no'), tx('Tarih'), tx('Müşteri'), tx('Şube'), tx('Mod'), tx('İndirim'), tx('İşlemler|eylem')],
  history: [tx('Tarih'), tx('Müşteri'), tx('Tür'), tx('Puan'), tx('Tutar'), tx('Durum'), tx('İşlemler|eylem')],
  tickets: [tx('Adisyon no'), tx('Tarih'), tx('Müşteri'), tx('Mod'), tx('İndirim'), tx('İşlemler|eylem')],
};
const searchLabel: Record<string, string> = {
  tickets: tx('Adisyon no veya müşteri'), cards: tx('Ad, telefon, kod veya izinli e-posta'), history: tx('Müşteri adı veya telefon'),
};
const EXPORT_NAME: Record<string, string> = { cards: 'sadakat-kartlari', tickets: 'sadakat-adisyonlari', history: 'sadakat-hareketleri', products: 'sadakat-urunleri' };
const rangeLabel: Record<string, string> = { cards: tx('Kayıt tarihi'), products: tx('Ödeme tarihi') };
const empty: Record<string, string> = {
  products: tx('Seçilen aralıkta sadakatle indirim uygulanmış ürün yok.'),
  cards: tx('Bu süzgeçlere uyan kart yok.'),
  history: tx('Bu süzgeçlere uyan hareket yok.'),
  tickets: tx('Bu süzgeçlere uyan sadakat adisyonu yok.'),
};

export function PosLoyaltyRecords({ businessId, view, member, openMember, clearMember, filterable = [], branches = [], programType }: {
  businessId: string; view: string;
  /** Sunucunun tanıdığı yeni süzgeçler; boşsa eski sunucudur, yeni alan gönderilmez. */
  filterable?: string[]; branches?: { id: string; name: string }[]; programType?: ProgramType | null;
  /** u-sadakat-qr 17: tek üyeye süzülmüş adisyon ve hareketler. */
  member?: { id: string; name: string } | null;
  openMember?(m: { id: string; name: string }): void;
  clearMember?(): void;
}) {
  const currency = useLoyaltyCurrency();
  const { api, accountId } = useSession();
  const [filters, setFilters] = useState({ q: '', cardState: '', consent: '', verified: '', status: '', kind: '', categoryId: '', missing: '', offset: 0, branchId: '', source: '' });
  const full = filterable.includes('branchId');
  const [ticket, openTicket] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<Row | null>(null);
  const [preset, setPreset] = useState<RangePreset>(view === 'products' ? '30d' : '');
  const [order, setOrder] = useState<{ sort: Sort; dir: 'asc' | 'desc' }>({ sort: 'name', dir: 'asc' });
  const [selected, select] = useState<Row | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; row: Row } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMenu, setExportMenu] = useState<HTMLElement | null>(null);
  const [freezing, setFreezing] = useState<Row | null>(null);
  const [notice, setNotice] = useState('');
  const verify = useAccountMutation((api, row: Row) => api.post<{ sent: boolean; status: string; retryAfterSec?: number }>('/pos-admin/loyalty/control/verify-email', { businessId, memberId: row.id }),
    ['pos-loyalty-records']);
  const unfreeze = useAccountMutation((api, row: Row) => api.post('/pos-admin/loyalty/control/members/' + row.id + '/unfreeze', { businessId }),
    ['pos-loyalty-records', 'pos-loyalty-control', 'loyalty-members']);
  const [exportError, setExportError] = useState<unknown>(null);
  const archive = useAccountMutation((api, row: Row) => api.post('/loyalty/members/' + row.id + (row.archivedAt ? '/restore' : '/archive')),
    ['pos-loyalty-records', 'pos-loyalty', 'loyalty-members']);
  const cards = view === 'cards';
  const tickets = view === 'tickets';
  const products = view === 'products';
  // Hazır aralık, seçildiği an sabitlenir; sorgu anahtarı her çizimde değişmesin.
  const range = useMemo(() => presetRange(preset), [preset]);
  const query = { businessId, view, ...filters, branchId: full ? filters.branchId : '', source: view === 'history' && filterable.includes('source') ? filters.source : '', ...range, ...(cards ? order : {}), ...(member && !cards && !products ? { memberId: member.id } : {}) };
  const path = '/pos-admin/loyalty/records' + financeQs(query);
  const records = useQuery({ queryKey: ['pos-loyalty-records', accountId, path], queryFn: () => api.get<{ items: Row[]; verifyEmail?: boolean } & Partial<ProductReport>>(path) });
  const rows = records.data?.items ?? [];
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch, offset: 0 });
  const sortBy = (sort: Sort) => {
    setOrder(order.sort === sort ? { sort, dir: order.dir === 'asc' ? 'desc' : 'asc' } : { sort, dir: sort === 'name' ? 'asc' : 'desc' });
    set({});
  };
  async function download(format: 'xlsx' | 'csv') {
    setExportMenu(null);
    setExporting(true);
    setExportError(null);
    try {
      const { offset: _offset, ...rest } = query as typeof query & { offset?: number };
      const name = EXPORT_NAME[view] + '.' + format;
      saveBlob((await api.download('/pos-admin/loyalty/records/export' + financeQs({ ...rest, format }), name)).blob, name);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  }
  const cells = (r: Row) => {
    if (cards) return [r.name, r.code, r.balance, r.visitCount ?? 0, r.lastVisitAt ? fmtDay(r.lastVisitAt) : '—',
      r.posWallet?.email ? r.posWallet.email + (r.posWallet.verifiedAt ? t(' · Doğrulandı') : t(' · Doğrulanmadı')) : '—',
      r.posWallet?.consentAt ? (r.campaignReady === false ? t('Var · doğrulama bekliyor') : t('Var')) : t('Yok'),
      r.archivedAt ? t('Arşivde') : r.frozenAt ? <Box component="span" title={r.frozenReason ?? undefined}>{t('Dondurulmuş')}</Box> : t('Etkin'), r.createdAt ? fmtDay(r.createdAt) : '—',
      <Stack direction="row">
        {!r.archivedAt && <Button onClick={() => select(r)}>{r.posWallet ? t('Düzenle') : t('Cüzdana kaydet')}</Button>}
        <Button aria-haspopup="menu" aria-label={t('{uye} kart işlemleri', { uye: r.name })} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}>⋮</Button>
      </Stack>];
    const amount = r.amount === null ? '—' : fmtMoney(r.amount, currency);
    if (tickets) return ['#' + r.number, fmtDateTime(r.createdAt),
      <Stack spacing={0.5} alignItems="flex-start">{r.name}{r.missingPoints && <Chip size="small" color="warning" label={t('Puan yazılmadı')} title={t('Adisyonun müşterisi üye ama kapanışta kazanım yazılmadı')} />}</Stack>,
      ...(full ? [r.branchName ?? '—'] : []), r.mode ? t(labels[r.mode]) : '—', amount,
      <Stack direction="row" flexWrap="wrap">
        <Button onClick={() => (full ? openTicket(r.id) : select(r))}>{t('Ayrıntı')}</Button>
        {r.memberId && openMember && <Button onClick={() => openMember({ id: r.memberId!, name: r.name })} aria-label={t('{ad} hareketleri', { ad: r.name })}>{t('Hareketleri')}</Button>}
      </Stack>];
    return [fmtDateTime(r.createdAt), r.name, full ? <Source row={r} open={openTicket} /> : t(labels[r.kind]), full ? pointsLabel(programType, r.points ?? 0, currency) : r.points, amount, t(labels[r.status]),
      r.correction === 'PENDING' ? t('Düzeltme onay bekliyor') : r.correction === 'APPROVED' ? t('Düzeltildi')
        : r.status === 'SUCCESS' && r.points ? <Button onClick={() => setCorrecting(r)} aria-label={t('{uye} hareketi için düzeltme talebi', { uye: r.name })}>{t('Düzeltme talebi')}</Button> : '—'];
  };
  return <SectionCard>
    <Stack spacing={2}>
      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label={t('Süzgeçler')}>
        {!products && <TextField sx={{ flex: 1, minWidth: 'min(300px, 100%)' }} size="small" label={t(searchLabel[view])}
          value={filters.q} onChange={(e) => set({ q: e.target.value })} />}
        <TextField select size="small" sx={{ minWidth: 160 }} label={rangeLabel[view] ? t(rangeLabel[view]) : t('Tarih')} value={preset}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          onChange={(e) => { setPreset(e.target.value as RangePreset); set({}); }}>
          {RANGE_PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{t(p.label)}</MenuItem>)}
        </TextField>
        {full && branches.length > 1 && <TextField select size="small" sx={{ minWidth: 160 }} label={t('Şube')} value={filters.branchId}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ branchId: e.target.value })}>
          <MenuItem value="">{t('Bütün şubeler')}</MenuItem>
          {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
        </TextField>}
        {view === 'history' && filterable.includes('source') && <TextField select size="small" sx={{ minWidth: 160 }} label={t('Kaynak')} value={filters.source}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ source: e.target.value })}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {(Object.keys(SOURCE_LABEL) as TxSource[]).map((k) => <MenuItem key={k} value={k}>{t(SOURCE_LABEL[k])}</MenuItem>)}
        </TextField>}
        {products && <TextField select size="small" sx={{ minWidth: 180 }} label={t('Kategori')} value={filters.categoryId}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ categoryId: e.target.value })}>
          <MenuItem value="">{t('Tüm kategoriler')}</MenuItem>
          {(records.data?.categories ?? []).map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>}
        {cards && <TextField select size="small" sx={{ minWidth: 145 }} label={t('Kart durumu')} value={filters.cardState} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          onChange={(e) => set({ cardState: e.target.value })}>
          <MenuItem value="">{t('Etkin')}</MenuItem><MenuItem value="archived">{t('Arşivde')}</MenuItem><MenuItem value="all">{t('Tümü')}</MenuItem>
        </TextField>}
        {cards && (['verified', 'consent'] as const).map((key) => (
          <TextField select size="small" sx={{ minWidth: 185 }} key={key} value={filters[key]} label={key === 'verified' ? t('E-posta doğrulaması') : t('Kampanya izni')}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ [key]: e.target.value })}>
            <MenuItem value="">{t('Tümü')}</MenuItem><MenuItem value="yes">{t('Var')}</MenuItem><MenuItem value="no">{t('Yok')}</MenuItem>
          </TextField>
        ))}
        {view === 'history' && <TextField select size="small" sx={{ minWidth: 160 }} label={t('Tür')} value={filters.kind}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ kind: e.target.value })}>
          <MenuItem value="">{t('Tüm türler')}</MenuItem>
          {['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'].map((k) => <MenuItem key={k} value={k}>{t(labels[k])}</MenuItem>)}
        </TextField>}
        {view === 'history' && <TextField select size="small" sx={{ minWidth: 220 }} label={t('Durum')} value={filters.status}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => set({ status: e.target.value })}>
          <MenuItem value="">{t('Defter hareketleri')}</MenuItem>
          {['PENDING', 'SUCCESS', 'REJECTED', 'REVERSED'].map((s) => <MenuItem key={s} value={s}>{t(labels[s])}</MenuItem>)}
        </TextField>}
        {tickets && <FormControlLabel label={t('Yalnız puanı yazılmamış üyeli adisyonlar')} control={<Checkbox checked={filters.missing === 'yes'} onChange={(_, v) => set({ missing: v ? 'yes' : '' })} />} />}
        {(!products || full) && <Button variant="outlined" startIcon={<DownloadIcon />} disabled={exporting} aria-haspopup="menu" onClick={(e) => setExportMenu(e.currentTarget)}>{t('Dışa aktar')}</Button>}
      </FilterRow>
      <Menu anchorEl={exportMenu} open={!!exportMenu} onClose={() => setExportMenu(null)}>
        <MenuItem onClick={() => download('xlsx')}>{t('Excel (.xlsx)')}</MenuItem>
        <MenuItem onClick={() => download('csv')}>{t('CSV')}</MenuItem>
      </Menu>
      {cards && <Typography variant="body2" color="text.secondary">{records.data?.verifyEmail ? t('Dosyaya e-posta yalnız kampanya izni veren ve adresini doğrulayan üyeler için yazılır.') : t('Dosyaya e-posta yalnız kampanya izni veren üyeler için yazılır.')}</Typography>}
      {member && !cards && !products && <Alert severity="info" action={clearMember && <Button color="inherit" size="small" onClick={clearMember}>{t('Süzgeci kaldır')}</Button>}>{t('Yalnız {uye} gösteriliyor.', { uye: member.name })}</Alert>}
      {tickets && rows.some((r) => r.missingPoints) && <Alert severity="warning">{t('"Puan yazılmadı" işaretli adisyonların müşterisi üye ama kapanışta kazanım yazılmamış. Alt tutar sınırı ya da sadakate kapalı ödeme yöntemi bunun nedeni olabilir; değilse üyenin hareketlerinden düzeltme isteyin.')}</Alert>}
      {notice && <Alert severity="info" onClose={() => setNotice('')}>{notice}</Alert>}
      <ErrorAlert error={records.error ?? archive.error ?? exportError ?? verify.error ?? unfreeze.error} />
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu && !menu.row.archivedAt && <MenuItem onClick={() => { select(menu.row); setMenu(null); }}>{t('Cüzdanı düzenle')}</MenuItem>}
        {menu && menu.row.posWallet?.email && !menu.row.posWallet.verifiedAt && <MenuItem disabled={verify.isPending} onClick={() => {
          const row = menu.row;
          setMenu(null);
          verify.mutate(row, { onSuccess: (r) => setNotice(verifyText(r.status, r.retryAfterSec)) });
        }}>{t('Doğrulama bağlantısı gönder')}</MenuItem>}
        {menu && !menu.row.archivedAt && (menu.row.frozenAt
          ? <MenuItem disabled={unfreeze.isPending} onClick={() => { unfreeze.mutate(menu.row); setMenu(null); }}>{t('Dondurmayı kaldır')}</MenuItem>
          : <MenuItem onClick={() => { setFreezing(menu.row); setMenu(null); }}>{t('Hesabı dondur')}</MenuItem>)}
        {menu && <MenuItem disabled={archive.isPending} onClick={() => { archive.mutate(menu.row); setMenu(null); }}>
          {menu.row.archivedAt ? t('Kartı etkinleştir') : t('Kartı arşivle')}
        </MenuItem>}
      </Menu>
      {records.isPending ? <Loading /> : products ? <Products report={records.data as ProductReport} /> : !rows.length ? <Typography>{t(empty[view])}</Typography> : (
        <TableContainer>
          <Table size="small" aria-label={cards ? t('Sadakat kartları') : tickets ? t('Sadakat adisyonları') : t('Sadakat hareketleri')}>
            <TableHead><TableRow>{cards
              ? cardColumns.map((c) => <TableCell key={c.label} sortDirection={c.sort && order.sort === c.sort ? order.dir : false}>
                {c.sort ? <TableSortLabel active={order.sort === c.sort} direction={order.sort === c.sort ? order.dir : 'asc'} onClick={() => sortBy(c.sort!)}>{t(c.label)}</TableSortLabel> : t(c.label)}
              </TableCell>)
              : headers[(full && tickets ? 'ticketsFull' : view) as keyof typeof headers].map((h) => <TableCell key={h}>{t(h)}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.slice(0, 50).map((r) => <TableRow key={r.id}>{cells(r).map((c, i) => <TableCell key={i} sx={{ whiteSpace: typeof c === 'string' && c.length <= 24 ? 'nowrap' : undefined }}>{c}</TableCell>)}</TableRow>)}</TableBody>
          </Table>
        </TableContainer>
      )}
      {!products && <Box>
        <Button disabled={!filters.offset} onClick={() => setFilters({ ...filters, offset: filters.offset - 50 })}>{t('Önceki')}</Button>
        <Button disabled={rows.length <= 50} onClick={() => setFilters({ ...filters, offset: filters.offset + 50 })}>{t('Sonraki')}</Button>
      </Box>}
    </Stack>
    {freezing && <Freeze row={freezing} businessId={businessId} close={() => setFreezing(null)} />}
    {correcting && <Correction row={correcting} businessId={businessId} close={(sent) => { setCorrecting(null); if (sent) setNotice(t('Düzeltme talebi açıldı. Başka bir yönetici Denetim sekmesinden onaylayınca bakiyeye işlenir.')); }} />}
    {ticket && <LoyaltyTicketDialog id={ticket} businessId={businessId} type={programType} close={() => openTicket(null)} />}
    {selected && (cards ? <Wallet row={selected} businessId={businessId} close={() => select(null)} /> : (
      <Dialog open onClose={() => select(null)}>
        <DialogTitle>{t('Adisyon #{no}', { no: selected.number })} · {t(labels[selected.status])}</DialogTitle>
        <DialogContent>
          <Typography>{selected.name} · {fmtDateTime(selected.createdAt)}</Typography>
          <Typography>{t('Adisyon {tutar} · İade {iade}', { tutar: fmtMoney(selected.total, currency), iade: fmtMoney(selected.refundedTotal, currency) })}</Typography>
          <Typography>{t('Sadakat indirimi {tutar} · Kapanışta kazanılan {puan}', { tutar: fmtMoney(selected.amount ?? 0, currency), puan: selected.points ?? '—' })}</Typography>
        </DialogContent>
        <DialogActions><Button onClick={() => select(null)}>{t('Kapat')}</Button></DialogActions>
      </Dialog>
    ))}
  </SectionCard>;
}

/** Hareketin türü; altında kaynağı, varsa adisyonu, şubesi ve ürünleri. */
function Source({ row, open }: { row: Row; open(id: string): void }) {
  const label = row.source ? t(SOURCE_LABEL[row.source]) : '—';
  const items = (row.items ?? []).map((x) => (x.quantity === 1 ? x.name : `${x.name} × ${fmtNumber(x.quantity)}`)).join(', ');
  return <Stack alignItems="flex-start">
    <span>{t(labels[row.kind])}</span>
    {row.ticketId
      ? <Button size="small" sx={{ px: 0, minWidth: 44, justifyContent: 'flex-start' }} onClick={() => open(row.ticketId!)} aria-label={t('Adisyon #{no} dökümü', { no: row.ticketNumber ?? '' })}>{label}{row.ticketNumber ? ` #${row.ticketNumber}` : ''}</Button>
      : <Typography variant="body2" color="text.secondary">{label}{row.ticketNumber ? ` #${row.ticketNumber}` : ''}</Typography>}
    {(row.branchName || items) && <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{[row.branchName, items].filter(Boolean).join(' · ')}</Typography>}
  </Stack>;
}

/** Ürün bazında sadakat indirimi: hangi ürünler ödül ya da indirimle verildi. */
function Products({ report }: { report?: ProductReport }) {
  const currency = useLoyaltyCurrency();
  const items = report?.items ?? [];
  if (!items.length) return <Typography>{t(empty.products)}</Typography>;
  return <TableContainer>
    <Table size="small" aria-label={t('Ürün bazında sadakat indirimi')}>
      <TableHead><TableRow>
        <TableCell>{t('Ürün')}</TableCell><TableCell>{t('Kategori')}</TableCell><TableCell align="right">{t('Adet')}</TableCell>
        <TableCell align="right">{t('Kullanım')}</TableCell><TableCell align="right">{t('Toplam indirim')}</TableCell>
      </TableRow></TableHead>
      <TableBody>{items.map((r) => <TableRow key={r.itemId ?? 'genel'}>
        <TableCell>{r.name}</TableCell><TableCell>{r.category ?? '—'}</TableCell>
        <TableCell align="right">{r.quantity ? fmtNumber(r.quantity) : '—'}</TableCell>
        <TableCell align="right">{r.uses}</TableCell><TableCell align="right">{fmtMoney(r.discount, currency)}</TableCell>
      </TableRow>)}</TableBody>
      <TableFooter><TableRow>
        <TableCell colSpan={4}>{t('Toplam')}</TableCell><TableCell align="right">{fmtMoney(report?.total ?? 0, currency)}</TableCell>
      </TableRow></TableFooter>
    </Table>
    {items.some((r) => !r.itemId) && <Alert severity="info" sx={{ mt: 1 }}>{t('"Adisyon geneli" satırı, ürüne dağıtılmadan tüm adisyona uygulanan yüzde indirimleri toplar.')}</Alert>}
  </TableContainer>;
}

/** Doğrulama gönderiminin sonucu (sunucunun durum kodundan). */
export function verifyText(status: string, retryAfterSec?: number) {
  return ({
    sent: t('Doğrulama bağlantısı e-postaya gönderildi. Üye bağlantıyı açınca adres doğrulanmış sayılır.'),
    already: t('Adres zaten doğrulanmış.'),
    cooldown: t('Bağlantı az önce gönderildi; {saniye} saniye sonra yeniden deneyin.', { saniye: retryAfterSec ?? 60 }),
    failed: t('Doğrulama iletisi gönderilemedi. Posta ayarlarını kontrol edip yeniden deneyin.'),
  } as Record<string, string>)[status] ?? '';
}

/** u-sadakat-qr 18: hareketi düzeltme talebine çevirme (her zaman ikinci yöneticinin onayıyla). */
function Correction({ row, businessId, close }: { row: Row; businessId: string; close(sent: boolean): void }) {
  const max = Math.abs(row.points ?? 0);
  const sign = (row.points ?? 0) > 0 ? -1 : 1;
  const [size, setSize] = useState(String(max));
  const [note, setNote] = useState('');
  const n = Number(size);
  const valid = Number.isInteger(n) && n >= 1 && n <= max && note.trim().length >= 3;
  const save = useAccountMutation((api) => api.post('/pos-admin/loyalty/control/transactions/' + row.id + '/correction', { businessId, points: sign * n, note: note.trim() }),
    ['pos-loyalty-records', 'pos-loyalty-control']);
  return <Dialog open onClose={save.isPending ? undefined : () => close(false)} fullWidth maxWidth="xs">
    <DialogTitle>{t('{uye} · Düzeltme talebi', { uye: row.name })}</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <Typography variant="body2">{(sign < 0
          ? t('{tarih} tarihli {tur} hareketi ({puan}) bakiyeden düşülerek düzeltilir. Talep başka bir yöneticinin onayından sonra işlenir.', { tarih: fmtDateTime(row.createdAt), tur: t(labels[row.kind] ?? '').toLocaleLowerCase(currentLocale()), puan: row.points ?? 0 })
          : t('{tarih} tarihli {tur} hareketi ({puan}) bakiyeye eklenerek düzeltilir. Talep başka bir yöneticinin onayından sonra işlenir.', { tarih: fmtDateTime(row.createdAt), tur: t(labels[row.kind] ?? '').toLocaleLowerCase(currentLocale()), puan: row.points ?? 0 }))}</Typography>
        <TextField label={sign < 0 ? t('Düşülecek miktar') : t('Eklenecek miktar')} type="number" value={size} onChange={(e) => setSize(e.target.value)}
          helperText={t('1 ile {en_cok} arasında', { en_cok: max })} slotProps={{ htmlInput: { min: 1, max, step: 1 } }} error={!!size && !(Number.isInteger(n) && n >= 1 && n <= max)} />
        <TextField label={t('Neden')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 180 } }} />
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={() => close(false)} disabled={save.isPending}>{t('İptal|eylem')}</Button>
      <Button variant="contained" disabled={!valid || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => close(true) })}>{t('Talep aç')}</Button>
    </DialogActions>
  </Dialog>;
}

function Freeze({ row, businessId, close }: { row: Row; businessId: string; close(): void }) {
  const [reason, setReason] = useState('');
  const save = useAccountMutation((api) => api.post('/pos-admin/loyalty/control/members/' + row.id + '/freeze', { businessId, reason: reason.trim() }),
    ['pos-loyalty-records', 'pos-loyalty-control', 'loyalty-members']);
  return <Dialog open onClose={save.isPending ? undefined : close} fullWidth maxWidth="xs">
    <DialogTitle>{t('{uye} · Hesabı dondur', { uye: row.name })}</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <Typography variant="body2">{t('Dondurulan hesapta kasada puan kazanılmaz ve harcanmaz; bakiye korunur. İşlem denetim kaydına yazılır.')}</Typography>
        <TextField autoFocus label={t('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={save.isPending}>{t('İptal|eylem')}</Button>
      <Button variant="contained" color="warning" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: close })}>{t('Dondur')}</Button>
    </DialogActions>
  </Dialog>;
}

function Wallet({ row, businessId, close }: { row: Row; businessId: string; close(): void }) {
  const [email, setEmail] = useState(row.posWallet?.email ?? '');
  const [consent, allow] = useState(!!row.posWallet?.consentAt);
  const [result, setResult] = useState('');
  const save = useAccountMutation((api) => api.put<{ saved: boolean; verification: string }>('/pos-admin/loyalty/wallet', { businessId, memberId: row.id, email: email.trim() || null, consent }), ['pos-loyalty-records']);
  return <Dialog open onClose={save.isPending ? undefined : close}>
    <DialogTitle>{t('{uye} · Üye cüzdanı', { uye: row.name })}</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <TextField label={t('E-posta')} type="email" value={email} onChange={(e) => { setEmail(e.target.value); allow(false); }} />
        <FormControlLabel label={t('Üye kampanya iletilerine izin verdi')} control={<Checkbox checked={consent} disabled={!email.trim()} onChange={(_, v) => allow(v)} />} />
        <Alert severity="info">{t('Adres değişince önceki izin ve doğrulama kaldırılır.')}</Alert>
        {result && <Alert severity="success">{result}</Alert>}
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={save.isPending}>{result ? t('Kapat') : t('İptal|eylem')}</Button>
      <Button variant="contained" disabled={save.isPending || !!result} onClick={() => save.mutate(undefined, {
        onSuccess: (r) => { const text = verifyText(r.verification); if (text) setResult(text); else close(); },
      })}>{t('Kaydet')}</Button>
    </DialogActions>
  </Dialog>;
}
