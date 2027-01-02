/**
 * Ürün kartları: aranabilir ve süzülebilir liste, arşiv sekmesi, ekleme ve
 * düzenleme penceresi (barkodlar okuyucuyla eklenebilir), Excel ve CSV dışa
 * aktarma, ön izlemeli içe aktarma. Satıra tıklayınca ürün ayrıntısı açılır.
 */
import AddIcon from '@mui/icons-material/Add';
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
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
  IconButton,
  InputAdornment,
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
  Tooltip,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtMoney } from '../../../lib/format';
import { type NutritionDraft, nutritionDraft, type ProductNutrition, readNutrition } from '../../../lib/nutrition';
import { discountBpOf } from '../../../lib/stock2';
import { useAccountMutation } from '../../../lib/queries';
import { BranchLevelsEditor } from './BranchLevelsEditor';
import { EmptyCritical, missingNote } from './criticalCoverage';
import { NutritionFields } from './Nutrition';
import { percentText, readUnitPrice, roundPrice, unitPriceInput } from './TransferPrices';
import {
  fmtUnitCost,
  parseQty,
  type Product,
  productPath,
  type ProductRow,
  type ProductType,
  qtyInput,
  showQty,
  STOCK_INVALIDATE,
  stockQs,
  useCategories,
  useProducts,
  useStockMeta,
  useUnits,
} from '../../../lib/stock';
import {
  BranchSelect,
  BusinessSelect,
  cameraScanSupported,
  ExportButtons,
  Filters,
  ImportDialog,
  kurusOf,
  Money,
  MoneyField,
  numCell,
  QtyField,
  ScanDialog,
  SearchField,
  SortCell,
  sortRows,
  tlInput,
  useSort,
  useStockScope,
  useUrlParam,
} from './common';
import { BulkRequestableDialog } from './BulkRequestable';
import { ProductPricesDialog } from './ProductPrices';
import { groupIndent, groupTree } from '../../../lib/productLists';
import { useRecalls } from '../../../lib/stock-lots';
import { t as translate, tx } from '../../../i18n';

const MAX_BARCODES = 10;

/** Barkod listesi: okuyucu barkodu yazıp Enter gönderir, her Enter bir barkod ekler. */
function BarcodeInput({ value, onChange }: { value: string[]; onChange(v: string[]): void }) {
  const [text, setText] = useState('');
  const [scan, setScan] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = (raw: string) => {
    const code = raw.replace(/\s+/g, '');
    if (!code) return;
    if (!/^[\x21-\x7e]{3,64}$/.test(code)) return setError(translate('Barkod 3 ile 64 karakter arasında olmalı ve Türkçe harf içermemeli.'));
    if (value.includes(code)) return setError(translate('Bu barkod zaten ekli.'));
    if (value.length >= MAX_BARCODES) return setError(translate('Bir ürüne en çok {MAX_BARCODES} barkod eklenebilir.', { MAX_BARCODES }));
    setError(null);
    onChange([...value, code]);
    setText('');
  };
  return (
    <div>
      <TextField
        size="small"
        label={translate('Barkod ekle')}
        placeholder={translate('Okutun ya da yazıp Enter\'a basın')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(text);
          }
        }}
        onBlur={() => text.trim() && add(text)}
        error={!!error}
        helperText={error ?? translate('Bir ürünün birden çok barkodu olabilir (farklı ambalaj ya da tedarikçi).')}
        fullWidth
        slotProps={{
          htmlInput: { maxLength: 64, 'aria-label': translate('Barkod ekle') },
          input: {
            endAdornment: cameraScanSupported() ? (
              <InputAdornment position="end">
                <Tooltip title={translate('Barkodu kamerayla okut')}>
                  <IconButton size="small" aria-label={translate('Barkodu kamerayla okut')} onClick={() => setScan(true)}>
                    <CameraAltOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            ) : undefined,
          },
        }}
      />
      {value.length > 0 && (
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 1 }} aria-label={translate('Ekli barkodlar')}>
          {value.map((b) => (
            <Chip key={b} size="small" label={b} onDelete={() => onChange(value.filter((x) => x !== b))} />
          ))}
        </Stack>
      )}
      {scan && (
        <ScanDialog
          onClose={() => setScan(false)}
          onText={(t) => {
            setScan(false);
            add(t);
          }}
        />
      )}
    </div>
  );
}

