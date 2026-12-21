/**
 * Reçeteler (50. aşama): kasadan satılan menü ürünleri ve yarı mamuller.
 * Menü ürünü kasadaki ürün anahtarıyla reçeteye bağlanır; reçete hammadde
 * satırlarından ve opsiyon gruplarından (zorunlu grupta varsayılan seçenek
 * maliyete girer) oluşur. Reçetesiz ürünler listede görünür ya da yok
 * sayılır. Reçete silinmez, arşivlenir.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Radio,
  Stack,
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
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, type LookupProduct, parseQty, stockQs, type UnitRef, useProductLookup } from '../../../lib/stock';
import {
  marginTone,
  type RecipeDetail,
  type RecipeKind,
  type RecipeRow,
  STOCK2_INVALIDATE,
  useRecipe,
  useRecipes,
  useSaleProducts,
} from '../../../lib/stock2';
import { BusinessSelect, ExportButtons, Filters, kurusOf, Money, MoneyField, numCell, ProductPicker, QtyField, SearchField, sortRows, SortCell, tlInput, unitsOfFamily, useSort, useStockScope, useUrlParam } from './common';

const STATUS_LABEL: Record<RecipeRow['status'], string> = { RECIPE: 'Reçeteli', MISSING: 'Reçetesiz', IGNORED: 'Yok sayılıyor', OPTION: 'Opsiyon olarak eşli' };
const STATUS_TONE = { RECIPE: 'ahead', MISSING: 'behind', IGNORED: 'info', OPTION: 'info' } as const;

// ---------------------------------------------------------------------------
// Düzenleyici
// ---------------------------------------------------------------------------

interface LineDraft {
  locked?: boolean;
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
}
interface OptionDraft {
  key: number;
  name: string;
  saleKey: string | null;
  saleName: string | null;
  isDefault: boolean;
  extraPrice: string;
  lines: LineDraft[];
}
interface GroupDraft {
  key: number;
  name: string;
  required: boolean;
  options: OptionDraft[];
}

let seq = 0;
const line = (l?: { productId: string; quantity: number; unitId: string }): LineDraft => ({ key: ++seq, locked: !!l, productId: l?.productId ?? '', quantity: l ? String(l.quantity).replace('.', ',') : '', unitId: l?.unitId ?? '' });
const option = (isDefault = false): OptionDraft => ({ key: ++seq, name: '', saleKey: null, saleName: null, isDefault, extraPrice: '', lines: [line()] });
const group = (): GroupDraft => ({ key: ++seq, name: '', required: true, options: [option(true), option()] });

/** Ürün satırları: ürün, miktar, birim. Satır sayısı 1'den azsa boş satır eklenir. */
function LinesEditor(props: { catalog?: boolean; lines: LineDraft[]; onChange(lines: LineDraft[]): void; products: LookupProduct[]; units: UnitRef[]; label: string; exclude?: string }) {
  const [remove, setRemove] = useState<LineDraft>();
  const drop = (l: LineDraft) => props.onChange(props.lines.length > 1 ? props.lines.filter(x => x.key !== l.key) : [line()]);
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const products = props.exclude ? props.products.filter((p) => p.id !== props.exclude) : props.products;
  return (
    <Stack spacing={1} role="group" aria-label={props.label}>
      <ConfirmDialog open={!!remove} title="Malzeme çıkarılsın mı?" text={(products.find(p => p.id === remove?.productId)?.name ?? 'Malzeme') + ' reçeteden çıkarılacak. Değişiklik kaydettiğinizde uygulanır.'}
        confirmLabel="Satırı sil" onClose={() => setRemove(undefined)} onConfirm={() => { if (remove) drop(remove); setRemove(undefined); }} />
      {props.lines.map((l, i) => {
        const p = products.find((x) => x.id === l.productId);
        const options = p ? unitsOfFamily(props.units, p.family, p.displayUnitId ?? p.unitId) : [];
        return (
          <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr 40px', md: 'minmax(220px, 3fr) 120px 110px 40px' } }}>
            <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
              <ProductPicker
                products={products}
                disabled={props.catalog && l.locked}
                value={l.productId}
                onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '' })}
                label={`${props.label}: ${i + 1}. malzeme`}
                fullWidth
              />
            </Box>
            <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => set(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${props.label}: ${i + 1}. satır miktar` } }} />
            <TextField select size="small" label="Birim" value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => set(l.key, { unitId: e.target.value })} disabled={!p}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
            <IconButton size="small" aria-label={`${props.label}: ${i + 1}. satırı sil`} onClick={() => props.catalog && l.productId ? setRemove(l) : drop(l)} sx={{ mt: 0.25 }}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Box>
        );
      })}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => props.onChange([...props.lines, line()])} disabled={props.lines.length >= 60}>
          Malzeme ekle
        </Button>
      </Box>
    </Stack>
  );
}

export type RecipeTarget = Target;
type Target = { catalog?: boolean; kind: RecipeKind; recipeId: string | null; productKey?: string | null; name?: string; category?: string | null; stockProductId?: string | null; salePrice?: number | null };

/** D1b: satış kataloğunun ürün sayfası da bu pencereyi kullanır (reçete satırları üründen düzenlenir). */
export function RecipeDialog({ target, businessId, onClose }: { target: Target; businessId: string; onClose(): void }) {
  const existing = useRecipe(target.recipeId);
  if (target.recipeId && existing.isPending) {
    return (
      <Dialog open onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle>Reçete</DialogTitle>
        <DialogContent>
          <Loading rows={3} />
        </DialogContent>
      </Dialog>
    );
  }
  return <RecipeForm target={target} businessId={businessId} recipe={existing.data ?? null} loadError={existing.error} onClose={onClose} />;
}

function RecipeForm({ target, businessId, recipe, loadError, onClose }: { target: Target; businessId: string; recipe: RecipeDetail | null; loadError: unknown; onClose(): void }) {
  const kind = recipe?.kind ?? target.kind;
  const lookup = useProductLookup(businessId);
  const products = useMemo(() => lookup.data?.items ?? [], [lookup.data]);
  const units = lookup.data?.units ?? [];
  const [name, setName] = useState(recipe?.name ?? target.name ?? '');
  const [category, setCategory] = useState(recipe?.category ?? target.category ?? '');
  const [salePrice, setSalePrice] = useState(tlInput(recipe?.salePrice ?? null));
  const [yieldQty, setYieldQty] = useState(recipe ? String(recipe.yieldQuantity).replace('.', ',') : '1');
  const [explode, setExplode] = useState(recipe?.explodeOnSale ?? true);
  const [note, setNote] = useState(recipe?.note ?? '');
  const [stockProductId, setStockProductId] = useState(recipe?.stockProductId ?? target.stockProductId ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() => (recipe?.lines.length ? recipe.lines.map((l) => line(l)) : [line()]));
  const [groups, setGroups] = useState<GroupDraft[]>(() =>
    (recipe?.groups ?? []).map((g) => ({
      key: ++seq,
      name: g.name,
      required: g.required,
      options: g.options.map((o) => ({ key: ++seq, name: o.name, saleKey: o.saleKey, saleName: o.saleName, isDefault: o.isDefault, extraPrice: tlInput(o.extraPrice || null), lines: o.lines.length ? o.lines.map((l) => line(l)) : [line()] })),
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const [saleQ, setSaleQ] = useState('');
  const saleProducts = useSaleProducts(businessId, saleQ, kind === 'MENU' && groups.length > 0);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (recipe ? api.put<RecipeDetail>(`/stock/recipes/${recipe.id}`, body) : api.post<RecipeDetail>('/stock/recipes', body)),
    STOCK2_INVALIDATE,
  );
  const setGroup = (key: number, patch: Partial<GroupDraft>) => setGroups((all) => all.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  const setOption = (gk: number, ok: number, patch: Partial<OptionDraft>) =>
    setGroups((all) =>
      all.map((g) =>
        g.key !== gk
          ? g
          : { ...g, options: g.options.map((o) => (o.key === ok ? { ...o, ...patch } : patch.isDefault ? { ...o, isDefault: false } : o)) },
      ),
    );

  const linesOut = (list: LineDraft[], where: string): { productId: string; quantity: number; unitId: string }[] | string => {
    const out = [];
    for (const [i, l] of list.filter((x) => x.productId).entries()) {
      const pname = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
      const q = parseQty(l.quantity);
      if (!q || q <= 0) return `${where}: ${pname} için miktarı sıfırdan büyük bir sayı olarak girin.`;
      if (!l.unitId) return `${where}: ${pname} için birimi seçin.`;
      out.push({ productId: l.productId, quantity: q, unitId: l.unitId });
    }
    return out;
  };

  const submit = () => {
    if (!name.trim() && kind === 'MENU') return setError('Ürün adını yazın.');
    if (kind === 'SEMI' && !recipe && !stockProductId) return setError('Reçetesi yazılan yarı mamul kartını seçin.');
    const main = linesOut(lines, 'Ana malzemeler');
    if (typeof main === 'string') return setError(main);
    const groupsOut = [];
    for (const g of groups) {
      if (!g.name.trim()) return setError('Her opsiyon grubuna ad verin.');
      const opts = [];
      for (const o of g.options) {
        if (!o.name.trim()) return setError(`${g.name}: her seçeneğe ad verin.`);
        const ol = linesOut(o.lines, `${g.name} / ${o.name}`);
        if (typeof ol === 'string') return setError(ol);
        const extra = o.extraPrice.trim() ? kurusOf(o.extraPrice) : 0;
        if (extra === null) return setError(`${g.name} / ${o.name}: ek fiyat geçerli bir tutar olmalı.`);
        opts.push({ name: o.name.trim(), saleKey: o.saleKey, isDefault: o.isDefault, extraPrice: extra, lines: ol });
      }
      if (opts.length === 0) return setError(`${g.name}: en az bir seçenek ekleyin.`);
      if (g.required && !opts.some((o) => o.isDefault)) return setError(`${g.name}: zorunlu grupta maliyete girecek varsayılan seçeneği işaretleyin.`);
      groupsOut.push({ name: g.name.trim(), required: g.required, options: opts });
    }
    let price: number | null = null;
    if (salePrice.trim()) {
      price = kurusOf(salePrice);
      if (price === null) return setError('Satış fiyatı geçerli bir tutar olmalı.');
    }
    const yq = parseQty(yieldQty);
    if (kind === 'SEMI' && (!yq || yq <= 0)) return setError('Verim miktarını sıfırdan büyük bir sayı olarak girin.');
    setError(null);
    const body: Record<string, unknown> = {
      ...(recipe ? {} : { businessId, kind, ...(kind === 'MENU' ? { productKey: target.productKey ?? undefined } : { stockProductId }) }),
      ...(kind === 'MENU' ? { name: name.trim(), category: category.trim() || null, salePrice: price } : { yieldQuantity: yq, explodeOnSale: explode }),
      note: note.trim() || null,
      lines: main,
      groups: kind === 'MENU' ? groupsOut : [],
    };
    save.mutate(body, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{recipe ? `Reçete: ${recipe.name}` : kind === 'MENU' ? 'Menü ürünü reçetesi' : 'Yarı mamul reçetesi'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={loadError ?? lookup.error} />
        {lookup.isPending ? (
          <Loading rows={3} />
        ) : (
          <Stack spacing={2.5} sx={{ mt: 0.5 }}>
            {kind === 'MENU' ? (
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField size="small" label="Ürün adı" value={name} onChange={(e) => setName(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 160 } }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField size="small" label="Kategori" value={category} onChange={(e) => setCategory(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 100 } }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <MoneyField label="Satış fiyatı" value={salePrice} onChange={setSalePrice} fullWidth helperText={recipe?.effectiveSalePrice && recipe.salePrice === null ? `Kasadaki son fiyat: ${fmtMoney(recipe.effectiveSalePrice)}` : 'Boşsa kasadaki son fiyat'} />
                </Grid>
              </Grid>
            ) : (
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  {recipe ? (
                    <TextField size="small" label="Yarı mamul" value={recipe.name} fullWidth disabled />
                  ) : (
                    <ProductPicker products={products} value={stockProductId} onChange={(p) => setStockProductId(p?.id ?? '')} label="Yarı mamul kartı" required fullWidth />
                  )}
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <QtyField label="Verim" value={yieldQty} onChange={setYieldQty} unit={recipe?.stockProductUnit ?? units.find((u) => u.id === products.find((p) => p.id === stockProductId)?.unitId)?.abbreviation} fullWidth required />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <FormControlLabel control={<Checkbox checked={explode} onChange={(e) => setExplode(e.target.checked)} />} label="Satışta malzemelerinden düş" />
                </Grid>
              </Grid>
            )}
            <div>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {kind === 'MENU' ? 'Ana malzemeler' : 'Malzemeler (verim miktarı için)'}
              </Typography>
              <LinesEditor catalog={target.catalog} lines={lines} onChange={setLines} products={products} units={units} label="Ana malzemeler" exclude={recipe?.stockProductId ?? (stockProductId || undefined)} />
            </div>
            {kind === 'MENU' && (
              <div>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                  <Typography variant="subtitle2">Opsiyon grupları</Typography>
                  <Button size="small" startIcon={<AddIcon />} onClick={() => setGroups((all) => [...all, group()])} disabled={groups.length >= 10}>
                    Grup ekle
                  </Button>
                </Stack>
                {groups.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Süt seçimi, boy, ekstra şurup gibi seçenekler için grup ekleyin. Zorunlu grubun varsayılan seçeneği maliyete girer; kasadan ayrı satır olarak gelen seçenek o satırla eşlenir.
                  </Typography>
                )}
                <Stack spacing={2}>
                  {groups.map((g, gi) => (
                    <Card key={g.key} variant="outlined" sx={{ p: 2 }} role="group" aria-label={`${gi + 1}. opsiyon grubu`}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
                        <TextField size="small" label="Grup adı" value={g.name} onChange={(e) => setGroup(g.key, { name: e.target.value })} sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
                        <FormControlLabel control={<Checkbox checked={g.required} onChange={(e) => setGroup(g.key, { required: e.target.checked })} />} label="Zorunlu" />
                        <Button size="small" color="error" onClick={() => setGroups((all) => all.filter((x) => x.key !== g.key))}>
                          Grubu kaldır
                        </Button>
                      </Stack>
                      <Stack spacing={1.5} divider={<Divider flexItem />}>
                        {g.options.map((o, oi) => (
                          <Box key={o.key}>
                            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1 }}>
                              <TextField size="small" label="Seçenek" value={o.name} onChange={(e) => setOption(g.key, o.key, { name: e.target.value })} sx={{ minWidth: 160 }} slotProps={{ htmlInput: { maxLength: 80, 'aria-label': `${g.name || `${gi + 1}. grup`}: ${oi + 1}. seçenek adı` } }} />
                              <Autocomplete
                                size="small"
                                sx={{ minWidth: 220, flex: 1 }}
                                options={saleProducts.data?.items ?? []}
                                value={o.saleKey ? { key: o.saleKey, name: o.saleName ?? o.saleKey, category: null, price: null, quantity: 0 } : null}
                                isOptionEqualToValue={(a, b) => a.key === b.key}
                                getOptionLabel={(s) => s.name}
                                onInputChange={(_, v) => setSaleQ(v)}
                                onChange={(_, v) => setOption(g.key, o.key, { saleKey: v?.key ?? null, saleName: v?.name ?? null })}
                                renderInput={(params) => <TextField {...params} label="Kasadaki satır (isteğe bağlı)" />}
                                noOptionsText="Kasadan gelen ürün bulunamadı"
                              />
                              <MoneyField label="Ek fiyat" value={o.extraPrice} onChange={(extraPrice) => setOption(g.key, o.key, { extraPrice })} sx={{ width: 130 }} />
                              <FormControlLabel control={<Radio checked={o.isDefault} onChange={() => setOption(g.key, o.key, { isDefault: true })} />} label="Varsayılan" />
                              <IconButton size="small" aria-label={`${oi + 1}. seçeneği kaldır`} disabled={g.options.length === 1} onClick={() => setGroup(g.key, { options: g.options.filter((x) => x.key !== o.key) })}>
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                            <LinesEditor catalog={target.catalog} lines={o.lines} onChange={(ls) => setOption(g.key, o.key, { lines: ls })} products={products} units={units} label={`${g.name || `${gi + 1}. grup`} / ${o.name || `${oi + 1}. seçenek`}`} />
                          </Box>
                        ))}
                      </Stack>
                      <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setGroup(g.key, { options: [...g.options, option()] })} disabled={g.options.length >= 20}>
                        Seçenek ekle
                      </Button>
                    </Card>
                  ))}
                </Stack>
              </div>
            )}
            <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
            {recipe?.cost && (
              <Alert severity={recipe.cost.incomplete ? 'warning' : 'info'}>
                Kayıtlı maliyet: {fmtMoney(recipe.cost.cost)}
                {recipe.cost.max !== recipe.cost.min ? ` (opsiyonlarla ${fmtMoney(recipe.cost.min)} – ${fmtMoney(recipe.cost.max)})` : ''}
                {recipe.cost.margin !== null ? ` · Marj %${recipe.cost.margin.toLocaleString('tr-TR')}` : ''}
                {recipe.cost.incomplete ? ` · Alış fiyatı olmayan malzeme: ${recipe.cost.missing.join(', ')}` : ''}
                {recipe.updatedByName ? ` · Son değişiklik: ${recipe.updatedByName}, ${fmtDateTime(recipe.updatedAt)}` : ''}
              </Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || lookup.isPending}>
          Reçeteyi kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

const SORT_KEYS = ['name', 'status', 'cost', 'salePrice', 'margin', 'sold'] as const;

export function StockRecipesPage() {
  const scope = useStockScope();
  const [kindRaw, setKind] = useUrlParam('tur', 'MENU');
  const kind: RecipeKind = kindRaw === 'SEMI' ? 'SEMI' : 'MENU';
  const [status, setStatus] = useUrlParam('durum', 'all');
  const [q, setQ] = useUrlParam('ara');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const archived = archivedRaw === '1';
  const filter = { businessId: scope.businessId, kind, status: status === 'all' ? undefined : status, q: q.trim(), archived };
  const list = useRecipes(filter);
  const [editing, setEditing] = useState<Target | null>(null);
  const [archiving, setArchiving] = useState<RecipeRow | null>(null);
  const [sort, onSort] = useSort(SORT_KEYS, { key: 'sold', dir: 'desc' });
  const ignore = useAccountMutation((api, v: { row: RecipeRow; ignored: boolean }) => api.post('/stock/recipes/ignore', { businessId: scope.businessId, productKey: v.row.productKey, name: v.row.name, ignored: v.ignored }), STOCK2_INVALIDATE);
  const toggleArchive = useAccountMutation((api, row: RecipeRow) => api.post(`/stock/recipes/${row.recipeId}/${row.archived ? 'restore' : 'archive'}`), STOCK2_INVALIDATE);
  const data = list.data;
  const rows = sortRows(data?.items ?? [], sort, (r, k) =>
    k === 'name' ? r.name : k === 'status' ? r.status : k === 'cost' ? r.cost : k === 'salePrice' ? r.salePrice : k === 'margin' ? r.margin : r.soldQuantity,
  );
  const canManage = !!data?.canManage;
  const open = (r: RecipeRow) => setEditing({ kind: r.kind, recipeId: r.recipeId, productKey: r.productKey, name: r.name, category: r.category, stockProductId: r.stockProductId, salePrice: r.salePrice });

  return (
    <>
      <PageHeader
        title="Reçeteler"
        subtitle="Kasadan satılan ürünün hangi malzemeden ne kadar harcadığı. Satıştan stok düşümü ve maliyet hesabı reçeteyle yapılır."
        action={
          canManage && (
            <Button data-tour="stok-recete-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ kind, recipeId: null })}>
              {kind === 'MENU' ? 'Reçete ekle' : 'Yarı mamul reçetesi ekle'}
            </Button>
          )
        }
      />
      <Tabs data-tour="stok-recete-sekmeler" value={kind} onChange={(_, v: RecipeKind) => setKind(v)} sx={{ mb: 2 }} aria-label="Reçete türü">
        <Tab value="MENU" label="Menü ürünleri" />
        <Tab value="SEMI" label="Yarı mamuller" />
      </Tabs>
      <Filters>
        <BusinessSelect scope={scope} />
        <TextField data-tour="stok-recete-durum" select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="all">Hepsi</MenuItem>
          <MenuItem value="recipe">Reçeteli</MenuItem>
          <MenuItem value="missing">Reçetesiz</MenuItem>
          {kind === 'MENU' && <MenuItem value="ignored">Yok sayılan</MenuItem>}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Ürün ya da kategori" />
        <FormControlLabel control={<Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked ? '1' : '')} />} label="Arşivdekiler" />
      </Filters>
      {list.isPending && scope.businessId && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error ?? ignore.error ?? toggleArchive.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Ürün" value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Reçeteli" value={data.total.withRecipe} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Reçetesiz" value={data.total.missing} note={kind === 'MENU' ? 'Satışta stoktan düşülmez' : undefined} />
            </Grid>
            {kind === 'MENU' && (
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label="Yok sayılan" value={data.total.ignored} />
              </Grid>
            )}
          </Grid>
          <Stack data-tour="stok-recete-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/recipes/export${stockQs(filter)}`} name="receteler" disabled={data.items.length === 0} />
          </Stack>
          {rows.length === 0 ? (
            <EmptyState
              title={kind === 'MENU' ? 'Listelenecek ürün yok' : 'Yarı mamul kartı yok'}
              text={
                kind === 'MENU'
                  ? 'Kasadan satış geldikçe satılan ürünler burada reçetesiz olarak görünür. Satış gelmeden de reçete ekleyebilirsiniz.'
                  : 'Ürün kartlarında türü "Yarı mamul" olan kart açın; reçetesi buradan yazılır.'
              }
            />
          ) : (
            <TableContainer component={Card}>
              <Table data-tour="stok-recete-tablo" size="small" aria-label="Reçeteler">
                <TableHead>
                  <TableRow>
                    <SortCell id="name" sort={sort} onSort={onSort}>
                      Ürün
                    </SortCell>
                    <SortCell id="status" sort={sort} onSort={onSort}>
                      Durum
                    </SortCell>
                    <TableCell align="right">Malzeme</TableCell>
                    <SortCell id="cost" sort={sort} onSort={onSort} align="right">
                      Maliyet
                    </SortCell>
                    {kind === 'MENU' && (
                      <>
                        <SortCell id="salePrice" sort={sort} onSort={onSort} align="right">
                          Satış fiyatı
                        </SortCell>
                        <SortCell id="margin" sort={sort} onSort={onSort} align="right">
                          Marj
                        </SortCell>
                        <SortCell id="sold" sort={sort} onSort={onSort} align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          90 gün satış
                        </SortCell>
                      </>
                    )}
                    {kind === 'SEMI' && <TableCell align="right">Verim</TableCell>}
                    {canManage && <TableCell align="right">İşlem</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.key} hover sx={{ cursor: canManage || r.recipeId ? 'pointer' : 'default' }} onClick={() => (canManage || r.recipeId) && r.status !== 'IGNORED' && open(r)}>
                      <TableCell>
                        {r.name}
                        {r.category && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.category}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={STATUS_TONE[r.status]} label={STATUS_LABEL[r.status]} />
                        {r.incomplete && (
                          <Typography variant="caption" color="warning.main" display="block">
                            Fiyatı olmayan malzeme var
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.lineCount}
                        {r.groupCount ? ` + ${r.groupCount} grup` : ''}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={r.cost} />
                        {r.costMax !== null && r.costMin !== null && r.costMax !== r.costMin && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {fmtMoney(r.costMin)} – {fmtMoney(r.costMax)}
                          </Typography>
                        )}
                      </TableCell>
                      {kind === 'MENU' && (
                        <>
                          <TableCell align="right" sx={numCell}>
                            <Money v={r.salePrice} />
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            {r.margin === null ? '–' : <StatusBadge status={marginTone(r.margin)} label={`%${r.margin.toLocaleString('tr-TR')}`} />}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                            {fmtQty(r.soldQuantity)}
                          </TableCell>
                        </>
                      )}
                      {kind === 'SEMI' && (
                        <TableCell align="right" sx={numCell}>
                          {r.yieldQuantity === null ? '–' : `${fmtQty(r.yieldQuantity)} ${r.unit ?? ''}`}
                        </TableCell>
                      )}
                      {canManage && (
                        <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ whiteSpace: 'nowrap' }}>
                          {r.kind === 'MENU' && r.productKey && r.status !== 'RECIPE' && r.status !== 'OPTION' && (
                            <Button size="small" disabled={ignore.isPending} onClick={() => ignore.mutate({ row: r, ignored: r.status !== 'IGNORED' })} aria-label={`${r.name}: ${r.status === 'IGNORED' ? 'yok saymayı kaldır' : 'yok say'}`}>
                              {r.status === 'IGNORED' ? 'Geri al' : 'Yok say'}
                            </Button>
                          )}
                          {r.recipeId && r.status === 'RECIPE' && (
                            <Button size="small" onClick={() => setArchiving(r)} aria-label={`${r.name}: ${r.archived ? 'arşivden çıkar' : 'arşivle'}`}>
                              {r.archived ? 'Arşivden çıkar' : 'Arşivle'}
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {editing && scope.businessId && <RecipeDialog target={editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={archiving?.archived ? 'Reçeteyi arşivden çıkar' : 'Reçeteyi arşivle'}
        text={
          archiving?.archived
            ? `${archiving?.name} reçetesi yeniden geçerli olur; bundan sonraki satışlarda stoktan düşülür.`
            : `${archiving?.name ?? ''} reçetesi arşivlenir; bundan sonraki satışlarda stoktan düşülmez, maliyet listesinden çıkar. Geçmiş düşümler ve maliyet geçmişi kalır; reçeteyi arşivden geri alabilirsiniz.`
        }
        confirmLabel={archiving?.archived ? 'Arşivden çıkar' : 'Arşivle'}
        busy={toggleArchive.isPending}
        error={toggleArchive.error}
        onConfirm={() => archiving && toggleArchive.mutate(archiving, { onSuccess: () => setArchiving(null) })}
        onClose={() => {
          toggleArchive.reset();
          setArchiving(null);
        }}
      />
    </>
  );
}
