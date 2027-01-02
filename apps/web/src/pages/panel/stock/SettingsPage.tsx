/**
 * Stok tanımları: depolar (şube başına, bir satış deposu), birimler (hazır
 * ve özel, çevrim oranıyla), stok kategorileri ve zayi nedenleri.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, type NamedItem, type NamedList, parseQty, STOCK_INVALIDATE, type StockUnit, type UnitFamily, useCategories, useStockMeta, useUnits, useWarehouses, useWasteReasons, type Warehouse } from '../../../lib/stock';
import { BranchSelect, BusinessSelect, branchLabel, numCell, type StockScope, useStockScope, useUrlParam } from './common';
import { ApiError } from '../../../api/client';
import { groupIndent, groupTree, moveSibling, parentOptions, useProductLists } from '../../../lib/productLists';
import { ListsTab } from './ListsTab';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { key: 'depolar', label: tx('Depolar') },
  { key: 'birimler', label: tx('Birimler') },
  { key: 'kategoriler', label: tx('Kategoriler') },
  { key: 'listeler', label: tx('Hazır listeler') },
  { key: 'nedenler', label: tx('Zayi nedenleri') },
] as const;

function ShowArchived({ value, onChange }: { value: boolean; onChange(v: boolean): void }) {
  return <FormControlLabel control={<Switch size="small" checked={value} onChange={(e) => onChange(e.target.checked)} />} label={translate('Arşivlenenleri göster')} />;
}

// --- Depolar ---

function WarehouseDialog({ warehouse, scope, onClose }: { warehouse: Warehouse | null; scope: StockScope; onClose(): void }) {
  const writable = scope.branches.filter((b) => b.canManage);
  const [branchId, setBranchId] = useState(warehouse?.branchId ?? (writable.some((b) => b.id === scope.branchId) ? scope.branchId : (writable[0]?.id ?? '')));
  const [name, setName] = useState(warehouse?.name ?? '');
  const [isSales, setIsSales] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (warehouse ? api.patch(`/stock/warehouses/${warehouse.id}`, body) : api.post('/stock/warehouses', body)),
    STOCK_INVALIDATE,
  );
  const submit = () => {
    if (!branchId) return setError(translate('Şubeyi seçin.'));
    if (!name.trim()) return setError(translate('Depo adını yazın.'));
    setError(null);
    save.mutate(warehouse ? { name: name.trim() } : { branchId, name: name.trim(), ...(isSales ? { isSales: true } : {}) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{warehouse ? translate('Depoyu düzenle') : translate('Depo ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <BranchSelect branches={warehouse ? scope.branches : writable} value={branchId} onChange={setBranchId} required fullWidth disabled={!!warehouse} />
          <TextField size="small" label={translate('Depo adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          {!warehouse && (
            <FormControlLabel
              control={<Checkbox checked={isSales} onChange={(e) => setIsSales(e.target.checked)} />}
              label={translate('Satış deposu olsun (şubenin şimdiki satış deposunun yerine geçer)')}
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function WarehousesTab({ scope }: { scope: StockScope }) {
  const [archived, setArchived] = useState(false);
  const list = useWarehouses({ includeArchived: archived });
  const [editing, setEditing] = useState<Warehouse | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{ w: Warehouse; action: 'archive' | 'restore' | 'sales' } | null>(null);
  const act = useAccountMutation((api, v: { w: Warehouse; action: 'archive' | 'restore' | 'sales' }) => (v.action === 'sales' ? api.patch(`/stock/warehouses/${v.w.id}`, { isSales: true }) : api.post(`/stock/warehouses/${v.w.id}/${v.action}`, {})), STOCK_INVALIDATE);
  const items = (list.data?.items ?? []).filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const canAdd = scope.branches.some((b) => b.canManage);
  const text = {
    archive: { title: translate('Depo arşivlensin mi?'), confirm: translate('Arşivle'), body: (w: Warehouse) => translate('"{depo}" deposu listelerden kalkar; hareket geçmişi korunur. Bakiyesi olan depo arşivlenemez.', { depo: w.name }) },
    restore: { title: translate('Depo geri alınsın mı?'), confirm: translate('Geri al|arşiv'), body: (w: Warehouse) => translate('"{depo}" deposu yeniden kullanılabilir olur.', { depo: w.name }) },
    sales: { title: translate('Satış deposu değişsin mi?'), confirm: translate('Satış deposu yap'), body: (w: Warehouse) => translate('{sube} şubesinin satış deposu "{depo}" olur. Satıştan düşüm bu depodan yapılır; önceki satış deposu normal depo olarak kalır.', { sube: w.branchName, depo: w.name }) },
  };
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
          <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
          <ShowArchived value={archived} onChange={setArchived} />
        </Stack>
        {canAdd && (
          <Button data-tour="stok-tanim-depo-ekle" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {translate('Depo ekle')}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {translate('Her şubede tam bir satış deposu bulunur. Stok modülü açıldığında her şubeye bir "Ana depo" kendiliğinden eklenir.')}
      </Typography>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {list.data &&
        (items.length === 0 ? (
          <EmptyState title={translate('Depo yok')} text={translate('Bu şube için ilk depoyu ekleyin.')} action={canAdd && <Button variant="contained" onClick={() => setEditing('new')}>{translate('Depo ekle')}</Button>} />
        ) : (
          <StackedTable component={Card}>
            <Table size="small" aria-label={translate('Depolar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Depo')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell align="right">{translate('Bakiyesi olan ürün')}</TableCell>
                  <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((w) => (
                  <TableRow key={w.id} hover>
                    <TableCell>{w.name}</TableCell>
                    <TableCell>{w.branchName}</TableCell>
                    <TableCell>{w.archived ? <StatusBadge status="locked" label={translate('Arşivli')} /> : w.isSales ? <StatusBadge status="info" label={translate('Satış deposu')} /> : <StatusBadge status="ontrack" label={translate('Depo')} />}</TableCell>
                    <TableCell align="right" sx={numCell}>
                      {w.stockedProducts}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {w.canManage && !w.archived && (
                        <>
                          <Button size="small" onClick={() => setEditing(w)}>
                            {translate('Düzenle')}
                          </Button>
                          {!w.isSales && (
                            <>
                              <Button size="small" onClick={() => setConfirm({ w, action: 'sales' })}>
                                {translate('Satış deposu yap')}
                              </Button>
                              <Button size="small" color="error" onClick={() => setConfirm({ w, action: 'archive' })}>
                                {translate('Arşivle')}
                              </Button>
                            </>
                          )}
                        </>
                      )}
                      {w.canManage && w.archived && (
                        <Button size="small" onClick={() => setConfirm({ w, action: 'restore' })}>
                          {translate('Geri al|arşiv')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>
        ))}
      {editing && <WarehouseDialog warehouse={editing === 'new' ? null : editing} scope={scope} onClose={() => setEditing(null)} />}
      {confirm && (
        <ConfirmDialog
          open
          title={text[confirm.action].title}
          text={text[confirm.action].body(confirm.w)}
          confirmLabel={text[confirm.action].confirm}
          danger={confirm.action === 'archive'}
          busy={act.isPending}
          error={act.error}
          onConfirm={() => act.mutate(confirm, { onSuccess: () => setConfirm(null) })}
          onClose={() => {
            act.reset();
            setConfirm(null);
          }}
        />
      )}
    </>
  );
}

// --- Birimler ---

function UnitDialog({ unit, onClose }: { unit: StockUnit | null; onClose(): void }) {
  const meta = useStockMeta();
  const [name, setName] = useState(unit?.name ?? '');
  const [abbreviation, setAbbreviation] = useState(unit?.abbreviation ?? '');
  const [family, setFamily] = useState<UnitFamily>(unit?.family ?? 'PIECE');
  const [ratio, setRatio] = useState(unit ? String(unit.ratio).replace('.', ',') : '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => (unit ? api.patch(`/stock/units/${unit.id}`, body) : api.post('/stock/units', body)), STOCK_INVALIDATE);
  const base = meta.data?.unitFamilies.find((f) => f.key === family)?.base ?? '';
  const submit = () => {
    const r = parseQty(ratio);
    if (!name.trim()) return setError(translate('Birim adını yazın.'));
    if (!abbreviation.trim()) return setError(translate('Kısaltmayı yazın.'));
    if (!unit?.builtin && (!r || r <= 0)) return setError(translate('Çevrim oranı sıfırdan büyük bir sayı olmalı.'));
    setError(null);
    const body = unit
      ? { name: name.trim(), abbreviation: abbreviation.trim(), ...(!unit.builtin && r !== unit.ratio ? { ratio: r } : {}) }
      : { name: name.trim(), abbreviation: abbreviation.trim(), family, ratio: r };
    save.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{unit ? translate('Birimi düzenle') : translate('Özel birim ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Birim adı')} placeholder={translate('Koli')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 40 } }} />
          <TextField size="small" label={translate('Kısaltma')} placeholder={translate('koli')} value={abbreviation} onChange={(e) => setAbbreviation(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 12 } }} />
          <TextField select size="small" label={translate('Birim ailesi')} value={family} onChange={(e) => setFamily(e.target.value as UnitFamily)} fullWidth disabled={!!unit} helperText={translate('Çevrim yalnızca aynı ailedeki birimler arasında yapılır.')}>
            {(meta.data?.unitFamilies ?? []).map((f) => (
              <MenuItem key={f.key} value={f.key}>
                {f.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label={translate('Çevrim oranı (1 birim kaç {birim})', { birim: base || translate('temel birim') })}
            placeholder="24"
            value={ratio}
            onChange={(e) => setRatio(e.target.value)}
            required
            fullWidth
            disabled={!!unit?.builtin}
            helperText={unit?.builtin ? translate('Hazır birimin çevrim oranı değiştirilemez.') : translate('Örnek: 1 koli = 24 adet ise 24 yazın. Kayıt girildikten sonra oran değiştirilemez.')}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function UnitsTab() {
  const [archived, setArchived] = useState(false);
  // Özel birimle çakışan hazır birim, ad ve kısaltma boşalınca kendiliğinden eklenir.
  const list = useUnits(archived);
  const clashes = list.data?.items.filter(u => !u.builtin && !u.archived && [u.name, u.abbreviation].some(s =>
    ['miligram', 'milimetre', 'mg', 'mm'].includes(s.trim().toLocaleLowerCase('tr-TR'))));
  const [editing, setEditing] = useState<StockUnit | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{ u: StockUnit; action: 'archive' | 'restore' } | null>(null);
  const act = useAccountMutation((api, v: { u: StockUnit; action: 'archive' | 'restore' }) => api.post(`/stock/units/${v.u.id}/${v.action}`, {}), STOCK_INVALIDATE);
  const data = list.data;
  return (
    <>
      <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <ShowArchived value={archived} onChange={setArchived} />
        {data?.canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {translate('Özel birim ekle')}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {translate('Birimler bütün işletmelerinizde ortaktır. Miktar hangi birimle girilirse girilsin ürünün stok birimine burada tanımlı oranla çevrilir.')}
      </Typography>
      {!!clashes?.length && <Alert severity="info" sx={{ mb: 1.5 }}>
        {translate('{birimler} için özel birim korundu. Hazır miligram (mg) veya milimetre (mm) birimini ayrıca kullanmak için çakışan adı ya da kısaltmayı değiştirin.', { birimler: clashes.map(u => u.name).join(', ') })}
      </Alert>}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <StackedTable component={Card}>
          <Table size="small" aria-label={translate('Stok birimleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Birim')}</TableCell>
                <TableCell>{translate('Kısaltma')}</TableCell>
                <TableCell>{translate('Aile')}</TableCell>
                <TableCell>{translate('Çevrim')}</TableCell>
                <TableCell>{translate('Tür')}</TableCell>
                <TableCell align="right">{translate('Kullanan ürün')}</TableCell>
                <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((u) => (
                <TableRow key={u.id} hover>
                  <TableCell>{u.name}</TableCell>
                  <TableCell>{u.abbreviation}</TableCell>
                  <TableCell>{u.familyLabel}</TableCell>
                  <TableCell>{u.example}</TableCell>
                  <TableCell>{u.archived ? <StatusBadge status="locked" label={translate('Arşivli')} /> : u.builtin ? <StatusBadge status="ontrack" label={translate('Hazır')} /> : <StatusBadge status="info" label={translate('Özel')} />}</TableCell>
                  <TableCell align="right" sx={numCell}>
                    {u.productCount}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {data.canManage && !u.archived && (
                      <Button size="small" onClick={() => setEditing(u)}>
                        {translate('Düzenle')}
                      </Button>
                    )}
                    {data.canManage && !u.builtin && !u.archived && (
                      <Button size="small" color="error" onClick={() => setConfirm({ u, action: 'archive' })}>
                        {translate('Arşivle')}
                      </Button>
                    )}
                    {data.canManage && u.archived && (
                      <Button size="small" onClick={() => setConfirm({ u, action: 'restore' })}>
                        {translate('Geri al|arşiv')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </StackedTable>
      )}
      {editing && <UnitDialog unit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.action === 'archive' ? translate('Birim arşivlensin mi?') : translate('Birim geri alınsın mı?')}
          text={confirm.action === 'archive' ? translate('"{name}" birimi seçeneklerden kalkar; geçmiş kayıtlar değişmez. Ürünlerde kullanılan birim arşivlenemez.', { name: confirm.u.name }) : translate('"{name}" birimi yeniden seçilebilir olur.', { name: confirm.u.name })}
          confirmLabel={confirm.action === 'archive' ? translate('Arşivle') : translate('Geri al|arşiv')}
          danger={confirm.action === 'archive'}
          busy={act.isPending}
          error={act.error}
          onConfirm={() => act.mutate(confirm, { onSuccess: () => setConfirm(null) })}
          onClose={() => {
            act.reset();
            setConfirm(null);
          }}
        />
      )}
    </>
  );
}

// --- Kategoriler ve zayi nedenleri ---

function NamedDialog({ item, kind, businessId, data, onClose }: { item: NamedItem | null; kind: 'categories' | 'waste-reasons'; businessId: string; data?: NamedList; onClose(): void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [parentId, setParentId] = useState(item?.parentId ?? '');
  const parents = data?.maxDepth ? parentOptions(data.items, item, data.maxDepth) : [];
  // Üst grup yalnız sunucu biliyorsa ve değiştiyse gönderilir.
  const parent = data?.maxDepth && parentId !== (item?.parentId ?? '') ? { parentId: parentId || null } : {};
  const save = useAccountMutation((api, body: Record<string, unknown>) => (item ? api.patch(`/stock/${kind}/${item.id}`, body) : api.post(`/stock/${kind}`, body)), STOCK_INVALIDATE);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{item ? (kind === 'categories' ? data?.maxDepth ? translate('Kategoriyi düzenle') : translate('Kategori adını değiştir') : translate('Zayi nedeni adını değiştir')) : kind === 'categories' ? translate('Kategori ekle') : translate('Zayi nedeni ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={kind === 'categories' ? translate('Kategori adı') : translate('Zayi nedeni adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          {(parents.length > 0 || !!parentId) && (
            <TextField select size="small" label={translate('Üst grup')} value={parents.some((p) => p.id === parentId) ? parentId : ''} onChange={(e) => setParentId(e.target.value)} fullWidth helperText={translate('Üst grubu seçince altındaki bütün ürünler listelenir.')}>
              <MenuItem value="">{translate('Yok, en üstte')}</MenuItem>
              {parents.map((p) => (
                <MenuItem key={p.id} value={p.id} sx={groupIndent(p.level)}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || !name.trim()} onClick={() => save.mutate(item ? { name: name.trim(), ...parent } : { businessId, name: name.trim(), ...parent }, { onSuccess: onClose })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function NamedTab({ scope, kind }: { scope: StockScope; kind: 'categories' | 'waste-reasons' }) {
  const [archived, setArchived] = useState(false);
  const categories = useCategories(kind === 'categories' ? scope.businessId : undefined, archived);
  const reasons = useWasteReasons(kind === 'waste-reasons' ? scope.businessId : undefined, archived);
  const list = kind === 'categories' ? categories : reasons;
  const [editing, setEditing] = useState<NamedItem | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{ item: NamedItem; action: 'archive' | 'restore' } | null>(null);
  const act = useAccountMutation((api, v: { item: NamedItem; action: 'archive' | 'restore' }) => api.post(`/stock/${kind}/${v.item.id}/${v.action}`, {}), STOCK_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.post('/stock/categories/reorder', { businessId: scope.businessId, ids }), STOCK_INVALIDATE);
  const data = list.data;
  const active = (data?.items ?? []).filter((i) => !i.archived);
  const move = (item: NamedItem, by: -1 | 1) => {
    const ids = moveSibling(active, item.id, by);
    if (ids) reorder.mutate(ids);
  };
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <BusinessSelect scope={scope} />
          <ShowArchived value={archived} onChange={setArchived} />
        </Stack>
        {data?.canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {kind === 'categories' ? translate('Kategori ekle') : translate('Zayi nedeni ekle')}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {kind === 'categories'
          ? translate('Stok kategorileri ürün kartlarını gruplar ve işletmeye özeldir. Sıra, listelerde ve seçeneklerde kullanılır.')
          : translate('Zayi kaydı girilirken bu nedenlerden biri seçilir; zayi raporu nedenlere göre gruplanır.')}
      </Typography>
      {list.isPending && scope.businessId && <Loading />}
      <ErrorAlert error={list.error ?? reorder.error} />
      {data &&
        (data.items.length === 0 ? (
          <EmptyState title={kind === 'categories' ? translate('Henüz kategori yok') : translate('Henüz zayi nedeni yok')} text={kind === 'categories' ? translate('İlk kategori kaydını ekleyin.') : translate('İlk zayi nedeni kaydını ekleyin.')} />
        ) : (
          <StackedTable component={Card}>
            <Table size="small" aria-label={kind === 'categories' ? translate('Stok kategorileri') : translate('Zayi nedenleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ad')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell align="right">{kind === 'categories' ? translate('Ürün') : translate('Zayi kaydı')}</TableCell>
                  <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {groupTree(data.items).map((item) => (
                  <TableRow key={item.id} hover>
                    <TableCell sx={groupIndent(item.level)}>{item.name}</TableCell>
                    <TableCell>{item.archived ? <StatusBadge status="locked" label={translate('Arşivli')} /> : <StatusBadge status="ontrack" label={translate('Açık')} />}</TableCell>
                    <TableCell align="right" sx={numCell}>
                      {fmtQty((kind === 'categories' ? item.productCount : item.wasteCount) ?? 0)}
                      {(item.totalProductCount ?? 0) > (item.productCount ?? 0) && (
                        <Typography variant="caption" color="text.secondary" component="p">
                          {translate('altındakilerle {n}', { n: fmtQty(item.totalProductCount!) })}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {data.canManage && !item.archived && (
                        <>
                          {kind === 'categories' && (
                            <>
                              <Tooltip title={translate('Yukarı taşı')}>
                                <span>
                                  <IconButton size="small" aria-label={translate('{name}: yukarı taşı', { name: item.name })} disabled={reorder.isPending || !moveSibling(active, item.id, -1)} onClick={() => move(item, -1)}>
                                    <ArrowUpwardIcon fontSize="inherit" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title={translate('Aşağı taşı')}>
                                <span>
                                  <IconButton size="small" aria-label={translate('{name}: aşağı taşı', { name: item.name })} disabled={reorder.isPending || !moveSibling(active, item.id, 1)} onClick={() => move(item, 1)}>
                                    <ArrowDownwardIcon fontSize="inherit" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                            </>
                          )}
                          <Button size="small" onClick={() => setEditing(item)}>
                            {translate('Düzenle')}
                          </Button>
                          <Button size="small" color="error" onClick={() => setConfirm({ item, action: 'archive' })}>
                            {translate('Arşivle')}
                          </Button>
                        </>
                      )}
                      {data.canManage && item.archived && (
                        <Button size="small" onClick={() => setConfirm({ item, action: 'restore' })}>
                          {translate('Geri al|arşiv')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>
        ))}
      {editing && scope.businessId && <NamedDialog item={editing === 'new' ? null : editing} kind={kind} businessId={scope.businessId} data={data} onClose={() => setEditing(null)} />}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.action === 'archive' ? translate('Arşivlensin mi?') : translate('Geri alınsın mı?')}
          text={
            confirm.action === 'archive'
              ? kind === 'categories'
                ? translate('"{name}" kategorisi seçeneklerden kalkar. İçinde ürün olan kategori arşivlenemez.', { name: confirm.item.name })
                : translate('"{name}" nedeni yeni zayi kayıtlarında seçilemez; geçmiş kayıtlar değişmez.', { name: confirm.item.name })
              : translate('"{name}" yeniden seçilebilir olur.', { name: confirm.item.name })
          }
          confirmLabel={confirm.action === 'archive' ? translate('Arşivle') : translate('Geri al|arşiv')}
          danger={confirm.action === 'archive'}
          busy={act.isPending}
          error={act.error}
          onConfirm={() => act.mutate(confirm, { onSuccess: () => setConfirm(null) })}
          onClose={() => {
            act.reset();
            setConfirm(null);
          }}
        />
      )}
    </>
  );
}

export function StockSettingsPage() {
  const scope = useStockScope();
  const [tabRaw, setTab] = useUrlParam('sekme', 'depolar');
  // Eski sunucu hazır listeyi bilmez (404); sekme o zaman gösterilmez.
  const listError = useProductLists(scope.businessId).error;
  const tabs = listError instanceof ApiError && listError.status === 404 ? TABS.filter((x) => x.key !== 'listeler') : TABS;
  const tab = tabs.some((t) => t.key === tabRaw) ? tabRaw : 'depolar';
  return (
    <>
      <PageHeader title={translate('Stok tanımları')} subtitle={translate('Depolar, birimler, stok kategorileri, hazır listeler ve zayi nedenleri.')} />
      <Tabs data-tour="stok-tanim-sekmeler" value={tab} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Stok tanımları')}>
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={translate(t.label)} />
        ))}
      </Tabs>
      <ErrorAlert error={scope.list.error} />
      {tab === 'depolar' && <WarehousesTab scope={scope} />}
      {tab === 'birimler' && <UnitsTab />}
      {tab === 'kategoriler' && <NamedTab scope={scope} kind="categories" />}
      {tab === 'listeler' && <ListsTab scope={scope} />}
      {tab === 'nedenler' && <NamedTab scope={scope} kind="waste-reasons" />}
    </>
  );
}

export { branchLabel };