interface Draft {
  name: string;
  code: string;
  categoryId: string;
  type: ProductType;
  unitId: string;
  displayUnitId: string;
  criticalLevel: string;
  maxLevel: string;
  listPrice: string;
  branchPrice: string;
  branchDiscount: string;
  barcodes: string[];
  brand: string;
  notes: string;
  trackLots: boolean;
  shelfLifeDays: string;
  minShipDays: string;
  expiryWarnDays: string;
  priceDeviationPct: string;
  quantityDeviationPct: string;
  requestable: boolean;
  requestPack: string;
  nutrition: NutritionDraft;
}

const LIMITS = [
  { key: 'shelfLifeDays', label: tx('Raf ömrü (gün)'), help: tx('Son kullanma tarihi yazılmayan giriş ve üretimde son gün buradan hesaplanır.'), min: 1, max: 3650, lots: true },
  { key: 'minShipDays', label: tx('Sevkte en az kalan gün'), help: tx('Daha az günü kalan parti sevk edilirken onay istenir.'), min: 0, max: 3650, lots: true },
  { key: 'expiryWarnDays', label: tx('Yaklaşan uyarısı (gün)'), help: tx('Boşsa Partiler ekranındaki gün sayısı geçerlidir.'), min: 1, max: 365, lots: true },
  { key: 'priceDeviationPct', label: tx('Fiyat sapma sınırı (%)'), help: tx('Alış fiyatı bu orandan çok değişirse onay istenir. 0: bu üründe sorulmaz. Boşsa genel ayar geçerlidir.'), min: 0, max: 500, lots: false },
  { key: 'quantityDeviationPct', label: tx('Fazla teslim sınırı (%)'), help: tx('Teslimde siparişten bu orandan fazla mal gelirse onay istenir. 0: her fazlası sorulur. Boş: sorulmaz.'), min: 0, max: 500, lots: false },
] as const;

/** Sonradan eklenen alanlar; hiç gelmezse sunucu bilmez. */
type CardExtras = ProductNutrition & { quantityDeviationPct?: number | null; requestPackQuantity?: number | null };

