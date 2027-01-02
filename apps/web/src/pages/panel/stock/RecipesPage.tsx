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
  Chip,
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
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { useMemo, useRef, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDateTime, fmtMoney, fmtPct } from '../../../lib/format';
import { useDebounced } from '../../../lib/useDebounced';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, type LookupProduct, parseQty, stockQs, type UnitRef, useProductLookup } from '../../../lib/stock';
import {
  marginTone,
  type RecipeDetail,
  type RecipeKind,
  type RecipeRow,
  type SaleProduct,
  STOCK2_INVALIDATE,
  useRecipe,
  useRecipes,
  useSaleProducts,
} from '../../../lib/stock2';
import { BusinessSelect, ExportButtons, Filters, kurusOf, Money, MoneyField, numCell, ProductPicker, QtyField, SearchField, sortRows, SortCell, tlInput, unitsOfFamily, useSort, useStockScope, useUrlParam } from './common';
import { ExtraCostFields, extraDraft, extrasOut, knowsWasteQuantity, NetGross, recipeLineDelete, recipeLineGrid, RecipeTrial, type WasteDraft, wasteDraft, WasteField, wasteOut } from './recipeCosts';
import { currentLocale, t, tx } from '../../../i18n';

const STATUS_LABEL: Record<RecipeRow['status'], string> = { RECIPE: tx('Reçeteli'), MISSING: tx('Reçetesiz'), IGNORED: tx('Yok sayılıyor'), OPTION: tx('Opsiyon olarak eşli') };
const STATUS_TONE = { RECIPE: 'ahead', MISSING: 'behind', IGNORED: 'info', OPTION: 'info' } as const;

// ---------------------------------------------------------------------------
// Düzenleyici
// ---------------------------------------------------------------------------

interface LineDraft extends WasteDraft {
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
const line = (l?: { productId: string; quantity: number; unitId: string; wastePercent?: number; wasteQuantity?: number }): LineDraft => ({ key: ++seq, locked: !!l, productId: l?.productId ?? '', quantity: l ? String(l.quantity).replace('.', ',') : '', unitId: l?.unitId ?? '', ...wasteDraft(l) });
const option = (isDefault = false): OptionDraft => ({ key: ++seq, name: '', saleKey: null, saleName: null, isDefault, extraPrice: '', lines: [line()] });
const group = (): GroupDraft => ({ key: ++seq, name: '', required: true, options: [option(true), option()] });

/** Ürün satırları: ürün, miktar, birim. Satır sayısı 1'den azsa boş satır eklenir. */
function LinesEditor(props: { catalog?: boolean; lines: LineDraft[]; onChange(lines: LineDraft[]): void; products: LookupProduct[]; units: UnitRef[]; label: string; exclude?: string; wasteQuantity?: boolean }) {
  const [remove, setRemove] = useState<LineDraft>();
  const drop = (l: LineDraft) => props.onChange(props.lines.length > 1 ? props.lines.filter(x => x.key !== l.key) : [line()]);
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const products = props.exclude ? props.products.filter((p) => p.id !== props.exclude) : props.products;
  return (
    <Stack spacing={1} role="group" aria-label={props.label}>
      <ConfirmDialog open={!!remove} title={t('Malzeme çıkarılsın mı?')} text={(products.find(p => p.id === remove?.productId)?.name ?? t('Malzeme')) + t(' reçeteden çıkarılacak. Değişiklik kaydettiğinizde uygulanır.')}
        confirmLabel={t('Satırı sil')} onClose={() => setRemove(undefined)} onConfirm={() => { if (remove) drop(remove); setRemove(undefined); }} />
      {props.lines.map((l, i) => {
        const p = products.find((x) => x.id === l.productId);
        const options = p ? unitsOfFamily(props.units, p.family, p.displayUnitId ?? p.unitId) : [];
        const unit = options.find((u) => u.id === l.unitId)?.abbreviation ?? '';
        return (
          <Box key={l.key} sx={recipeLineGrid}>
            <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
              <ProductPicker
                products={products}
                disabled={props.catalog && l.locked}
                value={l.productId}
                onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '' })}
                label={t('{label}: {sira}. malzeme', { label: props.label, sira: i + 1 })}
                fullWidth
              />
            </Box>
            <QtyField label={t('Miktar')} value={l.quantity} onChange={(quantity) => set(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': t('{label}: {sira}. satır miktar', { label: props.label, sira: i + 1 }) } }} />
            <TextField select size="small" label={t('Birim')} value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => set(l.key, { unitId: e.target.value })} disabled={!p}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
            <WasteField value={l} quantity={l.quantity} onChange={({ waste, wasteIn }) => set(l.key, { waste, wasteIn })} disabled={!p} unit={props.wasteQuantity === false ? undefined : unit || t('Birim')} label={l.wasteIn === 'percent' ? t('{label}: {sira}. satır fire (%)', { label: props.label, sira: i + 1 }) : t('{label}: {sira}. satır fire ({birim})', { label: props.label, sira: i + 1, birim: unit })} />
            <IconButton aria-label={t('{label}: {sira}. satırı sil', { label: props.label, sira: i + 1 })} onClick={() => props.catalog && l.productId ? setRemove(l) : drop(l)} sx={recipeLineDelete}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
            <NetGross quantity={l.quantity} waste={l} unit={unit} />
          </Box>
        );
      })}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => props.onChange([...props.lines, line()])} disabled={props.lines.length >= 60}>
          {t('Malzeme ekle')}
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
        <DialogTitle>{t('Reçete')}</DialogTitle>
        <DialogContent>
          <Loading rows={3} />
        </DialogContent>
      </Dialog>
    );
  }
  return <RecipeForm target={target} businessId={businessId} recipe={existing.data ?? null} loadError={existing.error} onClose={onClose} />;
}

