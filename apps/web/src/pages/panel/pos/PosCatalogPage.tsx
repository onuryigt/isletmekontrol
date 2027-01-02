/**
 * Satış kataloğu (POS-1): kategoriler, ürünler, şube fiyatları ve kasadan
 * içe alma. Ürün kartında maliyet ve kâr marjı bağlı reçeteden gelir.
 * POS-2: menü ürünü (set menü), ürünün seçim grupları ve menü bölümleri,
 * kategori içinde ürünleri sürükleyerek sıralama.
 * POS-1b: alt kategori ve "satış ekranında göster", satış birimi (kg), görsel,
 * ek barkod, diğer diller, ileri tarihli fiyat, fiyat geçmişi; toplu fiyat,
 * Excel ile fiyat, satış ekranı görünümü ve şube fiyat tablosu (`?gorunum=toplu|onizleme|subeler`).
 */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import FilterListIcon from '@mui/icons-material/FilterList';
import SearchIcon from '@mui/icons-material/Search';
import StarIcon from '@mui/icons-material/Star';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import TableViewIcon from '@mui/icons-material/TableView';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  Link,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  MenuItem,
  Snackbar,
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
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import { BarcodeConflicts, CloseForm, useArchiveConfirm, useCatalogSettings } from './CatalogSettings';
import { SaleWindowField, saleWindowDraft, saleWindowOf, saleWindowProblem } from './SaleWindowField';
import { StockLinkDialog } from './StockLinkDialog';
import { useFormDraft } from '../../../lib/formDraft';
import { useAccess } from '../../../lib/session';
import { can } from '../../../lib/permissions';
import { REPORTS_PATH } from '../../../lib/salesReports';
import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader, useSteadyClose } from '../../../components/common';
import { ArchiveToggle } from '../../../components/table/ArchiveToggle';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { type CategoryKind, type GroupCondition, type ItemKind, type MenuAdmin, type MenuCategory, type MenuItem as PosMenuItem, marginText, type SaleUnit, taxLabel } from '../../../lib/pos';
import { CATEGORY_KIND_LABEL, type CustomSale, itemPath, kindOf, matchesCatalogSearch, readCatalogPref, useCatalogPrefKey, useMenuSales, writeCatalogPref } from '../../../lib/posD1b';
import { categoryTree, i18nPayload, type Lang, parentChoices, SALE_UNIT_LABEL } from '../../../lib/posCatalog';
import { fieldInput, fieldPayload } from '../../../lib/itemInfo';
import { ancestors, categoryPath, MAX_CATEGORY_DEPTH } from '../../../lib/menuTree';
import {
  conditionList,
  firstLimitProblem,
  type LimitDraft,
  limitDrafts,
  limitList,
  lonelyAlternatives,
  marginRangeText,
  marginStatus,
  mergeOrder,
  netPrice,
  POS_LINKS_INVALIDATE,
  POS_MENU_INVALIDATE,
  POS_PATHS,
  sameConditions,
  menuTaxRates,
  countryTaxRates,
  taxBpOf,
  usePosLinkOptions,
  usePosMenu,
  usePosOptionGroups,
} from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { STOCK2_PATHS } from '../../../lib/stock2';
import { srOnly } from '../srOnly';
import { BulkPriceTab } from './BulkPriceTab';
import { NewItems } from './NewItems';
import { UnknownBarcodes } from './UnknownBarcodes';
import { PriceEffects } from './PriceEffects';
import { AllergenField, BarcodesField, barcodeTaken, CourseField, courseInheritance, I18nFields, ItemImageField, PriceHistory, ScheduledPrices, VisibilityBadges } from './CatalogExtras';
import { type CatalogColumn, ColumnMenu, ListFilterRow, matchesListFilter, readColumns, readListFilter } from './catalogList';
import { BusinessPicker, ColorDot, ColorField, NoUnits, PART, useNarrow, usePosBusiness, withParts } from './common';
import { CustomSales } from './CustomSales';
import { ExcelPriceDialog } from './ExcelPriceDialog';
import { OptionGroupLinks, SetSlotLinks, type SlotLink } from './ItemLinks';
import { SampleMenuDialog, useMenuSamples } from './SampleMenuDialog';
import { ScaleExportDialog } from './ScaleExportDialog';
import { SteadyPrices } from './SteadyPrices';
import { SetupBatchesDialog } from './SetupBulk';
import { SetupWizard } from './SetupWizard';
import { PosPreviewTab } from './PosPreviewTab';
import { BranchPriceMatrix } from './BranchMatrix';
import { BranchItemOrderTab } from './BranchItemOrderTab';
import { ItemFieldInputs, ItemFieldsTab } from './ItemFieldsTab';
import { ItemTagsTab, TagPicker } from './ItemTagsTab';
import { BranchResetDialog, BranchResetUndoBar, BulkEditDialog } from './BulkEditDialogs';
import { useLeaveGuard } from './leaveGuard';
import { draggingSx, useSortable } from './Sortable';
import { SuggestionField } from './SuggestionField';
import { SuggestionFill } from './SuggestionFill';
import { useOpeningOrigin } from '../OpeningReturn';
import { BulkMoveDialog, BulkSkipAlert, CatalogGuide, CategoryHeader, CategoryKindField, CopyCategoryDialog, type RowAction, RowMenu, UndoBatchBar, useArchiveUndo, useBulkArchiveUndo } from './CatalogD1b';
import { BULK_MAX, type BulkRestoreResult, restoreText, selectedText, toggleAll, toggleOne, useBulkArchive, useBulkUnarchive, visibleSelection } from '../../../lib/posCatalogBulk';
import { imageSrc } from '../../pos/CatalogPane';
import { t as translate, tx } from '../../../i18n';

const NO_CATEGORY = '__none__';

type View = 'urunler' | 'toplu' | 'onizleme' | 'subeler' | 'sira' | 'etiketler' | 'alanlar';
/** `needs`: sunucu özelliği destekliyorsa görünür. */
const VIEWS: { value: View; label: string; edit?: boolean; needs?: 'tags' | 'itemFields' | 'branchItemOrder' }[] = [
  { value: 'urunler', label: tx('Ürünler') },
  { value: 'toplu', label: tx('Toplu fiyat'), edit: true },
  { value: 'onizleme', label: tx('Satış ekranı görünümü') },
  { value: 'subeler', label: tx('Şube fiyatları') },
  { value: 'sira', label: tx('Şube sırası'), needs: 'branchItemOrder' },
  { value: 'etiketler', label: tx('Etiketler'), needs: 'tags' },
  { value: 'alanlar', label: tx('Ek alanlar'), needs: 'itemFields' },
];

const KATEGORISIZ = 'kategorisiz';