export function ProductDialog({ product, businessId, branchPricing = product?.branchPrice !== undefined, nutritionOpen = (product as CardExtras | null)?.nutrition !== undefined, initialName = '', onClose }: { /** Yeni kartın önerilen adı (ör. faturadaki satır). */ initialName?: string; product: (Product & CardExtras) | null; businessId: string; /** Sunucu şube fiyatını biliyor mu; yeni kartta listeden anlaşılır. */ branchPricing?: boolean; /** Sunucu besin değerini biliyor mu; yeni kartta listeden anlaşılır. */ nutritionOpen?: boolean; onClose(saved?: Product): void }) {
  const meta = useStockMeta();
  const units = useUnits();
  const categories = useCategories(businessId);
  const [d, setD] = useState<Draft>(() => ({
    name: product?.name ?? initialName,
    code: product?.code ?? '',
    categoryId: product?.category.id ?? '',
    type: product?.type ?? 'RAW',
    unitId: product?.unit.id ?? '',
    displayUnitId: product?.displayUnit?.id ?? '',
    criticalLevel: qtyInput(product?.criticalLevel),
    maxLevel: qtyInput(product?.maxLevel),
    listPrice: tlInput(product?.listPrice),
    branchPrice: product?.branchPrice == null ? '' : unitPriceInput(product.branchPrice),
    branchDiscount: product?.branchDiscountBp ? percentText(product.branchDiscountBp) : '',
    barcodes: product?.barcodes ?? [],
    brand: product?.brand ?? '',
    notes: product?.notes ?? '',
    trackLots: product?.trackLots ?? false,
    shelfLifeDays: String(product?.shelfLifeDays ?? ''),
    minShipDays: String(product?.minShipDays ?? ''),
    expiryWarnDays: String(product?.expiryWarnDays ?? ''),
    priceDeviationPct: String(product?.priceDeviationPct ?? ''),
    quantityDeviationPct: String(product?.quantityDeviationPct ?? ''),
    requestable: product?.requestable ?? false,
    requestPack: qtyInput(product?.requestPackQuantity),
    nutrition: nutritionDraft(product?.nutrition),
  }));
  const [error, setError] = useState<string | null>(null);
  // Yeni kartta sunucunun raf ömrünü bilip bilmediği geri çağırma listesinden anlaşılır.
  const recalls = useRecalls({ businessId, status: 'OPEN' }, !product);
  const limitsOpen = product ? product.shelfLifeDays !== undefined : !!recalls.data?.acceptsSplit;
  // Fazla teslim sınırı sunucuya besin değeriyle aynı sürümde geldi; yeni kartta ondan anlaşılır.
  const quantityOpen = product ? product.quantityDeviationPct !== undefined : nutritionOpen;
  const packOpen = product ? product.requestPackQuantity !== undefined : nutritionOpen;
  const limits = LIMITS.filter((r) => (r.key === 'quantityDeviationPct' ? quantityOpen : limitsOpen));
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const save = useAccountMutation((api, body: Record<string, unknown>) => (product ? api.patch<Product>(`/stock/products/${product.id}`, body) : api.post<Product>('/stock/products', body)), STOCK_INVALIDATE);
  const draft = useFormDraft({
    form: product || initialName ? null : `stok-karti.${businessId}`,
    value: d.name.trim() || d.barcodes.length || d.notes.trim() ? d : null,
    save,
    restore: setD,
  });

  const allUnits = (units.data?.items ?? []).filter((u) => !u.archived || u.id === product?.unit.id || u.id === product?.displayUnit?.id);
  const unit = allUnits.find((u) => u.id === d.unitId);
  /** Tartılandan ölçülene geçince eski besin değerleri geçmez (100 g ile 100 ml ayrı ölçüdür). */
  const pickUnit = (unitId: string) => set({ unitId, displayUnitId: '', ...(unit && allUnits.find((u) => u.id === unitId)?.family !== unit.family ? { nutrition: {} } : {}) });
  const family = allUnits.filter((u) => unit && u.family === unit.family);
  const active = categories.data?.items ?? [];
  const categoryOptions = product && categories.data && !active.some((c) => c.id === product.category.id) ? [...active, { id: product.category.id, name: translate('{name} (arşivli)', { name: product.category.name }) }] : active;

  const display = family.find((u) => u.id === d.displayUnitId);
  const typedBranchPrice = readUnitPrice(d.branchPrice);
  const branchPriceHelp = !unit
    ? translate('Başka şubeye transferde önerilir, KDV hariç.')
    : display && display.id !== unit.id && typedBranchPrice
      ? translate('1 {birim} için, KDV hariç. 1 {buyuk} = {tutar}', { birim: unit.abbreviation, buyuk: display.abbreviation, tutar: fmtUnitCost(roundPrice((typedBranchPrice * display.ratio) / unit.ratio)) })
      : translate('1 {birim} için, KDV hariç. Başka şubeye transferde önerilir.', { birim: unit.abbreviation });

  const submit = () => {
    const critical = d.criticalLevel.trim() ? parseQty(d.criticalLevel) : null;
    const max = d.maxLevel.trim() ? parseQty(d.maxLevel) : null;
    const price = d.listPrice.trim() ? kurusOf(d.listPrice) : null;
    const branchPrice = d.branchPrice.trim() ? readUnitPrice(d.branchPrice) : null;
    const branchDiscountBp = discountBpOf(d.branchDiscount);
    if (!d.name.trim()) return setError(translate('Ürün adını yazın.'));
    if (!d.categoryId) return setError(translate('Kategoriyi seçin.'));
    if (!d.unitId) return setError(translate('Stok birimini seçin.'));
    if (d.criticalLevel.trim() && critical === null) return setError(translate('Kritik seviye geçerli bir sayı olmalı.'));
    if (d.maxLevel.trim() && max === null) return setError(translate('Azami seviye geçerli bir sayı olmalı.'));
    if (critical !== null && max !== null && max < critical) return setError(translate('Azami seviye kritik seviyeden küçük olamaz.'));
    if (d.listPrice.trim() && price === null) return setError(translate('Liste fiyatı geçerli bir tutar olmalı.'));
    if (d.branchPrice.trim() && branchPrice === null) return setError(translate('Şube fiyatı geçerli bir tutar olmalı.'));
    if (branchDiscountBp === null) return setError(translate('Şube indirimi 0 ile 100 arasında yüzde olmalı.'));
    const pack = d.requestPack.trim() ? parseQty(d.requestPack) : null;
    if (packOpen && d.requestPack.trim() && !(pack && pack > 0)) return setError(translate('Talep koli miktarı sıfırdan büyük bir sayı olmalı.'));
    const limitValues: Record<string, number | null> = {};
    for (const r of limits) {
      const text = d[r.key].trim();
      const n = /^\d+$/.test(text) ? Number(text) : NaN;
      if (text && !(n >= r.min && n <= r.max)) return setError(translate('{alan}: {min} ile {max} arasında tam sayı yazın.', { alan: translate(r.label), min: r.min, max: r.max }));
      limitValues[r.key] = text ? n : null;
    }
    const nutrition = nutritionOpen ? readNutrition(d.nutrition, unit?.family) : null;
    if (typeof nutrition === 'string') return setError(nutrition);
    const nutritionChanged = nutritionOpen && JSON.stringify(nutrition) !== JSON.stringify(readNutrition(nutritionDraft(product?.nutrition), product?.unit.family));
    setError(null);
    const body: Record<string, unknown> = {
      ...limitValues,
      ...(nutritionChanged ? { nutrition } : {}),
      name: d.name.trim(),
      type: d.type,
      displayUnitId: d.displayUnitId || null,
      criticalLevel: critical,
      maxLevel: max,
      listPrice: price,
      // Yeni kartta boş fiyat gönderilmez: şube fiyatını bilmeyen sunucu alanı reddeder.
      ...((product ? branchPricing : branchPrice !== null) ? { branchPrice, branchDiscountBp } : {}),
      barcodes: d.barcodes,
      brand: d.brand.trim() || null,
      notes: d.notes.trim() || null,
      trackLots: d.trackLots,
      requestable: d.requestable,
      // Birim değişince sunucu koli miktarını kendisi çevirir; dokunulmayan değer gönderilmez.
      ...(packOpen && d.requestPack.trim() !== qtyInput(product?.requestPackQuantity) ? { requestPackQuantity: pack } : {}),
    };
    if (d.code.trim()) body.code = d.code.trim();
    if (!product) Object.assign(body, { businessId, categoryId: d.categoryId, unitId: d.unitId });
    else {
      if (d.categoryId !== product.category.id) body.categoryId = d.categoryId;
      if (d.unitId !== product.unit.id) body.unitId = d.unitId;
    }
    save.mutate(body, {
      onSuccess: (saved) => {
        draft.clear();
        onClose(saved);
      },
    });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : () => onClose()} maxWidth="md" fullWidth>
      <DialogTitle>{product ? translate('Ürün kartını düzenle') : translate('Ürün kartı ekle')}</DialogTitle>
      <DialogContent>
        {draft.notice}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, sm: 8 }}>
            <TextField size="small" label={translate('Ürün adı')} value={d.name} onChange={(e) => set({ name: e.target.value })} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <TextField size="small" label={translate('Stok kodu')} value={d.code} onChange={(e) => set({ code: e.target.value })} fullWidth helperText={product ? undefined : translate('Boş bırakılırsa kendiliğinden verilir.')} slotProps={{ htmlInput: { maxLength: 40 } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <TextField select size="small" label={translate('Kategori')} value={categoryOptions.some((c) => c.id === d.categoryId) ? d.categoryId : ''} onChange={(e) => set({ categoryId: e.target.value })} required fullWidth>
              {groupTree(categoryOptions).map((c) => (
                <MenuItem key={c.id} value={c.id} sx={groupIndent(c.level)}>
                  {c.name}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <TextField select size="small" label={translate('Tip')} value={d.type} onChange={(e) => set({ type: e.target.value as ProductType })} fullWidth>
              {(meta.data?.productTypes ?? []).map((t) => (
                <MenuItem key={t.key} value={t.key}>
                  {t.label}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <TextField size="small" label={translate('Marka')} value={d.brand} onChange={(e) => set({ brand: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              select
              size="small"
              label={translate('Stok birimi')}
              value={allUnits.some((u) => u.id === d.unitId) ? d.unitId : ''}
              onChange={(e) => pickUnit(e.target.value)}
              required
              fullWidth
              helperText={translate('Bakiye bu birimle tutulur. İlk hareketten sonra değiştirilemez.')}
            >
              {allUnits.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.name} ({u.abbreviation})
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField select size="small" label={translate('Gösterim birimi')} value={family.some((u) => u.id === d.displayUnitId) ? d.displayUnitId : ''} onChange={(e) => set({ displayUnitId: e.target.value })} fullWidth disabled={!unit} helperText={translate('Listelerde miktar bu birimle gösterilir (ör. stok g, gösterim kg).')}>
              <MenuItem value="">{translate('Stok birimiyle aynı')}</MenuItem>
              {family
                .filter((u) => u.id !== d.unitId)
                .map((u) => (
                  <MenuItem key={u.id} value={u.id}>
                    {u.name} ({u.abbreviation})
                  </MenuItem>
                ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <QtyField label={translate('Kritik seviye')} value={d.criticalLevel} onChange={(criticalLevel) => set({ criticalLevel })} unit={unit?.abbreviation} fullWidth helperText={translate('Şubedeki toplam bu seviyeye inince bildirim gider.')} />
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <QtyField label={translate('Azami seviye')} value={d.maxLevel} onChange={(maxLevel) => set({ maxLevel })} unit={unit?.abbreviation} fullWidth helperText={translate('İsteğe bağlı: sipariş için hedef seviye.')} />
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <MoneyField label={translate('Liste fiyatı')} value={d.listPrice} onChange={(listPrice) => set({ listPrice })} fullWidth helperText={unit ? translate('1 {abbreviation} için beklenen alış fiyatı.', { abbreviation: unit.abbreviation }) : translate('Beklenen alış fiyatı.')} />
          </Grid>
          {branchPricing && (
            <>
              <Grid size={{ xs: 12, sm: 6 }}>
                <MoneyField label={translate('Şube fiyatı')} value={d.branchPrice} onChange={(branchPrice) => set({ branchPrice })} fullWidth helperText={branchPriceHelp} />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField size="small" label={translate('Şube indirimi (%)')} value={d.branchDiscount} onChange={(e) => set({ branchDiscount: e.target.value })} disabled={!d.branchPrice.trim()} fullWidth helperText={translate('Başka şubeye transferde şube fiyatından düşülür.')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              </Grid>
            </>
          )}
          {product && (
            <Grid size={12}>
              <BranchLevelsEditor productId={product.id} />
            </Grid>
          )}
          <Grid size={12}>
            <FormControlLabel
              control={<Switch checked={d.trackLots} onChange={(e) => set({ trackLots: e.target.checked })} />}
              label={translate('Parti ve son kullanma takibi')}
            />
            <Typography variant="body2" color="text.secondary">
              {translate('Açıkken stok girişinde parti numarası ve son kullanma tarihi sorulur; çıkışlar en yakın tarihli partiden düşer ve parti geri çağrılabilir.')}
            </Typography>
          </Grid>
          {limits
            .filter((r) => d.trackLots || !r.lots)
            .map((r) => (
              <Grid key={r.key} size={{ xs: 12, sm: 6 }}>
                <TextField
                  size="small"
                  label={translate(r.label)}
                  value={d[r.key]}
                  onChange={(e) => set({ [r.key]: e.target.value })}
                  fullWidth
                  helperText={translate(r.help)}
                  slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }}
                />
              </Grid>
            ))}
          {nutritionOpen && (
            <Grid size={12}>
              <NutritionFields value={d.nutrition} family={unit?.family} onChange={(nutrition) => set({ nutrition })} />
            </Grid>
          )}
          <Grid size={12}>
            <FormControlLabel control={<Switch checked={d.requestable} onChange={(e) => set({ requestable: e.target.checked })} />} label={translate('Talep edilebilir')} />
            <Typography variant="body2" color="text.secondary">
              {translate('Açıkken şubeler bu ürünü Ürün talepleri ekranından merkezden ya da başka depodan isteyebilir.')}
            </Typography>
          </Grid>
          {packOpen && d.requestable && (
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                size="small"
                label={`${translate('Talep koli miktarı')}${unit ? ` (${unit.abbreviation})` : ''}`}
                value={d.requestPack}
                onChange={(e) => set({ requestPack: e.target.value })}
                fullWidth
                helperText={translate('Sipariş kuralı olan depoda şubeler bunun katlarını ister. Boş: serbest.')}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 } }}
              />
            </Grid>
          )}
          <Grid size={12}>
            <BarcodeInput value={d.barcodes} onChange={(barcodes) => set({ barcodes })} />
          </Grid>
          <Grid size={12}>
            <TextField size="small" label={translate('Not')} value={d.notes} onChange={(e) => set({ notes: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          </Grid>
          {(error || save.error || units.error || categories.error) && (
            <Grid size={12}>
              {error && <Alert severity="error">{error}</Alert>}
              <ErrorAlert error={save.error ?? units.error ?? categories.error} />
            </Grid>
          )}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const SORT_KEYS = ['code', 'name', 'category', 'quantity', 'lastCost', 'stockValue'] as const;
type SortKey = (typeof SORT_KEYS)[number];

export function StockProductsPage() {
  const scope = useStockScope();
  const meta = useStockMeta();
  const navigate = useNavigate();
  const [tab, setTab] = useUrlParam('sekme', 'acik');
  const [categoryId, setCategoryId] = useUrlParam('kategori');
  const [type, setType] = useUrlParam('tip');
  const [critical, setCritical] = useUrlParam('kritik');
  const [q, setQ] = useUrlParam('ara');
  const [sort, toggleSort] = useSort<SortKey>(SORT_KEYS, { key: 'name', dir: 'asc' });
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ p: ProductRow; action: 'archive' | 'restore' } | null>(null);
  const archived = tab === 'arsiv';
  const filter = { businessId: scope.businessId, branchId: scope.branchId, categoryId, type, q: q.trim(), archived, critical: critical === '1' && !archived };
  const list = useProducts(filter);
  const act = useAccountMutation((api, v: { p: ProductRow; action: 'archive' | 'restore' }) => api.post(`/stock/products/${v.p.id}/${v.action}`, {}), STOCK_INVALIDATE);
  const data = list.data;
  const rows = data
    ? sortRows(data.items, sort, (p, key) => (key === 'category' ? p.category.name : key === 'quantity' ? p.quantity : key === 'lastCost' ? p.lastCost : key === 'stockValue' ? p.stockValue : p[key]))
    : [];
  const filtered = !!(categoryId || type || q.trim() || critical === '1');

  return (
    <>
      <PageHeader
        title={translate('Ürün kartları')}
        subtitle={translate('Stokta izlenen ürünler: birim, kritik seviye, barkod ve son alış fiyatıyla.')}
        action={
          data?.canManage && (
            <Stack data-tour="stok-urun-islemler" direction="row" spacing={1}>
              <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>
                {translate('İçe aktar')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {translate('Ürün ekle')}
              </Button>
            </Stack>
          )
        }
      />
      <Tabs data-tour="stok-urun-sekmeler" value={archived ? 'arsiv' : 'acik'} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }} aria-label={translate('Ürün kartları')}>
        <Tab value="acik" label={translate('Açık')} />
        <Tab value="arsiv" label={data && data.total.archivedCount > 0 ? translate('Arşiv ({archivedCount})', { archivedCount: data.total.archivedCount }) : translate('Arşiv')} />
      </Tabs>
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches.filter((b) => b.businessId === scope.businessId)} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <TextField select size="small" label={translate('Kategori')} value={data?.categories.some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Bütün kategoriler')}</MenuItem>
          {groupTree(data?.categories ?? []).map((c) => (
            <MenuItem key={c.id} value={c.id} sx={groupIndent(c.level)}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Tip')} value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{translate('Bütün tipler')}</MenuItem>
          {(meta.data?.productTypes ?? []).map((t) => (
            <MenuItem key={t.key} value={t.key}>
              {t.label}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Ad, stok kodu, marka ya da barkod')} />
        {!archived && <Chip data-tour="stok-urun-kritik" label={translate('Yalnızca kritik seviyedekiler')} variant={critical === '1' ? 'filled' : 'outlined'} color={critical === '1' ? 'primary' : 'default'} onClick={() => setCritical(critical === '1' ? '' : '1')} />}
      </Filters>
      {((list.isPending && !!scope.businessId) || scope.list.isPending) && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {scope.list.data && scope.branches.length === 0 && <EmptyState title={translate('Görebildiğiniz şube yok')} text={translate('Stok depoları şubelere bağlıdır. Önce bir şube ekleyin ya da yetkinizi kontrol edin.')} />}

      {data && (
        <>
          {!archived && (
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Ürün')} value={data.total.count} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Kritik seviyede')} value={data.total.criticalCount} trend={data.total.criticalCount > 0 ? 'bad' : 'neutral'} note={missingNote(data.total)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Stok değeri')} value={fmtMoney(data.total.stockValue)} note={translate('Son alış fiyatıyla')} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Alış fiyatı olmayan')} value={data.total.unpricedCount} note={translate('Değere katılmaz')} />
              </Grid>
            </Grid>
          )}
          <Stack data-tour="stok-urun-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {translate('{n} ürün', { n: rows.length })}{data.truncated ? translate(' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="flex-end">
              {data.canManage && !archived && rows.length > 0 && (
                <Button size="small" onClick={() => setPricing(true)}>
                  {translate('Fiyatlar')}
                </Button>
              )}
              {data.canManage && !!data.bulkMax && !archived && rows.length > 0 && (
                <Button size="small" onClick={() => setOpening(true)}>
                  {translate('Talep izni')}
                </Button>
              )}
              <ExportButtons path={`/stock/products/export${stockQs(filter)}`} name="urun-kartlari" disabled={rows.length === 0} />
            </Stack>
          </Stack>
          {done && (
            <Alert severity="success" onClose={() => setDone(null)} sx={{ mb: 1 }}>
              {done}
            </Alert>
          )}
          {rows.length === 0 ? (
            archived ? (
              <EmptyState title={translate('Arşivde ürün yok')} text={translate('Arşivlenen ürün kartları burada görünür ve geri alınabilir.')} />
            ) : critical === '1' ? (
              <EmptyCritical coverage={data.total} filtered={!!(categoryId || type || q.trim())} fallback={{ title: translate('Süzgeçlere uyan ürün yok'), text: translate('Süzgeçleri değiştirin ya da aramayı temizleyin.') }} />
            ) : filtered ? (
              <EmptyState title={translate('Süzgeçlere uyan ürün yok')} text={translate('Süzgeçleri değiştirin ya da aramayı temizleyin.')} />
            ) : (
              <EmptyState
                title={translate('Henüz ürün kartı yok')}
                text={data.canManage ? translate('İlk ürünü ekleyin ya da listenizi Excel dosyasından içe aktarın.') : translate('Ürün kartlarını stok yöneticisi ekler.')}
                action={
                  data.canManage && (
                    <Stack direction="row" spacing={1} justifyContent="center">
                      <Button variant="contained" onClick={() => setEditing('new')}>
                        {translate('Ürün ekle')}
                      </Button>
                      <Button variant="outlined" onClick={() => setImporting(true)}>
                        {translate('Excel\'den içe aktar')}
                      </Button>
                    </Stack>
                  )
                }
              />
            )
          ) : (
            <Box data-tour="stok-urun-tablo">
              <ResponsiveTable
                label={translate('Ürün kartları')}
                rows={rows}
                rowKey={(p) => p.id}
                toolbar={
                  <CardSortControl
                    options={[
                      { key: 'name', label: translate('Ürün') },
                      { key: 'code', label: translate('Stok kodu') },
                      { key: 'category', label: translate('Kategori') },
                      { key: 'quantity', label: translate('Miktar') },
                      { key: 'lastCost', label: translate('Son alış') },
                      { key: 'stockValue', label: translate('Stok değeri') },
                    ]}
                    value={sort.key}
                    dir={sort.dir}
                    onSort={toggleSort}
                  />
                }
                card={(p) => ({
                  label: p.name,
                  title: p.name,
                  subtitle: [p.code, p.brand, p.category.name].filter(Boolean).join(' · '),
                  amount: showQty(p.quantity, p.unit, p.displayUnit),
                  amountLabel: translate('Miktar'),
                  tone: !p.archived && (p.critical || p.quantity < 0) ? 'error' : undefined,
                  badge: p.archived ? <StatusBadge status="locked" label={translate('Arşivli')} /> : p.critical ? <StatusBadge status="critical" label={translate('Kritik')} /> : p.quantity < 0 ? <StatusBadge status="behind" label={translate('Eksi bakiye|stok')} /> : <StatusBadge status="ontrack" label={translate('Yeterli')} />,
                  fields: [
                    { label: translate('Tip'), value: p.typeLabel },
                    { label: translate('Kritik seviye'), value: p.criticalLevel === null ? '–' : showQty(p.criticalLevel, p.unit, p.displayUnit) },
                    { label: translate('Son alış'), value: p.lastCost === null ? '–' : `${fmtUnitCost(p.lastCost)} / ${p.unit.abbreviation}` },
                    { label: translate('Stok değeri'), value: <Money v={p.stockValue} /> },
                  ],
                  onOpen: () => navigate(productPath(p.id)),
                  actions: data.canManage ? (
                    p.archived ? (
                      <Button size="small" onClick={() => setConfirm({ p, action: 'restore' })} aria-label={translate('{name}: arşivden geri al', { name: p.name })}>
                        {translate('Geri al|arşiv')}
                      </Button>
                    ) : (
                      <>
                        <Button size="small" onClick={() => setEditing(p)} aria-label={translate('{name}: düzenle', { name: p.name })}>
                          {translate('Düzenle')}
                        </Button>
                        <Button size="small" color="error" onClick={() => setConfirm({ p, action: 'archive' })} aria-label={translate('{name}: arşivle', { name: p.name })}>
                          {translate('Arşivle')}
                        </Button>
                      </>
                    )
                  ) : undefined,
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label={translate('Ürün kartları')}>
                    <TableHead>
                      <TableRow>
                        <SortCell id="code" sort={sort} onSort={toggleSort} sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          {translate('Stok kodu')}
                        </SortCell>
                        <SortCell id="name" sort={sort} onSort={toggleSort}>
                          {translate('Ürün')}
                        </SortCell>
                        <SortCell id="category" sort={sort} onSort={toggleSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {translate('Kategori')}
                        </SortCell>
                        <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{translate('Tip')}</TableCell>
                        <SortCell id="quantity" sort={sort} onSort={toggleSort} align="right">
                          {translate('Miktar')}
                        </SortCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {translate('Kritik seviye')}
                        </TableCell>
                        <SortCell id="lastCost" sort={sort} onSort={toggleSort} align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {translate('Son alış')}
                        </SortCell>
                        <SortCell id="stockValue" sort={sort} onSort={toggleSort} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          {translate('Stok değeri')}
                        </SortCell>
                        <TableCell>{translate('Durum')}</TableCell>
                        {data.canManage && <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.map((p) => (
                        <TableRow key={p.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(productPath(p.id))}>
                          <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{p.code}</TableCell>
                          <TableCell>
                            <Typography variant="body2" component="a" href={productPath(p.id)} onClick={(e) => e.preventDefault()} sx={{ color: 'inherit', textDecoration: 'none', fontWeight: 500 }}>
                              {p.name}
                            </Typography>
                            {p.brand && (
                              <Typography variant="caption" color="text.secondary" display="block">
                                {p.brand}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{p.category.name}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{p.typeLabel}</TableCell>
                          <TableCell align="right" sx={numCell}>
                            {showQty(p.quantity, p.unit, p.displayUnit)}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                            {p.criticalLevel === null ? '–' : showQty(p.criticalLevel, p.unit, p.displayUnit)}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                            {p.lastCost === null ? '–' : `${fmtUnitCost(p.lastCost)} / ${p.unit.abbreviation}`}
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                            <Money v={p.stockValue} />
                          </TableCell>
                          <TableCell>
                            {p.archived ? <StatusBadge status="locked" label={translate('Arşivli')} /> : p.critical ? <StatusBadge status="critical" label={translate('Kritik')} /> : p.quantity < 0 ? <StatusBadge status="behind" label={translate('Eksi bakiye|stok')} /> : <StatusBadge status="ontrack" label={translate('Yeterli')} />}
                          </TableCell>
                          {data.canManage && (
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                              {p.archived ? (
                                <Button size="small" onClick={() => setConfirm({ p, action: 'restore' })}>
                                  {translate('Geri al|arşiv')}
                                </Button>
                              ) : (
                                <>
                                  <Button size="small" onClick={() => setEditing(p)}>
                                    {translate('Düzenle')}
                                  </Button>
                                  <Button size="small" color="error" onClick={() => setConfirm({ p, action: 'archive' })}>
                                    {translate('Arşivle')}
                                  </Button>
                                </>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}
        </>
      )}

      {editing && scope.businessId && <ProductDialog product={editing === 'new' ? null : editing} businessId={scope.businessId} branchPricing={rows.length === 0 || rows[0].branchPrice !== undefined} nutritionOpen={(rows[0] as ProductNutrition | undefined)?.nutrition !== undefined} onClose={() => setEditing(null)} />}
      {opening && data?.bulkMax && (
        <BulkRequestableDialog
          products={rows}
          max={data.bulkMax}
          onClose={() => setOpening(false)}
          onDone={(text) => {
            setOpening(false);
            setDone(text);
          }}
        />
      )}
      {pricing && (
        <ProductPricesDialog
          products={rows}
          onClose={() => setPricing(false)}
          onDone={(text) => {
            setPricing(false);
            setDone(text);
          }}
        />
      )}
      {importing && scope.businessId && (
        <ImportDialog
          title={translate('Ürün kartlarını içe aktar')}
          intro={translate('Stok kodu eşleşen ürünler güncellenir, eşleşmeyenler yeni kart olarak eklenir. Güncellemede boş bırakılan hücre eski değerini korur. Dosyada olmayan kategoriler kendiliğinden açılır.')}
          columns={meta.data?.productColumns ?? []}
          required={['name']}
          endpoint="/stock/products/import"
          body={{ businessId: scope.businessId }}
          templatePath={`/stock/products/export${stockQs({ businessId: scope.businessId, format: 'xlsx' })}`}
          templateName="urun-kartlari.xlsx"
          onClose={() => setImporting(false)}
        />
      )}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.action === 'archive' ? translate('Ürün kartı arşivlensin mi?') : translate('Ürün kartı geri alınsın mı?')}
          text={
            confirm.action === 'archive'
              ? translate('"{name}" listelerden ve ürün seçeneklerinden kalkar; hareket geçmişi korunur. Bakiyesi sıfır olmayan ürün arşivlenemez.', { name: confirm.p.name })
              : translate('"{name}" yeniden listelerde ve ürün seçeneklerinde görünür.', { name: confirm.p.name })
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
