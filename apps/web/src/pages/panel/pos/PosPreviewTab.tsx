/**
 * POS-1b "Satış ekranı görünümü": seçilen şubenin satış ekranındaki kategori,
 * alt kategori ve ürün ızgarası (görsel, renk, şube fiyatı). Satış ekranının
 * kendi parçaları kullanılır; görünüm birebir aynıdır.
 *
 * D1b-2: ön izleme etkileşimli. Kutucuğa dokununca ürün penceresi açılır.
 * "Düzenleme kipi"nde seçili kategorinin kutucukları sürüklenerek ya da
 * klavyeyle (tutamakta Boşluk, oklar, Boşluk) sıralanır; "+ Ürün" ve
 * "+ Alt kategori" kutucukları vardır. Kip tercihi hatırlanır.
 *
 * M1 (üstünlük turu): görünüm kipinde sunucunun o şubenin kasasına gönderdiği
 * paket gösterilir (kanal seçilerek): şube ve kanal fiyatı, yayınlanmış fiyat
 * versiyonu, tükendi işaretleri, günlük sınır ve set kuralları kasadakiyle aynı.
 */
import { useArchiveConfirm } from './CatalogSettings';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import { Alert, Box, Button, ButtonBase, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMemo, useRef, useState } from 'react';

import { filterRowSx, SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import type { MenuAdmin, SaleCategory, SaleItem } from '../../../lib/pos';
import { readCatalogPref, useCatalogPrefKey, writeCatalogPref } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { parentChoices } from '../../../lib/posCatalog';
import { ancestors, categoryPath } from '../../../lib/menuTree';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { PREVIEW_CHANNELS, type PreviewChannel, type PreviewPackage } from '../../../lib/posMenuUstun';
import { ErrorAlert } from '../../../components/common';
import { RowMenu, useArchiveUndo } from './CatalogD1b';
import { ALL, CatalogPane, catalogNav, CategoryRail, filterItems, imageSrc, SubcategoryChips } from '../../pos/CatalogPane';
import { useFocusRing } from '../../pos/ui';
import { draggingSx, useSortable } from './Sortable';
import { t } from '../../../i18n';

/** Panel kataloğundan şubenin satış paketindeki görünüm (sunucunun paket kuralları). */
export function previewPackage(menu: MenuAdmin, branchId: string | undefined): { categories: SaleCategory[]; items: SaleItem[] } {
  const categories = menu.categories
    .filter((c) => !c.archived)
    .map((c) => ({ id: c.id, name: c.name, color: c.color, sortOrder: c.sortOrder, parentId: c.parentId, showOnPos: c.showOnPos }));
  const items: SaleItem[] = [];
  for (const i of menu.items) {
    if (i.archived || !i.active) continue;
    if (i.kind === 'SET' && i.setSlots.length === 0) continue;
    const bp = branchId ? i.branchPrices.find((p) => p.branchId === branchId) : undefined;
    if (bp && !bp.available) continue;
    items.push({
      id: i.id,
      categoryId: i.menuCategoryId,
      name: i.name,
      code: i.code,
      barcode: i.barcode,
      price: bp?.price ?? i.price,
      taxRateBp: i.taxRateBp,
      color: i.color,
      sortOrder: i.sortOrder,
      kind: i.kind,
      groupIds: i.optionGroupIds,
      slots: [],
      saleUnit: i.saleUnit,
      imageUrl: i.imageUrl,
      barcodes: i.barcodes,
    });
  }
  items.sort((a, b) => a.sortOrder - b.sortOrder);
  return { categories, items };
}

const NO_TICKET: ReadonlyMap<string, number> = new Map();

export function PosPreviewTab({
  menu,
  branchId,
  setBranchId,
  canEdit = false,
  onEditItem,
  onAddItem,
  onAddSubcategory,
  onReorder,
  onAddCategory,
  onEditCategory,
  onCopyCategory,
  onArchiveCategory,
}: {
  menu: MenuAdmin;
  branchId: string;
  setBranchId(id: string): void;
  canEdit?: boolean;
  /** Kutucuğa dokununca ürün penceresi. */
  onEditItem?(id: string): void;
  /** "+ Ürün": seçili (alt) kategoriye yeni ürün. */
  onAddItem?(categoryId: string | null): void;
  /** "+ Alt kategori": seçili kök kategorinin altına. */
  onAddSubcategory?(parentId: string): void;
  /** Kutucuk sırası (yalnız görünen kategorinin ürünleri). */
  onReorder?(ids: string[]): Promise<unknown>;
  /** "+ Kategori" ve seçili kategoriyi düzenleme/taşıma (üst kategori). */
  onAddCategory?(): void;
  onEditCategory?(id: string): void;
  onCopyCategory?(c: MenuAdmin['categories'][number]): void;
  onArchiveCategory?(c: MenuAdmin['categories'][number], afterArchive: () => void): void;
}) {
  const ds = useDs();
  const copy = useAccountMutation((api, id: string) => api.post(`/pos/menu/items/${id}/copy`, {}), POS_MENU_INVALIDATE);
  const confirm = useArchiveConfirm();
  const move = useAccountMutation((api, v: { id: string; parentId: string | null }) => api.patch('/pos/menu/categories/' + v.id, { parentId: v.parentId }), POS_MENU_INVALIDATE);
  const archive = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: true }), POS_MENU_INVALIDATE);
  const undo = useArchiveUndo('item');
  const [category, setCategory] = useState(ALL);
  const [sub, setSub] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const prefKey = useCatalogPrefKey();
  const [editMode, setEditMode] = useState(() => canEdit && !!readCatalogPref(prefKey).editPreview);
  const searchRef = useRef<HTMLInputElement>(null);
  const [channel, setChannel] = useState<PreviewChannel>('TAKEAWAY');
  const editing = canEdit && editMode;
  // M1: görünüm kipinde kasanın gerçek paketi; düzenleme kipinde (sıralama, ekleme) panel kataloğu.
  const live = useAccountQuery<PreviewPackage>('pos-menu', `/pos/menu/preview?branchId=${encodeURIComponent(branchId)}&channel=${channel}`, !!branchId && !editing, ['preview', branchId, channel]);
  const local = useMemo(() => previewPackage(menu, branchId || undefined), [menu, branchId]);
  const pkg = !editing && live.data ? live.data : local;
  const nav = useMemo(() => catalogNav(pkg.categories), [pkg]);
  const names = useMemo(() => new Map(pkg.categories.map((c) => [c.id, c.name])), [pkg]);
  const visible = useMemo(() => {
    // Ön izlemede dokunuş satış yapmaz, düzenleyiciyi açar. Asıl menüyü değiştirme.
    return filterItems(pkg.items, category, query, { sub, hidden: nav.hidden })
      .map(item => item.saleWindow ? { ...item, saleWindow: null } : item);
  }, [pkg, category, query, sub, nav]);
  const hiddenCount = nav.hidden.size;
  const selected = menu.categories.find((c) => c.id === (sub ?? category) && !c.archived);
  const toggleEdit = (v: boolean) => {
    setQuery('');
    setEditMode(v);
    writeCatalogPref(prefKey, { editPreview: v });
  };

  return (
    <SectionCard
      title={t('Satış ekranı görünümü')}
      subtitle={
        canEdit
          ? t('Kasiyerin göreceği düzen; şube fiyatları ve satışa kapalı ürünler şubeye göre uygulanır. Kutucuğa dokununca ürün açılır; düzenleme kipinde sürükleyerek sıralayın.')
          : t('Kasiyerin göreceği düzen; şube fiyatları ve satışa kapalı ürünler şubeye göre uygulanır.')
      }
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2, ...filterRowSx }} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
        {menu.branches.length === 1 && <Typography fontWeight={600}>{menu.branches[0].name}</Typography>}
        {menu.branches.length > 1 && (
          <TextField select size="small" label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200, flex: '0 0 auto' }}>
            {menu.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {!editing && (
          <TextField select size="small" label={t('Kanal')} value={channel} onChange={(e) => setChannel(e.target.value as PreviewChannel)} sx={{ minWidth: 160, flex: '0 0 auto' }} helperText={t('Kanal fiyatı uygulanır')}>
            {PREVIEW_CHANNELS.map((c) => (
              <MenuItem key={c.value} value={c.value}>
                {c.label}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 240px' }} aria-live="polite">
          {t('{n} ürün satışta', { n: pkg.items.length })}
          {!editing && live.data?.soldOutCount ? t(' · {soldOutCount} ürün bu şubede tükendi', { soldOutCount: live.data.soldOutCount }) : ''}
          {hiddenCount ? t(' · {hiddenCount} kategori satış ekranında gizli (ürünleri arama ve barkodla bulunur)', { hiddenCount }) : ''}
          {!editing && live.isFetching ? t(' · kasa paketi yükleniyor…') : ''}
        </Typography>
        {canEdit && <FormControlLabel control={<Switch checked={editMode} onChange={(e) => toggleEdit(e.target.checked)} />} label={t('Düzenleme kipi')} />}
      </Stack>
      {editing && (
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
          {onAddCategory && (
            <Button variant="outlined" startIcon={<AddIcon />} onClick={onAddCategory} sx={{ minHeight: 40 }}>
              {t('Kategori')}
            </Button>
          )}
          {onEditCategory && selected && (
            <Button variant="outlined" startIcon={<EditOutlinedIcon />} onClick={() => onEditCategory(sub ?? category)} sx={{ minHeight: 40 }}>
              {t('{kategori}: düzenle ya da taşı', { kategori: names.get(sub ?? category) ?? t('Kategori') })}
            </Button>
          )}
          {selected && (
            // menu2: derin ağaç — tam yol, kendi alt ağacı seçenekte yok, 5 seviyeyi aşacaklar kapalı.
            <TextField select size="small" label={t('Kategoriyi taşı')} value={selected.parentId ?? ''} disabled={move.isPending} sx={{ minWidth: 170, maxWidth: '100%' }}
              slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
              onChange={e => {
                const parentId = e.target.value || null;
                const root = parentId ? (ancestors(menu.categories, parentId)[0]?.id ?? parentId) : selected.id;
                move.mutate({ id: selected.id, parentId }, { onSuccess: () => { setCategory(root); setSub(parentId ? selected.id : null); } });
              }}>
              <MenuItem value="">{t('Ana düzey')}</MenuItem>
              {parentChoices(menu.categories, selected.id).map(c => (
                <MenuItem key={c.id} value={c.id} disabled={c.disabled} sx={{ pl: 2 + c.depth * 1.5, whiteSpace: 'normal' }}>{c.label}</MenuItem>
              ))}
            </TextField>
          )}
          {selected && selected.parentId && (
            <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
              {t('Yol: {yol}', { yol: categoryPath(menu.categories, selected.id) })}
            </Typography>
          )}
          {selected && onCopyCategory && onArchiveCategory && (
            <RowMenu label={t('{name} kategorisi işlemleri', { name: selected.name })} actions={[
              { label: t('Kopyala'), onClick: () => onCopyCategory(selected) },
              { label: t('Arşivle'), danger: true, onClick: () => onArchiveCategory(selected, () => { setSub(null); setCategory(ALL); }) },
            ]} />
          )}
        </Stack>
      )}
      {confirm.dialog}
      <ErrorAlert error={move.error ?? copy.error ?? archive.error ?? (!editing ? live.error : null)} />
      {!editing && live.error ? <Alert severity="info" sx={{ mb: 1 }}>{t('Kasa paketi alınamadı; panel kataloğundan hesaplanan görünüm gösteriliyor (tükendi işaretleri ve kanal fiyatı yok).')}</Alert> : null}
      {pkg.items.length === 0 && !editing ? (
        <Alert severity="info">{t('Bu şubede satışta ürün yok.')}{canEdit ? t(' Düzenleme kipini açıp "+ Ürün" ile ekleyebilirsiniz.') : ''}</Alert>
      ) : (
        <Box
          role="region"
          aria-label={t('Satış ekranı ön izlemesi')}
          sx={{
            height: { xs: 640, md: 560 },
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '176px minmax(0,1fr)' },
            gridTemplateRows: { xs: 'auto minmax(0,1fr)', md: 'minmax(0,1fr)' },
            border: `1px solid ${editing ? ds.accent : ds.line}`,
            borderRadius: 2,
            overflow: 'hidden',
            bgcolor: ds.bg,
          }}
        >
          <CategoryRail
            categories={nav.roots}
            colors={nav.colors}
            value={query ? ALL : category}
            onChange={(id) => {
              setCategory(id);
              setSub(null);
              setQuery('');
            }}
          />
          {editing ? (
            <EditGrid
              key={`${category}:${sub ?? ''}`}
              items={visible}
              nav={nav}
              category={category}
              sub={sub}
              onSub={setSub}
              onEdit={(id) => onEditItem?.(id)}
              onAdd={() => onAddItem?.(category === ALL ? null : (sub ?? category))}
              onAddSub={category !== ALL && onAddSubcategory ? () => onAddSubcategory(category) : undefined}
              onReorder={onReorder}
              itemActions={(item) => [
                { label: t('Düzenle'), icon: <EditOutlinedIcon fontSize="small" />, onClick: () => onEditItem?.(item.id) },
                { label: t('Kopyala'), icon: <ContentCopyIcon fontSize="small" />, disabled: copy.isPending, onClick: () => copy.mutate(item.id) },
                { label: t('Arşivle'), icon: <Inventory2OutlinedIcon fontSize="small" />, danger: true, onClick: () => confirm.ask(item.name, () => archive.mutate(item.id, { onSuccess: () => undo.notify(item.id, item.name) })) },
              ]}
            />
          ) : (
            <CatalogPane
              items={visible}
              allItems={pkg.items}
              colors={nav.colors}
              categoryNames={names}
              query={query}
              onQuery={setQuery}
              onAdd={(item) => onEditItem?.(item.id)}
              onSearchEnter={() => undefined}
              searchRef={searchRef}
              inTicket={NO_TICKET}
              loading={false}
              error={null}
              nav={nav}
              category={category}
              sub={sub}
              onSub={setSub}
              readOnly={!canEdit || !onEditItem}
            />
          )}
        </Box>
      )}
      {undo.element}
    </SectionCard>
  );
}

/**
 * Düzenleme kipi: seçili kategorinin kutucukları sürüklenerek sıralanır,
 * kutucuğa dokununca ürün penceresi açılır; sonda "+ Ürün" ve (kök
 * kategoride) "+ Alt kategori" kutucukları.
 */
function EditGrid({
  items,
  nav,
  category,
  sub,
  onSub,
  onEdit,
  onAdd,
  onAddSub,
  onReorder,
  itemActions,
}: {
  items: SaleItem[];
  nav: ReturnType<typeof catalogNav>;
  category: string;
  sub: string | null;
  onSub(id: string | null): void;
  onEdit(id: string): void;
  onAdd(): void;
  onAddSub?(): void;
  onReorder?(ids: string[]): Promise<unknown>;
  itemActions?(item: SaleItem): Parameters<typeof RowMenu>[0]['actions'];
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const sortable = category !== ALL && !!onReorder;
  const sort = useSortable<SaleItem>({ items, getId: (i) => i.id, getLabel: (i) => i.name, onReorder: (ids) => onReorder?.(ids), disabled: !sortable });
  const parent = category !== ALL ? nav.roots.find((c) => c.id === category) : undefined;
  const subs = parent ? (nav.children.get(parent.id) ?? []) : [];
  const fallback = ds.line2;
  const tileSx = {
    position: 'relative',
    width: '100%',
    height: '100%',
    minHeight: 104,
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    textAlign: 'left',
    gap: 1,
    p: 1.5,
    pl: 2,
    borderRadius: '12px',
    bgcolor: ds.surface,
    border: `1px solid ${ds.line}`,
    '&:hover': { borderColor: ds.line2 },
    ...ring,
  } as const;
  const addSx = { ...tileSx, alignItems: 'center', justifyContent: 'center', border: `1.5px dashed ${ds.line2}`, color: ds.ink2, fontWeight: 700, bgcolor: 'transparent', pl: 1.5 } as const;
  return (
    <Box component="section" aria-label={t('Ürün kutucukları (düzenleme)')} sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ p: 1.5, pb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {sortable ? t('Kutucukları tutamaktan sürükleyin ya da tutamağa gelip Boşluk, oklar ve Boşluk ile taşıyın. Kutucuğa dokununca ürün açılır.') : t('Sıralamak için soldan bir kategori seçin. Kutucuğa dokununca ürün açılır.')}
        </Typography>
      </Box>
      {parent && subs.length > 0 && (
        <Box sx={{ px: 1.5 }}>
          <SubcategoryChips parent={parent} subcategories={subs} value={sub} colors={nav.colors} onChange={onSub} />
        </Box>
      )}
      {sortable && sort.live}
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1.5, pb: 1.5 }}>
        <Box component="ul" aria-label={t('Ürünler')} sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gridAutoRows: 'minmax(104px, auto)', listStyle: 'none', m: 0, p: 0 }}>
          {sort.ordered.map((item) => {
            const color = item.categoryId ? (nav.colors.get(item.categoryId) ?? fallback) : fallback;
            return (
              <Box component="li" key={item.id} {...sort.rowProps(item)} sx={{ position: 'relative', borderRadius: '12px', ...draggingSx }}>
                <ButtonBase onClick={() => onEdit(item.id)} aria-label={t('{name}, {tutar}: ürünü düzenle', { name: item.name, tutar: fmtMoney(item.price) })} aria-haspopup="dialog" sx={{ ...tileSx, boxShadow: `inset 5px 0 0 ${color}`, pr: sortable ? 5 : 1.5 }}>
                  <Box>
                    {item.imageUrl && <Box component="img" src={imageSrc(item.imageUrl)} alt="" sx={{ display: 'block', width: '100%', height: 56, objectFit: 'cover', borderRadius: '8px', mb: 0.75 }} />}
                    <Typography sx={{ fontWeight: 600, fontSize: 15, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{item.name}</Typography>
                  </Box>
                  <Typography sx={{ fontWeight: 700, fontSize: 17, fontVariantNumeric: 'tabular-nums', pr: itemActions ? 4 : 0 }}>{fmtMoney(item.price)}</Typography>
                </ButtonBase>
                {sortable && <Box sx={{ position: 'absolute', top: 4, right: 4 }}>{sort.handle(item)}</Box>}
                {itemActions && (
                  <Box sx={{ position: 'absolute', bottom: 2, right: 2 }}>
                    <RowMenu label={t('{name} kutucuğu işlemleri', { name: item.name })} actions={itemActions(item)} />
                  </Box>
                )}
              </Box>
            );
          })}
          <li>
            <ButtonBase onClick={onAdd} sx={addSx} aria-haspopup="dialog" aria-label={t('Yeni ürün ekle')}>
              <AddIcon aria-hidden />
              {t('Ürün')}
            </ButtonBase>
          </li>
          {onAddSub && !sub && (
            <li>
              <ButtonBase onClick={onAddSub} sx={addSx} aria-haspopup="dialog" aria-label={t('Yeni alt kategori ekle')}>
                <AddIcon aria-hidden />
                {t('Alt kategori')}
              </ButtonBase>
            </li>
          )}
        </Box>
      </Box>
    </Box>
  );
}