export function PosCatalogPage() {
  const origin = useOpeningOrigin();
  const prefKey = useCatalogPrefKey();
  const [params, setParams] = useSearchParams();
  const { units, businessId, branchId } = usePosBusiness(params.get('isletme') ?? '');
  // Şube fiyat tablosunda kaydedilmemiş hücre varken sekme, işletme ya da sayfa sorulmadan değişmesin.
  const [matrixDirty, setMatrixDirty] = useState(false);
  const leaveMatrix = useLeaveGuard(matrixDirty);
  const setBusinessId = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('isletme', id);
    next.delete('kategori');
    next.delete('etiket');
    next.delete('sube');
    setParams(next);
  };
  const menu = usePosMenu(businessId);
  const data = menu.data;
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<PosMenuItem | 'new' | null>(null);
  const [newIn, setNewIn] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<ItemPrefill | null>(null);
  const [prices, setPrices] = useState<PosMenuItem | null>(null);
  const [importing, setImporting] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [setup, setSetup] = useState(params.get('kurulum') === '1');
  const [excel, setExcel] = useState(false);
  const [scale, setScale] = useState(false);
  const [editCategory, setEditCategory] = useState<MenuCategory | { parentId: string | null } | null>(null);
  const [copyCategory, setCopyCategory] = useState<MenuCategory | null>(null);
  const [guide, setGuide] = useState(false);
  const [conflicts, setConflicts] = useState(false);
  const confirm = useArchiveConfirm();
  const { data: access } = useAccess();
  const publish = useAccountMutation((api, id: string) => api.post<{ branches: number }>('/pos/menu/publish', { businessId: id }), POS_MENU_INVALIDATE);
  const [notice, setNotice] = useState('');
  const canEdit = !!data?.canEditCatalog;
  const navigate = useNavigate();
  // D1b: kategori süzgeci (`?kategori=`) ve arşiv görünümü (`?arsiv=1`) adreste; yenilemede korunur.
  const rawCategory = params.get('kategori') ?? '';
  const categoryFilter = rawCategory === KATEGORISIZ ? NO_CATEGORY : rawCategory;
  const showArchived = params.get('arsiv') === '1';
  const listFilter = readListFilter(params);
  const filterCount = Object.values(listFilter).filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = useState(filterCount > 0);
  const [chosenColumns, setColumns] = useState<CatalogColumn[] | null>(null);
  const columns = chosenColumns ?? readColumns(prefKey);
  const tagFilter = data?.tags?.find((x) => x.id === params.get('etiket'))?.id ?? '';
  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, state: key !== 'sube' && origin?.opening.businessId === businessId && origin.opening.branchId === branchId ? origin : undefined },
    );
  const setCategoryFilter = (id: string) => setParam('kategori', id === NO_CATEGORY ? KATEGORISIZ : id || null);
  const setShowArchived = (v: boolean) => setParam('arsiv', v ? '1' : null);
  const rawView = (params.get('gorunum') as View | null) ?? (rawCategory || showArchived ? 'urunler' : readCatalogPref(prefKey).view) ?? null;
  const views = VIEWS.filter((v) => (!v.edit || canEdit) && (!v.needs || !!data?.[v.needs]));
  const view: View = views.some((v) => v.value === rawView) ? rawView! : 'urunler';
  const setView = (v: View) => {
    // D1b: son seçilen görünüm hatırlanır (menüden yeniden girişte de açılır).
    writeCatalogPref(prefKey, { view: v });
    setParam('gorunum', v === 'urunler' ? null : v);
  };
  const reorderItems = useAccountMutation((api, ids: string[]) => api.put('/pos/menu/items/order', { businessId, ids }), POS_MENU_INVALIDATE);
  const archiveCategory = useAccountMutation((api, id: string) => api.patch(`/pos/menu/categories/${id}`, { archived: true }), POS_MENU_INVALIDATE);
  const undoCategory = useArchiveUndo('category');
  const undoItem = useArchiveUndo('item');
  // P3: toplu seçim kipi (taşı, arşivle, arşivden çıkar).
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [moving, setMoving] = useState<string[] | null>(null);
  const [bulkEditing, setBulkEditing] = useState<{ ids: string[] } | { category: MenuCategory } | null>(null);
  const [resetting, setResetting] = useState<string[] | null>(null);
  const [restoreResult, setRestoreResult] = useState<BulkRestoreResult | null>(null);
  const bulkArchive = useBulkArchive();
  const bulkUnarchive = useBulkUnarchive();
  const bulkUndo = useBulkArchiveUndo(businessId);
  const endSelect = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const sortable = canEdit && !selecting && !showArchived && !!categoryFilter && !tagFilter && !filterCount && !q.trim();
  const sales = useMenuSales(businessId, view === 'urunler' && !!categoryFilter && categoryFilter !== NO_CATEGORY);

  const samples = useMenuSamples(businessId, canEdit && data?.items.length === 0);
  const [sampling, setSampling] = useState(false);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const catalogBranch = data?.branches.find(b => b.id === branchId);
  if (data && params.has('sube') && (params.getAll('sube').length !== 1 || !catalogBranch)) {
    return <Alert severity="warning" action={<Button onClick={() => setParam('sube', null)}>{translate('Kataloğa dön')}</Button>}>
      {translate('Seçili şube bu işletme için doğrulanamadı. Katalogdan şubeyi yeniden seçin.')}
    </Alert>;
  }
  const selectedCategory = data?.categories.find((c) => c.id === categoryFilter);
  // Kategoriyi tek şubede açıp kapatmaya o şubenin yetkisi yeter.
  const canSwitchBranch = !!data?.bulkMax && !!selectedCategory && !selectedCategory.archived && data.branches.some((b) => b.editable);
  const items = (data?.items ?? []).filter((i) => {
    if (i.archived !== showArchived) return false;
    if (tagFilter && !i.tagIds?.includes(tagFilter)) return false;
    if (categoryFilter === NO_CATEGORY && i.menuCategoryId) return false;
    if (categoryFilter && categoryFilter !== NO_CATEGORY && i.menuCategoryId !== categoryFilter) return false;
    return matchesListFilter(i, listFilter) && matchesCatalogSearch(i, q, data?.categories ?? []);
  });
  const live = (data?.items ?? []).filter((i) => !i.archived);
  const margins = live.map((i) => i.marginBp).filter((m): m is number => m !== null);
  const avgMargin = margins.length ? Math.round(margins.reduce((a, b) => a + b, 0) / margins.length) : null;
  const noRecipe = live.filter((i) => i.kind !== 'SET' && !i.recipe).length;
  const archivedCount = (data?.items ?? []).length - live.length;
  const salesOf = selectedCategory && sales.data ? new Map(sales.data.items.map((s) => [s.itemId, s])) : null;
  // Arama sonucu daralsa da pay bütün kategorideki satış üzerinden hesaplanır.
  const categoryRevenue = salesOf ? (data?.items ?? [])
    .filter((i) => i.menuCategoryId === categoryFilter && i.archived === showArchived)
    .reduce((a, i) => a + Math.max(0, salesOf.get(i.id)?.revenue ?? 0), 0) : 0;
  const addItem = (categoryId: string | null) => {
    setNewIn(categoryId);
    setEditing('new');
  };

  return (
    <>
      {leaveMatrix.dialog}
      <PageHeader
        title={data ? translate('Satış kataloğu ({adet})', { adet: fmtNumber((data.items ?? []).filter((i) => !i.archived).length) }) : translate('Satış kataloğu')}
        subtitle={translate('Satış ekranında görünen kategoriler, ürünler ve fiyatlar. Fiyatlar KDV dahildir; şubeye göre ayrı fiyat verilebilir.')}
        action={
          canEdit && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" onClick={() => setSetup(true)}>{translate('Kurulum asistanı')}</Button>
              {!!(catalogBranch ?? data?.branches[0]) && <Button onClick={() => setUndoing(true)}>{translate('Toplu eklemeyi geri al')}</Button>}
              <Button onClick={() => setConflicts(true)}>{translate('Tekrarlanan barkodlar')}</Button>
              {!!data?.bulkMax && live.some((i) => i.saleUnit === 'KG') && <Button onClick={() => setScale(true)}>{translate('Terazi dosyası')}</Button>}
              {can(access, 'SALES_VIEW') && <Button component={RouterLink} to={REPORTS_PATH + '/gruplar'}>{translate('Ürün rapor grupları')}</Button>}
              <Button disabled={publish.isPending} onClick={() => businessId && publish.mutate(businessId, {
                onSuccess: r => setNotice(translate('{adet} şubeye katalog yenileme bildirimi gönderildi.', { adet: r.branches })),
              })}>{translate('Değişiklikleri POS’a aktar')}</Button>
              <Button startIcon={<SchoolOutlinedIcon />} onClick={() => setGuide(true)}>
                {translate('Rehber · 2 dk')}
              </Button>
              <Button startIcon={<TableViewIcon />} variant="outlined" onClick={() => setExcel(true)}>
                {translate('Excel ile fiyat')}
              </Button>
              <Button startIcon={<DownloadIcon />} variant="outlined" onClick={() => setImporting(true)}>
                {translate('Kasadan gelen ürünleri içe al')}
              </Button>
              <Button startIcon={<AddIcon />} variant="contained" onClick={() => addItem(categoryFilter && categoryFilter !== NO_CATEGORY ? categoryFilter : null)}>
                {translate('Ürün ekle')}
              </Button>
            </Stack>
          )
        }
      />
      {units.businesses.length === 0 ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={(id) => leaveMatrix.guard(() => setBusinessId(id))} />
          </Stack>
          <ErrorAlert error={menu.error} />
          {menu.isPending ? (
            <Loading />
          ) : data ? (
            <>
              {!canEdit && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {translate('Kataloğu işletme düzeyinde yetkili kişiler düzenler. Siz yönettiğiniz şubelerin fiyatlarını ve satışa açık olup olmadığını değiştirebilirsiniz.')}
                </Alert>
              )}
              <Tabs data-tour="menu-katalog-sekmeler" value={view} onChange={(_, v: View) => leaveMatrix.guard(() => setView(v))} aria-label={translate('Katalog görünümü')} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
                {views.map((v) => (
                  <Tab key={v.value} value={v.value} label={translate(v.label)} id={`pos-cat-tab-${v.value}`} aria-controls={`pos-cat-panel-${v.value}`} />
                ))}
              </Tabs>
              {view === 'toplu' && (
                <Box role="tabpanel" id="pos-cat-panel-toplu" aria-labelledby="pos-cat-tab-toplu">
                  {businessId && <UndoBatchBar businessId={businessId} />}
                  {businessId && <PriceEffects key={businessId + '-zam'} businessId={businessId} />}
                  <SuggestionFill key={businessId + '-oneri'} menu={data} />
                  <BulkPriceTab key={businessId} menu={data} />
                </Box>
              )}
              {view === 'onizleme' && (
                <Box role="tabpanel" id="pos-cat-panel-onizleme" aria-labelledby="pos-cat-tab-onizleme">
                  <ErrorAlert error={archiveCategory.error ?? reorderItems.error} />
                  <PosPreviewTab
                    key={businessId}
                    menu={data}
                    branchId={catalogBranch?.id ?? data.branches[0]?.id ?? ''}
                    setBranchId={id => setParam('sube', id)}
                    canEdit={canEdit}
                    onEditItem={(id) => setEditing(data.items.find((i) => i.id === id) ?? null)}
                    onAddItem={addItem}
                    onAddSubcategory={(parentId) => setEditCategory({ parentId })}
                    onReorder={(ids) => reorderItems.mutateAsync(mergeOrder(data.items.map((i) => i.id), ids))}
                    onAddCategory={() => setEditCategory({ parentId: null })}
                    onCopyCategory={setCopyCategory}
                    onArchiveCategory={(c, afterArchive) => confirm.ask(c.name, () => archiveCategory.mutate(c.id, {
                      onSuccess: () => { undoCategory.notify(c.id, c.name); afterArchive(); },
                    }))}
                    onEditCategory={(id) => {
                      const c = data.categories.find((x) => x.id === id);
                      if (c) setEditCategory(c);
                    }}
                  />
                </Box>
              )}
              {view === 'subeler' && businessId && (
                <Box role="tabpanel" id="pos-cat-panel-subeler" aria-labelledby="pos-cat-tab-subeler">
                  {!!data.bulkMax && <BranchResetUndoBar key={businessId + '-geri'} businessId={businessId} />}
                  <BranchPriceMatrix key={businessId} businessId={businessId} onDirty={setMatrixDirty} />
                </Box>
              )}
              {view === 'sira' && (
                <Box role="tabpanel" id="pos-cat-panel-sira" aria-labelledby="pos-cat-tab-sira">
                  <BranchItemOrderTab key={businessId} menu={data} initialBranch={catalogBranch?.id} />
                </Box>
              )}
              {view === 'etiketler' && (
                <Box role="tabpanel" id="pos-cat-panel-etiketler" aria-labelledby="pos-cat-tab-etiketler">
                  <ItemTagsTab key={businessId} menu={data} />
                </Box>
              )}
              {view === 'alanlar' && (
                <Box role="tabpanel" id="pos-cat-panel-alanlar" aria-labelledby="pos-cat-tab-alanlar">
                  <ItemFieldsTab key={businessId} menu={data} />
                </Box>
              )}
              {view === 'urunler' && (
                <Box role="tabpanel" id="pos-cat-panel-urunler" aria-labelledby="pos-cat-tab-urunler">
                  {canEdit && data.customSales && businessId && <CustomSales businessId={businessId} onAdd={(x) => { setPrefill(x); addItem(null); }} onOpen={(id) => setEditing(data.items.find((i) => i.id === id) ?? null)} />}
                  <Grid container spacing={1.5} sx={{ mb: 2 }}>
                    <Grid size={{ xs: 6, md: 4 }}>
                      <StatTile label={translate('Satıştaki ürün')} value={live.filter((i) => i.active).length} note={translate('{n} kategoride', { n: data.categories.filter((c) => !c.archived).length })} />
                    </Grid>
                    <Grid size={{ xs: 6, md: 4 }}>
                      <StatTile label={translate('Ortalama kâr marjı')} value={marginText(avgMargin)} note={margins.length ? translate('reçetesi olan {adet} üründe', { adet: margins.length }) : translate('maliyeti bilinen ürün yok')} />
                    </Grid>
                    <Grid size={{ xs: 12, md: 4 }}>
                      <StatTile label={translate('Reçetesi olmayan')} value={noRecipe} trend={noRecipe ? 'bad' : 'neutral'} note={noRecipe ? translate('maliyet ve marj görünmez') : translate('her ürünün maliyeti biliniyor')} />
                    </Grid>
                  </Grid>
                  {canEdit && data.steadyPrices && businessId && <SteadyPrices key={businessId} businessId={businessId} />}
                  {canEdit && data.unknownBarcodes && businessId && <UnknownBarcodes businessId={businessId} menu={data} branchCount={data.branches.length} onAdd={(x) => { setPrefill({ name: x.stockName ?? '', price: null, taxRateBp: null, barcode: x.barcode }); addItem(null); }} />}
                  {businessId && !showArchived && <NewItems key={businessId + '-yeni'} businessId={businessId} />}
                  {/* Asistan yanda açıkken ekran değil kalan yer daralır; iki sütun kutunun genişliğine bakar. */}
                  <Box sx={{ containerType: 'inline-size' }}>
                  <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)', '@container (min-width: 840px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)' } }}>
                    <Box data-tour="menu-katalog-kategoriler">
                      <CategoriesCard
                        menu={data}
                        canEdit={canEdit}
                        selected={categoryFilter}
                        onSelect={setCategoryFilter}
                        onEdit={setEditCategory}
                        onCopy={setCopyCategory}
                        onArchive={(c) => confirm.ask(c.name, () => archiveCategory.mutate(c.id, { onSuccess: () => { undoCategory.notify(c.id, c.name); if (categoryFilter === c.id) setCategoryFilter(''); } }))}
                        archiveError={archiveCategory.error}
                      />
                    </Box>
                    <Box>
                      <SectionCard title={translate('Ürünler')} subtitle={archivedCount ? translate('{adet} ürün, {arsiv} arşivde', { adet: live.length, arsiv: archivedCount }) : translate('{adet} ürün', { adet: live.length })}>
                        {selectedCategory && (
                          <CategoryHeader
                            category={selectedCategory}
                            parent={data.categories.find((c) => c.id === selectedCategory.parentId)}
                            parentPath={selectedCategory.parentId ? categoryPath(data.categories, selectedCategory.parentId) : undefined}
                            count={data.items.filter((i) => i.menuCategoryId === selectedCategory.id && !i.archived).length}
                            canEdit={canEdit || canSwitchBranch}
                            onClose={() => setCategoryFilter('')}
                            actions={
                              <>
                                {canEdit && !selectedCategory.archived && (
                                  <Button variant="contained" startIcon={<AddIcon />} onClick={() => addItem(selectedCategory.id)} sx={{ minHeight: 40 }}>
                                    {translate('Yeni ürün')}
                                  </Button>
                                )}
                                {canEdit && ancestors(data.categories, selectedCategory.id).length + 1 < MAX_CATEGORY_DEPTH && !selectedCategory.archived && (
                                  <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditCategory({ parentId: selectedCategory.id })} sx={{ minHeight: 40 }}>
                                    {translate('Alt kategori')}
                                  </Button>
                                )}
                                {canSwitchBranch && (
                                  <Button variant="outlined" onClick={() => setBulkEditing({ category: selectedCategory })} sx={{ minHeight: 40 }}>
                                    {translate('Şubede aç ya da kapat')}
                                  </Button>
                                )}
                                {canEdit && (
                                  <Button variant="outlined" onClick={() => setEditCategory(selectedCategory)} sx={{ minHeight: 40 }}>
                                    {translate('Düzenle')}
                                  </Button>
                                )}
                              </>
                            }
                          />
                        )}
                        <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap" useFlexGap>
                          <TextField
                            data-tour="menu-katalog-ara"
                            size="small"
                            label={translate('Ara')}
                            placeholder={translate('Ürün, kod, barkod ya da kategori')}
                            value={q}
                            onChange={(e) => setQ(e.target.value)}
                            sx={{ flex: '1 1 100%' }}
                            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
                          />
                          <TextField select size="small" label={translate('Kategori')} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} sx={{ flex: '1 1 200px' }}>
                            <MenuItem value="">{translate('Bütün kategoriler')}</MenuItem>
                            <MenuItem value={NO_CATEGORY}>{translate('Kategorisiz')}</MenuItem>
                            {categoryTree(data.categories).map(({ category: c, depth }) => (
                              <MenuItem key={c.id} value={c.id} sx={{ pl: 2 + depth * 1.5 }}>
                                {depth ? '↳ ' : ''}
                                {depth ? categoryPath(data.categories, c.id) : c.name}
                                {c.archived ? translate(' (arşivde)') : ''}
                              </MenuItem>
                            ))}
                          </TextField>
                          {!!data.tags?.length && (
                            <TextField select size="small" label={translate('Etiket')} value={tagFilter} onChange={(e) => setParam('etiket', e.target.value || null)} sx={{ flex: '1 1 160px' }}>
                              <MenuItem value="">{translate('Bütün etiketler')}</MenuItem>
                              {data.tags.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
                            </TextField>
                          )}
                          <ArchiveToggle value={showArchived ? 'archived' : 'active'} onChange={(v) => { setSelected(new Set()); setShowArchived(v === 'archived'); }} counts={{ active: live.length, archived: archivedCount }} activeLabel={translate('Satıştakiler')} />
                          <Button variant="outlined" startIcon={<FilterListIcon />} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} sx={{ minHeight: 40 }}>
                            {filterCount ? translate('Süzgeçler ({adet})', { adet: filterCount }) : translate('Süzgeçler')}
                          </Button>
                          <ColumnMenu value={columns} hasSales={!!selectedCategory} onChange={(next) => { setColumns(next); writeCatalogPref(prefKey, { columns: next }); }} />
                          {canEdit && (items.length > 0 || selecting) && (
                            <Button variant={selecting ? 'contained' : 'outlined'} aria-pressed={selecting} onClick={() => (selecting ? endSelect() : setSelecting(true))} sx={{ minHeight: 40 }}>
                              {selecting ? translate('Seçimi bitir') : translate('Seç')}
                            </Button>
                          )}
                        </Stack>
                        {filtersOpen && (
                          <ListFilterRow items={data.items} value={listFilter} onChange={(patch) => {
                            setParams((prev) => {
                              const next = new URLSearchParams(prev);
                              for (const [key, v] of Object.entries(patch)) if (v) next.set(key, v); else next.delete(key);
                              return next;
                            }, { replace: true });
                          }} />
                        )}
                        {restoreResult && <BulkSkipAlert result={restoreResult} onClose={() => setRestoreResult(null)} />}
                        {selecting && canEdit && (
                          <SelectionBar
                            max={data.bulkMax ?? BULK_MAX}
                            onEdit={data.bulkMax ? () => setBulkEditing({ ids: visibleSelection(selected, items) }) : undefined}
                            onReset={data.bulkMax && data.branches.some((b) => b.editable) ? () => setResetting(visibleSelection(selected, items)) : undefined}
                            count={visibleSelection(selected, items).length}
                            archived={showArchived}
                            busy={bulkArchive.isPending || bulkUnarchive.isPending}
                            error={bulkArchive.error ?? bulkUnarchive.error}
                            onClear={() => setSelected(new Set())}
                            onMove={() => setMoving(visibleSelection(selected, items))}
                            onArchive={() => {
                              const ids = visibleSelection(selected, items);
                              if (businessId) confirm.ask(translate('{adet} seçili ürün', { adet: ids.length }), () => bulkArchive.mutate({ businessId, ids }, { onSuccess: (r) => { setSelected(new Set()); bulkUndo.notify(r.ids); } }));
                            }}
                            onRestore={() => {
                              const ids = visibleSelection(selected, items);
                              if (businessId) bulkUnarchive.mutate({ businessId, ids }, { onSuccess: (r) => { setSelected(new Set()); if (r.skipped.length) setRestoreResult(r); else setNotice(restoreText(r)); } });
                            }}
                          />
                        )}
                        {data.items.length === 0 ? (
                          <EmptyState
                            title={translate('Katalogda ürün yok')}
                            text={canEdit ? translate('Ürünleri tek tek ekleyin ya da kasanızdan gelen satışlardaki ürünleri içe alın.') : translate('İşletme kataloğu henüz hazırlanmadı.')}
                            action={
                              canEdit && (
                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="center">
                                  {!!samples.data?.sectors.length && (
                                    <Button variant="contained" onClick={() => setSampling(true)}>{translate('Örnek menüyle başla')}</Button>
                                  )}
                                  <Button variant={samples.data?.sectors.length ? 'outlined' : 'contained'} onClick={() => setImporting(true)}>
                                    {translate('Kasadan gelen ürünleri içe al')}
                                  </Button>
                                </Stack>
                              )
                            }
                          />
                        ) : items.length === 0 ? (
                          selectedCategory && !showArchived && !tagFilter && !filterCount && !q.trim() ? (
                            <EmptyState
                              title={translate('Bu kategoride henüz ürün yok')}
                              text={canEdit ? translate('İlk ürünü ekleyin; satış ekranında bu kategorinin altında görünür.') : translate('Bu kategoriye henüz ürün eklenmedi.')}
                              action={
                                canEdit &&
                                !selectedCategory.archived && (
                                  <Button variant="contained" startIcon={<AddIcon />} onClick={() => addItem(selectedCategory.id)}>
                                    {translate('Yeni ürün')}
                                  </Button>
                                )
                              }
                            />
                          ) : (
                            <Typography color="text.secondary" sx={{ py: 2 }}>
                              {showArchived ? translate('Arşivde bu süzgece uyan ürün yok.') : translate('Bu süzgece uyan ürün yok.')}
                            </Typography>
                          )
                        ) : (
                          <>
                            {canEdit && !showArchived && (
                              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                                {sortable
                                  ? translate('Satış ekranındaki sırayı değiştirmek için tutamaktan sürükleyin ya da tutamağa gelip Boşluk, oklar ve Boşluk ile taşıyın.')
                                  : q.trim() || ((tagFilter || filterCount) && categoryFilter)
                                    ? translate('Aramadayken ya da süzerken sıralama kapalı.')
                                    : translate('Ürünleri sıralamak için bir kategori seçin.')}
                              </Typography>
                            )}
                            <ErrorAlert error={sales.error ?? reorderItems.error} />
                            <ItemList
                              menu={data}
                              items={items}
                              columns={columns}
                              canEdit={canEdit}
                              onEdit={setEditing}
                              onPrices={setPrices}
                              sortable={sortable}
                              onReorder={(ids) => reorderItems.mutateAsync(mergeOrder(data.items.map((i) => i.id), ids))}
                              onArchived={(i) => undoItem.notify(i.id, i.name)}
                              ask={confirm.ask}
                              selection={selecting && canEdit ? { selected, onToggle: (id) => setSelected((s) => toggleOne(s, id)), onToggleAll: () => setSelected((s) => toggleAll(s, items)) } : undefined}
                              sales={salesOf ? { of: (id) => salesOf.get(id) ?? null, total: categoryRevenue, days: sales.data?.days ?? 30 } : undefined}
                            />
                          </>
                        )}
                      </SectionCard>
                    </Box>
                  </Box>
                  </Box>
                </Box>
              )}
            </>
          ) : null}
        </>
      )}
      {undoCategory.element}
      {undoItem.element}
      {bulkUndo.element}
      {moving && data && businessId && (
        <BulkMoveDialog
          businessId={businessId}
          ids={moving}
          categories={data.categories}
          onClose={() => setMoving(null)}
          onMoved={(text) => {
            setMoving(null);
            setSelected(new Set());
            setNotice(text);
          }}
        />
      )}
      {bulkEditing && data && (
        <BulkEditDialog
          menu={data}
          target={bulkEditing}
          onClose={() => setBulkEditing(null)}
          onDone={(text) => {
            setBulkEditing(null);
            setSelected(new Set());
            setNotice(text);
          }}
        />
      )}
      {resetting && data && (
        <BranchResetDialog
          menu={data}
          ids={resetting}
          onClose={() => setResetting(null)}
          onDone={(text) => {
            setResetting(null);
            setSelected(new Set());
            setNotice(text);
          }}
        />
      )}
      {confirm.dialog}
      <ErrorAlert error={publish.error} />
      {conflicts && data && canEdit && <BarcodeConflicts menu={data} onEdit={setEditing} onClose={() => setConflicts(false)} />}
      <Snackbar open={!!notice} message={notice} autoHideDuration={4000} onClose={() => setNotice('')} />
      {editing && data && businessId && (
        <ItemDialog
          menu={data}
          businessId={businessId}
          initialBranch={catalogBranch?.id}
          item={editing === 'new' ? null : (data.items.find((i) => i.id === editing.id) ?? editing)}
          defaultCategory={editing === 'new' ? newIn : null}
          prefill={editing === 'new' ? prefill : null}
          onCreated={() => setNotice(translate('Ürün oluşturuldu.'))}
          onClose={() => { setEditing(null); setPrefill(null); }}
        />
      )}
      {editCategory && data && (
        <CategoryDialog
          menu={data}
          category={'id' in editCategory ? editCategory : null}
          defaultParent={'id' in editCategory ? null : editCategory.parentId}
          onCreated={() => setNotice(translate('Kategori oluşturuldu.'))}
          onClose={() => setEditCategory(null)}
          onArchive={(c) => confirm.ask(c.name, () =>
            archiveCategory.mutate(c.id, {
              onSuccess: () => {
                setEditCategory(null);
                undoCategory.notify(c.id, c.name);
                if (categoryFilter === c.id) setCategoryFilter('');
              },
            }))
          }
          archiveError={archiveCategory.error}
        />
      )}
      {guide && (
        <CatalogGuide
          onClose={() => setGuide(false)}
          steps={[
            { title: translate('Kategorileri açın'), text: translate('Satış ekranının solundaki sırayla görünür. Ana kategorinin altına alt kategori açılabilir; depozito gibi ciroya girmeyecek kalemler için kategori tipini "Ciro dışı" seçin.'), action: { label: translate('Kategori ekle'), onClick: () => setEditCategory({ parentId: null }) } },
            { title: translate('Ürünleri ekleyin'), text: translate('Ad, kategori, fiyat (KDV dahil) ve KDV yeter. Kasanızdan satış geliyorsa "Kasadan gelen ürünleri içe al" ile hepsini tek seferde alabilirsiniz.'), action: { label: translate('Ürün ekle'), onClick: () => addItem(null) } },
            { title: translate('Seçenekleri bağlayın'), text: translate('Boy, süt, ekstra gibi seçim grupları Seçenekler sayfasında tanımlanır; ürünün ayrıntı sayfasından ya da penceresinden bağlanır.'), action: { label: translate('Seçenekler sayfası'), onClick: () => navigate(POS_PATHS.options) } },
            { title: translate('Reçete ve maliyet'), text: translate('Ürünün ayrıntı sayfasında reçete yazın ya da hazır ürünü stok kartına bağlayın; maliyet ve kâr marjı listede görünür, satışta stok düşülür.') },
            { title: translate('Satış ekranında nasıl görünecek'), text: translate('Satış ekranı görünümünde kasiyerin göreceği düzene bakın; düzenleme kipinde kutucukları sürükleyerek sıralayın.'), action: { label: translate('Satış ekranı görünümü'), onClick: () => setView('onizleme') } },
            { title: translate('Fiyatları toplu güncelleyin'), text: translate('Toplu fiyat sekmesinde yüzde ve yuvarlamayla, ya da Excel ile fiyat değiştirin; ileri tarihe planlayabilir, son değişikliği tek adımda geri alabilirsiniz.'), action: { label: translate('Toplu fiyat'), onClick: () => setView('toplu') } },
          ]}
        />
      )}
      {copyCategory && <CopyCategoryDialog category={copyCategory} onClose={() => setCopyCategory(null)} onCopied={(id) => setCategoryFilter(id)} />}
      {prices && data && <BranchPricesDialog menu={data} item={data.items.find((i) => i.id === prices.id) ?? prices} onClose={() => setPrices(null)} />}
      {setup && canEdit && data && <SetupWizard key={businessId} menu={data} initialBranch={catalogBranch?.id} close={() => { setSetup(false); if (params.has('kurulum')) setParam('kurulum', null); }} />}
      {importing && data && businessId && <ImportDialog menu={data} businessId={businessId} onClose={() => setImporting(false)} />}
      {undoing && data && !!(catalogBranch ?? data.branches[0]) && <SetupBatchesDialog branchId={(catalogBranch ?? data.branches[0]).id} kind="MENU" onClose={() => setUndoing(false)} />}
      {sampling && businessId && <SampleMenuDialog key={businessId} businessId={businessId} onClose={() => setSampling(false)} />}
      {scale && data && <ScaleExportDialog menu={data} initialBranch={catalogBranch?.id} onClose={() => setScale(false)} />}
      {excel && data && <ExcelPriceDialog menu={data} onClose={() => setExcel(false)} />}
    </>
  );
}