function menuFirst(items: SaleProduct[] = []) {
  return [...items].sort((a, b) => Number(b.onMenu === true) - Number(a.onMenu === true));
}

function RecipeForm({ target, businessId, recipe, loadError, onClose }: { target: Target; businessId: string; recipe: RecipeDetail | null; loadError: unknown; onClose(): void }) {
  const kind = recipe?.kind ?? target.kind;
  const lookup = useProductLookup(businessId);
  const products = useMemo(() => lookup.data?.items ?? [], [lookup.data]);
  const units = lookup.data?.units ?? [];
  const [name, setName] = useState(recipe?.name ?? target.name ?? '');
  const chooseProduct = kind === 'MENU' && !recipe && !target.productKey && !target.catalog;
  const [picked, setPicked] = useState<SaleProduct | null>(null);
  const query = name.trim().slice(0, 80);
  const settled = useDebounced(query);
  const menu = useSaleProducts(businessId, settled, chooseProduct && !picked);
  const looking = query !== settled || menu.isFetching || menu.isPlaceholderData;
  const options = looking || menu.isError ? [] : menuFirst(menu.data?.items);
  const normalizeName = (text: string) => text.trim().normalize().toLocaleLowerCase('tr-TR');
  const exact = options.filter(item => normalizeName(item.name) === normalizeName(name));
  // Sunucu en fazla 200 sonuç döndürüyor. Kesilmiş listede tek eşleşme garanti değil.
  const match = picked ?? (exact.length === 1 && options.length < 200 ? exact[0] : null);
  const ambiguous = chooseProduct && !match && (exact.length > 0 || options.length >= 200);
  const checking = chooseProduct && !picked && !!query && (looking || menu.isError);
  const [categoryOverride, setCategory] = useState<string | undefined>(recipe?.category ?? target.category ?? undefined);
  const category = categoryOverride ?? match?.category ?? '';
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
  const [extras, setExtras] = useState(() => extraDraft(recipe));
  const wasteQuantity = knowsWasteQuantity(recipe ? [...recipe.lines, ...recipe.groups.flatMap((g) => g.options.flatMap((o) => o.lines))] : []);
  const [error, setError] = useState<string | null>(null);
  const [saleQ, setSaleQ] = useState('');
  const saleProducts = useSaleProducts(businessId, saleQ, kind === 'MENU' && groups.length > 0);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (recipe ? api.put<RecipeDetail>(`/stock/recipes/${recipe.id}`, body) : api.post<RecipeDetail>('/stock/recipes', body)),
    STOCK2_INVALIDATE,
  );
  const draft = useFormDraft({
    form: recipe ? null : ['recete', businessId, kind, target.productKey ?? target.stockProductId ?? ''].join('.'),
    value: lines.some((l) => l.productId) || groups.length || note.trim() ? { name, picked, categoryOverride, salePrice, yieldQty, explode, note, stockProductId, lines, groups, extras } : null,
    save,
    restore: (v) => {
      const fresh = (list: LineDraft[]) => list.map((l) => ({ ...l, key: ++seq }));
      setName(v.name);
      setPicked(v.picked);
      setCategory(v.categoryOverride);
      setSalePrice(v.salePrice);
      setYieldQty(v.yieldQty);
      setExplode(v.explode);
      setNote(v.note);
      setStockProductId(v.stockProductId);
      setLines(fresh(v.lines));
      setGroups(v.groups.map((g) => ({ ...g, key: ++seq, options: g.options.map((o) => ({ ...o, key: ++seq, lines: fresh(o.lines) })) })));
      setExtras(v.extras);
    },
  });
  const setGroup = (key: number, patch: Partial<GroupDraft>) => setGroups((all) => all.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  const setOption = (gk: number, ok: number, patch: Partial<OptionDraft>) =>
    setGroups((all) =>
      all.map((g) =>
        g.key !== gk
          ? g
          : { ...g, options: g.options.map((o) => (o.key === ok ? { ...o, ...patch } : patch.isDefault ? { ...o, isDefault: false } : o)) },
      ),
    );

  const linesOut = (list: LineDraft[], where: string): { productId: string; quantity: number; unitId: string; wastePercent: number; wasteQuantity?: number }[] | string => {
    const out = [];
    for (const [i, l] of list.filter((x) => x.productId).entries()) {
      const pname = products.find((p) => p.id === l.productId)?.name ?? t('{sira}. satır', { sira: i + 1 });
      const q = parseQty(l.quantity);
      if (!q || q <= 0) return t('{where}: {pname} için miktarı sıfırdan büyük bir sayı olarak girin.', { where, pname });
      if (!l.unitId) return t('{where}: {pname} için birimi seçin.', { where, pname });
      const waste = wasteOut(l, wasteQuantity);
      if (!waste) return l.wasteIn === 'percent' ? t('{where}: {pname} için fire oranını 0 ile 95 arasında girin.', { where, pname }) : t('{where}: {pname} için fire miktarını sayı olarak girin.', { where, pname });
      out.push({ productId: l.productId, quantity: q, unitId: l.unitId, ...waste });
    }
    return out;
  };

  /** Gönderilecek içerik; eksikse ileti. Kayıt ve deneme aynı içeriği kullanır. */
  const build = (): Record<string, unknown> | string => {
    if (!name.trim() && kind === 'MENU') return t('Ürün adını yazın.');
    if (checking || ambiguous) return t('Ürün seçin.');
    if (kind === 'SEMI' && !recipe && !stockProductId) return t('Reçetesi yazılan yarı mamul kartını seçin.');
    const main = linesOut(lines, t('Ana malzemeler'));
    if (typeof main === 'string') return main;
    const groupsOut = [];
    for (const g of groups) {
      if (!g.name.trim()) return t('Her opsiyon grubuna ad verin.');
      const opts = [];
      for (const o of g.options) {
        if (!o.name.trim()) return t('{name}: her seçeneğe ad verin.', { name: g.name });
        const ol = linesOut(o.lines, `${g.name} / ${o.name}`);
        if (typeof ol === 'string') return ol;
        const extra = o.extraPrice.trim() ? kurusOf(o.extraPrice) : 0;
        if (extra === null) return t('{name} / {name2}: ek fiyat geçerli bir tutar olmalı.', { name: g.name, name2: o.name });
        opts.push({ name: o.name.trim(), saleKey: o.saleKey, isDefault: o.isDefault, extraPrice: extra, lines: ol });
      }
      if (opts.length === 0) return t('{name}: en az bir seçenek ekleyin.', { name: g.name });
      if (g.required && !opts.some((o) => o.isDefault)) return t('{name}: zorunlu grupta maliyete girecek varsayılan seçeneği işaretleyin.', { name: g.name });
      groupsOut.push({ name: g.name.trim(), required: g.required, options: opts });
    }
    let price: number | null = null;
    if (salePrice.trim()) {
      price = kurusOf(salePrice);
      if (price === null) return t('Satış fiyatı geçerli bir tutar olmalı.');
    }
    const yq = parseQty(yieldQty);
    if (kind === 'SEMI' && (!yq || yq <= 0)) return t('Verim miktarını sıfırdan büyük bir sayı olarak girin.');
    const extraCosts = extrasOut(extras, recipe);
    if (typeof extraCosts === 'string') return extraCosts;
    return {
      ...(recipe ? {} : { businessId, kind, ...(kind === 'MENU' ? { productKey: target.productKey ?? match?.key } : { stockProductId }) }),
      ...(kind === 'MENU' ? { name: name.trim(), category: category.trim() || null, salePrice: price } : { yieldQuantity: yq, explodeOnSale: explode }),
      note: note.trim() || null,
      lines: main,
      groups: kind === 'MENU' ? groupsOut : [],
      ...extraCosts,
    };
  };
  const built = build();
  const [initial] = useState(() => JSON.stringify(built));
  const trial = typeof built === 'string' || lookup.isPending || !(built.lines as unknown[]).length || (recipe && JSON.stringify(built) === initial) ? null : { ...built, businessId, kind, ...(recipe ? { recipeId: recipe.id } : {}) };

  const sending = useRef(false);
  const submit = () => {
    if (sending.current) return;
    if (typeof built === 'string') return setError(built);
    setError(null);
    sending.current = true;
    save.mutate(built, { onSuccess: () => { draft.clear(); onClose(); }, onSettled: () => { sending.current = false; } });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{recipe ? t('Reçete: {name}', { name: recipe.name }) : kind === 'MENU' ? t('Menü ürünü reçetesi') : t('Yarı mamul reçetesi')}</DialogTitle>
      <DialogContent>
        {draft.notice}
        <ErrorAlert error={loadError ?? lookup.error} />
        {lookup.isPending ? (
          <Loading rows={3} />
        ) : (
          <Stack spacing={2.5} sx={{ mt: 0.5 }}>
            {kind === 'MENU' ? (
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  {chooseProduct ? (
                    <>
                      <Autocomplete<SaleProduct, false, false, true>
                        size="small" freeSolo openOnFocus forcePopupIcon
                        options={options} filterOptions={items => items}
                        value={picked} inputValue={name}
                        getOptionKey={item => typeof item === 'string' ? item : item.key}
                        getOptionLabel={item => typeof item === 'string' ? item : item.name}
                        isOptionEqualToValue={(item, value) => item.key === value.key}
                        onInputChange={(_, text, reason) => {
                          if (reason !== 'input' && reason !== 'clear') return;
                          setPicked(null);
                          setName(text);
                        }}
                        onChange={(_, item) => {
                          if (!item || typeof item === 'string') return;
                          setPicked(item);
                          setName(item.name);
                          setCategory(undefined);
                        }}
                        renderOption={({ key, ...props }, item) => (
                          <li key={key} {...props}>
                            {[item.name, item.category, item.price !== null ? fmtMoney(item.price) : null, item.key].filter(Boolean).join(' · ')}
                          </li>
                        )}
                        renderInput={params => (
                          <TextField {...params} label={t('Ürün adı')} required
                            inputProps={{ ...params.inputProps, maxLength: 160 }}
                            error={ambiguous}
                            helperText={checking && !menu.isError ? t('Yükleniyor…') : ambiguous ? t('Ürün seçin.') : match?.key}
                          />
                        )}
                      />
                      {!picked && menu.isError && <>
                        <ErrorAlert error={menu.error} />
                        <Button onClick={() => void menu.refetch()}>{t('Yeniden dene')}</Button>
                      </>}
                      {!!query && !checking && !match && !ambiguous && (
                        <Alert severity="warning">{t('Kasadan gelen ürün bulunamadı')}</Alert>
                      )}
                    </>
                  ) : (
                    <TextField size="small" label={t('Ürün adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 160 } }} />
                  )}
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField size="small" label={t('Kategori')} value={category} onChange={(e) => setCategory(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 100 } }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <MoneyField label={t('Satış fiyatı')} value={salePrice} onChange={setSalePrice} fullWidth helperText={recipe?.effectiveSalePrice && recipe.salePrice === null ? t('Kasadaki son fiyat: {tutar}', { tutar: fmtMoney(recipe.effectiveSalePrice) }) : t('Boşsa kasadaki son fiyat')} />
                </Grid>
              </Grid>
            ) : (
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  {recipe ? (
                    <TextField size="small" label={t('Yarı mamul')} value={recipe.name} fullWidth disabled />
                  ) : (
                    <ProductPicker products={products} value={stockProductId} onChange={(p) => setStockProductId(p?.id ?? '')} label={t('Yarı mamul kartı')} required fullWidth />
                  )}
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <QtyField label={t('Verim')} value={yieldQty} onChange={setYieldQty} unit={recipe?.stockProductUnit ?? units.find((u) => u.id === products.find((p) => p.id === stockProductId)?.unitId)?.abbreviation} fullWidth required />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <FormControlLabel control={<Checkbox checked={explode} onChange={(e) => setExplode(e.target.checked)} />} label={t('Satışta malzemelerinden düş')} />
                </Grid>
              </Grid>
            )}
            <div>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {kind === 'MENU' ? t('Ana malzemeler') : t('Malzemeler (verim miktarı için)')}
              </Typography>
              <LinesEditor wasteQuantity={wasteQuantity} catalog={target.catalog} lines={lines} onChange={setLines} products={products} units={units} label={t('Ana malzemeler')} exclude={recipe?.stockProductId ?? (stockProductId || undefined)} />
            </div>
            {kind === 'MENU' && (
              <div>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                  <Typography variant="subtitle2">{t('Opsiyon grupları')}</Typography>
                  <Button size="small" startIcon={<AddIcon />} onClick={() => setGroups((all) => [...all, group()])} disabled={groups.length >= 10}>
                    {t('Grup ekle')}
                  </Button>
                </Stack>
                {groups.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {t('Süt seçimi, boy, ekstra şurup gibi seçenekler için grup ekleyin. Zorunlu grubun varsayılan seçeneği maliyete girer; kasadan ayrı satır olarak gelen seçenek o satırla eşlenir.')}
                  </Typography>
                )}
                <Stack spacing={2}>
                  {groups.map((g, gi) => (
                    <Card key={g.key} variant="outlined" sx={{ p: 2 }} role="group" aria-label={t('{deger}. opsiyon grubu', { deger: gi + 1 })}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
                        <TextField size="small" label={t('Grup adı')} value={g.name} onChange={(e) => setGroup(g.key, { name: e.target.value })} sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
                        <FormControlLabel control={<Checkbox checked={g.required} onChange={(e) => setGroup(g.key, { required: e.target.checked })} />} label={t('Zorunlu')} />
                        <Button size="small" color="error" onClick={() => setGroups((all) => all.filter((x) => x.key !== g.key))}>
                          {t('Grubu kaldır')}
                        </Button>
                      </Stack>
                      <Stack spacing={1.5} divider={<Divider flexItem />}>
                        {g.options.map((o, oi) => (
                          <Box key={o.key}>
                            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1 }}>
                              <TextField size="small" label={t('Seçenek')} value={o.name} onChange={(e) => setOption(g.key, o.key, { name: e.target.value })} sx={{ minWidth: 160 }} slotProps={{ htmlInput: { maxLength: 80, 'aria-label': t('{v}: {v2}. seçenek adı', { v: g.name || `${gi + 1}. grup`, v2: oi + 1 }) } }} />
                              <Autocomplete
                                size="small"
                                sx={{ minWidth: 220, flex: 1 }}
                                options={menuFirst(saleProducts.data?.items)}
                                value={o.saleKey ? { key: o.saleKey, name: o.saleName ?? o.saleKey, category: null, price: null, quantity: 0 } : null}
                                isOptionEqualToValue={(a, b) => a.key === b.key}
                                getOptionKey={item => item.key}
                                getOptionLabel={(s) => s.name}
                                renderOption={({ key, ...props }, item) => (
                                  <li key={key} {...props}>
                                    {[item.name, item.category, item.key].filter(Boolean).join(' · ')}
                                  </li>
                                )}
                                onInputChange={(_, v) => setSaleQ(v)}
                                onChange={(_, v) => setOption(g.key, o.key, { saleKey: v?.key ?? null, saleName: v?.name ?? null })}
                                renderInput={(params) => <TextField {...params} label={t('Kasadaki satır (isteğe bağlı)')} />}
                                noOptionsText={t('Kasadan gelen ürün bulunamadı')}
                              />
                              <MoneyField label={t('Ek fiyat')} value={o.extraPrice} onChange={(extraPrice) => setOption(g.key, o.key, { extraPrice })} sx={{ width: 130 }} />
                              <FormControlLabel control={<Radio checked={o.isDefault} onChange={() => setOption(g.key, o.key, { isDefault: true })} />} label={t('Varsayılan')} />
                              <IconButton size="small" aria-label={t('{deger}. seçeneği kaldır', { deger: oi + 1 })} disabled={g.options.length === 1} onClick={() => setGroup(g.key, { options: g.options.filter((x) => x.key !== o.key) })}>
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                            <LinesEditor wasteQuantity={wasteQuantity} catalog={target.catalog} lines={o.lines} onChange={(ls) => setOption(g.key, o.key, { lines: ls })} products={products} units={units} label={`${g.name || t('{deger}. grup', { deger: gi + 1 })} / ${o.name || t('{deger}. seçenek', { deger: oi + 1 })}`} />
                          </Box>
                        ))}
                      </Stack>
                      <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setGroup(g.key, { options: [...g.options, option()] })} disabled={g.options.length >= 20}>
                        {t('Seçenek ekle')}
                      </Button>
                    </Card>
                  ))}
                </Stack>
              </div>
            )}
            <ExtraCostFields saved={recipe} value={extras} onChange={setExtras} hint={kind === 'MENU' ? t('Bir porsiyon için. Maliyete eklenir, stoktan düşmez.') : t('Verim miktarı için. Maliyete eklenir, stoktan düşmez.')} />
            <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
            {recipe?.cost && (
              <Alert severity={recipe.cost.incomplete ? 'warning' : 'info'}>
                {t('Kayıtlı maliyet:')}{' '}{fmtMoney(recipe.cost.cost)}
                {recipe.cost.max !== recipe.cost.min ? t(' (opsiyonlarla {enAz} – {enCok})', { enAz: fmtMoney(recipe.cost.min), enCok: fmtMoney(recipe.cost.max) }) : ''}
                {recipe.cost.margin !== null ? t(' · Marj %{oran}', { oran: recipe.cost.margin.toLocaleString(currentLocale()) }) : ''}
                {recipe.cost.incomplete ? t(' · Alış fiyatı olmayan malzeme: {liste}', { liste: recipe.cost.missing.join(', ') }) : ''}
                {recipe.updatedByName ? t(' · Son değişiklik: {updatedByName}, {zaman}', { updatedByName: recipe.updatedByName, zaman: fmtDateTime(recipe.updatedAt) }) : ''}
              </Alert>
            )}
            <RecipeTrial body={trial} unit={kind === 'SEMI' ? (recipe?.stockProductUnit ?? undefined) : undefined} />
            {error && <Alert severity="error">{error}</Alert>}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || lookup.isPending || checking || ambiguous}>
          {t('Reçeteyi kaydet')}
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
  const [requested, setRequested] = useUrlParam('isletme');
  // Bir rapordan gelindiğinde seçili şube başka bir işletmeye ait olabilir.
  // Yalnızca erişilebilir işletmeyi aç. Ortak şube seçimini değiştirme.
  if (requested && scope.list.isPending) return <Loading />;
  if (requested && scope.list.error) return <ErrorAlert error={scope.list.error} />;
  if (requested && !scope.businesses.some((b) => b.id === requested)) {
    return (
      <Alert severity="warning" action={<Button onClick={() => setRequested('')}>{t('Seçimi kaldır')}</Button>}>
        {t('Rapordaki işletme reçete listesinde bulunamadı.')}
      </Alert>
    );
  }
  const selected = requested ? { ...scope, businessId: requested, setBusinessId: setRequested } : scope;
  return <BusinessRecipes key={selected.businessId} scope={selected} />;
}

