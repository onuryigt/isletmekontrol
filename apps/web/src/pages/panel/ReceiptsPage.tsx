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
  Chip,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { SaleListRow, SalesList } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses, useMembers, useSaleAlertSummary, useSalesList } from '../../lib/queries';
import {
  alertSummaryPath,
  parseReceiptFilters,
  PAYMENT_FILTERS,
  type PaymentFilter,
  rangePresets,
  RECEIPT_KINDS,
  RECEIPT_TABS,
  receiptBadges,
  type ReceiptFilters,
  type ReceiptKind,
  receiptSearch,
  type ReceiptTab,
  receiptTitle,
  salesListPath,
} from '../../lib/receipts';
import { useAccess } from '../../lib/session';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useDebounced } from '../../lib/useDebounced';
import { BranchSelect } from './BranchFilter';
import { ReceiptAlerts, ReceiptPager } from './ReceiptAlerts';
import { ReceiptDetailDialog } from './ReceiptDetail';
import { ReceiptDiscounts } from './ReceiptDiscounts';
import { salesRangeError } from './salesFilters';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const count = (n: number) => n.toLocaleString('tr-TR');

/** Sayfa değişmeden kalan yamalar: ayrıntıyı açıp kapatmak ve sayfa çevirmek. */
const keepsPage = (patch: Partial<ReceiptFilters>) => Object.keys(patch).every((k) => k === 'saleId' || k === 'page');

export function ReceiptsPage() {
  const [search, setSearch] = useSearchParams();
  const access = useAccess();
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

  const staffOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const m of members.data ?? []) names.set(m.id, m.user.fullName);
    for (const s of summary.data?.staff ?? []) if (s.membershipId && s.name && !names.has(s.membershipId)) names.set(s.membershipId, s.name);
    if (filters.staffId && !names.has(filters.staffId)) names.set(filters.staffId, 'Seçili personel');
    return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [members.data, summary.data, filters.staffId]);

  const presets = rangePresets();
  const pending = summary.data?.totals.pending ?? 0;
  const dirty = !!(filters.businessId || filters.branchId || filters.staffId || filters.kind !== 'ALL' || filters.method || filters.q || filters.alertKind !== 'ALL' || filters.review !== 'ALL');

  return (
    <>
      <PageHeader title="Fişler" subtitle="Kasadan gelen her fiş, yöneticinin bakması gereken işlemler ve indirimler. Tutarlar KDV dahil." />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }} role="group" aria-label="Hazır tarih aralıkları">
          {presets.map((p) => {
            const active = p.from === filters.from && p.to === filters.to;
            return <Chip key={p.key} label={p.label} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'} aria-pressed={active} onClick={() => update({ from: p.from, to: p.to })} />;
          })}
        </Stack>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField type="date" label="Başlangıç" value={filters.from} onChange={(e) => e.target.value && update({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label="Bitiş" value={filters.to} onChange={(e) => e.target.value && update({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={businesses.data!.some((b) => b.id === filters.businessId) ? filters.businessId : ''} onChange={(e) => update({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">Bütün işletmeler</MenuItem>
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
            allLabel="Bütün şubeler"
          />
          {staffOptions.length > 0 && (
            <TextField select label="Personel" value={filters.staffId} onChange={(e) => update({ staffId: e.target.value })} sx={{ minWidth: 200 }}>
              <MenuItem value="">Bütün personel</MenuItem>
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
              Süzgeçleri temizle
            </Button>
          )}
        </Stack>
      </Card>
      {invalid && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {invalid}
        </Alert>
      )}
      <Tabs value={filters.tab} onChange={(_, v: ReceiptTab) => update({ tab: v })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {RECEIPT_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.value === 'supheli' && pending > 0 ? `${t.label} (${count(pending)})` : t.label} />
        ))}
      </Tabs>
      {filters.tab === 'fisler' && <ReceiptList filters={filters} update={update} enabled={enabled} canManage={can(access.data, 'SALES_MANAGE')} />}
      {filters.tab === 'supheli' && <ReceiptAlerts filters={filters} update={update} summary={summary} enabled={enabled} membershipId={access.data?.membershipId} />}
      {filters.tab === 'indirim' && <ReceiptDiscounts filters={filters} update={update} enabled={enabled} />}
      {filters.saleId && <ReceiptDetailDialog saleId={filters.saleId} onClose={() => update({ saleId: '' })} />}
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
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <TextField select label="Fiş türü" value={filters.kind} onChange={(e) => update({ kind: e.target.value as ReceiptKind })} sx={{ minWidth: 220 }}>
          {RECEIPT_KINDS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label="Ödeme tipi" value={filters.method} onChange={(e) => update({ method: e.target.value as PaymentFilter })} sx={{ minWidth: 220 }}>
          {PAYMENT_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label="Fiş no ara"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 60))}
          placeholder="Fiş numarası ya da kasadaki kimlik"
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }, inputLabel: { shrink: true } }}
          sx={{ minWidth: 280 }}
        />
      </Stack>
      <ErrorAlert error={list.error} />
      {enabled && list.isPending && <Loading label="Fişler yükleniyor" />}
      {list.data &&
        (list.data.rows.length === 0 ? (
          <EmptyState
            title={narrowed ? 'Bu süzgeçlere uyan fiş yok' : 'Bu aralıkta fiş yok'}
            text={
              narrowed
                ? 'Fiş türünü, ödeme tipini ya da aramayı değiştirin; tarih aralığını genişletmeyi de deneyebilirsiniz.'
                : canManage
                  ? undefined
                  : 'Fişler kasadan ya da dosyadan alındıkça burada görünür. Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.'
            }
            action={
              !narrowed && canManage ? (
                <Typography variant="body2" color="text.secondary">
                  Fişleri <RouterLink to="/panel/satis-kaynaklari">Satış kaynakları</RouterLink> sayfasından dosyayla ya da kasa bağlantısıyla alabilirsiniz.
                </Typography>
              ) : undefined
            }
          />
        ) : (
          <ReceiptTable data={list.data} page={filters.page} stale={list.isPlaceholderData} mixed={filters.kind === 'ALL'} onPage={(page) => update({ page })} onOpen={(id) => update({ saleId: id })} />
        ))}
    </>
  );
}