// ---- Kategoriler ----

type TreeNode = { category: MenuCategory; depth: number };

/**
 * Kategoriler (D1-7): kökler kendi aralarında, alt kategoriler üstlerinin
 * içinde sürüklenerek ya da klavyeyle (tutamakta Boşluk, oklar, Boşluk)
 * sıralanır. Satırda "satış ekranında göster" anahtarı ve ⋯ menüsü
 * (Düzenle, Kopyala, Arşivle). Arşivleme onay sormaz; 5 sn "Geri al".
 */
function CategoriesCard({
  menu,
  canEdit,
  selected,
  onSelect,
  onEdit,
  onCopy,
  onArchive,
  archiveError,
}: {
  menu: MenuAdmin;
  canEdit: boolean;
  selected: string;
  onSelect(id: string): void;
  onEdit(c: MenuCategory | { parentId: string | null }): void;
  onCopy(c: MenuCategory): void;
  onArchive(c: MenuCategory): void;
  archiveError?: unknown;
}) {
  const active = menu.categories.filter((c) => !c.archived);
  const archived = menu.categories.filter((c) => c.archived);
  const tree = categoryTree(active);
  const roots = tree.filter((n) => n.depth === 0).map((n) => n.category);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/menu/categories/order', { businessId: menu.business.id, ids }), POS_MENU_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/menu/categories/${id}`, { archived: false }), POS_MENU_INVALIDATE);
  const toggle = useAccountMutation((api, v: { id: string; showOnPos: boolean }) => api.patch(`/pos/menu/categories/${v.id}`, { showOnPos: v.showOnPos }), POS_MENU_INVALIDATE);
  const full = [...active].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => c.id);
  const save = (ids: string[]) => reorder.mutateAsync(mergeOrder(full, ids));
  const rootSort = useSortable<MenuCategory>({ items: roots, getId: (c) => c.id, getLabel: (c) => c.name, onReorder: save, disabled: !canEdit || reorder.isPending });
  // menu2: seçili kategori (derin ağaçta) — "Alt kategori ekle" onun altına açar; 5. seviyede açılmaz.
  const selectedNode = tree.find((n) => n.category.id === selected);
  const subParent = selectedNode ? (selectedNode.depth + 1 < MAX_CATEGORY_DEPTH ? selectedNode.category : null) : roots[0];
  const arrows = ({ depth, category }: TreeNode) => {
    const ids = tree.filter((n) => n.depth === depth && (!depth || n.category.parentId === category.parentId)).map((n) => n.category.id);
    const index = ids.indexOf(category.id);
    const move = (step: number) => {
      const next = [...ids];
      [next[index], next[index + step]] = [next[index + step], next[index]];
      reorder.mutate(mergeOrder(full, next));
    };
    return (
      <Stack>
        <IconButton size="small" aria-label={translate('{ad} yukarı taşı', { ad: category.name })} disabled={index <= 0 || reorder.isPending} onClick={() => move(-1)}>
          <ArrowUpwardIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={translate('{ad} aşağı taşı', { ad: category.name })} disabled={index === ids.length - 1 || reorder.isPending} onClick={() => move(1)}>
          <ArrowDownwardIcon fontSize="small" />
        </IconButton>
      </Stack>
    );
  };
  const row = (node: TreeNode, handle: ReactNode) => (
    <CategoryRow
      node={node}
      menu={menu}
      canEdit={canEdit}
      selected={selected === node.category.id}
      handle={canEdit ? <>{handle}{arrows(node)}</> : null}
      onSelect={() => onSelect(selected === node.category.id ? '' : node.category.id)}
      onToggle={(v) => toggle.mutate({ id: node.category.id, showOnPos: v })}
      toggling={toggle.isPending}
      actions={[
        { label: translate('Düzenle'), icon: <EditOutlinedIcon fontSize="small" />, onClick: () => onEdit(node.category) },
        { label: translate('Kopyala'), icon: <ContentCopyIcon fontSize="small" />, onClick: () => onCopy(node.category) },
        ...(node.depth + 1 < MAX_CATEGORY_DEPTH ? [{ label: translate('Alt kategori ekle'), icon: <AddIcon fontSize="small" />, onClick: () => onEdit({ parentId: node.category.id }) }] : []),
        { label: translate('Arşivle'), icon: <Inventory2OutlinedIcon fontSize="small" />, danger: true, onClick: () => onArchive(node.category) },
      ]}
    />
  );
  return (
    <SectionCard
      title={translate('Kategoriler')}
      subtitle={translate('Satış ekranında soldaki sırayla görünür; alt kategoriler üst kategori seçilince çip olarak çıkar. Ağaç en çok {MAX_CATEGORY_DEPTH} seviye olabilir.', { MAX_CATEGORY_DEPTH })}
      action={
        canEdit && (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent="flex-end" sx={{ flexShrink: 0 }}>
            <Button size="small" startIcon={<AddIcon />} onClick={() => onEdit({ parentId: null })} sx={{ whiteSpace: 'nowrap', minHeight: 36, flexShrink: 0 }}>
              {translate('Kategori ekle')}
            </Button>
            {subParent && (
              <Button size="small" startIcon={<AddIcon />} onClick={() => onEdit({ parentId: subParent.id })} sx={{ whiteSpace: 'nowrap', minHeight: 36, flexShrink: 0 }}>
                {translate('Alt kategori ekle')}
              </Button>
            )}
          </Stack>
        )
      }
    >
      <ErrorAlert error={reorder.error ?? restore.error ?? toggle.error ?? archiveError} />
      {active.length === 0 ? (
        <Typography color="text.secondary" variant="body2">
          {translate('Henüz kategori yok. Kategorisiz ürünler satış ekranında "Diğer" altında görünür.')}
        </Typography>
      ) : (
        <>
          {canEdit && rootSort.live}
          <Box component="ul" aria-label={translate('Kategoriler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {rootSort.ordered.map((c) => (
              <Box component="li" key={c.id} {...rootSort.rowProps(c)} sx={{ borderRadius: 1.5, ...draggingSx }}>
                {row({ category: c, depth: 0 }, canEdit ? rootSort.handle(c) : null)}
                <ChildCategories parent={c} depth={1} tree={tree} canEdit={canEdit} busy={reorder.isPending} onReorder={save} row={row} />
              </Box>
            ))}
          </Box>
        </>
      )}
      {archived.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>{translate('Arşivdeki kategoriler')}</Typography>
          {archived.map((c) => (
            <Stack key={c.id} direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <ColorDot color={c.color} />
                <Typography variant="body2">{c.name}</Typography>
              </Stack>
              {canEdit && (
                <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(c.id)} aria-label={translate('{ad} kategorisini arşivden geri al', { ad: c.name })} sx={{ minHeight: 40 }}>
                  {translate('Geri al|arşiv')}
                </Button>
              )}
            </Stack>
          ))}
        </Box>
      )}
    </SectionCard>
  );
}

/** Bir kategorinin alt kategorileri: kendi içinde sıralanır; menu2: her alt kategorinin altı da aynı biçimde (en çok 5 seviye). */
function ChildCategories({
  parent,
  depth,
  tree,
  canEdit,
  busy,
  onReorder,
  row,
}: {
  parent: MenuCategory;
  depth: number;
  tree: TreeNode[];
  canEdit: boolean;
  busy: boolean;
  onReorder(ids: string[]): Promise<unknown>;
  row(node: TreeNode, handle: ReactNode): ReactNode;
}) {
  const items = tree.filter((n) => n.depth === depth && n.category.parentId === parent.id).map((n) => n.category);
  const sort = useSortable<MenuCategory>({ items, getId: (c) => c.id, getLabel: (c) => c.name, onReorder, disabled: !canEdit || busy || items.length < 2 });
  if (!items.length) return null;
  return (
    <>
      {canEdit && items.length > 1 && sort.live}
      <Box component="ul" aria-label={translate('{ad} alt kategorileri', { ad: parent.name })} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {sort.ordered.map((c) => (
          <Box component="li" key={c.id} {...sort.rowProps(c)} sx={{ borderRadius: 1.5, ...draggingSx }}>
            {row({ category: c, depth }, canEdit && items.length > 1 ? sort.handle(c) : canEdit ? <Box sx={{ width: 36, flex: 'none' }} /> : null)}
            <ChildCategories parent={c} depth={depth + 1} tree={tree} canEdit={canEdit} busy={busy} onReorder={onReorder} row={row} />
          </Box>
        ))}
      </Box>
    </>
  );
}

function CategoryRow({
  node,
  menu,
  canEdit,
  selected,
  handle,
  onSelect,
  onToggle,
  toggling,
  actions,
}: {
  node: TreeNode;
  menu: MenuAdmin;
  canEdit: boolean;
  selected: boolean;
  handle: ReactNode;
  onSelect(): void;
  onToggle(v: boolean): void;
  toggling: boolean;
  actions: RowAction[];
}) {
  const c = node.category;
  const hiddenParent = node.depth > 0 && ancestors(menu.categories, c.id).some((x) => x.showOnPos === false);
  const hidden = c.showOnPos === false || hiddenParent;
  const kind = kindOf(c);
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} sx={{ pl: { xs: node.depth * 1.5, sm: node.depth * 3 }, minHeight: 52 }}>
      {handle}
      <ListItemButton
        selected={selected}
        onClick={onSelect}
        sx={{ borderRadius: 1.5, gap: 1, minHeight: 48, flex: 1, minWidth: 0, px: 1 }}
        aria-label={translate('{kategori}, {adet} ürün', { kategori: node.depth ? (node.depth > 1 ? translate('Alt kategori {ad} ({yol})', { ad: c.name, yol: categoryPath(menu.categories, c.parentId!) }) : translate('Alt kategori {ad}', { ad: c.name })) : c.name, adet: c.itemCount }) + (hidden ? translate(', satış ekranında gizli') : '') + (c.showOnQr === false ? translate(', QR menüde gizli') : '') + (c.showOnKiosk === false ? translate(', kioskta gizli') : '') + (c.showOnApp === false ? translate(', uygulamada gizli') : '')}
        aria-current={selected ? 'true' : undefined}
      >
        {node.depth > 0 && (
          <Box component="span" aria-hidden sx={{ color: 'text.secondary' }}>
            ↳
          </Box>
        )}
        {c.imageUrl ? <Box component="img" src={imageSrc(c.imageUrl)} alt="" sx={{ width: 24, height: 24, borderRadius: 1, objectFit: 'cover', flex: 'none' }} /> : <ColorDot color={c.color} />}
        {/* Rozetler adın altında: dar sütunda adı sıkıştırmasın. */}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <ListItemText
            primary={c.name}
            secondary={
              <>
                {translate('{adet} ürün', { adet: c.itemCount })}
                {kind !== 'MAIN' && ` · ${translate(CATEGORY_KIND_LABEL[kind])}`}
                {hidden && translate(' · satış ekranında gizli')}
                {c.courseNo != null && translate(' · {servis}. servis', { servis: c.courseNo })}
              </>
            }
            slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
          />
          <VisibilityBadges category={c} />
        </Box>
      </ListItemButton>
      {canEdit && (
        <>
          <Tooltip title={c.showOnPos === false ? translate('Satış ekranında gizli') : translate('Satış ekranında görünür')}>
            <Switch
              size="small"
              checked={c.showOnPos !== false}
              disabled={toggling}
              onChange={(e) => onToggle(e.target.checked)}
              slotProps={{ input: { 'aria-label': translate('{ad}: satış ekranında göster', { ad: c.name }) } }}
            />
          </Tooltip>
          <RowMenu label={translate('{ad} kategorisi işlemleri', { ad: c.name })} actions={actions} />
        </>
      )}
    </Stack>
  );
}

