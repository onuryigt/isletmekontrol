/**
 * Fişler (37. aşama): kasadan gelen her fişin listesi ve ayrıntısı, şüpheli
 * işlemler (iptal, kapandıktan sonra iptal, iade, yüksek indirim) ve yönetici
 * incelemesi, indirim raporu. Sekme ve süzgeçler adres çubuğunda durur:
 * bildirim doğrudan ilgili sekmeyi, şubeyi ve fişi açar.
 */
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
  TableSortLabel,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { CardSortControl, ResponsiveTable, useNarrowScreen } from '../../components/ResponsiveTable';
import { StackedTable } from '../../components/table/StackedTable';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { SaleListRow, SalesList } from '../../api/types';
import { EmptyState, ErrorAlert, errorText, Loading, PageHeader } from '../../components/common';
import { isMixedCurrency, MixedCurrencyNotice } from '../../components/MixedCurrencyNotice';
import { FilterRow, StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtDuration, fmtMoney, fmtNumber, fmtPct, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses, useMembers, useSaleAlertSummary, useSalesList } from '../../lib/queries';
import {
  alertSummaryPath,
  discountsPath,
  eAdisyonExportRequest,
  type EAdisyonPdfMode,
  parseReceiptFilters,
  PAYMENT_FILTERS,
  type PaymentFilter,
  rangePresets,
  RECEIPT_KINDS,
  RECEIPT_SORTS,
  RECEIPT_TABS,
  receiptBadges,
  type ReceiptFilters,
  type ReceiptKind,
  receiptSearch,
  type ReceiptSort,
  type ReceiptTab,
  receiptTableText,
  receiptTitle,
  salesListExportPath,
  salesListPath,
  SAP_COMPANY_CODE,
} from '../../lib/receipts';
import { useAccess, useSession } from '../../lib/session';
import { saveBlob } from '../../lib/download';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useDebounced } from '../../lib/useDebounced';
import { BranchSelect } from './BranchFilter';
import { ExportButtons } from './finance/common';
import { ReceiptAlerts, ReceiptPager, useReceiptExportScope } from './ReceiptAlerts';
import { ReceiptDetailDialog } from './ReceiptDetail';
import { ReceiptDiscounts } from './ReceiptDiscounts';
import { salesRangeError } from './salesFilters';
import { currentLocale, t as translate, tx } from '../../i18n';
import { rich, slot } from './richText';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const count = (n: number) => fmtNumber(n, 3);

/** Sayfa değişmeden kalan yamalar: ayrıntıyı açıp kapatmak ve sayfa çevirmek. */
const keepsPage = (patch: Partial<ReceiptFilters>) => Object.keys(patch).every((k) => k === 'saleId' || k === 'page');