function ReceiptTable({ data, page, stale, mixed, onPage, onOpen }: { data: SalesList; page: number; stale: boolean; mixed: boolean; onPage(p: number): void; onOpen(id: string): void }) {
  const hasOther = mixed && data.rows.some((r) => r.status === 'CANCELLED' || r.type === 'RETURN');
  return (
    <Card sx={{ opacity: stale ? 0.6 : 1 }}>
      <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1.5 }}>
        {count(data.total)} fiş · {fmtDate(data.period.from)} – {fmtDate(data.period.to)}, yeniden eskiye
      </Typography>
      <TableContainer>
        <Table size="small" aria-label="Fişler">
          <TableHead>
            <TableRow>
              <TableCell>Fiş no</TableCell>
              <TableCell>Zaman</TableCell>
              <TableCell>Şube</TableCell>
              <TableCell>Personel</TableCell>
              <TableCell align="right">Kalem</TableCell>
              <TableCell align="right">Toplam</TableCell>
              <TableCell align="right">İndirim</TableCell>
              <TableCell align="right">Ödenen</TableCell>
              <TableCell>Durum</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.rows.map((r) => (
              <ReceiptRow key={r.id} row={r} onOpen={onOpen} />
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5} sx={{ fontWeight: 600, color: 'text.primary' }}>
                Toplam ({count(data.total)} fiş)
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 600, color: 'text.primary', ...numeric }}>
                {fmtMoney(data.sums.total)}
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 600, color: 'text.primary', ...numeric }}>
                {fmtMoney(data.sums.discountTotal)}
              </TableCell>
              <TableCell colSpan={2} />
            </TableRow>
          </TableFooter>
        </Table>
      </TableContainer>
      {hasOther && (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
          Toplam, iptal ve iade fişlerinin tutarını da içerir. Net ciro için <RouterLink to="/panel/satislar">Satışlar</RouterLink> sayfasına bakın.
        </Typography>
      )}
      <ReceiptPager total={data.total} page={page} onPage={onPage} />
    </Card>
  );
}

function ReceiptRow({ row, onOpen }: { row: SaleListRow; onOpen(id: string): void }) {
  const badges = receiptBadges(row);
  const paidDiffers = row.paidTotal !== null && row.status !== 'CANCELLED' && row.paidTotal !== row.total;
  const list = row.total + row.discountTotal;
  return (
    <TableRow hover onClick={() => onOpen(row.id)} sx={{ cursor: 'pointer' }}>
      <TableCell>
        <Link
          component="button"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(row.id);
          }}
          aria-label={`Fiş ${receiptTitle(row)} ayrıntısı`}
          sx={{ fontWeight: 600, textAlign: 'left' }}
        >
          {receiptTitle(row)}
        </Link>
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(row.soldAt)}</TableCell>
      <TableCell>{row.branchName}</TableCell>
      <TableCell>{row.staffName ?? '–'}</TableCell>
      <TableCell align="right" sx={numeric}>
        {row.itemCount || '–'}
      </TableCell>
      <TableCell align="right" sx={numeric}>
        {fmtMoney(row.total)}
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: 'nowrap', ...numeric }}>
        {row.discountTotal > 0 ? `${fmtMoney(row.discountTotal)}${list > 0 ? ` (${fmtPct((row.discountTotal / list) * 100)})` : ''}` : '–'}
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: 'nowrap', ...numeric }}>
        {row.paidTotal === null ? '–' : fmtMoney(row.paidTotal)}
        {paidDiffers && (
          <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
            toplamdan farklı
          </Box>
        )}
      </TableCell>
      <TableCell>
        {badges.length === 0 ? (
          <Typography component="span" variant="body2" color="text.secondary">
            Satış
          </Typography>
        ) : (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
            {badges.map((b) => (
              <StatusBadge key={b.key} status={b.status} label={b.label} />
            ))}
          </Stack>
        )}
      </TableCell>
    </TableRow>
  );
}