function CategoryDialog({
  menu,
  category,
  defaultParent,
  onCreated,
  onClose,
  onArchive,
  archiveError,
}: {
  menu: MenuAdmin;
  category: MenuCategory | null;
  defaultParent: string | null;
  onCreated(): void;
  onClose(): void;
  onArchive(c: MenuCategory): void;
  archiveError?: unknown;
}) {
  const [name, setName] = useState(category?.name ?? '');
  const [color, setColor] = useState<string | null>(category?.color ?? null);
  const [productCategoryId, setProductCategoryId] = useState(category?.productCategoryId ?? '');
  const [parentId, setParentId] = useState(category ? (category.parentId ?? '') : (defaultParent ?? ''));
  const [showOnPos, setShowOnPos] = useState(category?.showOnPos ?? true);
  const [i18n, setI18n] = useState<Partial<Record<Lang, string>>>(category?.nameI18n ?? {});
  // ---- menu2 ----
  const [showOnQr, setShowOnQr] = useState(category?.showOnQr ?? true);
  const [showOnKiosk, setShowOnKiosk] = useState(category?.showOnKiosk ?? true);
  const [showOnApp, setShowOnApp] = useState(category?.showOnApp ?? null);
  const appKnown = menu.categories.some((c) => c.showOnApp !== undefined);
  const [courseNo, setCourseNo] = useState<number | null>(category?.courseNo ?? null);
  // M10: QR ve kioskta görünme saatleri.
  const [visibleFrom, setVisibleFrom] = useState(category?.visibleFrom ?? '');
  const [visibleTo, setVisibleTo] = useState(category?.visibleTo ?? '');
  const windowError = categoryWindowError(visibleFrom, visibleTo);
  // ---- D1b ----
  const [kind, setKind] = useState<CategoryKind>(kindOf(category ?? undefined));
  const pendingImage = useRef<Blob | null>(null);
  const createdId = useRef<string | null>(null);
  const settings = useCatalogSettings(menu, category);
  // menu2: tam yollu üst kategori seçenekleri; kendi alt ağacı çıkarılır, 5 seviyeyi aşacaklar kapalı.
  const parents = parentChoices(menu.categories, category?.id ?? null);
  const parentCourse = courseInheritance(menu.categories, parentId || null);
  const save = useAccountMutation(async (api, body: object) => {
    const id = category?.id ?? createdId.current;
    const created = id
      ? await api.patch<MenuCategory>(`/pos/menu/categories/${id}`, body)
      : await api.post<MenuCategory>('/pos/menu/categories', { businessId: menu.business.id, ...body });
    createdId.current = created.id;
    // Yeni kategoride seçilen görsel kategori açıldıktan sonra yüklenir.
    if (pendingImage.current) {
      const form = new FormData();
      form.append('file', pendingImage.current, pendingImage.current.type === 'image/webp' ? 'kategori.webp' : 'kategori.jpg');
      await api.upload(`/pos/menu/categories/${created.id}/image`, form);
      pendingImage.current = null;
    }
    return created;
  }, POS_MENU_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (windowError) return;
    const body: Record<string, unknown> = { ...settings.changes, name: name.trim(), color, productCategoryId: productCategoryId || null, parentId: parentId || null, showOnPos };
    if (showOnQr !== (category?.showOnQr ?? true)) body.showOnQr = showOnQr;
    if (showOnKiosk !== (category?.showOnKiosk ?? true)) body.showOnKiosk = showOnKiosk;
    if (showOnApp !== (category?.showOnApp ?? null)) body.showOnApp = showOnApp;
    if (courseNo !== (category?.courseNo ?? null)) body.courseNo = courseNo;
    if ((visibleFrom || null) !== (category?.visibleFrom ?? null) || (visibleTo || null) !== (category?.visibleTo ?? null)) {
      body.visibleFrom = visibleFrom || null;
      body.visibleTo = visibleTo || null;
    }
    const names = i18nPayload(i18n, category?.nameI18n ?? {});
    if (names) body.nameI18n = names;
    if (kind !== kindOf(category ?? undefined)) body.kind = kind;
    save.mutate(body, {
      onSuccess: () => {
        if (!category) onCreated();
        onClose();
      },
    });
  };
  const title = category ? translate('Kategoriyi düzenle') : defaultParent ? translate('Alt kategori ekle') : translate('Kategori ekle');
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-cat-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle><span id="pos-cat-title">{title}</span><CloseForm onClose={onClose} disabled={save.isPending} /></DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('Kategori adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
            <TextField
              select
              label={translate('Üst kategori')}
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              helperText={translate('Alt kategori, satış ekranında üst kategori seçilince çip olarak görünür. Ağaç en çok {MAX_CATEGORY_DEPTH} seviye; kategori kendi alt kategorisinin altına taşınamaz.', { MAX_CATEGORY_DEPTH })}
            >
              <MenuItem value="">{translate('Yok (ana kategori)')}</MenuItem>
              {parents.map((c) => (
                <MenuItem key={c.id} value={c.id} disabled={c.disabled} sx={{ pl: 2 + c.depth * 1.5, whiteSpace: 'normal' }}>
                  {c.label}
                  {c.disabled ? translate(' (en çok {seviye} seviye)', { seviye: MAX_CATEGORY_DEPTH }) : ''}
                </MenuItem>
              ))}
            </TextField>
            <CategoryKindField value={kind} onChange={setKind} />
            <Box>
              <FormControlLabel control={<Switch checked={showOnPos} onChange={(e) => setShowOnPos(e.target.checked)} slotProps={{ input: { 'aria-describedby': 'pos-cat-show-hint' } }} />} label={translate('Satış ekranında göster')} />
              <Typography id="pos-cat-show-hint" variant="body2" color="text.secondary" sx={{ pl: 6.5, mt: -0.5 }}>
                {translate('Kapalıysa kategori satış ekranında listelenmez; ürünleri arama ve barkodla yine satılır.')}
              </Typography>
            </Box>
            <Box>
              <FormControlLabel control={<Switch checked={showOnQr} onChange={(e) => setShowOnQr(e.target.checked)} slotProps={{ input: { 'aria-describedby': 'pos-cat-qr-hint' } }} />} label={translate('QR menüde göster')} />
              <FormControlLabel control={<Switch checked={showOnKiosk} onChange={(e) => setShowOnKiosk(e.target.checked)} slotProps={{ input: { 'aria-describedby': 'pos-cat-qr-hint' } }} />} label={translate('Kioskta göster')} />
              <Typography id="pos-cat-qr-hint" variant="body2" color="text.secondary" sx={{ pl: 6.5, mt: -0.5 }}>
                {translate('Kapalıysa kategori ve ürünleri müşterinin QR menüsünde ya da kioskta görünmez; kasada satılmaya devam eder.')}
              </Typography>
            </Box>
            {appKnown && <TextField select size="small" label={translate('Müşteri uygulamasında')} value={showOnApp === null ? 'QR' : showOnApp ? 'ON' : 'OFF'}
              onChange={(e) => setShowOnApp(e.target.value === 'QR' ? null : e.target.value === 'ON')}>
              <MenuItem value="QR">{translate('QR menüyle aynı')}</MenuItem>
              <MenuItem value="ON">{translate('Göster')}</MenuItem>
              <MenuItem value="OFF">{translate('Gizle')}</MenuItem>
            </TextField>}
            <Box>
              <Stack direction="row" spacing={1.5}>
                <TextField type="time" size="small" label={translate('QR/kiosk görünme başlangıcı')} value={visibleFrom} onChange={(e) => setVisibleFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 300, 'aria-describedby': 'pos-cat-window-hint' } }} sx={{ flex: 1 }} error={!!windowError} />
                <TextField type="time" size="small" label={translate('Bitişi')} value={visibleTo} onChange={(e) => setVisibleTo(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 300, 'aria-describedby': 'pos-cat-window-hint' } }} sx={{ flex: 1 }} error={!!windowError} />
              </Stack>
              <Typography id="pos-cat-window-hint" variant="body2" color={windowError ? 'error' : 'text.secondary'} sx={{ mt: 0.5 }}>
                {windowError ?? translate('Ör. kahvaltı 07:00–11:00. Bu saatler dışında QR menüde ve kioskta ürünler "şu saatlerde" notuyla görünür ama sipariş edilemez; alt kategoriler de uyar. Gece yarısını aşan aralık (22:00–02:00) olur. Boş: her saat.')}
              </Typography>
            </Box>
            <CourseField value={courseNo} onChange={setCourseNo} inherited={parentCourse.value} inheritedFrom={parentCourse.from} noun={translate('kategorinin ürünleri')} />
            <ColorField value={color} onChange={setColor} />
            <ItemImageField
              itemId={category?.id ?? null}
              imageUrl={category?.imageUrl ?? null}
              endpoint={category ? `/pos/menu/categories/${category.id}/image` : undefined}
              onPending={(b) => (pendingImage.current = b)}
              label={translate('Kategori görseli')}
              noun={translate('Kategori')}
            />
            <TextField
              select
              label={translate('Rapor kategorisi')}
              value={productCategoryId}
              onChange={(e) => setProductCategoryId(e.target.value)}
              helperText={translate('Satış raporlarında bu kategorinin ürünleri hangi ürün kategorisinde toplansın.')}
            >
              <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
              {menu.productCategories.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <I18nFields value={i18n} onChange={setI18n} idPrefix="pos-cat" />
            {settings.fields}
            <ErrorAlert error={save.error ?? archiveError} />
          </Stack>
        </DialogContent>
        <DialogActions>
          {category && (
            <Button color="error" onClick={() => onArchive(category)} sx={{ mr: 'auto' }}>
              {translate('Arşivle')}
            </Button>
          )}
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {category ? translate('Kaydet') : translate('Kategoriyi ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- Ürün listesi ----

/** Menü ürününün marj aralığı: en pahalı bileşenlerle en düşük, en ucuzlarla en yüksek. */
function setMargins(price: number, taxRateBp: number, cost: { min: number; max: number }) {
  const net = netPrice(price, taxRateBp);
  if (!net) return { low: null, high: null };
  return { low: Math.round(((net - cost.max) / net) * 10_000), high: Math.round(((net - cost.min) / net) * 10_000) };
}

const costRange = (c: { min: number; max: number }) => (c.min === c.max ? fmtMoney(c.min) : `${fmtMoney(c.min)}–${fmtMoney(c.max)}`);

function MarginBadge({ item }: { item: Pick<PosMenuItem, 'recipe' | 'marginBp' | 'kind' | 'setCost' | 'price' | 'taxRateBp'> }) {
  if (item.kind === 'SET') {
    if (!item.setCost) return <StatusBadge status="locked" label={translate('Bileşen maliyeti yok')} />;
    const m = setMargins(item.price, item.taxRateBp, item.setCost);
    return <StatusBadge status={item.setCost.incomplete ? 'behind' : marginStatus(m.low)} label={item.setCost.incomplete ? translate('Marj {marj} (eksik reçete)', { marj: marginRangeText(m.low, m.high) }) : translate('Marj {marj}', { marj: marginRangeText(m.low, m.high) })} />;
  }
  if (!item.recipe) return <StatusBadge status="locked" label={translate('Reçete yok')} />;
  if (item.recipe.cost === null) return <StatusBadge status="info" label={translate('Maliyet yok')} />;
  return <StatusBadge status={marginStatus(item.marginBp)} label={translate('Marj {marj}', { marj: marginText(item.marginBp) })} />;
}

function stateLabel(i: PosMenuItem) {
  if (i.archived) return <StatusBadge status="locked" label={translate('Arşivde')} />;
  return i.active ? <StatusBadge status="ontrack" label={translate('Satışta')} /> : <StatusBadge status="behind" label={translate('Satışa kapalı')} />;
}

/** Menü ürünü rozeti ve seçim grubu sayısı. */
function KindBadges({ item }: { item: PosMenuItem }) {
  if (item.kind === 'SET') return <StatusBadge status="info" label={item.setSlots.length ? translate('Menü · {adet} bölüm', { adet: item.setSlots.length }) : translate('Menü')} />;
  if (item.optionGroupIds.length) return <StatusBadge status="ontrack" label={translate('{adet} seçim grubu', { adet: item.optionGroupIds.length })} />;
  return null;
}

/** P3: seçim kipinde "n ürün seçildi" çubuğu ve toplu işlemler. */
function SelectionBar({
  max,
  onEdit,
  onReset,
  count,
  archived,
  busy,
  error,
  onClear,
  onMove,
  onArchive,
  onRestore,
}: {
  /** Tek istekte en çok ürün. */
  max: number;
  /** Yoksa sunucu desteklemiyor ya da yetki yok. */
  onEdit?(): void;
  onReset?(): void;
  count: number;
  archived: boolean;
  busy: boolean;
  error: unknown;
  onClear(): void;
  onMove(): void;
  onArchive(): void;
  onRestore(): void;
}) {
  const tooMany = count > max;
  const off = !count || tooMany || busy;
  return (
    <Box role="region" aria-label={translate('Toplu işlemler')} sx={{ mb: 1.5, p: 1.5, borderRadius: 2, border: 1, borderColor: 'primary.main', bgcolor: 'action.selected' }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography role="status" fontWeight={700} sx={{ flex: '1 1 140px' }}>
          {count ? selectedText(count) : translate('Ürün seçin')}
        </Typography>
        {archived ? (
          <Button variant="contained" disabled={off} onClick={onRestore} sx={{ minHeight: 40 }}>
            {translate('Arşivden çıkar')}
          </Button>
        ) : (
          <>
            <Button variant="contained" disabled={off} onClick={onMove} sx={{ minHeight: 40 }}>
              {translate('Taşı')}
            </Button>
            {onEdit && (
              <Button variant="outlined" disabled={off} onClick={onEdit} sx={{ minHeight: 40 }}>
                {translate('Düzenle')}
              </Button>
            )}
            {onReset && (
              <Button variant="outlined" disabled={off} onClick={onReset} sx={{ minHeight: 40 }}>
                {translate('Merkez fiyatına döndür')}
              </Button>
            )}
            <Button color="error" variant="outlined" startIcon={<Inventory2OutlinedIcon />} disabled={off} onClick={onArchive} sx={{ minHeight: 40 }}>
              {translate('Arşivle')}
            </Button>
          </>
        )}
        <Button disabled={!count || busy} onClick={onClear} sx={{ minHeight: 40 }}>
          {translate('Seçimi temizle')}
        </Button>
      </Stack>
      {tooMany && (
        <Typography variant="body2" color="error" sx={{ mt: 1 }}>
          {translate('Tek seferde en çok {adet} ürün işlenir; seçimi daraltın.', { adet: fmtNumber(max) })}
        </Typography>
      )}
      <ErrorAlert error={error} />
    </Box>
  );
}

function ItemList({
  menu,
  items,
  columns,
  canEdit,
  onEdit,
  onPrices,
  sortable = false,
  onReorder,
  sales,
  onArchived, ask,
  selection,
}: {
  menu: MenuAdmin;
  items: PosMenuItem[];
  columns: readonly CatalogColumn[];
  canEdit: boolean;
  onEdit(i: PosMenuItem): void;
  onPrices(i: PosMenuItem): void;
  sortable?: boolean;
  onReorder?(ids: string[]): Promise<unknown>;
  /** D1b: kategori görünümünde son N gün satış adedi ve kategori içindeki payı. */
  sales?: { of(id: string): { quantity: number; revenue: number } | null; total: number; days: number };
  /** Arşivlenince sayfa 5 sn "Geri al" bildirimi gösterir. */
  onArchived?(i: PosMenuItem): void;
  ask(name: string, run: () => void): void;
  /** P3: seçim kipinde satır başında onay kutusu. */
  selection?: { selected: ReadonlySet<string>; onToggle(id: string): void; onToggleAll(): void };
}) {
  const narrow = useNarrow();
  const navigate = useNavigate();
  const show = (c: CatalogColumn) => columns.includes(c);
  const sort = useSortable<PosMenuItem>({ items, getId: (i) => i.id, getLabel: (i) => i.name, onReorder: (ids) => onReorder?.(ids), disabled: !sortable });
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: false }), POS_MENU_INVALIDATE);
  const archive = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: true }), POS_MENU_INVALIDATE);
  const setActive = useAccountMutation((api, v: { id: string; active: boolean }) => api.patch(`/pos/menu/items/${v.id}`, { active: v.active }), POS_MENU_INVALIDATE);
  const copy = useAccountMutation((api, id: string) => api.post<PosMenuItem>(`/pos/menu/items/${id}/copy`, {}), POS_MENU_INVALIDATE);
  // menu2 (M33): favoriyi yıldızla hızlı aç/kapa.
  const setFavorite = useAccountMutation((api, v: { id: string; favorite: boolean }) => api.patch(`/pos/menu/items/${v.id}`, { favorite: v.favorite }), POS_MENU_INVALIDATE);
  const star = (i: PosMenuItem) =>
    canEdit && !i.archived ? (
      <Tooltip title={i.favorite ? translate('Favorilerden çıkar') : translate('Favorilere ekle')}>
        <IconButton
          size="small"
          aria-pressed={!!i.favorite}
          aria-label={translate('{ad}: favori', { ad: i.name })}
          disabled={setFavorite.isPending}
          onClick={() => setFavorite.mutate({ id: i.id, favorite: !i.favorite })}
          sx={{ width: 40, height: 40, flex: 'none', color: i.favorite ? 'warning.main' : 'text.secondary' }}
        >
          {i.favorite ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
    ) : i.favorite ? (
      <StarIcon fontSize="small" sx={{ color: 'warning.main', flex: 'none' }} titleAccess={translate('Favori')} />
    ) : null;
  const unitSuffix = (i: PosMenuItem) => (i.saleUnit === 'KG' ? ' / kg' : i.saleUnit === 'LODGING' ? ' / gece' : '');
  const [copied, setCopied] = useState<PosMenuItem | null>(null);
  const catName = (id: string | null) => (id && menu.categories.some((c) => c.id === id) ? categoryPath(menu.categories, id) : translate('Kategorisiz'));
  const own = (i: PosMenuItem) => i.branchPrices.filter((p) => p.price !== null || !p.available || p.taxRateBp != null).length;
  const detail = (i: PosMenuItem) => itemPath(i.id, menu.business.id);
  const share = (id: string) => {
    const s = sales?.of(id);
    if (!sales || !s || !sales.total) return null;
    return Math.round((Math.max(0, s.revenue) / sales.total) * 1000) / 10;
  };
  const salesText = (i: PosMenuItem) => {
    const s = sales?.of(i.id);
    const p = share(i.id);
    return s ? `${fmtNumber(s.quantity, 3)}${p !== null ? ` · %${fmtNumber(p)}` : ''}` : '—';
  };
  const actions = (i: PosMenuItem) => (
    <Stack direction="row" spacing={0.5} flexWrap={narrow ? 'wrap' : 'nowrap'} useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'} alignItems="center">
      {canEdit && !i.archived &&
        !(sales && !narrow) &&
        (narrow ? (
          <Button size="small" onClick={() => onEdit(i)} aria-label={translate('{ad} ürününü düzenle', { ad: i.name })} sx={{ minHeight: 40 }}>
            {translate('Düzenle')}
          </Button>
        ) : (
          <Tooltip title={translate('Düzenle')}>
            <IconButton onClick={() => onEdit(i)} aria-label={translate('{ad} ürününü düzenle', { ad: i.name })} sx={{ width: 44, height: 44 }}>
              <EditOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ))}
      {!i.archived && menu.branches.length > 0 && (narrow || !canEdit) && (
        <Button size="small" onClick={() => onPrices(i)} aria-label={translate('{ad} şube fiyatları', { ad: i.name })} sx={{ minHeight: 40 }}>
          {translate('Şube fiyatları')}{own(i) ? ` (${own(i)})` : ''}
        </Button>
      )}
      {canEdit && i.archived && (
        <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(i.id)} aria-label={translate('{ad} ürününü arşivden geri al', { ad: i.name })} sx={{ minHeight: 40 }}>
          {translate('Geri al|arşiv')}
        </Button>
      )}
      <RowMenu
        label={translate('{ad}: diğer işlemler', { ad: i.name })}
        actions={[
          ...(canEdit && !i.archived && sales && !narrow ? [{ label: translate('Düzenle'), icon: <EditOutlinedIcon fontSize="small" />, onClick: () => onEdit(i) }] : []),
          { label: translate('Ayrıntılar'), icon: <OpenInNewIcon fontSize="small" />, onClick: () => navigate(detail(i)) },
          ...(!i.archived && menu.branches.length > 0 && !narrow && canEdit ? [{ label: own(i) ? translate('Şube fiyatları ({adet})', { adet: own(i) }) : translate('Şube fiyatları'), aria: translate('{urun} şube fiyatları', { urun: i.name }), icon: <StorefrontOutlinedIcon fontSize="small" />, onClick: () => onPrices(i) }] : []),
          ...(canEdit && !i.archived
            ? [
                { label: translate('Kopyala'), icon: <ContentCopyIcon fontSize="small" />, disabled: copy.isPending, onClick: () => copy.mutate(i.id, { onSuccess: (c) => setCopied(c) }) },
                { label: translate('Arşivle'), icon: <Inventory2OutlinedIcon fontSize="small" />, danger: true, disabled: archive.isPending, onClick: () => ask(i.name, () => archive.mutate(i.id, { onSuccess: () => onArchived?.(i) })) },
              ]
            : []),
        ]}
      />
    </Stack>
  );
  const recipeHint = (i: PosMenuItem) =>
    i.kind !== 'SET' && !i.recipe && canEdit && !i.archived ? (
      <Button size="small" onClick={() => onEdit(i)} sx={{ p: 0, minWidth: 0 }}>
        {translate('Reçete bağla')}
      </Button>
    ) : null;
  const stateCell = (i: PosMenuItem) =>
    i.archived || !canEdit ? (
      stateLabel(i)
    ) : (
      <Tooltip title={i.active ? translate('Satışta: kapatınca satış ekranında görünmez') : translate('Satışa kapalı: açınca satış ekranında görünür')}>
        <Switch checked={i.active} disabled={setActive.isPending} onChange={(e) => setActive.mutate({ id: i.id, active: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{ad}: satışta', { ad: i.name }) } }} />
      </Tooltip>
    );
  const nameLink = (i: PosMenuItem, variant: 'body2' | 'body1') => (
    <Link component={RouterLink} to={detail(i)} underline="hover" color="inherit" sx={{ fontWeight: 600 }} variant={variant}>
      {i.name}
    </Link>
  );

  return (
    <>
      <ErrorAlert error={restore.error ?? archive.error ?? setActive.error ?? copy.error ?? setFavorite.error} />
      {copied && (
        <Alert
          severity="success"
          sx={{ mb: 1.5 }}
          onClose={() => setCopied(null)}
          action={
            <Button color="inherit" size="small" component={RouterLink} to={detail(copied)}>
              {translate('Kopyayı aç')}
            </Button>
          }
        >
          {translate('"{urun}" açıldı: fiyatlar ve seçenek bağları kopyalandı; barkod ve kısa kod boş.', { urun: copied.name })}
        </Alert>
      )}
      {sortable && sort.live}
      {narrow && selection && (
        <FormControlLabel
          sx={{ mb: 1 }}
          control={<Checkbox checked={items.length > 0 && items.every((i) => selection.selected.has(i.id))} indeterminate={items.some((i) => selection.selected.has(i.id)) && !items.every((i) => selection.selected.has(i.id))} onChange={selection.onToggleAll} />}
          label={translate('Görünen {adet} ürünün tümünü seç', { adet: items.length })}
        />
      )}
      {narrow ? (
        <Stack spacing={1} component="ul" aria-label={translate('Ürünler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {sort.ordered.map((i) => (
            <Card key={i.id} component="li" variant="outlined" sx={{ p: 1.5, ...draggingSx }} aria-label={i.name} {...sort.rowProps(i)}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                  {sortable && sort.handle(i)}
                  {selection && <Checkbox checked={selection.selected.has(i.id)} onChange={() => selection.onToggle(i.id)} slotProps={{ input: { 'aria-label': translate('{ad} ürününü seç', { ad: i.name }) } }} sx={{ p: 1, ml: -1 }} />}
                  <ColorDot color={i.color} />
                  <Typography noWrap component="span">
                    {nameLink(i, 'body1')}
                  </Typography>
                  {star(i)}
                </Stack>
                <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {fmtMoney(i.price)}
                  {unitSuffix(i)}
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {i.kind === 'SET' ? `${catName(i.menuCategoryId)} · ${translate('KDV bileşenlerden')}` : translate('{kategori} · KDV {oran}', { kategori: catName(i.menuCategoryId), oran: taxLabel(i.taxRateBp) })}
                {i.code ? translate(' · Kod {kod}', { kod: i.code }) : ''}
                {sales ? translate(' · {gun} gün: {satis}', { gun: sales.days, satis: salesText(i) }) : ''}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap alignItems="center">
                {stateCell(i)}
                <KindBadges item={i} />
                <MarginBadge item={i} />
                {recipeHint(i)}
              </Stack>
              <Box sx={{ mt: 1 }}>{actions(i)}</Box>
            </Card>
          ))}
        </Stack>
      ) : (
        <TableContainer sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={translate('Ürünler')} sx={{ '& td, & th': { px: 1 }, '& th': { whiteSpace: 'nowrap' } }}>
            <TableHead>
              <TableRow>
                {selection && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      checked={items.length > 0 && items.every((i) => selection.selected.has(i.id))}
                      indeterminate={items.some((i) => selection.selected.has(i.id)) && !items.every((i) => selection.selected.has(i.id))}
                      onChange={selection.onToggleAll}
                      slotProps={{ input: { 'aria-label': translate('Görünen {adet} ürünün tümünü seç', { adet: items.length }) } }}
                    />
                  </TableCell>
                )}
                {sortable && (
                  <TableCell padding="checkbox" sx={{ position: 'relative' }}>
                    <Box component="span" sx={srOnly}>
                      {translate('Sıra')}
                    </Box>
                  </TableCell>
                )}
                <TableCell>{translate('Ürün')}</TableCell>
                {!sales && show('kategori') && <TableCell>{translate('Kategori')}</TableCell>}
                {show('kod') && <TableCell>{translate('Kısa kod')}</TableCell>}
                {show('barkod') && <TableCell>{translate('Barkod')}</TableCell>}
                {show('fiyat') && <TableCell align="right">{translate('Fiyat · KDV')}</TableCell>}
                {show('maliyet') && <TableCell>{translate('Maliyet ve marj')}</TableCell>}
                {show('hazirlama') && <TableCell align="right">{translate('Hazırlama')}</TableCell>}
                {show('degisiklik') && <TableCell>{translate('Son değişiklik')}</TableCell>}
                {sales && show('satis') && <TableCell align="right">{translate('{gun} gün (adet · pay)', { gun: sales.days })}</TableCell>}
                {show('durum') && <TableCell>{translate('Satışta')}</TableCell>}
                <TableCell align="right" sx={{ position: 'sticky', right: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                  <Box component="span" sx={srOnly}>
                    {translate('İşlemler|eylem')}
                  </Box>
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sort.ordered.map((i) => (
                <TableRow key={i.id} hover {...sort.rowProps(i)} sx={draggingSx} selected={!!selection?.selected.has(i.id)}>
                  {selection && (
                    <TableCell padding="checkbox">
                      <Checkbox checked={selection.selected.has(i.id)} onChange={() => selection.onToggle(i.id)} slotProps={{ input: { 'aria-label': translate('{ad} ürününü seç', { ad: i.name }) } }} />
                    </TableCell>
                  )}
                  {sortable && <TableCell padding="checkbox">{sort.handle(i)}</TableCell>}
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {i.imageUrl ? <Box component="img" src={imageSrc(i.imageUrl)} alt="" sx={{ width: 32, height: 32, borderRadius: 1, objectFit: 'cover', flex: 'none' }} /> : <ColorDot color={i.color} />}
                      {star(i)}
                      <Box>
                        {nameLink(i, 'body2')}
                        {((i.code && !show('kod')) || (i.barcode && !show('barkod'))) && (
                          <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                            {[i.code && !show('kod') && translate('Kod {kod}', { kod: i.code }), i.barcode && !show('barkod') && translate('Barkod {kod}', { kod: i.barcode })].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                        {(i.kind === 'SET' || i.optionGroupIds.length > 0 || own(i) > 0) && (
                          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                            <KindBadges item={i} />
                            {own(i) > 0 && <StatusBadge status="info" label={translate('{own} şube fiyatı', { own: own(i) })} />}
                          </Stack>
                        )}
                      </Box>
                    </Stack>
                  </TableCell>
                  {!sales && show('kategori') && <TableCell>{catName(i.menuCategoryId)}</TableCell>}
                  {show('kod') && <TableCell>{i.code ?? '—'}</TableCell>}
                  {show('barkod') && <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{[i.barcode, ...i.barcodes].filter(Boolean).join(', ') || '—'}</TableCell>}
                  {show('fiyat') && <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {fmtMoney(i.price)}
                    {unitSuffix(i)}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {i.kind === 'SET' ? translate('KDV bileşenlerden') : translate('KDV {oran}', { oran: taxLabel(i.taxRateBp) })}
                    </Typography>
                  </TableCell>}
                  {show('maliyet') && <TableCell sx={{ maxWidth: 170 }}>
                    <Stack spacing={0.5} alignItems="flex-start">
                      {(i.kind === 'SET' ? i.setCost : i.recipe?.cost != null) && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {translate('Maliyet {tutar}', { tutar: i.kind === 'SET' ? costRange(i.setCost!) : fmtMoney(i.recipe!.cost!) })}
                        </Typography>
                      )}
                      <MarginBadge item={i} />
                      {recipeHint(i)}
                    </Stack>
                  </TableCell>}
                  {show('hazirlama') && <TableCell align="right">{i.prepMinutes ? translate('{dk} dk', { dk: i.prepMinutes }) : '—'}</TableCell>}
                  {show('degisiklik') && (
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {fmtDateTime(i.updatedAt)}
                      {i.updatedByName && <Typography variant="caption" color="text.secondary" component="div">{i.updatedByName}</Typography>}
                    </TableCell>
                  )}
                  {sales && show('satis') && (
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {salesText(i)}
                    </TableCell>
                  )}
                  {show('durum') && <TableCell>{stateCell(i)}</TableCell>}
                  <TableCell align="right" sx={{ position: 'sticky', right: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                    {actions(i)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </>
  );
}

// ---- Ürün penceresi ----

type LinkChoice = { key: string; label: string; group: 'Reçeteler' | 'Kasadan gelen ürünler'; cost?: number | null; price?: number | null };

/** menu2: ürün formunda servis sırası, açıklama (çok dilli), alerjen ve kalori. */
function ItemMenuInfoFields(p: {
  menu: MenuAdmin;
  categoryId: string;
  courseNo: number | null;
  onCourseNo(v: number | null): void;
  description: string;
  onDescription(v: string): void;
  descI18n: Partial<Record<Lang, string>>;
  onDescI18n(v: Partial<Record<Lang, string>>): void;
  allergens: string[];
  onAllergens(v: string[]): void;
  calories: string;
  onCalories(v: string): void;
  /** Yoksa sunucu bilmiyordur; alan çıkmaz. */
  prep?: string;
  onPrep(v: string): void;
  open: boolean;
  onOpen(v: boolean): void;
}) {
  const inherited = courseInheritance(p.menu.categories, p.categoryId || null);
  const filled = [p.description.trim(), p.allergens.length, p.calories, p.prep, Object.values(p.descI18n).some(Boolean)].filter(Boolean).length;
  return (
    <>
      <CourseField value={p.courseNo} onChange={p.onCourseNo} inherited={inherited.value} inheritedFrom={inherited.from} />
      {/* Kapalıyken içerik çizilmez: form kısa kalır (360 px), açılınca alanlar gelir. */}
      <Accordion disableGutters variant="outlined" expanded={p.open} onChange={(_, v) => p.onOpen(v)} slotProps={{ transition: { unmountOnExit: true } }} sx={{ borderRadius: 1.5, '&::before': { display: 'none' } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="pos-item-menuinfo" id="pos-item-menuinfo-h">
          <Typography>
            {translate('Açıklama, alerjen ve kalori')}{filled ? ` (${filled})` : ''}
          </Typography>
        </AccordionSummary>
        <AccordionDetails id="pos-item-menuinfo">
          <Stack spacing={2}>
      <TextField
        label={translate('Açıklama')}
        value={p.description}
        onChange={(e) => p.onDescription(e.target.value)}
        multiline
        minRows={2}
        helperText={translate('QR menüde ve kioskta ürünün altında görünür. {adet}/1000', { adet: p.description.length })}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
      <I18nFields value={p.descI18n} onChange={p.onDescI18n} idPrefix="pos-item-desc" label={translate('Açıklama')} summary={translate('Açıklama: diğer diller')} fieldNoun={translate('açıklama')} maxLength={1000} />
      <AllergenField value={p.allergens} onChange={p.onAllergens} />
      <TextField
        data-alan="calories"
        label={translate('Kalori')}
        value={p.calories}
        onChange={(e) => p.onCalories(e.target.value.replace(/[^0-9]/g, ''))}
        helperText={translate('Bir porsiyon; boş bırakılabilir.')}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 }, input: { endAdornment: <InputAdornment position="end">{translate('kcal')}</InputAdornment> } }}
        sx={{ maxWidth: { sm: 200 } }}
      />
      {p.prep !== undefined && <TextField
        data-alan="prep"
        label={translate('Hazırlama süresi')}
        value={p.prep}
        onChange={(e) => p.onPrep(e.target.value.replace(/[^0-9]/g, ''))}
        helperText={translate('Misafir menüsünde yazar, mutfak ekranında hedef süre olur. Boşsa menüde yazmaz, mutfakta istasyonun süresi geçer.')}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 }, input: { endAdornment: <InputAdornment position="end">{translate('dk')}</InputAdornment> } }}
        sx={{ maxWidth: { sm: 300 } }}
      />}
          </Stack>
        </AccordionDetails>
      </Accordion>
    </>
  );
}

/**
 * Formda hatalı alana odaklanır: önce işaretli (`aria-invalid`) girdi, ek barkodda
 * son boş kutu, ek alanda adı verilen kutu, yoksa bölümün ilk girdisi.
 */
function focusField(form: HTMLElement | null, field: string) {
  const [key, label] = field.split(/:(.*)/s);
  const inputs = [...(form?.querySelectorAll<HTMLInputElement>(`[data-alan="${key}"] :is(input, textarea, [role=combobox]):not([type=hidden], [aria-hidden=true], [disabled])`) ?? [])];
  const named = label ? inputs.find((x) => [...(x.labels ?? [])].some((l) => l.textContent?.startsWith(label))) : undefined;
  const empty = key === 'barcodes' ? inputs.filter((x) => !x.value).at(-1) : undefined;
  (named ?? empty ?? inputs.find((x) => x.getAttribute('aria-invalid') === 'true') ?? inputs[0])?.focus();
}

type ItemPrefill = Pick<CustomSale, 'name' | 'price' | 'taxRateBp'> & { barcode?: string };

export function ItemDialog({
  initialBranch,
  menu,
  businessId,
  item,
  defaultCategory,
  prefill,
  onCreated,
  onClose,
  detailLink = true,
}: {
  menu: MenuAdmin;
  businessId: string;
  initialBranch?: string;
  item: PosMenuItem | null;
  defaultCategory: string | null;
  /** Yeni ürünün hazır gelen adı, fiyatı, KDV'si ve barkodu. */
  prefill?: ItemPrefill | null;
  onCreated?(): void;
  onClose(): void;
  /** D1b: kayıtlı üründe "Ayrıntılar" bağlantısı (detay sayfasının kendisinde gizlenir). */
  detailLink?: boolean;
}) {
  const [name, setName] = useState(item?.name ?? prefill?.name ?? '');
  const [categoryId, setCategoryId] = useState(item ? (item.menuCategoryId ?? '') : (defaultCategory ?? ''));
  const [code, setCode] = useState(item?.code ?? '');
  const [barcode, setBarcode] = useState(item?.barcode ?? prefill?.barcode ?? '');
  const [price, setPrice] = useState(item ? tlInput(item.price) : typeof prefill?.price === 'number' ? tlInput(prefill.price) : '');
  const settings = useCatalogSettings(menu, item);
  const [taxId, setTaxId] = useState(item?.fiscalTaxGroupId ?? '');
  const { data: access } = useAccess();
  const [stock, setStock] = useState(false);
  const [savedProduct, setSavedProduct] = useState<Pick<PosMenuItem, 'name' | 'productKey'>>();
  const [priceDrafted, setPriceDrafted] = useState(false);
  const initialTax = item?.taxRateBp ?? prefill?.taxRateBp ?? menu.defaultTaxBp ?? 1000;
  const taxChoices = countryTaxRates(menu);
  const [taxMode, setTaxMode] = useState<string>(taxChoices.includes(initialTax) ? String(initialTax) : 'custom');
  const [customTax, setCustomTax] = useState(taxChoices.includes(initialTax) ? '' : String(initialTax / 100).replace('.', ','));
  const [color, setColor] = useState<string | null>(item?.color ?? null);
  const [active, setActive] = useState(item?.active ?? true);
  const [productCategoryId, setProductCategoryId] = useState(item?.productCategoryId ?? '');
  const [productKey, setProductKey] = useState('');
  const [priceReason, setPriceReason] = useState('');
  /** Hatalı alan (`data-alan`); hata her yazıldığında odak oraya gider. */
  const [problem, setProblem] = useState<{ text: string; field: string } | null>(null);
  const [infoOpen, setInfoOpen] = useState(() => !!(item?.description || item?.allergens?.length || item?.calories != null || item?.prepMinutes || Object.values(item?.descriptionI18n ?? {}).some(Boolean)));
  const [confirmClose, setConfirmClose] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (problem) focusField(formRef.current, problem.field);
  }, [problem]);
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? 'ITEM');
  const [groupIds, setGroupIds] = useState<string[]>(item?.optionGroupIds ?? []);
  // ---- POS-2b ----
  const [conditions, setConditions] = useState<Record<string, string[]>>(item?.optionGroupConditions ?? {});
  const [limits, setLimits] = useState<Record<string, LimitDraft>>(() => limitDrafts(item?.optionGroupLimits));
  const groupsQ = usePosOptionGroups(businessId);
  // d1c: ürün bağında gizlenen seçenekler.
  const [hidden, setHidden] = useState<Record<string, string[]>>(item?.optionGroupHidden ?? {});
  const [splitUnits, setSplitUnits] = useState(item?.splitOptionsPerUnit ?? false);
  // ---- POS-4 ----
  const [openPrice, setOpenPrice] = useState(item?.openPrice ?? false);
  const [saleWindow, setSaleWindow] = useState(() => saleWindowDraft(item?.saleWindow));
  const [singleLine, setSingleLine] = useState(item?.printAsSingleLine ?? false);
  const [slots, setSlots] = useState<SlotLink[]>(item?.setSlots ?? []);
  const [tried, setTried] = useState(false);
  // ---- POS-1b ----
  const deliveryBranches = menu.branches.filter((b) => b.editable);
  const [deliveryBranch, setDeliveryBranch] = useState(() =>
    deliveryBranches.find(b => b.id === initialBranch)?.id ?? (initialBranch ? '' : deliveryBranches[0]?.id ?? ''));
  const [deliveryDraft, setDeliveryDraft] = useState<Record<string, string>>({});
  const deliveryOf = (id: string) => item?.deliveryPrices?.find((p) => p.branchId === id)?.price ?? null;
  const [saleUnit, setSaleUnit] = useState<SaleUnit>(item?.saleUnit ?? 'PIECE');
  const [extras, setExtras] = useState<string[]>(item?.barcodes ?? []);
  const [i18n, setI18n] = useState<Partial<Record<Lang, string>>>(item?.nameI18n ?? {});
  // ---- menu2 ----
  const [courseNo, setCourseNo] = useState<number | null>(item?.courseNo ?? null);
  const [favorite, setFavorite] = useState(item?.favorite ?? false);
  const [description, setDescription] = useState(item?.description ?? '');
  const [descI18n, setDescI18n] = useState<Partial<Record<Lang, string>>>(item?.descriptionI18n ?? {});
  const [allergens, setAllergens] = useState<string[]>(item?.allergens ?? []);
  const [tagIds, setTagIds] = useState<string[]>(item?.tagIds ?? []);
  const itemFields = menu.itemFields ?? [];
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => Object.fromEntries(itemFields.map((f) => [f.id, fieldInput(f.kind, item?.fields?.[f.id])])));
  const [calories, setCalories] = useState(item?.calories != null ? String(item.calories) : '');
  const [prep, setPrep] = useState(item?.prepMinutes != null ? String(item.prepMinutes) : '');
  const [suggested, setSuggested] = useState<string[]>(item?.suggestedItemIds ?? []);
  const prepKnown = !!menu.contentLanguages || menu.items.some((i) => i.prepMinutes !== undefined);
  const pendingImage = useRef<Blob | null>(null);
  const generateRef = useRef<(() => void) | null>(null);
  const isSet = kind === 'SET';
  const initialGroups = item?.kind === 'ITEM' ? item.optionGroupIds : [];
  const initialSlots = item?.kind === 'SET' ? item.setSlots : [];
  const initialConditions = item?.kind === 'ITEM' ? (item.optionGroupConditions ?? {}) : {};
  // Koşul değişse de bağlar yeniden gönderilir (PUT her zaman tam koşul listesiyle).
  const initialHidden = item?.kind === 'ITEM' ? (item.optionGroupHidden ?? {}) : {};
  const initialLimits = item?.kind === 'ITEM' ? limitDrafts(item.optionGroupLimits) : {};
  const limitsChanged = JSON.stringify(limitList(groupIds, limits)) !== JSON.stringify(limitList(groupIds, initialLimits));
  const groupsChanged = !isSet && (limitsChanged || groupIds.length !== initialGroups.length || groupIds.some((g, i) => g !== initialGroups[i]) || !sameConditions(conditions, initialConditions) || !sameConditions(hidden, initialHidden));
  const slotsChanged =
    isSet && (slots.length !== initialSlots.length || slots.some((x, i) => x.slotId !== initialSlots[i].slotId || (x.alternativeGroup?.trim() || null) !== (initialSlots[i].alternativeGroup || null)));
  // Yeni ürün kaydedilip bağlar gönderilemezse tekrar denemede ürün yeniden açılmaz.
  const createdId = useRef<string | null>(null);
  const keepNoDraft = useRef<() => void>(() => undefined);
  const links = usePosLinkOptions(businessId, !isSet);
  const save = useAccountMutation(async (api, v: { body: Record<string, unknown>; groups: { groupIds: string[]; conditions: GroupCondition[]; hidden?: { groupId: string; optionIds: string[] }[]; limits?: ReturnType<typeof limitList> } | null; slots: SlotLink[] | null }) => {
    const id = item?.id ?? createdId.current;
    let saved: PosMenuItem;
    let savedId = id;
    if (id) {
      const { businessId: _b, ...patch } = v.body;
      saved = await api.patch<PosMenuItem>(`/pos/menu/items/${id}`, patch);
    } else {
      const created = await api.post<PosMenuItem>('/pos/menu/items', v.body);
      saved = created;
      savedId = createdId.current = created.id;
      // Ürün açıldı: bağlar ya da görsel yüklenemese de taslak ikinci ürün açtırmasın.
      keepNoDraft.current();
    }
    // POS-2b: koşullar her seferinde tam liste (verilmezse sunucu bütün koşulları kaldırır).
    if (v.groups) await api.put(`/pos/menu/items/${savedId}/option-groups`, v.groups);
    if (v.slots) await api.put(`/pos/menu/items/${savedId}/set-slots`, { slots: v.slots });
    // Yeni üründe seçilen görsel ürün açıldıktan sonra yüklenir.
    if (pendingImage.current) {
      const form = new FormData();
      form.append('file', pendingImage.current, pendingImage.current.type === 'image/webp' ? 'urun.webp' : 'urun.jpg');
      await api.upload(`/pos/menu/items/${savedId}/image`, form);
      pendingImage.current = null;
    }
    return saved;
  }, POS_LINKS_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: false }), POS_MENU_INVALIDATE);

  const choices: LinkChoice[] = useMemo(
    () => [
      ...(links.data?.recipes ?? []).map((r) => ({ key: r.productKey, label: r.name + (r.category ? ` (${r.category})` : ''), group: 'Reçeteler' as const, price: r.salePrice })), // i18n-ignore grup kimliği, görünen yazı t() ile ayrı
      ...(links.data?.soldProducts ?? []).map((s) => ({ key: s.productKey, label: translate('{urun} · son fiyat {fiyat}', { urun: s.name, fiyat: fmtMoney(s.lastPrice) }), group: 'Kasadan gelen ürünler' as const, price: s.lastPrice })), // i18n-ignore grup kimliği, görünen yazı t() ile ayrı
    ],
    [links.data],
  );
  const priceK = kurusOf(price);
  const taxBp = (!isSet && taxId) ? menu.taxGroups?.find(g => g.id === taxId)?.rateBp ?? null : taxMode === 'custom' ? taxBpOf(customTax) : Number(taxMode);
  const priceChanged = !!item && priceK !== null && priceK !== item.price;
  const cost = isSet ? null : (item?.recipe?.cost ?? null);
  const net = priceK !== null && taxBp !== null ? netPrice(priceK, taxBp) : null;
  const setCost = isSet && item?.kind === 'SET' ? item.setCost : null;
  const setMargin = setCost && priceK !== null && taxBp !== null ? setMargins(priceK, taxBp, setCost) : null;
  const lonely = isSet ? lonelyAlternatives(slots) : [];
  const liveMargin = cost !== null && net ? Math.round(((net - cost) / net) * 10_000) : null;
  const archivedId = save.error instanceof ApiError && save.error.code === 'POS_ITEM_ARCHIVED_EXISTS' ? ((save.error.details as { itemId?: string } | undefined)?.itemId ?? null) : null;

  /** Hata kapalı bölümdeyse bölüm açılır, odak oraya gider. */
  const showInfo = (p: { text: string; field: string }) => {
    setInfoOpen(true);
    setProblem(p);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!name.trim()) return setProblem({ text: translate('Ürünün adını yazın.'), field: 'name' });
    if (!categoryId) return setProblem({ text: translate('Ürün kategorisini seçin.'), field: 'category' });
    if (priceK === null) return setProblem({ text: translate('Fiyatı TL olarak yazın (ör. 85 ya da 85,50).'), field: 'price' });
    if (extras.some((b) => !b.trim())) return setProblem({ text: translate('Ek barkod boş olamaz. Barkod girin veya boş satırı silin.'), field: 'barcodes' });
    if (taxBp === null) return setProblem({ text: translate('KDV oranını yüzde olarak yazın (ör. 8).'), field: 'tax' });
    if (lonely.length) return setProblem({ text: translate('"{lonely}" alternatif grubunda tek bölüm var; alternatif için en az iki bölüm aynı adı taşımalı.', { lonely: lonely[0] }), field: 'links' });
    const limitErr = isSet ? null : firstLimitProblem(groupsQ.data?.groups ?? [], groupIds, limits, groupsQ.data?.itemLimitMax ?? 0);
    if (limitErr) return setProblem({ text: limitErr, field: 'links' });
    const kcal = calories.trim() ? Number(calories.trim()) : null;
    if (kcal !== null && !(Number.isInteger(kcal) && kcal >= 0 && kcal <= 20_000)) return showInfo({ text: translate('Kaloriyi 0–20.000 arasında tam sayı olarak yazın ya da boş bırakın.'), field: 'calories' });
    const prepMinutes = prep ? Number(prep) : null;
    if (prepMinutes !== null && (prepMinutes < 1 || prepMinutes > 600)) return showInfo({ text: translate('Hazırlama süresi 1 ile 600 dakika arasında olmalı.'), field: 'prep' });
    const windowProblem = saleWindowProblem(saleWindow);
    if (windowProblem) return setProblem({ text: windowProblem, field: 'window' });
    const fields: Record<string, string | null> = {};
    for (const f of itemFields) {
      const v = fieldPayload(f.kind, fieldValues[f.id] ?? '');
      if (v === undefined) return setProblem({ text: translate('"{alan}" alanına sayı yazın.', { alan: f.name }), field: `fields:${f.name}` });
      if (v !== (item?.fields?.[f.id] ?? null)) fields[f.id] = v;
    }
    setProblem(null);
    const body: Record<string, unknown> = {
      name: name.trim(),
      ...settings.changes,
      ...((taxId || item?.fiscalTaxGroupId) && { fiscalTaxGroupId: isSet ? null : taxId || null }),
      menuCategoryId: categoryId,
      code: code.trim() || null,
      barcode: barcode.trim() || null,
      price: priceK,
      taxRateBp: taxBp,
      color,
      active,
    };
    const deliveryPrices = [];
    for (const [branchId, raw] of Object.entries(deliveryDraft)) {
      const price = raw.trim() ? kurusOf(raw) : null;
      if (raw.trim() && (price === null || price > 100_000_000)) {
        setDeliveryBranch(branchId);
        return setProblem({ text: translate('Paket servis fiyatını TL olarak yazın ya da boş bırakın.'), field: 'delivery' });
      }
      if (price !== deliveryOf(branchId)) deliveryPrices.push({ branchId, price });
    }
    if (deliveryPrices.length) body.deliveryPrices = deliveryPrices;
    if (productKey && !isSet) body.productKey = productKey;
    if (kind !== (item?.kind ?? 'ITEM')) body.kind = kind;
    if (saleUnit !== (item?.saleUnit ?? 'PIECE')) body.saleUnit = saleUnit;
    const cleanBarcodes = extras.map((b) => b.trim()).filter(Boolean);
    const beforeBarcodes = item?.barcodes ?? [];
    if (cleanBarcodes.length !== beforeBarcodes.length || cleanBarcodes.some((b, i) => b !== beforeBarcodes[i])) body.barcodes = cleanBarcodes;
    const names = i18nPayload(i18n, item?.nameI18n ?? {});
    if (names) body.nameI18n = names;
    // menu2: servis sırası, favori, açıklama, alerjen, kalori (yalnız değişenler).
    if (courseNo !== (item?.courseNo ?? null)) body.courseNo = courseNo;
    if (favorite !== (item?.favorite ?? false)) body.favorite = favorite;
    if (description.trim() !== (item?.description ?? '')) body.description = description.trim() || null;
    const descs = i18nPayload(descI18n, item?.descriptionI18n ?? {});
    if (descs) body.descriptionI18n = descs;
    if (allergens.join() !== (item?.allergens ?? []).join()) body.allergens = allergens;
    if (kcal !== (item?.calories ?? null)) body.calories = kcal;
    if (prepMinutes !== (item?.prepMinutes ?? null)) body.prepMinutes = prepMinutes;
    if (menu.suggestionLimit && suggested.join() !== (item?.suggestedItemIds ?? []).join()) body.suggestedItemIds = suggested;
    const beforeTags = item?.tagIds ?? [];
    if (tagIds.length !== beforeTags.length || tagIds.some((id) => !beforeTags.includes(id))) body.tagIds = tagIds;
    if (Object.keys(fields).length) body.fields = fields;
    // POS-2b: adet boyunca dağıt (ürün), fişte tek satır (menü ürünü).
    if (!isSet && splitUnits !== (item?.splitOptionsPerUnit ?? false)) body.splitOptionsPerUnit = splitUnits;
    if (isSet && singleLine !== (item?.printAsSingleLine ?? false)) body.printAsSingleLine = singleLine;
    const nextWindow = saleWindowOf(saleWindow);
    if (JSON.stringify(nextWindow) !== JSON.stringify(saleWindowOf(saleWindowDraft(item?.saleWindow)))) body.saleWindow = nextWindow;
    // POS-4: açık fiyat yalnız tekil üründe anlamlı.
    if (!isSet && openPrice !== (item?.openPrice ?? false)) body.openPrice = openPrice;
    if (item) {
      body.productCategoryId = productCategoryId || null;
      if (priceChanged) body.priceReason = priceReason.trim() || null;
    } else {
      body.businessId = businessId;
      if (productCategoryId) body.productCategoryId = productCategoryId;
    }
    save.mutate(
      {
        body,
        // d1c: gizleme yalnız değişince gönderilir (verilmezse sunucu var olanı korur).
        groups: groupsChanged
          ? { groupIds, conditions: conditionList(groupIds, conditions), ...(sameConditions(hidden, initialHidden) ? {} : { hidden: groupIds.filter((g) => hidden[g]?.length).map((g) => ({ groupId: g, optionIds: hidden[g] })) }), ...(limitsChanged ? { limits: limitList(groupIds, limits) } : {}) }
          : null,
        slots: slotsChanged ? slots.map((x) => ({ slotId: x.slotId, alternativeGroup: x.alternativeGroup?.trim() || null })) : null,
      },
      {
        onSuccess: (saved) => {
          if (!item) onCreated?.();
          if (stock && !isSet && !productKey) return setSavedProduct(saved);
          // Fiyat versiyonu açıkken fiyat hemen geçmez; pencere kapanmadan önce bunu söyle.
          if ((saved as PosMenuItem & { priceDraft?: boolean }).priceDraft) return setPriceDrafted(true);
          onClose();
        },
      },
    );
  };
  // Kaydedilmemiş değişiklik sayısı: her satır formda bir alandır; açılıştaki değerle karşılaştırılır.
  const values = [name.trim(), categoryId, code.trim(), barcode.trim(), price.trim(), isSet ? kind : [kind, taxId || taxMode, taxId || taxMode !== 'custom' ? '' : customTax.trim()], color, active, productCategoryId, productKey,
    groupIds, conditions, hidden, limitList(groupIds, limits), splitUnits, openPrice, saleWindow, singleLine, slots, saleUnit, extras.filter((b) => b.trim()), i18n, courseNo, favorite, description.trim(), descI18n, allergens, tagIds,
    calories, prep, suggested, priceReason.trim(), stock,
    ...itemFields.map((f) => (fieldValues[f.id] ?? '').trim())].map((v) => JSON.stringify(v));
  const [opened] = useState(values);
  const deliveryChanges = Object.entries(deliveryDraft).filter(([id, raw]) => raw.trim() !== tlInput(deliveryOf(id))).length;
  const changes = priceDrafted ? 0 : values.filter((v, i) => v !== opened[i]).length + deliveryChanges + Object.keys(settings.changes).length;
  const draft = useFormDraft({
    // Görsel saklanmaz; hazır bilgiyle açılan ya da düzenlenen üründe taslak tutulmaz.
    form: item || prefill ? null : `urun.${businessId}`,
    value: changes ? { name, categoryId, code, barcode, price, taxId, stock, taxMode, customTax, color, active, productCategoryId, productKey, kind, groupIds, conditions, limits, hidden, splitUnits, openPrice, saleWindow, singleLine, slots, deliveryDraft, saleUnit, extras, i18n, courseNo, favorite, description, descI18n, allergens, tagIds, fieldValues, calories, prep, suggested, settings: settings.value } : null,
    save,
    restore: (v) => {
      setName(v.name);
      setCategoryId(v.categoryId);
      setCode(v.code);
      setBarcode(v.barcode);
      setPrice(v.price);
      setTaxId(v.taxId);
      setStock(v.stock);
      setTaxMode(v.taxMode);
      setCustomTax(v.customTax);
      setColor(v.color);
      setActive(v.active);
      setProductCategoryId(v.productCategoryId);
      setProductKey(v.productKey);
      setKind(v.kind);
      setGroupIds(v.groupIds);
      setConditions(v.conditions);
      setLimits(v.limits);
      setHidden(v.hidden);
      setSplitUnits(v.splitUnits);
      setOpenPrice(v.openPrice);
      setSaleWindow(v.saleWindow);
      setSingleLine(v.singleLine);
      setSlots(v.slots);
      setDeliveryDraft(v.deliveryDraft);
      setSaleUnit(v.saleUnit);
      setExtras(v.extras);
      setI18n(v.i18n);
      setCourseNo(v.courseNo);
      setFavorite(v.favorite);
      setDescription(v.description);
      setDescI18n(v.descI18n);
      setAllergens(v.allergens);
      setTagIds(v.tagIds);
      setFieldValues(v.fieldValues);
      setCalories(v.calories);
      setPrep(v.prep);
      setSuggested(v.suggested);
      settings.restore(v.settings);
    },
  });
  keepNoDraft.current = draft.clear;
  const close = () => {
    if (save.isPending) return;
    if (changes) setConfirmClose(true);
    else onClose();
  };
  // "Menüye ekle"ye çift dokunmanın ikinci dokunuşu pencerenin dışına gelir.
  const steadyClose = useSteadyClose(true, close);
  if (savedProduct) return <StockLinkDialog item={savedProduct} businessId={businessId} onClose={onClose} />;
  const droppedLinks =
    item && kind !== item.kind
      ? kind === 'SET'
        ? item.optionGroupIds.length
          ? translate('Kaydedince bu ürünün {adet} seçim grubu bağı kaldırılır; grupları menünün bileşen ürünlerine bağlayın.', { adet: item.optionGroupIds.length })
          : null
        : item.setSlots.length
          ? translate('Kaydedince bu menünün {adet} bölümü kaldırılır.', { adet: item.setSlots.length })
          : null
      : null;

  return (
    <Dialog open onClose={steadyClose} maxWidth="sm" fullWidth aria-labelledby="pos-item-title">
      <form
        ref={formRef}
        onSubmit={submit}
        noValidate
        onKeyDown={(e) => {
          // Ctrl+B: iç barkod üret.
          if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
            e.preventDefault();
            generateRef.current?.();
          }
        }}
      >
        <DialogTitle><span id="pos-item-title">{item ? translate('Ürünü düzenle') : translate('Ürün ekle')}</span><CloseForm onClose={close} disabled={save.isPending} /></DialogTitle>
        <DialogContent>
          {draft.notice}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {priceDrafted && (
              <Alert severity="info" role="status" action={<Button color="inherit" onClick={onClose}>{translate('Tamam')}</Button>}>
                {translate('Ürün kaydedildi. Yeni fiyat açık taslağa yazıldı; Fiyat versiyonları sayfasından yayınlanınca kasalara geçer.')}
              </Alert>
            )}
            <TextField data-alan="name" error={tried && !name.trim()} label={translate('Ürün adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
            <Box>
              <FormControlLabel control={<Switch checked={isSet} onChange={(e) => { setKind(e.target.checked ? 'SET' : 'ITEM'); if (e.target.checked) setSaleUnit('PIECE'); }} />} label={translate('Menü ürünü (set menü)')} />
              {isSet && (
                <Alert severity="info" sx={{ mt: 0.5 }}>
                  {translate('Menü fiyatı satışta bileşenlere liste fiyatları oranında paylaştırılır; KDV ve stok düşümü bileşenlerden gelir. Müşterinin seçeceği bileşenler aşağıdaki menü bölümlerinden gelir.')}
                </Alert>
              )}
              {droppedLinks && (
                <Alert severity="warning" sx={{ mt: 0.5 }}>
                  {droppedLinks}
                </Alert>
              )}
            </Box>
            <TextField data-alan="category" select required error={tried && !categoryId} label={translate('Kategori')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}
              helperText={!menu.categories.some(c => !c.archived) ? translate('Önce katalogda bir kategori oluşturun.') : undefined}>
              {categoryTree(menu.categories.filter((c) => !c.archived || c.id === categoryId)).map(({ category: c, depth }) => (
                <MenuItem key={c.id} value={c.id} sx={{ pl: 2 + depth * 1.5, whiteSpace: 'normal' }}>
                  {depth ? '↳ ' : ''}
                  {depth ? categoryPath(menu.categories, c.id) : c.name}
                </MenuItem>
              ))}
            </TextField>
            <FormControlLabel control={<Switch checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />} label={translate('Favori (satış ekranında Favoriler sekmesinde)')} />
            {!isSet && (
              <Box>
                <Typography id="pos-unit-label" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
                  {translate('Satış birimi')}
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={saleUnit} onChange={(_, v: SaleUnit | null) => v && setSaleUnit(v)} aria-labelledby="pos-unit-label">
                  {(['PIECE', 'KG', 'LODGING'] as const).map((u) => (
                    <ToggleButton key={u} value={u} sx={{ minHeight: 40, px: 2 }}>
                      <span>{translate(SALE_UNIT_LABEL[u])}</span>
                      {u === 'LODGING' && <Box component="span" sx={{ ml: 0.5 }}>{translate('(gece)')}</Box>}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                {saleUnit === 'KG' && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {translate('Satış ekranında miktar sorulur (ör. 0,350 kg). Fiyat 1 kg içindir.')}
                  </Typography>
                )}
                {saleUnit === 'LODGING' && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {translate('Konaklama ürünü: miktar gece sayısıdır ve tam sayı olmalı; fiyat bir gecelik.')}
                  </Typography>
                )}
              </Box>
            )}
            {settings.fields}
            <ItemMenuInfoFields
              menu={menu}
              categoryId={categoryId}
              courseNo={courseNo}
              onCourseNo={setCourseNo}
              description={description}
              onDescription={setDescription}
              descI18n={descI18n}
              onDescI18n={setDescI18n}
              allergens={allergens}
              onAllergens={setAllergens}
              calories={calories}
              onCalories={setCalories}
              prep={prepKnown ? prep : undefined}
              onPrep={setPrep}
              open={infoOpen}
              onOpen={setInfoOpen}
            />
            {!!menu.suggestionLimit && <SuggestionField items={menu.items} itemId={item?.id} limit={menu.suggestionLimit} value={suggested} onChange={setSuggested} />}
            {!!menu.tags?.length && <TagPicker tags={menu.tags} value={tagIds} onChange={setTagIds} />}
            {itemFields.length > 0 && <Box data-alan="fields"><ItemFieldInputs fields={itemFields} value={fieldValues} onChange={setFieldValues} /></Box>}
            {!isSet && !!menu.taxGroups?.length && <TextField select label={translate('KDV grubu')} value={taxId} onChange={e => setTaxId(e.target.value)}>
              <MenuItem value="">{translate('Oranı elle seç')}</MenuItem>
              {menu.taxGroups.map(g => <MenuItem key={g.id} value={g.id}>{g.name} · {taxLabel(g.rateBp)}</MenuItem>)}
            </TextField>}
            {!isSet && !item?.recipe && !productKey && access?.modules?.STOCK !== false && can(access, 'STOCK_MANAGE') &&
              <FormControlLabel control={<Switch checked={stock} onChange={e => setStock(e.target.checked)} />} label={translate('Stoğa ekle (kayıttan sonra kart seç)')} />}
            <TextField label={translate('Kısa kod')} value={code} onChange={(e) => setCode(e.target.value)} helperText={translate('Satış ekranında kodla hızlı bulmak için.')} slotProps={{ htmlInput: { maxLength: 30 } }} />
            <Box data-alan="barcodes"><BarcodesField businessId={businessId} main={barcode} onMain={setBarcode} extras={extras} onExtras={setExtras} taken={barcodeTaken(save.error)} generateRef={generateRef} /></Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                data-alan="price"
                error={tried && priceK === null}
                label={translate('Fiyat (KDV dahil)')}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
                helperText={saleUnit === 'KG' && !isSet ? translate('1 kg fiyatı') : saleUnit === 'LODGING' && !isSet ? translate('Bir gecenin fiyatı · tam gece') : undefined}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{saleUnit === 'KG' && !isSet ? 'TL/kg' : 'TL'}</InputAdornment> } }}
                sx={{ maxWidth: { sm: 200 } }}
                fullWidth
              />
              <Box sx={{ display: isSet || taxId ? 'none' : undefined }}>
                <Typography id="pos-tax-label" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
                  {translate('KDV')}
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={taxMode} onChange={(_, v: string | null) => v && setTaxMode(v)} aria-labelledby="pos-tax-label">
                  {taxChoices.map((t) => (
                    <ToggleButton key={t} value={String(t)}>
                      {taxLabel(t)}
                    </ToggleButton>
                  ))}
                  <ToggleButton value="custom">{translate('Özel')}</ToggleButton>
                </ToggleButtonGroup>
                {taxMode === 'custom' && (
                  <TextField data-alan="tax" error={tried && taxBp === null} size="small" label={translate('KDV oranı (%)')} value={customTax} onChange={(e) => setCustomTax(e.target.value)} sx={{ mt: 1, display: 'block' }} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
                )}
              </Box>
            </Stack>
            {deliveryBranch && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                {deliveryBranches.length > 1 && (
                  <TextField select label={translate('Paket şubesi')} value={deliveryBranch} onChange={(e) => setDeliveryBranch(e.target.value)} fullWidth>
                    {deliveryBranches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
                  </TextField>
                )}
                <TextField
                  data-alan="delivery"
                  label={translate('Paket servis fiyatı (TL)')}
                  value={deliveryDraft[deliveryBranch] ?? tlInput(deliveryOf(deliveryBranch))}
                  onChange={(e) => setDeliveryDraft({ ...deliveryDraft, [deliveryBranch]: e.target.value })}
                  placeholder={tlInput(item?.branchPrices.find((p) => p.branchId === deliveryBranch)?.price ?? priceK)}
                  helperText={translate('Boş bırakırsanız şubenin satış fiyatı geçerli olur.')}
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
                  fullWidth
                />
              </Stack>
            )}
            {priceChanged && (
              <TextField
                label={translate('Fiyat değişikliğinin nedeni')}
                value={priceReason}
                onChange={(e) => setPriceReason(e.target.value)}
                helperText={translate('{eski} → {yeni}. Fiyat değişikliği raporunda görünür.', { eski: fmtMoney(item!.price), yeni: fmtMoney(priceK!) })}
                slotProps={{ htmlInput: { maxLength: 200 } }}
              />
            )}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label={translate('Maliyet ve marj')}>
              <StatusBadge status="ontrack" label={translate('Net fiyat {tutar}', { tutar: net !== null ? fmtMoney(net) : '—' })} />
              {isSet ? (
                setCost ? (
                  <>
                    <StatusBadge status="ontrack" label={translate('Maliyet {tutar}', { tutar: costRange(setCost) })} />
                    {setMargin && <StatusBadge status={marginStatus(setMargin.low)} label={translate('Kâr marjı {marj}', { marj: marginRangeText(setMargin.low, setMargin.high) })} />}
                    {setCost.incomplete && <StatusBadge status="behind" label={translate('Eksik reçete: bazı bileşenlerin maliyeti yok')} />}
                  </>
                ) : (
                  <StatusBadge status="locked" label={translate('Maliyet, bölümler ve bileşen reçeteleri bağlanınca görünür')} />
                )
              ) : cost !== null ? (
                <>
                  <StatusBadge status="ontrack" label={translate('Maliyet {tutar}', { tutar: fmtMoney(cost) })} />
                  <StatusBadge status={marginStatus(liveMargin)} label={translate('Kâr marjı {marj}', { marj: marginText(liveMargin) })} />
                </>
              ) : (
                <StatusBadge status="locked" label={item?.recipe ? translate('Reçetenin maliyeti henüz hesaplanmadı') : translate('Maliyet bilinmiyor')} />
              )}
            </Stack>
            {isSet && slotsChanged && setCost && (
              <Typography variant="caption" color="text.secondary">
                {translate('Bölümler değişti; maliyet aralığı kaydedince yeniden hesaplanır.')}
              </Typography>
            )}
            <Box data-alan="links">
            {isSet ? (
              <SetSlotLinks businessId={businessId} value={slots} onChange={setSlots} tried={tried} />
            ) : (
              <OptionGroupLinks businessId={businessId} value={groupIds} onChange={setGroupIds} conditions={conditions} onConditions={setConditions} hidden={hidden} onHidden={setHidden} limits={limits} onLimits={setLimits} itemName={name.trim() || undefined} />
            )}
            {!isSet && groupIds.map((g) => {
              const off = menu.branches.filter((b) => item?.optionGroupHiddenBranches?.[g]?.includes(b.id));
              const group = groupsQ.data?.groups.find((x) => x.id === g);
              return off.length && group ? (
                <Typography key={g} variant="caption" color="text.secondary" component="p">
                  {translate('{grup}: {subeler} şubesinde sorulmaz. Katalogda ürünü seçip Düzenle ile değiştirin.', { grup: group.name, subeler: off.map((b) => b.name).join(', ') })}
                </Typography>
              ) : null;
            })}
            </Box>
            {isSet && slots.length === 0 && (
              <Alert severity="warning">{translate('Bölümü olmayan menü ürünü satış ekranında görünmez. En az bir bölüm ekleyin.')}</Alert>
            )}
            {!isSet ? (
              <Box>
                <FormControlLabel control={<Switch checked={splitUnits} onChange={(e) => setSplitUnits(e.target.checked)} />} label={translate('Seçenekleri adet boyunca dağıt')} />
                <Typography variant="body2" color="text.secondary">
                  {translate('Birden çok adet eklenirken her adedin seçimi ayrı sorulur (ör. 3 kahve: biri yulaf sütlü, ikisi laktozsuz). Aynı seçimli adetler adisyonda tek kalem olur.')}
                </Typography>
              </Box>
            ) : null}
            <Box data-alan="window"><SaleWindowField value={saleWindow} onChange={setSaleWindow} /></Box>
            {!isSet ? (
              <Box>
                <FormControlLabel
                  control={<Switch checked={openPrice} onChange={(e) => setOpenPrice(e.target.checked)} slotProps={{ input: { 'aria-describedby': 'pos-item-open-price-hint' } }} />}
                  label={translate('Açık fiyatlı ürün (fiyat satışta sorulur)')}
                />
                <Typography id="pos-item-open-price-hint" variant="body2" color="text.secondary">
                  {translate('Satış ekranında ürün eklenirken kasiyerden fiyat istenir (ör. tartıyla satılmayan balık, günlük tatlı, kişiye özel pasta). Yukarıdaki fiyat önerilen fiyat olarak gelir. Girilen fiyat "fiyat değiştirme" sayılmaz; her giriş adisyonda ayrı kalem olur.')}
                </Typography>
              </Box>
            ) : (
              <Box>
                <FormControlLabel control={<Switch checked={singleLine} onChange={(e) => setSingleLine(e.target.checked)} />} label={translate('Fişte tek satır yazdır')} />
                <Typography variant="body2" color="text.secondary">
                  {translate('Bileşenleri kendi istasyonlarına göndermek için bu seçeneği ve yazdırma ayarlarındaki tek satır seçeneğini kapatıp bileşenleri ayırmayı açın.')}
                </Typography>
              </Box>
            )}
            {!isSet && (
              <TextField
                select
                label={item?.recipe ? translate('Bağlı reçete: {ad}', { ad: item.recipe.name }) : translate('Reçeteye ya da satılan ürüne bağla')}
                value={productKey}
                onChange={(e) => {
                  setProductKey(e.target.value);
                  const c = choices.find((x) => x.key === e.target.value);
                  if (c && !item && !price && c.price) setPrice(tlInput(c.price));
                }}
                helperText={
                  item?.recipe
                    ? translate('Başka bir reçeteye geçmek için seçin.')
                    : translate('Reçete bağlanınca maliyet ve kâr marjı görünür, satışta stok düşülür. Kasadan gelen ürüne bağlamak raporlarda geçmiş satışlarla birleştirir.')
                }
                disabled={links.isPending && !links.isError}
              >
                <MenuItem value="">{item ? translate('Değiştirme') : translate('Bağlama|boş')}</MenuItem>
                {choices.length === 0 && (
                  <MenuItem value="__empty__" disabled>
                    {translate('Bağlanabilecek reçete ya da ürün yok')}
                  </MenuItem>
                )}
                {choices.map((c) => (
                  <MenuItem key={`${c.group}-${c.key}`} value={c.key}>
                    {c.group === 'Reçeteler' ? translate('Reçete: ') : translate('Kasadan: ')}
                    {c.label}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {!isSet && !item?.recipe && (
              <Typography variant="body2" color="text.secondary">
                {withParts(translate('Reçete yoksa {ayrinti} yazabilir ya da {receteler} sayfasından ekleyip burada bağlayabilirsiniz.', { ayrinti: PART, receteler: PART }), [item ? <RouterLink key="a" to={itemPath(item.id, businessId)}>{translate('ürünün ayrıntı sayfasından')}</RouterLink> : translate('ürünü kaydettikten sonra ayrıntı sayfasından'), <RouterLink key="r" to={STOCK2_PATHS.recipes}>{translate('Reçeteler')}</RouterLink>])}
              </Typography>
            )}
            <TextField select label={translate('Rapor kategorisi')} value={productCategoryId} onChange={(e) => setProductCategoryId(e.target.value)} helperText={translate('Boş bırakılırsa satış kategorisinin rapor kategorisi kullanılır.')}>
              <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
              {menu.productCategories.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <ColorField value={color} onChange={setColor} label={translate('Düğme rengi')} />
            <ItemImageField itemId={item?.id ?? null} imageUrl={item?.imageUrl ?? null} onPending={(b) => (pendingImage.current = b)} />
            <I18nFields value={i18n} onChange={setI18n} idPrefix="pos-item" />
            <FormControlLabel control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />} label={translate('Satışta')} />
            {item && <ScheduledPrices menu={menu} itemId={item.id} scheduled={item.scheduledPrices ?? []} canEditDefault={menu.canEditCatalog} />}
            {item && <PriceHistory itemId={item.id} />}
            {item && (
              <Typography variant="caption" color="text.secondary">
                {translate('Son değişiklik: {tarih}', { tarih: fmtDateTime(item.updatedAt) })}
                {item.updatedByName ? `, ${item.updatedByName}` : ''}
              </Typography>
            )}
            {archivedId ? (
              <Alert
                severity="warning"
                action={
                  <Button color="inherit" size="small" disabled={restore.isPending} onClick={() => restore.mutate(archivedId, { onSuccess: onClose })}>
                    {translate('Arşivden geri al')}
                  </Button>
                }
              >
                {(save.error as ApiError).message}
              </Alert>
            ) : barcodeTaken(save.error) ? null : (
              <ErrorAlert error={save.error} />
            )}
            <ErrorAlert error={restore.error} />
          </Stack>
        </DialogContent>
        {problem && <Alert severity="error" sx={{ mx: 3, mt: 1 }}>{problem.text}</Alert>}
        {changes > 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 3, pt: 1 }}>
            {translate('{adet} değişiklik kaydedilmedi', { adet: changes })}
          </Typography>
        )}
        <DialogActions>
          {item && detailLink && (
            // Kaydedilmemiş değişiklik varken ayrıntı yeni sekmede açılır; form kaybolmaz.
            <Button component={RouterLink} to={itemPath(item.id, businessId)} {...(changes ? { target: '_blank', rel: 'noopener' } : {})} startIcon={<OpenInNewIcon />} sx={{ mr: 'auto' }}>
              {translate('Ayrıntılar')}
            </Button>
          )}
          <Button onClick={close} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {item ? translate('Kaydet') : translate('Ürünü ekle')}
          </Button>
        </DialogActions>
      </form>
      <ConfirmDialog
        open={confirmClose}
        title={translate('Kaydedilmemiş değişiklikler')}
        text={translate('Üründe {adet} değişiklik kaydedilmedi. Kapatırsanız kaybolur.', { adet: changes })}
        confirmLabel={translate('Değişiklikleri at')}
        danger
        onClose={() => setConfirmClose(false)}
        onConfirm={() => {
          draft.clear();
          onClose();
        }}
      />
    </Dialog>
  );
}

// ---- Şube fiyatları ----

export function BranchPricesDialog({ menu, item, onClose }: { menu: MenuAdmin; item: PosMenuItem; onClose(): void }) {
  const narrow = useNarrow();
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-branch-title">
      <DialogTitle id="pos-branch-title">{translate('{urun}: şube fiyatları', { urun: item.name })}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {translate('Varsayılan fiyat {fiyat}. Kendi fiyatı boş bırakılan şubede varsayılan fiyat geçer. Satışa kapalı şubenin satış ekranında ürün görünmez.', { fiyat: fmtMoney(item.price) })}
        </DialogContentText>
        <Stack spacing={1.5}>
          {menu.branches.map((b) => (
            <BranchPriceRow key={b.id} item={item} branch={b} rates={menu.branchTax && item.kind !== 'SET' ? menuTaxRates(menu) : null} />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>
          {translate('Kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** `rates`: şubede seçilebilen KDV oranları; null ise oran sorulmaz. */
function BranchPriceRow({ item, branch, rates }: { item: PosMenuItem; branch: MenuAdmin['branches'][number]; rates: number[] | null }) {
  const current = item.branchPrices.find((p) => p.branchId === branch.id);
  const [price, setPrice] = useState(current?.price != null ? tlInput(current.price) : '');
  const [available, setAvailable] = useState(current?.available ?? true);
  const [tax, setTax] = useState(current?.taxRateBp ?? null);
  const taxDirty = !!rates && tax !== (current?.taxRateBp ?? null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [drafted, setDrafted] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put(`/pos/menu/items/${item.id}/branches/${branch.id}`, body), POS_MENU_INVALIDATE);
  const effective = current?.price ?? item.price;
  const priceK = price.trim() ? kurusOf(price) : null;
  const dirty = (price.trim() ? priceK : null) !== (current?.price ?? null) || available !== (current?.available ?? true) || taxDirty;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (price.trim() && priceK === null) return setProblem(translate('Fiyatı TL olarak yazın ya da boş bırakın.'));
    setProblem(null);
    setSaved(false);
    save.mutate({ price: priceK, available, priceReason: reason.trim() || null, ...(taxDirty && { taxRateBp: tax }) }, {
      onSuccess: (r) => { setDrafted(!!(r as { priceDraft?: boolean } | undefined)?.priceDraft); setSaved(true); },
    });
  };
  return (
    <Card variant="outlined" component="form" onSubmit={submit} noValidate aria-label={translate('{ad} şubesi', { ad: branch.name })} sx={{ p: 1.5 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap={{ md: 'wrap' }} alignItems={{ md: 'center' }}>
        <Box sx={{ minWidth: 160, flex: { md: '1 1 200px' } }}>
          <Typography fontWeight={600}>{branch.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {translate('Geçerli fiyat {fiyat}', { fiyat: fmtMoney(effective) })}
            {current?.price == null ? translate(' (varsayılan)') : ''}
            {current?.taxRateBp != null ? ' · ' + translate('KDV {oran}', { oran: taxLabel(current.taxRateBp) }) : ''}
          </Typography>
        </Box>
        {branch.editable ? (
          <>
            <TextField
              size="small"
              label={translate('Kendi fiyatı')}
              placeholder={tlInput(item.price)}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              helperText={translate('Boş: varsayılan fiyat')}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
              sx={{ maxWidth: { md: 150 } }}
            />
            {rates && (
              <TextField select size="small" label={translate('KDV')} value={tax === null ? '' : String(tax)} onChange={(e) => setTax(e.target.value === '' ? null : Number(e.target.value))}
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} sx={{ minWidth: 170 }}>
                <MenuItem value="">{translate('Ürünün oranı ({oran})', { oran: taxLabel(item.taxRateBp) })}</MenuItem>
                {[...new Set([...rates, ...(tax === null ? [] : [tax])])].map((bp) => <MenuItem key={bp} value={String(bp)}>{taxLabel(bp)}</MenuItem>)}
              </TextField>
            )}
            <FormControlLabel control={<Switch checked={available} onChange={(e) => setAvailable(e.target.checked)} />} label={translate('Satışta')} />
            <TextField size="small" label={translate('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={translate('Örn. AVM kirası')} slotProps={{ htmlInput: { maxLength: 200 } }} sx={{ flex: { md: '1 1 200px' } }} />
            <Button type="submit" variant="outlined" disabled={save.isPending || !dirty}>
              {translate('Kaydet')}
            </Button>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {current && !current.available ? translate('Satışa kapalı. ') : ''}{translate('Bu şubenin fiyatını değiştirme yetkiniz yok.')}
          </Typography>
        )}
      </Stack>
      {problem && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {problem}
        </Alert>
      )}
      {saved && !dirty && (
        <Typography variant="body2" role="status" sx={{ mt: 1, color: drafted ? 'info.main' : 'success.main' }}>
          {drafted ? translate('Yeni fiyat açık taslağa yazıldı; Fiyat versiyonları sayfasından yayınlanınca geçer.') : translate('Kaydedildi.')}
        </Typography>
      )}
      <Box sx={{ mt: save.error ? 1 : 0 }}>
        <ErrorAlert error={save.error} />
      </Box>
    </Card>
  );
}

// ---- İçe alma ----

function ImportDialog({ menu, businessId, onClose }: { menu: MenuAdmin; businessId: string; onClose(): void }) {
  const links = usePosLinkOptions(businessId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [categoryId, setCategoryId] = useState('');
  const [q, setQ] = useState('');
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(null);
  const run = useAccountMutation((api, body: object) => api.post<{ created: number; skipped: number }>('/pos/menu/import', body), POS_MENU_INVALIDATE);
  const sold = links.data?.soldProducts ?? [];
  const shown = sold.filter((s) => !q.trim() || s.name.toLocaleLowerCase('tr').includes(q.trim().toLocaleLowerCase('tr')));
  const allShown = shown.length > 0 && shown.every((s) => picked.has(s.productKey));
  const toggle = (key: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const submit = () => {
    const items = sold.filter((s) => picked.has(s.productKey)).map((s) => ({ productKey: s.productKey, name: s.name.slice(0, 120), price: s.lastPrice, menuCategoryId: categoryId || null }));
    run.mutate({ businessId, items }, { onSuccess: (r) => { setResult(r); setPicked(new Set()); } });
  };
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="pos-import-title">
      <DialogTitle id="pos-import-title">{translate('Kasadan gelen ürünleri içe al')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {translate('Son 180 günde kasanızdan gelen satışlardaki, katalogda olmayan ürünler. Seçtikleriniz son satış fiyatıyla eklenir; raporlar geçmiş satışlarla birleşik görünür.')}
        </DialogContentText>
        {result && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {result.skipped ? translate('{adet} ürün kataloğa eklendi, {atlanan} ürün zaten katalogda olduğu için atlandı.', { adet: result.created, atlanan: result.skipped }) : translate('{adet} ürün kataloğa eklendi.', { adet: result.created })}
          </Alert>
        )}
        <ErrorAlert error={links.error ?? run.error} />
        {links.isPending ? (
          <Loading rows={2} />
        ) : sold.length === 0 ? (
          <EmptyState title={translate('İçe alınacak ürün yok')} text={translate('Kasadan gelen bütün ürünler katalogda ya da henüz kasa bağlantısından satış gelmedi.')} />
        ) : (
          <>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1 }}>
              <TextField size="small" label={translate('Ara')} value={q} onChange={(e) => setQ(e.target.value)} fullWidth />
              <TextField select size="small" label={translate('Eklenecek kategori')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 200 }}>
                <MenuItem value="">{translate('Kategorisiz')}</MenuItem>
                {menu.categories
                  .filter((c) => !c.archived)
                  .map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                    </MenuItem>
                  ))}
              </TextField>
            </Stack>
            <FormControlLabel
              control={
                <Checkbox
                  checked={allShown}
                  indeterminate={!allShown && shown.some((s) => picked.has(s.productKey))}
                  onChange={() =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      shown.forEach((s) => (allShown ? next.delete(s.productKey) : next.add(s.productKey)));
                      return next;
                    })
                  }
                />
              }
              label={translate('Görünenlerin hepsini seç')}
            />
            <List dense aria-label={translate('Kasadan gelen ürünler')} sx={{ maxHeight: 360, overflowY: 'auto' }}>
              {shown.map((s) => (
                <ListItem key={s.productKey} disablePadding>
                  <FormControlLabel
                    sx={{ width: '100%', mr: 0 }}
                    control={<Checkbox checked={picked.has(s.productKey)} onChange={() => toggle(s.productKey)} />}
                    label={
                      <Box>
                        <Typography variant="body2" fontWeight={600}>
                          {s.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {translate('Son fiyat {fiyat} · {adet} adet satıldı', { fiyat: fmtMoney(s.lastPrice), adet: fmtNumber(s.quantity) })}{s.category ? ` · ${s.category}` : ''}
                        </Typography>
                      </Box>
                    }
                  />
                </ListItem>
              ))}
            </List>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{translate('Kapat')}</Button>
        <Button variant="contained" onClick={submit} disabled={run.isPending || picked.size === 0}>
          {picked.size ? translate('{adet} ürünü içe al', { adet: picked.size }) : translate('İçe al')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** M10: görünme saatleri ikisi birlikte girilir ve aynı olamaz. */
export function categoryWindowError(from: string, to: string): string | null {
  if (!from && !to) return null;
  if (!from || !to) return translate('Başlangıç ve bitiş saatini birlikte girin ya da ikisini de boşaltın.');
  if (from === to) return translate('Başlangıç ve bitiş aynı olamaz.');
  return null;
}
