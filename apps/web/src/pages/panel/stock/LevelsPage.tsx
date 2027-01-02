/**
 * Stok durumu: ürün başına depo bakiyeleri, kritik seviye süzgeci, son alış
 * fiyatıyla stok değeri. Satırdan düzeltme (gerekçe zorunlu, hareket
 * defterine ayrı kayıt), depoyu sıfırlama (yazılı onay ve gerekçe) ve açılış
 * miktarlarını içe aktarma. Düzenleme modunda değişen satırlar tek gerekçeyle
 * tek toplu düzeltme olarak yazılır. Çok şubeli hesapta aynı sayfada şube ×
 * ürün matrisi ve şubeler geneli kritik liste görünümleri vardır.
 */
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { hasBranches } from '../../../lib/businessModel';
import { fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';
import { useAccess } from '../../../lib/session';
import { convertQty, fmtQty, fmtUnitCost, type LevelRow, type LevelStatus, parseQty, productPath, showQty, STOCK_INVALIDATE, STOCK_PATHS, stockQs, type UnitRef, useLevels, useStockMeta, useUnits } from '../../../lib/stock';
import { BranchMatrixView } from './BranchMatrixView';
import { StockValueWhyDialog, WHY_DAYS } from './StockValueWhyDialog';
import { GroupTotals } from './GroupTotals';
import { IdleStock } from './IdleStock';
import { NegativeStock } from './NegativeStock';
import { groupIndent, groupTree } from '../../../lib/productLists';
import { type BulkLine, BulkReasonDialog, type BulkResult, BulkSaveBar } from './BulkAdjust';
import { EmptyCritical, missingNote } from './criticalCoverage';
import { BranchSelect, BusinessSelect, ExportButtons, Filters, ImportDialog, Money, stockAmount, numCell, QtyField, SearchField, SortCell, sortRows, unitsOfFamily, useSort, useStockScope, useUrlParam, WarehouseSelect } from './common';
import { CrossBranchCriticalView } from './CrossBranchCriticalView';
import { qtyText } from './levels2';
import { t, signMark } from '../../../i18n';

type LevelWarehouse = LevelStatus['warehouses'][number];

function AdjustDialog({ row, warehouses, initialWarehouse, onClose }: { row: LevelRow; warehouses: LevelWarehouse[]; initialWarehouse: string; onClose(): void }) {
  const meta = useStockMeta();
  const units = useUnits();
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : warehouses.length === 1 ? warehouses[0].id : '');
  const [quantity, setQuantity] = useState('');
  const [unitId, setUnitId] = useState(row.displayUnit?.id ?? row.unit.id);
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: Record<string, unknown>) => safe.post(api, '/stock/adjustments', body), STOCK_INVALIDATE);
  const known: UnitRef[] = units.data ? units.data.items.filter((u) => !u.archived) : [row.unit, ...(row.displayUnit ? [row.displayUnit] : [])];
  const options = unitsOfFamily(known, row.unit.family, row.displayUnit?.id ?? row.unit.id);
  const unit = options.find((u) => u.id === unitId) ?? row.unit;
  const current = row.byWarehouse.find((w) => w.warehouseId === warehouseId)?.quantity ?? 0;
  const entered = parseQty(quantity);
  const difference = entered === null ? null : Math.round((convertQty(entered, unit, row.unit) - current) * 10_000) / 10_000;

  const submit = () => {
    if (!warehouseId) return setError(t('Depoyu seçin.'));
    if (entered === null) return setError(t('Yeni miktarı sıfır ya da daha büyük bir sayı olarak girin.'));
    if (!reasonCode) return setError(t('Düzeltme nedenini seçin.'));
    if (reasonCode === 'OTHER' && note.trim().length < 3) return setError(t('Neden "Diğer" ise açıklama yazın.'));
    setError(null);
    save.mutate({ warehouseId, productId: row.productId, newQuantity: entered, unitId: unit.id, reasonCode, note: note.trim() || undefined }, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Stok düzeltmesi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            <strong>{row.name}</strong> · {row.code}
          </Typography>
          <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
          <Typography variant="body2" color="text.secondary">
            {t('Bu depodaki şimdiki miktar:')}{' '}{warehouseId ? showQty(current, row.unit, row.displayUnit) : t('depo seçin')}
          </Typography>
          <Stack direction="row" spacing={1.5}>
            <QtyField label={t('Yeni miktar')} value={quantity} onChange={setQuantity} required fullWidth autoFocus />
            <TextField select size="small" label={t('Birim')} value={unit.id} onChange={(e) => setUnitId(e.target.value)} sx={{ minWidth: 110 }}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {difference !== null && warehouseId && (
            <Typography variant="body2" sx={{ color: difference < 0 ? 'error.main' : undefined }} aria-live="polite">
              {t('Fark:')}{' '}{difference > 0 ? signMark('+') : ''}
              {fmtQty(difference)} {row.unit.abbreviation}
              {difference === 0 ? t(' (değişiklik yok)') : ''}
            </Typography>
          )}
          <TextField select size="small" label={t('Düzeltme nedeni')} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} required fullWidth>
            {(meta.data?.adjustReasons ?? []).map((r) => (
              <MenuItem key={r.key} value={r.key}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={t('Açıklama')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} required={reasonCode === 'OTHER'} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Typography variant="caption" color="text.secondary">
            {t('Düzeltme hareket defterine ayrı bir kayıt olarak yazılır ve denetim kaydına geçer.')}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? units.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Düzeltmeyi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ResetDialog({ warehouses, initialWarehouse, onClose }: { warehouses: LevelWarehouse[]; initialWarehouse: string; onClose(): void }) {
  const meta = useStockMeta();
  const word = meta.data?.resetConfirmWord ?? 'SIFIRLA';
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : '');
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<{ productCount: number; valueBefore: number | null } | null>(null);
  const reset = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ productCount: number; valueBefore: number | null }>('/stock/reset', body), STOCK_INVALIDATE);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const ready = !!warehouseId && confirm.trim() === word && reason.trim().length >= 5;
  return (
    <Dialog open onClose={reset.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Depo stoğunu sıfırla')}</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success">
            {t('{n} ürünün bakiyesi sıfırlandı. Sıfırlanan stok değeri: {tutar}.', { n: done.productCount, tutar: stockAmount(done.valueBefore) })}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">{t('Seçilen depodaki bütün ürünlerin bakiyesi sıfıra çekilir. Her ürün için hareket defterine ayrı bir sıfırlama kaydı yazılır; bu işlem toplu olarak geri alınamaz.')}</Alert>
            <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
            <TextField size="small" label={t('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth multiline minRows={2} helperText={t('En az 5 karakter. Denetim kaydına yazılır.')} slotProps={{ htmlInput: { maxLength: 300 } }} />
            <TextField
              size="small"
              label={t('Onaylamak için {word} yazın', { word })}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              fullWidth
              autoComplete="off"
              helperText={warehouse ? t('{branchName} · {name} deposu sıfırlanacak.', { branchName: warehouse.branchName, name: warehouse.name }) : undefined}
            />
            <ErrorAlert error={reset.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={reset.isPending}>{done ? t('Kapat') : t('Vazgeç')}</Button>
        {!done && (
          <Button variant="contained" color="error" disabled={!ready || reset.isPending} onClick={() => reset.mutate({ warehouseId, confirm: confirm.trim(), reason: reason.trim() }, { onSuccess: (r) => setDone(r) })}>
            {t('Depoyu sıfırla')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function OpeningImport({ warehouses, initialWarehouse, columns, onClose }: { warehouses: LevelWarehouse[]; initialWarehouse: string; columns: { key: string; header: string }[]; onClose(): void }) {
  const [warehouseId, setWarehouseId] = useState(warehouses.some((w) => w.id === initialWarehouse) ? initialWarehouse : warehouses.length === 1 ? warehouses[0].id : '');
  const [picked, setPicked] = useState(warehouses.length === 1);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  if (!picked || !warehouse)
    return (
      <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
        <DialogTitle>{t('Açılış miktarlarını içe aktar')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Açılış miktarı, stok takibine başlarken depoda hazır bulunan miktardır. Hangi depo için yükleyeceğinizi seçin.')}
            </Typography>
            <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button variant="contained" disabled={!warehouse} onClick={() => setPicked(true)}>
            {t('Devam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  return (
    <ImportDialog
      title={t('Açılış miktarları: {branchName} · {name}', { branchName: warehouse.branchName, name: warehouse.name })}
      intro={t('Şablonda bu işletmenin ürünleri hazır gelir; miktarı (isterseniz birimi ve birim fiyatı) doldurup yükleyin. Açılış yalnızca bu depoda hiç hareketi olmayan ürünlere yazılır; hareketi olan ürünler atlanır, onlar için stok düzeltmesi kullanın.')}
      columns={columns}
      required={['quantity']}
      endpoint="/stock/opening/import"
      body={{ warehouseId: warehouse.id }}
      templatePath={`/stock/opening/template${stockQs({ warehouseId: warehouse.id, format: 'xlsx' })}`}
      templateName="acilis-miktarlari.xlsx"
      onClose={onClose}
    />
  );
}

const SORT_KEYS = ['name', 'category', 'quantity', 'stockValue'] as const;
type SortKey = (typeof SORT_KEYS)[number];
const MAX_WAREHOUSE_COLUMNS = 6;
const VIEWS = ['', 'matris', 'kritik'] as const;
type View = (typeof VIEWS)[number];

function levelBadge(r: LevelRow) {
  if (r.critical) return <StatusBadge status="critical" label={t('Kritik')} />;
  if (r.quantity < 0) return <StatusBadge status="behind" label={t('Eksi bakiye|stok')} />;
  if (!r.hasLevel) return <StatusBadge status="locked" label={t('Hareket yok')} />;
  if (r.levelTracked === false) return <StatusBadge status="locked" label={t('Kritik seviye yok')} />;
  if (r.levelMissing) return <StatusBadge status="behind" label={t('Bazı şubelerde kritik seviye yok')} />;
  return <StatusBadge status="ontrack" label={t('Yeterli')} />;
}

export function StockLevelsPage() {
  const scope = useStockScope();
  const meta = useStockMeta();
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [categoryId, setCategoryId] = useUrlParam('kategori');
  const [critical, setCritical] = useUrlParam('kritik');
  const [hideZero, setHideZero] = useUrlParam('sifirsiz');
  const [q, setQ] = useUrlParam('ara');
  const [whyParam, setWhy] = useUrlParam('neden');
  const whyDays = WHY_DAYS.find((d) => d === whyParam);
  const [sort, toggleSort] = useSort<SortKey>(SORT_KEYS, { key: 'name', dir: 'asc' });
  const [adjusting, setAdjusting] = useState<LevelRow | null>(null);
  const [resetting, setResetting] = useState(false);
  const [importing, setImporting] = useState(false);
  const access = useAccess();
  const [viewParam, setView] = useUrlParam('gorunum');
  // Tek işletmede (tek şube) matris ve şubeler geneli görünümleri anlamsızdır; gizlenir.
  const multiBranch = hasBranches(access.data);
  const view: View = multiBranch && (VIEWS as readonly string[]).includes(viewParam) ? (viewParam as View) : '';
  const [editMode, setEditMode] = useState(false);
  const [pickedEditWarehouse, setPickedEditWarehouse] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Satır başına giriş birimi (stok, gösterim ya da alış birimi); yoksa stok birimi.
  const [draftUnits, setDraftUnits] = useState<Record<string, string>>({});
  const [bulkLines, setBulkLines] = useState<BulkLine[] | null>(null);
  const [bulkDone, setBulkDone] = useState<BulkResult | null>(null);
  const scopeWarehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = scopeWarehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const filter = { businessId: scope.businessId, branchId: scope.branchId, warehouseId: validWarehouse, categoryId, q: q.trim(), critical: critical === '1', hideZero: hideZero === '1' };
  const list = useLevels(filter);
  const data = list.data;
  const adjustable = data ? data.warehouses.filter((w) => data.branches.find((b) => b.id === w.branchId)?.canAdjust) : [];
  const shown = data ? data.warehouses.filter((w) => data.shownWarehouseIds.includes(w.id)) : [];
  const columns = shown.length > 1 && shown.length <= MAX_WAREHOUSE_COLUMNS ? shown : [];
  const manyBranches = new Set(shown.map((w) => w.branchId)).size > 1;
  const rows = data ? sortRows(data.items, sort, (r, key) => (key === 'category' ? r.category.name : key === 'name' ? r.name : r[key])) : [];
  const filtered = !!(validWarehouse || categoryId || q.trim() || critical === '1' || hideZero === '1');

  // Düzenleme modu: bir depo seçilir; miktar hücresi o deponun yeni sayılan miktarıdır (stok birimiyle).
  const editable = adjustable.filter((w) => shown.some((s) => s.id === w.id));
  const editWarehouseId = editable.some((w) => w.id === validWarehouse) ? validWarehouse : editable.length === 1 ? editable[0].id : editable.some((w) => w.id === pickedEditWarehouse) ? pickedEditWarehouse : '';
  const editWarehouse = editable.find((w) => w.id === editWarehouseId);
  const editing = editMode && view === '' && !!editWarehouse;
  const currentOf = (r: LevelRow) => r.byWarehouse.find((w) => w.warehouseId === editWarehouseId)?.quantity ?? 0;
  const entryUnitOf = (r: LevelRow) => rowUnits(r).find((u) => u.id === draftUnits[r.productId]) ?? r.unit;
  const draftState = (r: LevelRow) => {
    const text = drafts[r.productId];
    if (text === undefined || !text.trim()) return { changed: false, invalid: false, value: null as number | null, entered: null as number | null };
    const entered = parseQty(text);
    if (entered === null) return { changed: false, invalid: true, value: null as number | null, entered };
    const unit = entryUnitOf(r);
    const value = unit.id === r.unit.id ? entered : convertQty(entered, unit, r.unit);
    return { changed: value !== currentOf(r), invalid: false, value, entered };
  };
  const editField = (r: LevelRow, st: ReturnType<typeof draftState> | null) => {
    const options = rowUnits(r);
    const unit = entryUnitOf(r);
    const shownCurrent = unit.id === r.unit.id ? currentOf(r) : convertQty(currentOf(r), r.unit, unit);
    return (
      <>
        <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end' }}>
          <QtyField
            value={drafts[r.productId] ?? qtyText(shownCurrent)}
            onChange={(v) => setDrafts((d) => ({ ...d, [r.productId]: v }))}
            unit={options.length > 1 ? undefined : r.unit.abbreviation}
            error={!!st?.invalid}
            slotProps={{ htmlInput: { 'aria-label': t('{urun}: {depo} yeni miktar', { urun: r.name, depo: editWarehouse!.name }), style: { textAlign: 'right' } } }}
            sx={{ maxWidth: 160 }}
          />
          {options.length > 1 && (
            <TextField
              select
              size="small"
              value={unit.id}
              onChange={(e) => {
                const next = e.target.value;
                setDraftUnits((d) => ({ ...d, [r.productId]: next }));
                // Yazılmış bir değer yoksa gösterilen mevcut miktar yeni birimle yeniden yazılır.
                if (!st?.changed && drafts[r.productId] !== undefined)
                  setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== r.productId)));
              }}
              slotProps={{ htmlInput: { 'aria-label': t('{name}: giriş birimi', { name: r.name }) } }}
              sx={{ minWidth: 76 }}
            >
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                  {u.id === r.purchaseUnit?.id ? t(' (alış)') : ''}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
        {st?.changed && (
          <Typography variant="caption" display="block" color="text.secondary">
            {unit.id === r.unit.id ? '' : `= ${fmtQty(st.value!)} ${r.unit.abbreviation} · `}{t('önce {miktar}', { miktar: `${fmtQty(currentOf(r))} ${r.unit.abbreviation}` })}
          </Typography>
        )}
      </>
    );
  };
  const states = editing && data ? data.items.map((r) => ({ r, ...draftState(r) })) : [];
  const changedRows = states.filter((x) => x.changed);
  const invalidCount = states.filter((x) => x.invalid).length;
  const stopEditing = () => {
    setDrafts({});
    setDraftUnits({});
    setEditMode(false);
  };
  const openBulk = () =>
    setBulkLines(
      changedRows.map((x) => {
        const unit = entryUnitOf(x.r);
        const other = unit.id !== x.r.unit.id;
        return { productId: x.r.productId, name: x.r.name, before: currentOf(x.r), quantity: x.value!, unit: x.r.unit.abbreviation, ...(other ? { entered: x.entered!, enteredUnitId: unit.id, enteredUnit: unit.abbreviation } : {}) };
      }),
    );

  return (
    <>
      <PageHeader
        title={t('Stok durumu')}
        subtitle={t('Depolardaki güncel miktarlar, kritik seviyenin altındakiler ve son alış fiyatıyla stok değeri.')}
        action={
          view === '' &&
          adjustable.length > 0 && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>
                {t('Açılış miktarları')}
              </Button>
              <Button variant="outlined" color="error" onClick={() => setResetting(true)}>
                {t('Depoyu sıfırla')}
              </Button>
            </Stack>
          )
        }
      />
      {multiBranch && (
        <Tabs
          value={view}
          onChange={(_, v: View) => {
            stopEditing();
            setView(v);
          }}
          variant="scrollable"
          allowScrollButtonsMobile
          aria-label={t('Stok durumu görünümü')}
          sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab value="" label={t('Depo bakiyeleri')} />
          <Tab value="matris" label={t('Şube matrisi')} />
          <Tab value="kritik" label={t('Şubeler geneli kritik')} />
        </Tabs>
      )}
      <Filters>
        <BusinessSelect scope={scope} />
        {view !== 'matris' && <BranchSelect branches={scope.branches.filter((b) => b.businessId === scope.businessId)} value={scope.branchId} onChange={scope.setBranchId} allLabel={t('Bütün şubeler')} />}
        {view === '' && <WarehouseSelect warehouses={scopeWarehouses.filter((w) => w.businessId === scope.businessId)} value={validWarehouse} onChange={setWarehouseId} allLabel={t('Bütün depolar')} />}
        <TextField select size="small" label={t('Kategori')} value={(data?.categories ?? []).some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{t('Bütün kategoriler')}</MenuItem>
          {groupTree(data?.categories ?? []).map((c) => (
            <MenuItem key={c.id} value={c.id} sx={groupIndent(c.level)}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Ad, stok kodu ya da barkod')} />
        {view !== 'kritik' && <Chip label={t('Kritik seviyenin altındakiler')} variant={critical === '1' ? 'filled' : 'outlined'} color={critical === '1' ? 'primary' : 'default'} onClick={() => setCritical(critical === '1' ? '' : '1')} />}
        {view === '' && <Chip label={t('Sıfır bakiyeleri gizle')} variant={hideZero === '1' ? 'filled' : 'outlined'} color={hideZero === '1' ? 'primary' : 'default'} onClick={() => setHideZero(hideZero === '1' ? '' : '1')} />}
      </Filters>
      {(list.isPending || scope.list.isPending) && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />

      {view === 'matris' && scope.businessId && <BranchMatrixView filter={{ businessId: scope.businessId, categoryId, q: q.trim(), critical: critical === '1' }} filtered={!!(categoryId || q.trim() || critical === '1')} />}
      {view === 'kritik' && scope.businessId && <CrossBranchCriticalView filter={{ businessId: scope.businessId, branchId: scope.branchId, categoryId, q: q.trim() }} filtered={!!(categoryId || q.trim() || scope.branchId)} />}

      {data && view === '' && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Stok değeri')} value={fmtMoney(data.total.stockValue)} note={data.total.unpricedCount > 0 ? t('{unpricedCount} ürünün alış fiyatı yok', { unpricedCount: data.total.unpricedCount }) : t('Son alış fiyatıyla')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kritik seviyede')} value={data.total.criticalCount} trend={data.total.criticalCount > 0 ? 'bad' : 'neutral'} note={missingNote(data.total)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Sıfır bakiye')} value={data.total.zeroCount} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Eksi bakiye|stok')} value={data.total.negativeCount} trend={data.total.negativeCount > 0 ? 'bad' : 'neutral'} note={data.total.negativeCount > 0 ? t('Sayım ya da giriş eksik') : undefined} />
            </Grid>
          </Grid>
          {!categoryId && !q.trim() && critical !== '1' && !editMode && <NegativeStock filter={{ businessId: scope.businessId, branchId: scope.branchId, warehouseId: validWarehouse }} />}
          {!categoryId && !q.trim() && critical !== '1' && !editMode && !validWarehouse && <IdleStock filter={{ businessId: scope.businessId, branchId: scope.branchId }} />}
          {data.items.some((r) => r.hasLevel) && (
            <Stack direction="row" justifyContent="flex-end" sx={{ mt: -1, mb: 1 }}>
              <Button onClick={() => setWhy('30')} sx={{ minHeight: 44 }}>{t('Stok değeri neden değişti?')}</Button>
            </Stack>
          )}
          {whyDays && <StockValueWhyDialog filter={{ businessId: scope.businessId, branchId: scope.branchId, warehouseId: validWarehouse, categoryId, q: q.trim(), critical: critical === '1' }} movements={!!scope.branchId || data.businesses.length === 1} days={whyDays} onDays={setWhy} onClose={() => setWhy('')} />}
          {!!data.categoryTotals?.length && <GroupTotals rows={data.categoryTotals} />}
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('{n} ürün', { n: rows.length })}{data.truncated ? t(' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              {editable.length > 0 && rows.length > 0 && (
                <FormControlLabel
                  control={
                    <Switch
                      checked={editMode}
                      onChange={(e) => {
                        setBulkDone(null);
                        if (e.target.checked) setEditMode(true);
                        else stopEditing();
                      }}
                    />
                  }
                  label={t('Düzenleme modu')}
                />
              )}
              {!editMode && <ExportButtons path={`/stock/levels/export${stockQs(filter)}`} name="stok-durumu" disabled={rows.length === 0} />}
            </Stack>
          </Stack>
          {editMode && (
            <Alert severity="info" sx={{ mb: 1.5 }}>
              <Stack spacing={1}>
                <span>{t('Miktar hücrelerine yeni sayılan miktarı (stok birimiyle) yazın. Değişen satırlar tek gerekçeyle tek toplu düzeltme olarak kaydedilir.')}</span>
                {editable.length > 1 && !editable.some((w) => w.id === validWarehouse) && (
                  <WarehouseSelect
                    label={t('Düzenlenen depo')}
                    warehouses={editable}
                    value={editWarehouseId}
                    onChange={(id) => {
                      setDrafts({});
                      setPickedEditWarehouse(id);
                    }}
                    required
                  />
                )}
                {!editWarehouse && <strong>{t('Düzenlemek için bir depo seçin.')}</strong>}
              </Stack>
            </Alert>
          )}
          {bulkDone && (
            <Alert severity="success" onClose={() => setBulkDone(null)} sx={{ mb: 1.5 }}>
              {t('{n} satır tek toplu düzeltme olarak kaydedildi.', { n: bulkDone.changedCount })}
            </Alert>
          )}
          {rows.length === 0 ? (
            critical === '1' ? (
              <EmptyCritical
                coverage={data.total}
                filtered={!!(validWarehouse || categoryId || q.trim() || hideZero === '1')}
                fallback={{ title: t('Kritik seviyenin altında ürün yok'), text: t('Süzgeçleri değiştirin ya da aramayı temizleyin.') }}
              />
            ) : filtered ? (
              <EmptyState title={t('Süzgeçlere uyan ürün yok')} text={t('Süzgeçleri değiştirin ya da aramayı temizleyin.')} />
            ) : (
              <EmptyState
                title={t('Henüz stokta izlenen ürün yok')}
                text={t('Önce ürün kartlarını ekleyin; ardından açılış miktarlarını yükleyin ya da ilk stok girişini yapın.')}
                action={
                  <Button variant="contained" component={RouterLink} to={STOCK_PATHS.products}>
                    {t('Ürün kartlarına git')}
                  </Button>
                }
              />
            )
          ) : (
            <ResponsiveTable
              label={t('Stok durumu')}
              rows={rows}
              rowKey={(r) => r.productId}
              toolbar={
                <CardSortControl
                  options={[
                    { key: 'name', label: t('Ürün') },
                    { key: 'category', label: t('Kategori') },
                    { key: 'quantity', label: t('Miktar') },
                    { key: 'stockValue', label: t('Değer') },
                  ]}
                  value={sort.key}
                  dir={sort.dir}
                  onSort={toggleSort}
                />
              }
              card={(r) => {
                const st = editing ? draftState(r) : null;
                const branchOverride = (r as LevelRow & { branchOverride?: boolean }).branchOverride;
                return {
                  label: r.name,
                  title: (
                    <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit">
                      {r.name}
                    </Link>
                  ),
                  subtitle: [r.code, r.category.name].filter(Boolean).join(' · '),
                  amount: editing ? undefined : <Box component="span" sx={{ color: r.quantity < 0 ? 'error.main' : undefined }}>{showQty(r.quantity, r.unit, r.displayUnit)}</Box>,
                  amountLabel: columns.length ? t('Toplam') : t('Miktar'),
                  tone: st?.changed ? 'warning' : r.critical || r.quantity < 0 ? 'error' : undefined,
                  badge: levelBadge(r),
                  fields: [
                    editing && {
                      label: t('Yeni miktar ({name})', { name: editWarehouse!.name }),
                      value: editField(r, st),
                    },
                    ...columns.map((w) => {
                      const qty = r.byWarehouse.find((x) => x.warehouseId === w.id)?.quantity;
                      return { label: manyBranches ? `${w.branchName} · ${w.name}` : w.name, value: qty === undefined ? '–' : showQty(qty, r.unit, r.displayUnit) };
                    }),
                    {
                      label: t('Kritik seviye'),
                      value: `${r.criticalLevel === null ? '–' : showQty(r.criticalLevel, r.unit, r.displayUnit)}${branchOverride ? t(' (şubeye özel)') : ''}`,
                    },
                    { label: t('Son alış'), value: r.lastCost === null ? '–' : `${fmtUnitCost(r.lastCost)} / ${r.unit.abbreviation}` },
                    { label: t('Değer'), value: <Money v={r.stockValue} /> },
                  ],
                  actions:
                    adjustable.length > 0 ? (
                      <Button size="small" onClick={() => setAdjusting(r)} disabled={editing} aria-label={t('{name}: miktarı düzelt', { name: r.name })}>
                        {t('Düzelt')}
                      </Button>
                    ) : undefined,
                };
              }}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label={t('Stok durumu')}>
                  <TableHead>
                    <TableRow>
                      <SortCell id="name" sort={sort} onSort={toggleSort}>
                        {t('Ürün')}
                      </SortCell>
                      <SortCell id="category" sort={sort} onSort={toggleSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {t('Kategori')}
                      </SortCell>
                      {columns.map((w) => (
                        <TableCell key={w.id} align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {manyBranches ? `${w.branchName} · ${w.name}` : w.name}
                        </TableCell>
                      ))}
                      <SortCell id="quantity" sort={sort} onSort={toggleSort} align="right">
                        {editing ? t('Yeni miktar ({depo})', { depo: editWarehouse!.name }) : columns.length ? t('Toplam') : t('Miktar')}
                      </SortCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {t('Kritik seviye')}
                      </TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                        {t('Son alış')}
                      </TableCell>
                      <SortCell id="stockValue" sort={sort} onSort={toggleSort} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {t('Değer')}
                      </SortCell>
                      <TableCell>{t('Durum')}</TableCell>
                      {adjustable.length > 0 && <TableCell align="right">{t('İşlem|eylem')}</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r) => {
                      const st = editing ? draftState(r) : null;
                      return (
                        <TableRow key={r.productId} hover selected={!!st?.changed} sx={st?.changed ? { '& > td': { bgcolor: 'warning.light' } } : undefined}>
                          <TableCell>
                            <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit" sx={{ fontWeight: 500 }}>
                              {r.name}
                            </Link>
                            <Typography variant="caption" color="text.secondary" display="block">
                              {r.code}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.category.name}</TableCell>
                          {columns.map((w) => {
                            const qty = r.byWarehouse.find((x) => x.warehouseId === w.id)?.quantity;
                            return (
                              <TableCell key={w.id} align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' }, color: qty !== undefined && qty < 0 ? 'error.main' : undefined }}>
                                {qty === undefined ? '–' : showQty(qty, r.unit, r.displayUnit)}
                              </TableCell>
                            );
                          })}
                          {editing ? (
                            <TableCell align="right" sx={{ minWidth: 130 }}>
                              {editField(r, st)}
                            </TableCell>
                          ) : (
                            <TableCell align="right" sx={{ ...numCell, fontWeight: 500, color: r.quantity < 0 ? 'error.main' : undefined }}>
                              {showQty(r.quantity, r.unit, r.displayUnit)}
                            </TableCell>
                          )}
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                            {r.criticalLevel === null ? '–' : showQty(r.criticalLevel, r.unit, r.displayUnit)}
                            {(r as LevelRow & { branchOverride?: boolean }).branchOverride && (
                              <Typography variant="caption" color="text.secondary" display="block">
                                {t('şubeye özel')}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', lg: 'table-cell' } }}>
                            {r.lastCost === null ? '–' : `${fmtUnitCost(r.lastCost)} / ${r.unit.abbreviation}`}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                            <Money v={r.stockValue} />
                          </TableCell>
                          <TableCell>{levelBadge(r)}</TableCell>
                          {adjustable.length > 0 && (
                            <TableCell align="right">
                              <Button size="small" onClick={() => setAdjusting(r)} disabled={editing} aria-label={t('{name}: miktarı düzelt', { name: r.name })}>
                                {t('Düzelt')}
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
          {editing && <BulkSaveBar count={changedRows.length} invalid={invalidCount} onSave={openBulk} onCancel={stopEditing} />}
        </>
      )}
      {bulkLines && editWarehouse && (
        <BulkReasonDialog
          warehouseId={editWarehouse.id}
          warehouseLabel={manyBranches ? `${editWarehouse.branchName} · ${editWarehouse.name}` : editWarehouse.name}
          lines={bulkLines}
          onClose={() => setBulkLines(null)}
          onDone={(r) => {
            setBulkLines(null);
            setDrafts({});
            setBulkDone(r);
          }}
        />
      )}
      {adjusting && <AdjustDialog row={adjusting} warehouses={adjustable} initialWarehouse={validWarehouse} onClose={() => setAdjusting(null)} />}
      {resetting && <ResetDialog warehouses={adjustable} initialWarehouse={validWarehouse} onClose={() => setResetting(false)} />}
      {importing && <OpeningImport warehouses={adjustable} initialWarehouse={validWarehouse} columns={meta.data?.openingColumns ?? []} onClose={() => setImporting(false)} />}
    </>
  );
}

/** Düzenleme modunda satırın giriş birimleri: stok, gösterim ve alış birimi (aynı aile, tekil). */
function rowUnits(r: LevelRow): UnitRef[] {
  const out: UnitRef[] = [r.unit];
  for (const u of [r.purchaseUnit, r.displayUnit]) if (u && u.family === r.unit.family && !out.some((x) => x.id === u.id)) out.push(u);
  return out;
}