export function ReceiptsPage() {
  const [search, setSearch] = useSearchParams();
  const access = useAccess();
  const { accountId } = useSession();
  const businesses = useBusinesses();
  const branches = useBranches();
  const members = useMembers(can(access.data, 'MEMBER_VIEW'));
  const filters = useMemo(() => parseReceiptFilters(search), [search]);

  const update = useCallback(
    (patch: Partial<ReceiptFilters>) => {
      setSearch((prev) => receiptSearch({ ...parseReceiptFilters(prev), ...(keepsPage(patch) ? {} : { page: 0 }), ...patch }), { replace: patch.tab === undefined });
    },
    [setSearch],
  );

  const invalid = salesRangeError(filters);
  const enabled = !invalid;
  // Özet sayfa düzeyinde: sekme başlığındaki "inceleme bekleyen" sayısı ve personel seçenekleri buradan da beslenir.
  const summary = useSaleAlertSummary(alertSummaryPath(filters), enabled);

  const branchList = useMemo(() => (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId), [branches.data, filters.businessId]);
  const setBranch = useCallback((id: string) => update({ branchId: id }), [update]);
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, setBranch, branches.data ? branchList : undefined);
  // Adresteki şube artık görülemiyorsa (silinmiş, yetki daralmış) seçim kalkar.
  useEffect(() => {
    if (branches.data && filters.branchId && !branches.data.some((b) => b.id === filters.branchId)) setBranch('');
  }, [branches.data, filters.branchId, setBranch]);

  // Bir önceki kapsama ait kişi ve sayaçları yeni filtre sonuçları gibi göstermeyin.
  const currentSummary = enabled && !summary.error && !summary.isPlaceholderData ? summary.data : undefined;
  const staffOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const m of members.data ?? []) names.set(m.id, m.user.fullName);
    for (const s of currentSummary?.staff ?? []) if (s.membershipId && s.name && !names.has(s.membershipId)) names.set(s.membershipId, s.name);
    if (filters.staffId && !names.has(filters.staffId)) names.set(filters.staffId, translate('Seçili personel'));
    return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [members.data, currentSummary, filters.staffId]);

  const presets = rangePresets();
  const pending = currentSummary?.totals.pending ?? 0;
  const dirty = !!(filters.businessId || filters.branchId || filters.staffId || filters.kind !== 'ALL' || filters.method || filters.q || filters.alertKind !== 'ALL' || filters.review !== 'ALL');

  return (
    <>
      <PageHeader title={translate('Fişler')} subtitle={translate('Kasadan gelen her fiş, yöneticinin bakması gereken işlemler ve indirimler. Tutarlar KDV dahil.')} />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }} role="group" aria-label={translate('Hazır tarih aralıkları')}>
          {presets.map((p) => {
            const active = p.from === filters.from && p.to === filters.to;
            return <Chip key={p.key} label={translate(p.label)} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'} aria-pressed={active} onClick={() => update({ from: p.from, to: p.to })} />;
          })}
        </Stack>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField type="date" label={translate('Başlangıç')} value={filters.from} onChange={(e) => e.target.value && update({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label={translate('Bitiş')} value={filters.to} onChange={(e) => e.target.value && update({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label={translate('İşletme')} value={businesses.data!.some((b) => b.id === filters.businessId) ? filters.businessId : ''} onChange={(e) => update({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <BranchSelect
            branches={branchList}
            businesses={businesses.data ?? []}
            value={branchList.some((b) => b.id === filters.branchId) ? filters.branchId : ''}
            onChange={setBranch}
            allLabel={translate('Bütün şubeler')}
          />
          {staffOptions.length > 0 && (
            <TextField select label={translate('Personel')} value={filters.staffId} onChange={(e) => update({ staffId: e.target.value })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün personel')}</MenuItem>
              {staffOptions.map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {dirty && (
            <Button
              color="inherit"
              onClick={() => update({ businessId: '', branchId: '', staffId: '', kind: 'ALL', method: '', q: '', alertKind: 'ALL', review: 'ALL' })}
              sx={{ alignSelf: { md: 'center' } }}
            >
              {translate('Süzgeçleri temizle')}
            </Button>
          )}
        </FilterRow>
      </Card>
      {invalid && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {invalid}
        </Alert>
      )}
      <Tabs value={filters.tab} onChange={(_, v: ReceiptTab) => update({ tab: v })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {RECEIPT_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.value === 'supheli' && pending > 0 ? `${translate(t.label)} (${count(pending)})` : translate(t.label)} />
        ))}
      </Tabs>
      {filters.tab === 'fisler' && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1} aria-label={translate('Adisyon durumu')}>
          {(['ALL', 'OPEN', 'SALE'] as const).map((kind, i) => (
            <Button key={kind} size="small" aria-pressed={filters.kind === kind} variant={filters.kind === kind ? 'contained' : 'outlined'}
              onClick={() => update({ kind })}>{[translate('Tümü'), translate('Açık'), translate('Kapalı')][i]}</Button>
          ))}
          </Stack>
          <ReceiptTour />
        </Stack>
      )}
      {filters.tab === 'fisler' && <ReceiptList key={accountId} filters={filters} update={update} enabled={enabled} canManage={can(access.data, 'SALES_MANAGE')} />}
      {filters.tab === 'supheli' && <ReceiptAlerts key={accountId + alertSummaryPath(filters)} filters={filters} update={update} summary={summary} enabled={enabled} membershipId={access.data?.membershipId} />}
      {filters.tab === 'indirim' && <ReceiptDiscounts key={accountId + discountsPath(filters)} filters={filters} update={update} enabled={enabled} />}
      {filters.saleId && <ReceiptDetailDialog key={accountId + '/' + filters.saleId} saleId={filters.saleId} onClose={() => update({ saleId: '' })} />}
    </>
  );
}

/** "Fişler" sekmesi: süzgeçler, liste, toplam satırı, sayfalama. */
function ReceiptList({ filters, update, enabled, canManage }: { filters: ReceiptFilters; update(patch: Partial<ReceiptFilters>): void; enabled: boolean; canManage: boolean }) {
  const list = useSalesList(salesListPath(filters), enabled);

  // Arama kutusu yazarken her tuşta istek atmaz; adresteki değer dışarıdan
  // değişirse (süzgeçleri temizle, geri tuşu) kutu ona uyar.
  const [text, setText] = useState(filters.q);
  const settled = useDebounced(text, 350).trim();
  const written = useRef(filters.q);
  useEffect(() => {
    if (settled !== written.current) {
      written.current = settled;
      update({ q: settled });
    }
  }, [settled, update]);
  useEffect(() => {
    if (filters.q !== written.current) {
      written.current = filters.q;
      setText(filters.q);
    }
  }, [filters.q]);

  const narrowed = filters.kind !== 'ALL' || !!filters.method || !!filters.q || !!filters.staffId;
  return (
    <>
      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <TextField select label={translate('Fiş türü')} value={filters.kind} onChange={(e) => update({ kind: e.target.value as ReceiptKind })} sx={{ minWidth: 220 }}>
          {RECEIPT_KINDS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label={translate('Ödeme tipi')} value={filters.method} onChange={(e) => update({ method: e.target.value as PaymentFilter })} sx={{ minWidth: 220 }}>
          {PAYMENT_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label={translate('Fiş no ara')}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 60))}
          placeholder={translate('Fiş numarası ya da kasadaki kimlik')}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }, inputLabel: { shrink: true } }}
          sx={{ minWidth: 280 }}
        />
      </FilterRow>
      <ErrorAlert error={list.error} />
      {enabled && list.isPending && <Loading label={translate('Fişler yükleniyor')} />}
      {enabled && !list.error && list.data &&
        (list.data.rows.length === 0 ? (
          <EmptyState
            title={narrowed ? translate('Bu süzgeçlere uyan fiş yok') : translate('Bu aralıkta fiş yok')}
            text={
              narrowed
                ? translate('Fiş türünü, ödeme tipini ya da aramayı değiştirin; tarih aralığını genişletmeyi de deneyebilirsiniz.')
                : canManage
                  ? undefined
                  : translate('Fişler kasadan ya da dosyadan alındıkça burada görünür. Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')
            }
            action={
              !narrowed && canManage ? (
                <Typography variant="body2" color="text.secondary">
                  {rich(translate('Fişleri {sayfa} sayfasından dosyayla ya da kasa bağlantısıyla alabilirsiniz.', { sayfa: slot('sayfa') }), { sayfa: <RouterLink to="/panel/satis-kaynaklari">{translate('Satış kaynakları')}</RouterLink> })}
                </Typography>
              ) : undefined
            }
          />
        ) : (
          <ReceiptTable
            key={salesListExportPath({ ...filters, sort: 'soldAt', dir: 'desc' })}
            data={list.data}
            filters={filters}
            stale={list.isPlaceholderData || text.trim() !== filters.q}
            onPage={(page) => update({ page })}
            onSort={(sort) => update(sort === filters.sort ? { dir: filters.dir === 'desc' ? 'asc' : 'desc' } : { sort, dir: sort === 'table' || sort === 'receipt' ? 'asc' : 'desc' })}
            onOpen={(id) => update({ saleId: id })}
          />
        ))}
    </>
  );
}

/** Sıralanabilir başlık hücresi: tıklanınca sütuna göre sıralar, yeniden tıklanınca yönü çevirir. */
const tourSteps = [
  [tx('Fişi bulun'), tx('Şubeyi ve tarih aralığını seçin. Fiş numarasının bir bölümünü arayabilir, ödeme tipini daraltabilirsiniz.')],
  [tx('Açık hesapları izleyin'), tx('Açık düğmesi henüz kapanmamış adisyonları getirir. Kapanış başlığıyla kapananları sıralayın. İkinci dokunuş yönü değiştirir.')],
  [tx('Ayrıntıyı inceleyin'), tx('Fiş satırını açıp ödemeleri, kalan tutarı ve silinen kalemleri karşılaştırın. Şüpheli işlemler sekmesinde inceleme durumunu izleyin.')],
  [tx('Listeyi paylaşın'), tx('Excel veya CSV çıktısı geçerli süzgeç ve sıralamayı kullanır. Aynı görünüme dönmek için sayfa adresini saklayın.')],
];

export function ReceiptTour() {
  const [step, setStep] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  function go(next: number) {
    setStep(next);
    setSeconds(0);
  }
  useEffect(() => {
    if (step < 0 || paused || step === tourSteps.length) return;
    if (seconds === 30) { go(step + 1); return; }
    const timer = setTimeout(() => setSeconds(n => n + 1), 1000);
    return () => clearTimeout(timer);
  }, [paused, seconds, step]);
  const current = tourSteps[step];
  return <>
    <Button onClick={() => { setPaused(false); go(0); }}>{translate('2 dakikalık tur')}</Button>
    <Dialog open={step >= 0} onClose={() => go(-1)} fullWidth maxWidth="xs">
      <DialogTitle>{current ? (step + 1) + '/4 · ' + translate(current[0]) : translate('Tur tamamlandı')}</DialogTitle>
      <DialogContent>
        <LinearProgress variant="determinate" value={Math.max(0, step * 30 + seconds) / 120 * 100} sx={{ mb: 2 }} />
        <Typography>{current ? translate(current[1]) : translate('Fişler sayfasında kendi süzgeçlerinizi deneyebilirsiniz.')}</Typography>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Button onClick={() => go(-1)}>{translate('Turu kapat')}</Button>
        {current && <>
          <Button onClick={() => setPaused(!paused)}>{paused ? translate('Devam et') : translate('Duraklat')}</Button>
          <Button disabled={!step} onClick={() => go(step - 1)}>{translate('Geri')}</Button>
          <Button variant="contained" onClick={() => go(step + 1)}>{step === 3 ? translate('Bitir') : translate('İleri')}</Button>
        </>}
      </DialogActions>
    </Dialog>
  </>;
}

function SortHead({ sort, filters, onSort, align, sx, children }: { sort: ReceiptSort; filters: ReceiptFilters; onSort(s: ReceiptSort): void; align?: 'right'; sx?: object; children: string }) {
  const active = filters.sort === sort;
  return (
    <TableCell align={align} sx={sx} sortDirection={active ? filters.dir : false}>
      <TableSortLabel active={active} direction={active ? filters.dir : 'desc'} onClick={() => onSort(sort)}>
        {children}
      </TableSortLabel>
    </TableCell>
  );
}

const SM = { display: { xs: 'none', sm: 'table-cell' } } as const;
const MD = { display: { xs: 'none', md: 'table-cell' } } as const;
const LG = { display: { xs: 'none', lg: 'table-cell' } } as const;

/** Sayfa ve sıralama değişse de aynı hesap ve süzgecin toplamı ortaktır. */
function receiptScope(path: unknown) {
  if (typeof path !== 'string' || !path.startsWith('/sales?')) return null;
  const params = new URLSearchParams(path.slice('/sales?'.length));
  for (const key of ['limit', 'offset', 'sort', 'dir']) params.delete(key);
  params.sort();
  return params.toString();
}

function ReceiptTable({ data, filters, stale, onPage, onSort, onOpen }: { data: SalesList; filters: ReceiptFilters; stale: boolean; onPage(p: number): void; onSort(s: ReceiptSort): void; onOpen(id: string): void }) {
  const client = useQueryClient();
  const { accountId } = useSession();
  // Dosya oluşturulurken farklı birim saptandıysa eski toplam süzgeçten dönünce de gösterilmemeli.
  // Satırlar kendi birimlerinde geçerlidir. Sonraki başarılı liste yanıtı toplamı yeniden belirler.
  const markMixed = (error: unknown) => {
    if (!isMixedCurrency(error)) return;
    const scope = receiptScope(salesListPath(filters));
    const match = {
      queryKey: ['sales-list', accountId],
      predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => receiptScope(queryKey[2]) === scope,
    };
    const codes = (error.details as { currencies?: unknown } | undefined)?.currencies;
    const currencies = Array.isArray(codes) ? codes.filter((c): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c)) : [];
    void client.cancelQueries(match);
    client.setQueriesData<SalesList>(match, old => old && ({
      ...old, currency: null, currencies,
      sums: { ...old.sums, total: null, discountTotal: null },
    }));
    void client.invalidateQueries({ ...match, refetchType: 'none' });
  };
  const mixed = (data.currencies?.length ?? 0) > 1 || data.sums.total === null || data.sums.discountTotal === null;
  const exportPath = salesListExportPath(filters);
  const exportDisabled = stale || mixed || data.total === 0;
  const hasOther = filters.kind === 'ALL' && data.rows.some((r) => r.status === 'CANCELLED' || r.type === 'RETURN');
  const sortKey = RECEIPT_SORTS.find((o) => o.value === filters.sort)?.label;
  const sortLabel = sortKey ? translate(sortKey) : translate('Satış zamanı');
  const order =
    filters.sort === 'soldAt'
      ? filters.dir === 'desc'
        ? translate('yeniden eskiye')
        : translate('eskiden yeniye')
      : filters.dir === 'desc'
        ? translate('{sutun} sütununa göre büyükten küçüğe', { sutun: sortLabel.toLocaleLowerCase(currentLocale()) })
        : translate('{sutun} sütununa göre küçükten büyüğe', { sutun: sortLabel.toLocaleLowerCase(currentLocale()) });
  const head = { filters, onSort };
  // k4-muhasebe A1: e-Adisyon için satır seçimi. Yalnız kapanmış adisyon seçilebilir;
  // sayfa ya da süzgeç değişince listede kalmayan seçimler düşer.
  const selectable = useMemo(() => data.rows.filter(eAdisyonEligible).map((r) => r.id), [data.rows]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const selected = useMemo(() => selectable.filter((id) => picked.has(id)), [selectable, picked]);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allPicked = selectable.length > 0 && selected.length === selectable.length;
  const togglePage = () => setPicked(allPicked ? new Set() : new Set(selectable));
  // Telefonda dosya düğmeleri listenin önünü kapatmaz; açılınca fişler seçilebilir olur.
  const phone = useNarrowScreen();
  const [files, setFiles] = useState(false);
  const canPick = (r: SaleListRow) => !exportDisabled && selectable.includes(r.id);
  const closeFiles = () => {
    setFiles(false);
    setPicked(new Set());
  };
  return (
    <Card sx={{ opacity: stale ? 0.6 : 1 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ px: 2, pt: 1.5 }}>
        <Typography variant="body2" color="text.secondary">
          {translate('{n} fiş · {bas} – {bit}, {sira}', { n: count(data.total), bas: fmtDate(data.period.from), bit: fmtDate(data.period.to), sira: order })}
        </Typography>
        {phone && (
          <Button size="small" variant="outlined" aria-expanded={files} onClick={() => (files ? closeFiles() : setFiles(true))} sx={{ minHeight: 44 }}>
            {files ? translate('Dosya seçeneklerini kapat') : translate('Dosya olarak indir')}
          </Button>
        )}
        <Button sx={{ display: { xs: 'none', sm: 'inline-flex', lg: 'none' } }} onClick={() => onSort('closedAt')}>
          {translate('Kapanışa göre sırala')}{' '}{filters.sort === 'closedAt' && (filters.dir === 'asc' ? '↑' : '↓')}
        </Button>
        {(!phone || files) && <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <EAdisyonButton key={exportPath} onMixedCurrency={markMixed} disabled={exportDisabled} rows={data.rows} selected={selected} onDone={() => setPicked(new Set())} />
          <ExportButtons onMixedCurrency={markMixed} path={exportPath} name="fisler" disabled={exportDisabled} />
        </Stack>}
      </Stack>
      <Box sx={{ px: { xs: 1, sm: 0 }, pt: { xs: 1.5, sm: 0 } }}>
      <ResponsiveTable
        label={translate('Fişler')}
        rows={data.rows}
        rowKey={(r) => r.id}
        toolbar={<CardSortControl options={RECEIPT_SORTS.map((o) => ({ key: o.value, label: translate(o.label) }))} value={filters.sort} dir={filters.dir} onSort={onSort} />}
        card={(r) => ({
          label: translate('Fiş {no}', { no: receiptTitle(r) }),
          title: [translate('Fiş {no}', { no: receiptTitle(r) }), receiptTableText(r)].filter(Boolean).join(' · '),
          subtitle: [fmtDateTime(r.soldAt), r.branchName, r.staffName].filter(Boolean).join(' · '),
          amount: fmtMoney(r.total, r.currency),
          badge: receiptBadges(r).length > 0 ? <ReceiptBadges row={r} /> : undefined,
          fields: [
            r.discountTotal > 0 && { label: translate('İndirim'), value: discountText(r) },
            paidDiffers(r)
              ? { label: translate('Ödenen'), value: `${fmtMoney(r.paidTotal!, r.currency)} · ${translate('toplamdan farklı')}` }
              : r.status === 'OPEN' && !!r.paidTotal && { label: translate('Ödenen'), value: fmtMoney(r.paidTotal, r.currency) },
          ],
          onOpen: () => onOpen(r.id),
          select: files && canPick(r) ? { checked: picked.has(r.id), onChange: () => toggle(r.id), label: translate('Fiş {no} seç', { no: receiptTitle(r) }) } : undefined,
        })}
        footer={
          <Box sx={{ px: 1.5, pt: 1.5 }}>
            <Stack direction="row" justifyContent="space-between" sx={{ fontWeight: 600 }}>
              <span>{translate('Toplam ({n} fiş)', { n: count(data.total) })}</span>
              <span>{stale || mixed || data.sums.total === null ? '–' : fmtMoney(data.sums.total, data.currency)}</span>
            </Stack>
            {!stale && !mixed && !!data.sums.discountTotal && (
              <Stack direction="row" justifyContent="space-between">
                <span>{translate('İndirim')}</span>
                <span>{fmtMoney(data.sums.discountTotal, data.currency)}</span>
              </Stack>
            )}
            {!stale && !!data.sums.guests && (
              <Stack direction="row" justifyContent="space-between">
                <span>{translate('Kişi')}</span>
                <span>{count(data.sums.guests)}</span>
              </Stack>
            )}
          </Box>
        }
      >
      <StackedTable>
        <Table size="small" aria-label={translate('Fişler')}>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  size="small"
                  checked={allPicked}
                  indeterminate={selected.length > 0 && !allPicked}
                  disabled={exportDisabled || selectable.length === 0}
                  onChange={togglePage}
                  slotProps={{ input: { 'aria-label': translate('Sayfadaki kapalı adisyonların hepsini seç') } }}
                />
              </TableCell>
              <SortHead sort="receipt" {...head}>
                {translate('Fiş no')}
              </SortHead>
              <SortHead sort="soldAt" {...head}>
                {translate('Zaman')}
              </SortHead>
              <TableCell sx={MD}>{translate('Şube')}</TableCell>
              <SortHead sort="table" {...head} sx={SM}>
                {translate('Masa')}
              </SortHead>
              <SortHead sort="guests" align="right" {...head} sx={SM}>
                {translate('Kişi')}
              </SortHead>
              <TableCell sx={LG} sortDirection={['openedAt', 'closedAt'].includes(filters.sort) ? filters.dir : false}>
                <TableSortLabel active={filters.sort === 'openedAt'} direction={filters.dir} onClick={() => onSort('openedAt')}>{translate('Açılış')}</TableSortLabel>
                {' – '}
                <TableSortLabel aria-label={translate('Kapanış')} active={filters.sort === 'closedAt'} direction={filters.dir} onClick={() => onSort('closedAt')}>{translate('kapanış')}</TableSortLabel>
              </TableCell>
              <TableCell sx={MD}>{translate('Personel')}</TableCell>
              <TableCell align="right" sx={LG}>
                {translate('Kalem|belge')}
              </TableCell>
              <SortHead sort="total" align="right" {...head}>
                {translate('Toplam')}
              </SortHead>
              <SortHead sort="discount" align="right" {...head} sx={SM}>
                {translate('İndirim')}
              </SortHead>
              <TableCell align="right" sx={MD}>
                {translate('Ödenen')}
              </TableCell>
              <TableCell>{translate('Durum')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.rows.map((r) => (
              <ReceiptRow key={r.id} row={r} onOpen={onOpen} selectable={canPick(r)} checked={picked.has(r.id)} onToggle={() => toggle(r.id)} />
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={3} sx={{ fontWeight: 600, color: 'text.primary' }}>
                {translate('Toplam ({n} fiş)', { n: count(data.total) })}
              </TableCell>
              <TableCell sx={MD} />
              <TableCell sx={SM} />
              <TableCell align="right" sx={{ ...SM, fontWeight: 600, color: 'text.primary', ...numeric }}>
                {!stale && data.sums.guests ? count(data.sums.guests) : '–'}
              </TableCell>
              <TableCell sx={LG} />
              <TableCell sx={MD} />
              <TableCell sx={LG} />
              <TableCell align="right" sx={{ fontWeight: 600, color: 'text.primary', ...numeric }}>
                {stale || mixed || data.sums.total === null ? '–' : fmtMoney(data.sums.total, data.currency)}
              </TableCell>
              <TableCell align="right" sx={{ ...SM, fontWeight: 600, color: 'text.primary', ...numeric }}>
                {stale || mixed || data.sums.discountTotal === null ? '–' : fmtMoney(data.sums.discountTotal, data.currency)}
              </TableCell>
              <TableCell sx={MD} />
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      </StackedTable>
      </ResponsiveTable>
      </Box>
      {mixed && <MixedCurrencyNotice currencies={data.currencies} />}
      {!stale && !mixed && hasOther && (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
          {rich(translate('Toplam, iptal ve iade fişlerinin tutarını da içerir. Net ciro için {sayfa} sayfasına bakın.', { sayfa: slot('sayfa') }), { sayfa: <RouterLink to="/panel/satislar">{translate('Satışlar')}</RouterLink> })}
        </Typography>
      )}
      <ReceiptPager total={data.total} page={filters.page} onPage={onPage} />
    </Card>
  );
}

/** e-Adisyon arşivine girebilen satır: kapanmış (açık ya da iptal değil). */
export const eAdisyonEligible = (r: SaleListRow) => r.status !== 'OPEN' && r.status !== 'CANCELLED';

/**
 * u-muhasebe A1 + k4-muhasebe A1: kapanmış adisyonları e-Adisyon (UBL-TR) XML
 * arşivi olarak indirir. Seçili satırlar varsa yalnız onlar; "sayfadaki hepsi"
 * seçeneği de durur. Yalnız arşiv: GİB'e iletim yapılmaz.
 */
export function EAdisyonButton({ rows, selected = [], onDone, disabled, onMixedCurrency }: {
  rows: SaleListRow[];
  selected?: string[];
  onDone?(): void;
  disabled?: boolean;
  onMixedCurrency?(error: unknown): void;
}) {
  const { api } = useSession();
  const access = useAccess();
  const [state, setState] = useState<{ busy: boolean; note: string | null; error: string | null }>({ busy: false, note: null, error: null });
  // k5-kapanis 6: birden çok adisyonun PDF'i tek birleşik dosya ya da zip; SAP şirket kodu boşsa sunucu 1000 yazar.
  const [pdfMode, setPdfMode] = useState<EAdisyonPdfMode>('merged');
  const [companyCode, setCompanyCode] = useState('');
  const active = useReceiptExportScope(!disabled);
  const closed = rows.filter(eAdisyonEligible).slice(0, E_ADISYON_MAX).map((r) => r.id);
  const chosen = selected.slice(0, E_ADISYON_MAX);
  const code = companyCode.trim();
  const codeError = code !== '' && !SAP_COMPANY_CODE.test(code);
  const canSap = can(access.data, 'FINANCE_VIEW');
  async function run(kind: 'xml' | 'pdf' | 'sap', picked = true) {
    const ids = picked ? chosen : closed;
    if (disabled || state.busy || !ids.length || (kind === 'sap' && (codeError || !canSap))) return;
    const req = kind === 'xml'
      ? { path: '/sales/receipts/e-adisyon', fallback: 'e-adisyon.zip', body: { ids } }
      : eAdisyonExportRequest(kind, ids, { mode: pdfMode, companyCode: code });
    setState({ busy: true, note: null, error: null });
    try {
      const { blob, filename } = await api.download(req.path, req.fallback, { postBody: req.body });
      if (!active.current) return;
      saveBlob(blob, filename);
      const note = kind === 'xml' ? translate('{n} adisyon XML olarak indi.', { n: ids.length })
        : kind === 'pdf' ? translate('{n} adisyon PDF olarak indi.', { n: ids.length })
          : translate('{n} adisyon SAP Excel olarak indi.', { n: ids.length });
      setState({ busy: false, note, error: null });
      if (picked) onDone?.();
    } catch (error) {
      if (!active.current) return;
      if (onMixedCurrency && isMixedCurrency(error)) {
        onMixedCurrency(error);
        setState({ busy: false, note: null, error: null });
      } else {
        setState({ busy: false, note: null, error: errorText(error) });
      }
    } finally {
      if (!active.current) setState({ busy: false, note: null, error: null });
    }
  }
  return (
    <>
      <Button
        size="small"
        variant={chosen.length ? 'contained' : 'outlined'}
        disabled={disabled || !chosen.length || state.busy}
        onClick={() => void run('xml')}
        title={translate('Seçtiğiniz kapanmış adisyonlar; GİB\'e gönderilmez, arşiv içindir.')}
      >
        {translate('Seçilenleri e-Adisyon XML olarak indir ({n})', { n: chosen.length })}
      </Button>
      <Button size="small" variant="text" disabled={disabled || !closed.length || state.busy} onClick={() => void run('xml', false)} title={translate('Bu sayfadaki kapanmış adisyonlar; GİB\'e gönderilmez, arşiv içindir.')}>
        {translate('Sayfadaki kapalı adisyonların hepsi ({n})', { n: closed.length })}
      </Button>
      {chosen.length > 1 && (
        <TextField
          select
          size="small"
          label={translate('PDF biçimi')}
          value={pdfMode}
          onChange={(e) => setPdfMode(e.target.value as EAdisyonPdfMode)}
          sx={{ minWidth: 170 }}
        >
          <MenuItem value="merged">{translate('Tek birleşik PDF')}</MenuItem>
          <MenuItem value="zip">{translate('Her adisyon ayrı PDF (zip)')}</MenuItem>
        </TextField>
      )}
      <Button
        size="small"
        variant="outlined"
        disabled={disabled || !chosen.length || state.busy}
        onClick={() => void run('pdf')}
        title={translate('Seçtiğiniz kapanmış adisyonlar; GİB\'e gönderilmez, arşiv içindir.')}
      >
        {translate('Seçilenleri PDF olarak indir ({n})', { n: chosen.length })}
      </Button>
      {canSap && (
        <>
          <TextField
            size="small"
            label={translate('SAP şirket kodu')}
            placeholder="1000"
            value={companyCode}
            onChange={(e) => setCompanyCode(e.target.value)}
            error={codeError}
            helperText={codeError ? translate('En çok 4 harf ya da rakam.') : undefined}
            sx={{ width: 160 }}
            slotProps={{ htmlInput: { maxLength: 4 } }}
          />
          <Button
            size="small"
            variant="outlined"
            disabled={disabled || !chosen.length || state.busy || codeError}
            onClick={() => void run('sap')}
            title={translate('Muhasebe aktarımındaki SAP toplu kayıt şablonu; hesap kodları hesap planı eşlemenizden gelir.')}
          >
            {translate('Seçilenleri SAP Excel olarak indir ({n})', { n: chosen.length })}
          </Button>
        </>
      )}
      {state.note && (
        <Typography variant="caption" color="text.secondary" role="status">
          {state.note}
        </Typography>
      )}
      {state.error && (
        <Typography variant="caption" color="error" role="alert">
          {state.error}
        </Typography>
      )}
    </>
  );
}

/** Sunucudaki üst sınırla aynı (`api/src/sales/e-adisyon.ts` E_ADISYON_MAX). */
const E_ADISYON_MAX = 200;

/** "11:40 – 12:30 (50 dk)"; açılış saati gelmemişse yalnızca kapanış. */
function openCloseText(r: SaleListRow): string | null {
  if (!r.openedAt) return r.status === 'OPEN' ? null : r.closedAt ? translate('kapanış {saat}', { saat: timeOf(r.closedAt) }) : null;
  const span = `${timeOf(r.openedAt)} – ${r.closedAt ? timeOf(r.closedAt) : translate('açık')}`;
  return r.openMinutes !== null && r.openMinutes !== undefined ? `${span} (${fmtDuration(r.openMinutes)})` : span;
}

// Açık adisyonda kısmi ödeme olağandır (POS-5); "toplamdan farklı" yalnız kapanmış fişte.
const paidDiffers = (r: SaleListRow) => r.paidTotal !== null && r.status !== 'CANCELLED' && r.status !== 'OPEN' && r.paidTotal !== r.total;

function discountText(r: SaleListRow): string {
  const list = r.total + r.discountTotal;
  return `${fmtMoney(r.discountTotal, r.currency)}${list > 0 ? ` (${fmtPct((r.discountTotal / list) * 100)})` : ''}`;
}

function ReceiptBadges({ row }: { row: SaleListRow }) {
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {receiptBadges(row).map((b) => (
        <StatusBadge key={b.key} status={b.status} label={translate(b.label)} />
      ))}
    </Stack>
  );
}

function ReceiptRow({ row, onOpen, selectable, checked, onToggle }: { row: SaleListRow; onOpen(id: string): void; selectable: boolean; checked: boolean; onToggle(): void }) {
  const badges = receiptBadges(row);
  return (
    <TableRow hover selected={checked} onClick={() => onOpen(row.id)} sx={{ cursor: 'pointer' }}>
      <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
        {selectable && (
          <Checkbox size="small" checked={checked} onChange={onToggle} slotProps={{ input: { 'aria-label': translate('Fiş {no} seç', { no: receiptTitle(row) }) } }} />
        )}
      </TableCell>
      <TableCell>
        <Link
          component="button"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(row.id);
          }}
          aria-label={translate('Fiş {fis} ayrıntısı', { fis: receiptTitle(row) })}
          sx={{ fontWeight: 600, textAlign: 'left' }}
        >
          {receiptTitle(row)}
        </Link>
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(row.soldAt)}</TableCell>
      <TableCell sx={MD}>{row.branchName}</TableCell>
      <TableCell sx={SM}>{receiptTableText(row) ?? '–'}</TableCell>
      <TableCell align="right" sx={{ ...SM, ...numeric }}>
        {row.guestCount ?? '–'}
      </TableCell>
      <TableCell sx={{ ...LG, whiteSpace: 'nowrap', ...numeric }}>{openCloseText(row) ?? '–'}</TableCell>
      <TableCell sx={MD}>{row.staffName ?? '–'}</TableCell>
      <TableCell align="right" sx={{ ...LG, ...numeric }}>
        {row.itemCount || '–'}
      </TableCell>
      <TableCell align="right" sx={numeric}>
        {fmtMoney(row.total, row.currency)}
      </TableCell>
      <TableCell align="right" sx={{ ...SM, whiteSpace: 'nowrap', ...numeric }}>
        {row.discountTotal > 0 ? discountText(row) : '–'}
      </TableCell>
      <TableCell align="right" sx={{ ...MD, whiteSpace: 'nowrap', ...numeric }}>
        {row.paidTotal === null ? '–' : fmtMoney(row.paidTotal, row.currency)}
        {paidDiffers(row) && (
          <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
            {translate('toplamdan farklı')}
          </Box>
        )}
      </TableCell>
      <TableCell>
        {badges.length === 0 ? (
          <Typography component="span" variant="body2" color="text.secondary">
            {translate('Satış')}
          </Typography>
        ) : (
          <ReceiptBadges row={row} />
        )}
      </TableCell>
    </TableRow>
  );
}