function BusinessRecipes({ scope }: { scope: ReturnType<typeof useStockScope> }) {
  const [kindRaw, setKind] = useUrlParam('tur', 'MENU');
  const kind: RecipeKind = kindRaw === 'SEMI' ? 'SEMI' : 'MENU';
  const [status, setStatus] = useUrlParam('durum', 'all');
  const [q, setQ] = useUrlParam('ara');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const archived = archivedRaw === '1';
  // 49–50: tüketim raporundan "Reçeteyi düzelt" — yalnız bu malzemeyi kullanan reçeteler.
  const [ingredientId, setIngredient] = useUrlParam('malzeme');
  const filter = { businessId: scope.businessId, kind, status: status === 'all' ? undefined : status, q: q.trim(), archived, ...(ingredientId ? { ingredientId } : {}) };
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
        title={t('Reçeteler')}
        subtitle={t('Kasadan satılan ürünün hangi malzemeden ne kadar harcadığı. Satıştan stok düşümü ve maliyet hesabı reçeteyle yapılır.')}
        action={
          canManage && (
            <Button data-tour="stok-recete-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ kind, recipeId: null })}>
              {kind === 'MENU' ? t('Reçete ekle') : t('Yarı mamul reçetesi ekle')}
            </Button>
          )
        }
      />
      <Tabs data-tour="stok-recete-sekmeler" value={kind} onChange={(_, v: RecipeKind) => setKind(v)} sx={{ mb: 2 }} aria-label={t('Reçete türü')}>
        <Tab value="MENU" label={t('Menü ürünleri')} />
        <Tab value="SEMI" label={t('Yarı mamuller')} />
      </Tabs>
      <Filters>
        <BusinessSelect scope={scope} />
        <TextField data-tour="stok-recete-durum" select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="all">{t('Hepsi')}</MenuItem>
          <MenuItem value="recipe">{t('Reçeteli')}</MenuItem>
          <MenuItem value="missing">{t('Reçetesiz')}</MenuItem>
          {kind === 'MENU' && <MenuItem value="ignored">{t('Yok sayılan')}</MenuItem>}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Ürün ya da kategori')} />
        <FormControlLabel control={<Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked ? '1' : '')} />} label={t('Arşivdekiler')} />
        {ingredientId && <Chip label={t('Yalnız tüketim raporunda seçilen malzemeyi kullananlar')} onDelete={() => setIngredient('')} color="warning" />}
      </Filters>
      {list.isPending && scope.businessId && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error ?? ignore.error ?? toggleArchive.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Ürün')} value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Reçeteli')} value={data.total.withRecipe} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Reçetesiz')} value={data.total.missing} note={kind === 'MENU' ? t('Satışta stoktan düşülmez') : undefined} />
            </Grid>
            {kind === 'MENU' && (
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Yok sayılan')} value={data.total.ignored} />
              </Grid>
            )}
          </Grid>
          <Stack data-tour="stok-recete-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/recipes/export${stockQs(filter)}`} name="receteler" disabled={data.items.length === 0} />
          </Stack>
          {rows.length === 0 ? (
            <EmptyState
              title={kind === 'MENU' ? t('Listelenecek ürün yok') : t('Yarı mamul kartı yok')}
              text={
                kind === 'MENU'
                  ? t('Kasadan satış geldikçe satılan ürünler burada reçetesiz olarak görünür. Satış gelmeden de reçete ekleyebilirsiniz.')
                  : t('Ürün kartlarında türü "Yarı mamul" olan kart açın; reçetesi buradan yazılır.')
              }
            />
          ) : (
            <StackedTable component={Card}>
              <Table data-tour="stok-recete-tablo" size="small" aria-label={t('Reçeteler')}>
                <TableHead>
                  <TableRow>
                    <SortCell id="name" sort={sort} onSort={onSort}>
                      {t('Ürün')}
                    </SortCell>
                    <SortCell id="status" sort={sort} onSort={onSort}>
                      {t('Durum')}
                    </SortCell>
                    <TableCell align="right">{t('Malzeme')}</TableCell>
                    <SortCell id="cost" sort={sort} onSort={onSort} align="right">
                      {t('Maliyet')}
                    </SortCell>
                    {kind === 'MENU' && (
                      <>
                        <SortCell id="salePrice" sort={sort} onSort={onSort} align="right">
                          {t('Satış fiyatı')}
                        </SortCell>
                        <SortCell id="margin" sort={sort} onSort={onSort} align="right">
                          {t('Marj')}
                        </SortCell>
                        <SortCell id="sold" sort={sort} onSort={onSort} align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {t('90 gün satış')}
                        </SortCell>
                      </>
                    )}
                    {kind === 'SEMI' && <TableCell align="right">{t('Verim')}</TableCell>}
                    {canManage && <TableCell align="right">{t('İşlem|eylem')}</TableCell>}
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
                        <StatusBadge status={STATUS_TONE[r.status]} label={t(STATUS_LABEL[r.status])} />
                        {r.incomplete && (
                          <Typography variant="caption" color="warning.main" display="block">
                            {t('Fiyatı olmayan malzeme var')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.lineCount}
                        {r.groupCount ? t(' + {n} grup', { n: r.groupCount }) : ''}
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
                            {r.margin === null ? '–' : <StatusBadge status={marginTone(r.margin)} label={fmtPct(r.margin, 2)} />}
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
                            <Button size="small" disabled={ignore.isPending} onClick={() => ignore.mutate({ row: r, ignored: r.status !== 'IGNORED' })} aria-label={`${r.name}: ${r.status === 'IGNORED' ? t('yok saymayı kaldır') : t('yok say')}`}>
                              {r.status === 'IGNORED' ? t('Geri al') : t('Yok say')}
                            </Button>
                          )}
                          {r.recipeId && r.status === 'RECIPE' && (
                            <Button size="small" onClick={() => setArchiving(r)} aria-label={`${r.name}: ${r.archived ? t('arşivden çıkar') : t('arşivle')}`}>
                              {r.archived ? t('Arşivden çıkar') : t('Arşivle')}
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
          )}
        </>
      )}
      {editing && scope.businessId && <RecipeDialog target={editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={archiving?.archived ? t('Reçeteyi arşivden çıkar') : t('Reçeteyi arşivle')}
        text={
          archiving?.archived
            ? t('{name} reçetesi yeniden geçerli olur; bundan sonraki satışlarda stoktan düşülür.', { name: archiving?.name })
            : t('{deger} reçetesi arşivlenir; bundan sonraki satışlarda stoktan düşülmez, maliyet listesinden çıkar. Geçmiş düşümler ve maliyet geçmişi kalır; reçeteyi arşivden geri alabilirsiniz.', { deger: archiving?.name ?? '' })
        }
        confirmLabel={archiving?.archived ? t('Arşivden çıkar') : t('Arşivle')}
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
