/**
 * Seçenekler (POS-2): seçim grupları (seçenek ve porsiyon), set menü
 * bölümleri ve hazır notlar. Hepsi işletmenin kataloğudur; işletme
 * düzeyinde satış ekranını yöneten düzenler. Sekme adreste (`?sekme=`).
 * POS-2b: "Stok kartından ekle" (stok kartını ürünlere seçenek olarak ekler).
 * d1c (Kardo çizelgesi 1.B): tür sekmesi, arşiv ve ad sıralaması adreste
 * (`tur=`, `arsiv=1`, `sirala=ad|ad-azalan`); ad detay sayfasına götürür;
 * adla kopyalama; bölüm "geçici kapalı"; notlarda "A→Z sırala".
 */
import AddIcon from '@mui/icons-material/Add';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Link,
  MenuItem,
  FormControlLabel,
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
  Tooltip,
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { filterRowSx, SectionCard, StatusBadge } from '../../../components/ui';
import type { MenuAdmin, NotePresetAdmin, OptionGroupAdmin, SetSlotAdmin } from '../../../lib/pos';
import {
  deltaText,
  GROUP_TAB_LABEL,
  groupTab,
  type GroupTab,
  mergeOrder,
  POS_GROUPS_INVALIDATE,
  POS_NOTES_INVALIDATE,
  POS_SLOTS_INVALIDATE,
  selectionText,
  usePosMenu,
  usePosNotePresets,
  usePosOptionGroups,
  usePosSetSlots,
} from '../../../lib/posPanel';
import { scopeText } from '../../../lib/noteScope';
import { useAccountMutation } from '../../../lib/queries';
import { toggleOne } from '../../../lib/posCatalogBulk';
import { srOnly } from '../srOnly';
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';
import { OptionBranchPrices } from './OptionBranchPrices';
import { type GroupTemplate, OptionGroupDialog, SetSlotDialog } from './optionEditors';
import { NoteScopeDialog } from './NoteScopeDialog';
import { NoteSuggestions } from './NoteSuggestions';
import { draggingSx, useSortable } from './Sortable';
import { BulkGroupDialog } from './BulkGroupDialog';
import { StockOptionDialog } from './StockOptionDialog';
import { alphabeticalOrder, GROUP_TAB_PARAM, groupTabFromParam, NAME_SORT_PARAM, type NameSort, nameSortFromParam, optionGroupPath, setSlotPath, sortByName, sourceBadgeLabel } from '../../../lib/posOptionPages';
import { CopyNameDialog, NameSortLabel, pauseImpact, touchSx, usePauseSlot } from './optionShared';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { value: 'gruplar', label: tx('Seçim grupları') },
  { value: 'bolumler', label: tx('Menü bölümleri') },
  { value: 'notlar', label: tx('Hazır notlar') },
] as const;
type TabValue = (typeof TABS)[number]['value'];

const fold = (s: string) => s.toLocaleLowerCase('tr').trim();

export function PosOptionsPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const menu = usePosMenu(businessId);
  const [params, setParams] = useSearchParams();
  const raw = params.get('sekme');
  const tab: TabValue = TABS.some((t) => t.value === raw) ? (raw as TabValue) : 'gruplar';
  const setTab = (v: TabValue) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === 'gruplar') next.delete('sekme');
        else next.set('sekme', v);
        // d1c: sekmeye özgü süzgeçler yeni sekmeye taşınmaz.
        for (const k of ['tur', 'arsiv', 'sirala']) next.delete(k);
        return next;
      },
      { replace: true },
    );

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = menu.data;

  return (
    <>
      <PageHeader
        title={translate('Seçenekler')}
        subtitle={translate('Ürünlerde sorulan seçimler (boy, süt, pişme, ekstralar), set menülerin bölümleri ve adisyona tek dokunuşla eklenen notlar.')}
      />
      {units.businesses.length === 0 ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
          </Stack>
          <ErrorAlert error={menu.error} />
          {menu.isPending ? (
            <Loading />
          ) : !data ? null : !data.canEditCatalog ? (
            <Stack spacing={2}>
              <Alert severity="info">{translate('Seçim gruplarını, menü bölümlerini ve hazır notları işletme düzeyinde satış ekranını yöneten kişiler düzenler.')}</Alert>
              {data.branches.some((b) => b.editable) && [...new Set(data.items.filter((i) => !i.archived).flatMap((i) => i.optionGroupIds))].map((id) => <OptionBranchPrices key={id} groupId={id} />)}
            </Stack>
          ) : (
            <>
              <Tabs data-tour="menu-secenek-sekmeler" value={tab} onChange={(_, v: TabValue) => setTab(v)} aria-label={translate('Seçenek türleri')} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
                {TABS.map((t) => (
                  <Tab key={t.value} value={t.value} label={translate(t.label)} id={`pos-opt-tab-${t.value}`} aria-controls={`pos-opt-panel-${t.value}`} />
                ))}
              </Tabs>
              <Box role="tabpanel" id={`pos-opt-panel-${tab}`} aria-labelledby={`pos-opt-tab-${tab}`}>
                {tab === 'gruplar' && <GroupsTab menu={data} />}
                {tab === 'bolumler' && <SlotsTab menu={data} />}
                {tab === 'notlar' && <NotesTab businessId={data.business.id} />}
              </Box>
            </>
          )}
        </>
      )}
    </>
  );
}

// ---- Ortak parçalar ----

/** d1c: liste durumu adreste (arşiv, ad sıralaması, tür sekmesi); bağlantıyla paylaşılır. */
function useListParams() {
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  return {
    showArchived: ['1', 'dahil'].includes(params.get('arsiv') ?? ''),
    includeActive: params.get('arsiv') === 'dahil',
    setIncludeActive: (v: boolean) => set('arsiv', v ? 'dahil' : '1'),
    setShowArchived: (v: boolean) => set('arsiv', v ? '1' : null),
    nameSort: nameSortFromParam(params.get('sirala')),
    setNameSort: (v: NameSort) => set('sirala', NAME_SORT_PARAM[v]),
    groupFilter: groupTabFromParam(params.get('tur')),
    setGroupFilter: (v: 'all' | GroupTab) => set('tur', GROUP_TAB_PARAM[v]),
  };
}

/** "3 ürün" yazısı; üstüne gelince ya da odaklanınca adlar görünür. */
function UsedBy({ names, empty, unit }: { names: string[]; empty: string; unit: 'product' | 'menu' }) {
  if (names.length === 0)
    return (
      <Typography variant="body2" color="text.secondary">
        {empty}
      </Typography>
    );
  const list = names.slice(0, 12).join(', ') + (names.length > 12 ? translate(' ve {adet} tane daha', { adet: names.length - 12 }) : '');
  const count = unit === 'product' ? translate('{adet} ürün', { adet: names.length }) : translate('{adet} menü', { adet: names.length });
  return (
    <Tooltip title={list}>
      <Box component="span" tabIndex={0} aria-label={`${count}: ${list}`} sx={{ textDecoration: 'underline dotted', cursor: 'help', borderRadius: 0.5, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        {count}
      </Box>
    </Tooltip>
  );
}

function ListToolbar({
  search,
  onSearch,
  placeholder,
  showArchived,
  onShowArchived,
  nameSort,
  onNameSort,
  children,
}: {
  search: string;
  onSearch(v: string): void;
  placeholder: string;
  showArchived: boolean;
  onShowArchived(v: boolean): void;
  /** d1c: dar ekranda (tablo başlığı yokken) sıralama seçimi. */
  nameSort?: NameSort;
  onNameSort?(v: NameSort): void;
  children?: ReactNode;
}) {
  const narrow = useNarrow();
  const { includeActive, setIncludeActive } = useListParams();
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2, ...filterRowSx }} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
      <TextField size="small" label={translate('Ara')} placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} sx={{ minWidth: 240 }} slotProps={{ htmlInput: { type: 'search' } }} />
      <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => onShowArchived(e.target.checked)} />} label={translate('Arşivdekileri göster')} sx={{ minHeight: 44 }} />
      {showArchived && (
        <FormControlLabel control={<Checkbox checked={includeActive} onChange={(e) => setIncludeActive(e.target.checked)} />} label={translate('Etkinleri de göster')} sx={{ minHeight: 44 }} />
      )}
      {narrow && nameSort && onNameSort && (
        <TextField select size="small" label={translate('Sıralama')} value={nameSort} onChange={(e) => onNameSort(e.target.value as NameSort)} sx={{ minWidth: 200 }}>
          <MenuItem value="manual">{translate('Elle sıra')}</MenuItem>
          <MenuItem value="asc">{translate('Ada göre A→Z')}</MenuItem>
          <MenuItem value="desc">{translate('Ada göre Z→A')}</MenuItem>
        </TextField>
      )}
      {children}
    </Stack>
  );
}

const visuallyHidden = srOnly;

// ---- Seçim grupları ----

const GROUP_TABS: { value: 'all' | GroupTab; label: string }[] = [
  { value: 'all', label: tx('Tümü') },
  { value: 'required', label: tx('Zorunlu') },
  { value: 'optional', label: tx('İsteğe bağlı') },
  { value: 'portion', label: tx('Porsiyon') },
];

const BOY_TEMPLATE: GroupTemplate = {
  kind: 'PORTION',
  name: 'Boy',
  prompt: 'Hangi boy olsun?', // i18n-ignore örnek grubun kaydedilen soru metni (veri)
  options: [
    { name: 'Küçük', priceDelta: -1000, isDefault: false },
    { name: 'Orta', priceDelta: 0, isDefault: true },
    { name: 'Büyük', priceDelta: 1500, isDefault: false },
  ],
};

function KindChip({ g }: { g: OptionGroupAdmin }) {
  const t = groupTab(g);
  return <StatusBadge status={t === 'portion' ? 'info' : t === 'required' ? 'behind' : 'ontrack'} label={translate(GROUP_TAB_LABEL[t])} />;
}

function OptionPreview({ g }: { g: OptionGroupAdmin }) {
  const shown = g.options.slice(0, 5);
  return (
    <Box>
      <Typography variant="body2" fontWeight={600}>
        {translate('{adet} seçenek', { adet: g.options.length })}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
        {shown.map((o, i) => (
          <Box component="span" key={o.id} sx={{ textDecoration: o.active ? 'none' : 'line-through' }}>
            {i > 0 ? ', ' : ''}
            {o.name}
            {o.priceDelta ? ` ${deltaText(o.priceDelta)}` : ''}
            {o.isDefault ? translate(' (varsayılan)') : ''}
            {!o.active ? translate(' (tükendi)') : ''}
          </Box>
        ))}
        {g.options.length > shown.length ? translate(' ve {n} tane daha', { n: g.options.length - shown.length }) : ''}
      </Typography>
    </Box>
  );
}

function GroupsTab({ menu }: { menu: MenuAdmin }) {
  const businessId = menu.business.id;
  const narrow = useNarrow();
  const q = usePosOptionGroups(businessId);
  const { groupFilter: filter, setGroupFilter: setFilter, showArchived, setShowArchived, includeActive, nameSort, setNameSort } = useListParams();
  const [search, setSearch] = useState('');
  const [copying, setCopying] = useState<OptionGroupAdmin | null>(null);
  const [editing, setEditing] = useState<OptionGroupAdmin | 'new' | GroupTemplate | null>(null);
  const [archiving, setArchiving] = useState<OptionGroupAdmin | null>(null);
  const [fromStock, setFromStock] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState<OptionGroupAdmin[] | null>(null);
  const [notice, setNotice] = useState('');
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/option-groups/order', { businessId, ids }), POS_GROUPS_INVALIDATE);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/option-groups/${v.id}`, { archived: v.archived }), POS_GROUPS_INVALIDATE);

  const all = q.data?.groups ?? [];
  const pool = all.filter((g) => includeActive || g.archived === showArchived);
  const term = fold(search);
  const matches = (g: OptionGroupAdmin) => !term || [g.name, g.prompt ?? '', ...g.options.map((o) => o.name)].some((s) => fold(s).includes(term));
  const visible = sortByName(
    pool.filter((g) => (filter === 'all' || groupTab(g) === filter) && matches(g)),
    nameSort,
    groupName,
  );
  const count = (t: 'all' | GroupTab) => pool.filter((g) => t === 'all' || groupTab(g) === t).length;
  // Ada göre sıralıyken elle sıra (sürükleme) kapalı; elle sıra varsayılandır.
  const canDrag = !showArchived && nameSort === 'manual' && !selecting;
  const sort = useSortable<OptionGroupAdmin>({
    items: visible,
    getId: groupId,
    getLabel: groupName,
    onReorder: (ids) => reorder.mutateAsync(mergeOrder(all.map((g) => g.id), ids)),
    disabled: !canDrag,
  });

  // Yalnız görünen gruplar seçili sayılır; süzgeç değişince gizlenenler gönderilmez.
  const bulkMax = q.data?.bulkMax ?? 0;
  const picked = visible.filter((g) => selected.has(g.id));
  const allPicked = visible.length > 0 && picked.length === visible.length;
  const endSelect = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const pick = (g: OptionGroupAdmin) => (
    <Checkbox checked={selected.has(g.id)} onChange={() => setSelected((s) => toggleOne(s, g.id))} slotProps={{ input: { 'aria-label': translate('{ad} grubunu seç', { ad: g.name }) } }} />
  );
  const pickAll = (
    <Checkbox checked={allPicked} indeterminate={!allPicked && picked.length > 0} onChange={() => setSelected(allPicked ? new Set() : new Set(visible.map(groupId)))} slotProps={{ input: { 'aria-label': translate('Görünen {n} grubun tümünü seç', { n: visible.length }) } }} />
  );

  const doArchive = (g: OptionGroupAdmin, archived: boolean) =>
    archive.mutate({ id: g.id, archived }, { onSuccess: () => { setArchiving(null); setNotice(archived ? translate('"{ad}" arşivlendi.', { ad: g.name }) : translate('"{ad}" arşivden geri alındı.', { ad: g.name })); } });
  const actions = (g: OptionGroupAdmin) => (
    <Stack direction="row" spacing={0.5} useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'} sx={{ flexWrap: { xs: 'wrap', lg: 'nowrap' } }}>
      {!g.archived && (
        <Button size="small" onClick={() => setEditing(g)} aria-label={translate('{ad} grubunu düzenle', { ad: g.name })} sx={touchSx}>
          {translate('Düzenle')}
        </Button>
      )}
      <Button size="small" onClick={() => setCopying(g)} aria-label={translate('{ad} grubunu kopyala', { ad: g.name })} sx={touchSx}>
        {translate('Kopyala')}
      </Button>
      {g.archived ? (
        <Button size="small" disabled={archive.isPending} onClick={() => doArchive(g, false)} aria-label={translate('{ad} grubunu arşivden geri al', { ad: g.name })} sx={touchSx}>
          {translate('Geri al|arşiv')}
        </Button>
      ) : (
        <Button size="small" color="error" disabled={archive.isPending} onClick={() => (g.items.length ? setArchiving(g) : doArchive(g, true))} aria-label={translate('{ad} grubunu arşivle', { ad: g.name })} sx={touchSx}>
          {translate('Arşivle')}
        </Button>
      )}
    </Stack>
  );
  const nameCell = (g: OptionGroupAdmin) => (
    <Box sx={{ minWidth: 0 }}>
      <Link component={RouterLink} to={optionGroupPath(g.id)} variant="body2" fontWeight={600} underline="hover" sx={{ display: 'inline-block', py: 0.25 }} aria-label={translate('{ad} grubunun ayrıntısı', { ad: g.name })}>
        {g.name}
      </Link>
      {g.archived && <StatusBadge status="locked" label={translate('Arşivde')} />}
      {g.paused && !g.archived && <StatusBadge status="behind" label={translate('Geçici kapalı')} />}
      {g.sourceCategoryId && <StatusBadge status="info" label={sourceBadgeLabel(menu.categories, g.sourceCategoryId)} />}
      {g.prompt && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
          {g.prompt}
        </Typography>
      )}
    </Box>
  );

  return (
    <SectionCard
      title={translate('Seçim grupları')}
      subtitle={translate('Ürün dokununca satış ekranında sorulur. Zorunlu grup seçilmeden ürün adisyona eklenmez; sıra, ürünün sorulma sırası için varsayılandır.')}
      action={
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" size="small" startIcon={<Inventory2OutlinedIcon />} onClick={() => setFromStock(true)} disabled={q.isPending} sx={touchSx}>
            {translate('Stok kartından ekle')}
          </Button>
          <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={touchSx}>
            {translate('Seçim grubu ekle')}
          </Button>
        </Stack>
      }
    >
      {fromStock && <StockOptionDialog menu={menu} groups={all} canRemove={bulkMax > 0} onClose={() => setFromStock(false)} />}
      <ErrorAlert error={q.error ?? reorder.error ?? archive.error} onRetry={q.isError ? () => q.refetch() : undefined} />
      {notice && (
        <Alert severity="success" onClose={() => setNotice('')} sx={{ mb: 2 }} role="status">
          {notice}
        </Alert>
      )}
      {q.isPending ? (
        <Loading rows={3} />
      ) : all.length === 0 && !q.isError ? (
        <EmptyState
          title={translate('Henüz seçim grubu yok')}
          text={translate('Seçim grubu, ürün satılırken sorulan sorudur: Boy (küçük, orta, büyük), Pişme derecesi, Süt (tam yağlı, laktozsuz, yulaf), Ekstralar (ekstra peynir +15 ₺). Bir kez kurun, istediğiniz ürünlere bağlayın.')}
          action={
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="center">
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={touchSx}>
                {translate('İlk grubu ekle')}
              </Button>
              <Button variant="outlined" onClick={() => setEditing(BOY_TEMPLATE)}>
                {translate('Örnek "Boy" grubuyla başla')}
              </Button>
            </Stack>
          }
        />
      ) : (
        <>
          <Tabs data-tour="menu-secenek-grup-turu" value={filter} onChange={(_, v: 'all' | GroupTab) => setFilter(v)} aria-label={translate('Grup türü')} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 1.5, minHeight: 44, '& .MuiTab-root': { minHeight: 44 } }}>
            {GROUP_TABS.map((t) => (
              <Tab key={t.value} value={t.value} label={`${translate(t.label)} (${count(t.value)})`} />
            ))}
          </Tabs>
          <ListToolbar search={search} onSearch={setSearch} placeholder={translate('Grup ya da seçenek adı')} showArchived={showArchived} onShowArchived={setShowArchived} nameSort={nameSort} onNameSort={setNameSort}>
            {bulkMax > 0 && (visible.length > 0 || selecting) && (
              <Button variant={selecting ? 'contained' : 'outlined'} aria-pressed={selecting} onClick={() => (selecting ? endSelect() : setSelecting(true))} sx={touchSx}>
                {selecting ? translate('Seçimi bitir') : translate('Seç')}
              </Button>
            )}
          </ListToolbar>
          {selecting && (
            <Box role="region" aria-label={translate('Toplu işlemler')} sx={{ mb: 1.5, p: 1.5, borderRadius: 2, border: 1, borderColor: 'primary.main', bgcolor: 'action.selected' }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                {narrow && pickAll}
                <Typography role="status" fontWeight={700} sx={{ flex: '1 1 140px' }}>
                  {picked.length ? translate('{n} grup seçildi', { n: picked.length }) : translate('Grup seçin')}
                </Typography>
                <Button variant="contained" disabled={!picked.length || picked.length > bulkMax} onClick={() => setBulk(picked)} sx={touchSx}>
                  {translate('Düzenle')}
                </Button>
                <Button disabled={!picked.length} onClick={() => setSelected(new Set())} sx={touchSx}>
                  {translate('Seçimi temizle')}
                </Button>
              </Stack>
              {picked.length > bulkMax && (
                <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                  {translate('Tek seferde en çok {adet} grup düzenlenir; seçimi daraltın.', { adet: bulkMax })}
                </Typography>
              )}
            </Box>
          )}
          {sort.live}
          {visible.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 2 }}>
              {showArchived ? translate('Arşivde bu süzgece uyan grup yok.') : translate('Bu süzgece uyan grup yok.')}
            </Typography>
          ) : narrow ? (
            <Stack spacing={1} component="ul" aria-label={translate('Seçim grupları')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {sort.ordered.map((g) => (
                <Card key={g.id} component="li" variant="outlined" {...sort.rowProps(g)} aria-label={g.name} sx={{ p: 1.5, ...draggingSx }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    {canDrag && sort.handle(g)}
                    {selecting && pick(g)}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                        {nameCell(g)}
                        <KindChip g={g} />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {selectionText(g)}
                      </Typography>
                      <Box sx={{ mt: 0.5 }}>
                        <OptionPreview g={g} />
                      </Box>
                      <Box sx={{ mt: 0.5 }}>
                        <UsedBy names={g.items.map((i) => i.name)} empty={translate('Hiçbir üründe kullanılmıyor')} unit="product" />
                      </Box>
                      <Box sx={{ mt: 1 }}>{actions(g)}</Box>
                    </Box>
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer>
              <Table size="small" aria-label={translate('Seçim grupları')}>
                <TableHead>
                  <TableRow>
                    {selecting && <TableCell padding="checkbox">{pickAll}</TableCell>}
                    {canDrag && (
                      <TableCell padding="checkbox">
                        <Box component="span" sx={visuallyHidden}>
                          {translate('Sıra')}
                        </Box>
                      </TableCell>
                    )}
                    <TableCell sortDirection={nameSort === 'manual' ? false : nameSort}>
                      <NameSortLabel sort={nameSort} onSort={setNameSort} />
                    </TableCell>
                    <TableCell>{translate('Tür')}</TableCell>
                    <TableCell>{translate('Seçim')}</TableCell>
                    <TableCell>{translate('Seçenekler')}</TableCell>
                    <TableCell>{translate('Kullanan ürünler')}</TableCell>
                    <TableCell align="right">
                      <Box component="span" sx={visuallyHidden}>
                        {translate('İşlemler|eylem')}
                      </Box>
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sort.ordered.map((g) => (
                    <TableRow key={g.id} hover {...sort.rowProps(g)} sx={draggingSx}>
                      {selecting && <TableCell padding="checkbox">{pick(g)}</TableCell>}
                      {canDrag && <TableCell padding="checkbox">{sort.handle(g)}</TableCell>}
                      <TableCell>{nameCell(g)}</TableCell>
                      <TableCell>
                        <KindChip g={g} />
                      </TableCell>
                      <TableCell sx={{ minWidth: 130 }}>
                        <Typography variant="body2">{selectionText(g)}</Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 320 }}>
                        <OptionPreview g={g} />
                      </TableCell>
                      <TableCell>
                        <UsedBy names={g.items.map((i) => i.name)} empty={translate('Kullanılmıyor')} unit="product" />
                      </TableCell>
                      <TableCell align="right">{actions(g)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {editing && <OptionGroupDialog menu={menu} group={typeof editing === 'object' && 'id' in editing ? editing : null} template={typeof editing === 'object' && !('id' in editing) ? editing : undefined} onClose={() => setEditing(null)} />}
      {bulk && (
        <BulkGroupDialog
          businessId={businessId}
          groups={bulk}
          onClose={() => setBulk(null)}
          onDone={(text) => {
            setBulk(null);
            endSelect();
            setNotice(text);
          }}
        />
      )}
      {copying && (
        <CopyNameDialog
          kind="group"
          source={copying}
          onClose={() => setCopying(null)}
          onCopied={(c) => {
            setCopying(null);
            setNotice(translate('"{kaynak}" kopyalandı: "{kopya}" listenin sonunda.', { kaynak: copying.name, kopya: c.name }));
          }}
        />
      )}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Grubu arşivle')}
        text={archiving ? translate('"{grup}" {adet} üründe kullanılıyor ({urunler}). Arşivlenince satış ekranında sorulmaz; geçmiş satışlar ve raporlar etkilenmez. Arşivden geri alınabilir.', { grup: archiving.name, adet: archiving.items.length, urunler: archiving.items.map((i) => i.name).slice(0, 5).join(', ') + (archiving.items.length > 5 ? '…' : '') }) : ''}
        confirmLabel={translate('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archiving && doArchive(archiving, true)}
        onClose={() => setArchiving(null)}
      />
    </SectionCard>
  );
}

const groupId = (g: { id: string }) => g.id;
const groupName = (g: { name: string }) => g.name;

// ---- Menü bölümleri ----

function slotComponents(s: SetSlotAdmin, menu: MenuAdmin) {
  if (s.sourceCategoryId) return translate('Kategori: {kategori}', { kategori: menu.categories.find((c) => c.id === s.sourceCategoryId)?.name ?? translate('bulunamadı') });
  return translate('{adet} ürün', { adet: s.items.length });
}

function slotSelection(s: SetSlotAdmin) {
  if (s.minSelect === s.maxSelect) return s.minSelect === 0 ? translate('İsteğe bağlı') : translate('{adet} seçim', { adet: s.minSelect });
  return s.minSelect === 0 ? translate('İsteğe bağlı, en çok {en_cok}', { en_cok: s.maxSelect ?? '' }) : translate('en az {en_az}, en çok {en_cok}', { en_az: s.minSelect, en_cok: s.maxSelect ?? '' });
}

function SlotState({ s }: { s: SetSlotAdmin }) {
  if (s.archived) return <StatusBadge status="locked" label={translate('Arşivde')} />;
  if (s.paused) return <StatusBadge status="behind" label={translate('Geçici kapalı')} />;
  if (!s.sourceCategoryId && s.items.filter((i) => i.active && !i.archived).length === 0) return <StatusBadge status="critical" label={translate('Seçilecek ürün yok')} />;
  if (s.items.some((i) => i.archived)) return <StatusBadge status="behind" label={translate('Arşivde ürün var')} />;
  return <StatusBadge status="ontrack" label={translate('Hazır')} />;
}

function SlotsTab({ menu }: { menu: MenuAdmin }) {
  const businessId = menu.business.id;
  const narrow = useNarrow();
  const q = usePosSetSlots(businessId);
  const [search, setSearch] = useState('');
  const { showArchived, setShowArchived, includeActive, nameSort, setNameSort } = useListParams();
  const [editing, setEditing] = useState<SetSlotAdmin | 'new' | null>(null);
  const [archiving, setArchiving] = useState<SetSlotAdmin | null>(null);
  const [copying, setCopying] = useState<SetSlotAdmin | null>(null);
  const [pausing, setPausing] = useState<SetSlotAdmin | null>(null);
  const [notice, setNotice] = useState('');
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/set-slots/order', { businessId, ids }), POS_SLOTS_INVALIDATE);
  const pause = usePauseSlot();
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/set-slots/${v.id}`, { archived: v.archived }), POS_SLOTS_INVALIDATE);

  const all = q.data?.slots ?? [];
  const term = fold(search);
  const visible = sortByName(
    all.filter((s) => (includeActive || s.archived === showArchived) && (!term || [s.name, s.prompt ?? '', ...s.items.map((i) => i.name)].some((x) => fold(x).includes(term)))),
    nameSort,
    groupName,
  );
  const canDrag = !showArchived && nameSort === 'manual';
  const sort = useSortable<SetSlotAdmin>({ items: visible, getId: groupId, getLabel: groupName, onReorder: (ids) => reorder.mutateAsync(mergeOrder(all.map((s) => s.id), ids)), disabled: !canDrag });
  const doPause = (s: SetSlotAdmin, paused: boolean) =>
    pause.mutate({ id: s.id, paused }, { onSuccess: () => { setPausing(null); setNotice(paused ? translate('"{ad}" geçici kapatıldı; satış ekranında sorulmaz.', { ad: s.name }) : translate('"{ad}" yeniden satışta.', { ad: s.name })); } });
  const doArchive = (s: SetSlotAdmin, archived: boolean) =>
    archive.mutate({ id: s.id, archived }, { onSuccess: () => { setArchiving(null); setNotice(archived ? translate('"{ad}" arşivlendi.', { ad: s.name }) : translate('"{ad}" arşivden geri alındı.', { ad: s.name })); } });
  const actions = (s: SetSlotAdmin) => (
    <Stack direction="row" spacing={0.5} useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'} sx={{ flexWrap: { xs: 'wrap', lg: 'nowrap' } }}>
      {!s.archived && (
        <Button size="small" onClick={() => setEditing(s)} aria-label={translate('{ad} bölümünü düzenle', { ad: s.name })} sx={touchSx}>
          {translate('Düzenle')}
        </Button>
      )}
      {!s.archived &&
        (s.paused ? (
          <Button size="small" disabled={pause.isPending} onClick={() => doPause(s, false)} aria-label={translate('{ad} bölümünü satışa aç', { ad: s.name })} sx={touchSx}>
            {translate('Satışa aç')}
          </Button>
        ) : (
          <Button size="small" disabled={pause.isPending} onClick={() => (s.usedBy.length ? setPausing(s) : doPause(s, true))} aria-label={translate('{ad} bölümünü geçici kapat', { ad: s.name })} sx={touchSx}>
            {translate('Geçici kapat')}
          </Button>
        ))}
      <Button size="small" onClick={() => setCopying(s)} aria-label={translate('{ad} bölümünü kopyala', { ad: s.name })} sx={touchSx}>
        {translate('Kopyala')}
      </Button>
      {s.archived ? (
        <Button size="small" disabled={archive.isPending} onClick={() => doArchive(s, false)} aria-label={translate('{ad} bölümünü arşivden geri al', { ad: s.name })} sx={touchSx}>
          {translate('Geri al|arşiv')}
        </Button>
      ) : (
        <Button size="small" color="error" disabled={archive.isPending} onClick={() => (s.usedBy.length ? setArchiving(s) : doArchive(s, true))} aria-label={translate('{ad} bölümünü arşivle', { ad: s.name })} sx={touchSx}>
          {translate('Arşivle')}
        </Button>
      )}
    </Stack>
  );
  const nameCell = (s: SetSlotAdmin) => (
    <Box sx={{ minWidth: 0 }}>
      <Link component={RouterLink} to={setSlotPath(s.id)} variant="body2" fontWeight={600} underline="hover" sx={{ display: 'inline-block', py: 0.25 }} aria-label={translate('{ad} bölümünün ayrıntısı', { ad: s.name })}>
        {s.name}
      </Link>
      {s.prompt && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
          {s.prompt}
        </Typography>
      )}
    </Box>
  );
  const used = (s: SetSlotAdmin) => s.usedBy.map((u) => (u.alternativeGroup ? translate('{ad} (alternatif: {grup})', { ad: u.name, grup: u.alternativeGroup }) : u.name));

  return (
    <SectionCard
      title={translate('Menü bölümleri')}
      subtitle={translate('Set menüde müşterinin seçim yaptığı adımlar. Bir bölümü birden çok menüde kullanabilirsiniz; menüye bağlamak için katalogda ürünü düzenleyin.')}
      action={
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={touchSx}>
          {translate('Bölüm ekle')}
        </Button>
      }
    >
      <ErrorAlert error={q.error ?? reorder.error ?? pause.error ?? archive.error} onRetry={q.isError ? () => q.refetch() : undefined} />
      {notice && (
        <Alert severity="success" onClose={() => setNotice('')} sx={{ mb: 2 }} role="status">
          {notice}
        </Alert>
      )}
      {q.isPending ? (
        <Loading rows={3} />
      ) : all.length === 0 && !q.isError ? (
        <EmptyState
          title={translate('Henüz menü bölümü yok')}
          text={translate('Menü bölümü, set menünün bir adımıdır: Ana yemek (hamburger, tavuk burger), Yan ürün (patates, soğan halkası), İçecek (bir kategorinin bütün ürünleri). Bölümleri kurup katalogda bir ürünü “menü ürünü” yaparak bağlayın.')}
          action={
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={touchSx}>
              {translate('İlk bölümü ekle')}
            </Button>
          }
        />
      ) : (
        <>
          <ListToolbar search={search} onSearch={setSearch} placeholder={translate('Bölüm ya da ürün adı')} showArchived={showArchived} onShowArchived={setShowArchived} nameSort={nameSort} onNameSort={setNameSort} />
          {sort.live}
          {visible.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 2 }}>
              {showArchived ? translate('Arşivde bu süzgece uyan bölüm yok.') : translate('Bu süzgece uyan bölüm yok.')}
            </Typography>
          ) : narrow ? (
            <Stack spacing={1} component="ul" aria-label={translate('Menü bölümleri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {sort.ordered.map((s) => (
                <Card key={s.id} component="li" variant="outlined" {...sort.rowProps(s)} aria-label={s.name} sx={{ p: 1.5, ...draggingSx }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    {canDrag && sort.handle(s)}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                        {nameCell(s)}
                        <SlotState s={s} />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {slotComponents(s, menu)} · {slotSelection(s)}
                        {s.allowRepeat ? translate(' · tekrar') : ''}
                      </Typography>
                      <Box sx={{ mt: 0.5 }}>
                        <UsedBy names={used(s)} empty={translate('Hiçbir menüde kullanılmıyor')} unit="menu" />
                      </Box>
                      <Box sx={{ mt: 1 }}>{actions(s)}</Box>
                    </Box>
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <TableContainer>
              <Table size="small" aria-label={translate('Menü bölümleri')}>
                <TableHead>
                  <TableRow>
                    {canDrag && (
                      <TableCell padding="checkbox">
                        <Box component="span" sx={visuallyHidden}>
                          {translate('Sıra')}
                        </Box>
                      </TableCell>
                    )}
                    <TableCell sortDirection={nameSort === 'manual' ? false : nameSort}>
                      <NameSortLabel sort={nameSort} onSort={setNameSort} />
                    </TableCell>
                    <TableCell>{translate('Bileşenler')}</TableCell>
                    <TableCell>{translate('Seçim')}</TableCell>
                    <TableCell>{translate('Tekrar|seçim')}</TableCell>
                    <TableCell>{translate('Durum')}</TableCell>
                    <TableCell>{translate('Kullanan menüler')}</TableCell>
                    <TableCell align="right">
                      <Box component="span" sx={visuallyHidden}>
                        {translate('İşlemler|eylem')}
                      </Box>
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sort.ordered.map((s) => (
                    <TableRow key={s.id} hover {...sort.rowProps(s)} sx={draggingSx}>
                      {canDrag && <TableCell padding="checkbox">{sort.handle(s)}</TableCell>}
                      <TableCell>{nameCell(s)}</TableCell>
                      <TableCell sx={{ minWidth: 200 }}>
                        <Typography variant="body2">{slotComponents(s, menu)}</Typography>
                        {!s.sourceCategoryId && s.items.length > 0 && (
                          <Typography variant="caption" color="text.secondary">
                            {s.items
                              .slice(0, 4)
                              .map((i) => i.name + (i.priceDelta ? ` ${deltaText(i.priceDelta)}` : ''))
                              .join(', ')}
                            {s.items.length > 4 ? '…' : ''}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{slotSelection(s)}</TableCell>
                      <TableCell>{s.allowRepeat ? translate('Evet') : translate('Hayır')}</TableCell>
                      <TableCell>
                        <SlotState s={s} />
                      </TableCell>
                      <TableCell>
                        <UsedBy names={used(s)} empty={translate('Kullanılmıyor')} unit="menu" />
                      </TableCell>
                      <TableCell align="right">{actions(s)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {editing && <SetSlotDialog menu={menu} slot={editing === 'new' ? null : editing} onSaved={() => setNotice(editing === 'new' ? translate('Menü bölümü eklendi.') : translate('Menü bölümü güncellendi.'))} onClose={() => setEditing(null)} />}
      {copying && (
        <CopyNameDialog
          kind="slot"
          source={copying}
          onClose={() => setCopying(null)}
          onCopied={(c) => {
            setCopying(null);
            setNotice(translate('"{kaynak}" kopyalandı: "{kopya}" listenin sonunda.', { kaynak: copying.name, kopya: c.name }));
          }}
        />
      )}
      <ConfirmDialog
        open={!!pausing}
        title={translate('Bölümü geçici kapat')}
        text={pausing ? translate('"{bolum}" arşivlenmeden satıştan çekilir. {etki} İstediğiniz an "Satışa aç" ile geri alırsınız.', { bolum: pausing.name, etki: pauseImpact(pausing) }) : ''}
        confirmLabel={translate('Geçici kapat')}
        busy={pause.isPending}
        error={pause.error}
        onConfirm={() => pausing && doPause(pausing, true)}
        onClose={() => setPausing(null)}
      />
      <ConfirmDialog
        open={!!archiving}
        title={translate('Bölümü arşivle')}
        text={archiving ? translate('"{bolum}" {adet} menüde kullanılıyor ({menuler}). Arşivlenince bu menülerde sorulmaz. Arşivden geri alınabilir.', { bolum: archiving.name, adet: archiving.usedBy.length, menuler: archiving.usedBy.map((u) => u.name).slice(0, 5).join(', ') }) : ''}
        confirmLabel={translate('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archiving && doArchive(archiving, true)}
        onClose={() => setArchiving(null)}
      />
    </SectionCard>
  );
}

// ---- Hazır notlar ----

function NotesTab({ businessId }: { businessId: string }) {
  const q = usePosNotePresets(businessId);
  // u-sadakat-qr 9: kapsam seçimi için katalog (sayfa zaten aynı sorguyu kullanıyor).
  const menu = usePosMenu(businessId);
  const scopeOptions = {
    items: (menu.data?.items ?? []).filter((i) => !i.archived).map((i) => ({ id: i.id, name: i.name })),
    categories: (menu.data?.categories ?? []).filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name })),
  };
  const [scoping, setScoping] = useState<NotePresetAdmin | null>(null);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const add = useAccountMutation(async (api, lines: string[]) => {
    for (let i = 0; i < lines.length; i++) {
      try {
        await api.post<NotePresetAdmin>('/pos/note-presets', { businessId, text: lines[i] });
      } catch (error) {
        setText(lines.slice(i).join('\n'));
        if (i) void q.refetch();
        throw error;
      }
    }
  }, POS_NOTES_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/note-presets/order', { businessId, ids }), POS_NOTES_INVALIDATE);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/note-presets/${v.id}`, { archived: v.archived }), POS_NOTES_INVALIDATE);
  const all = q.data?.notes ?? [];
  const active = all.filter((n) => !n.archived);
  const archived = all.filter((n) => n.archived);
  const [archiveQuery, setArchiveQuery] = useState('');
  const matches = archived.filter((n) => fold(n.text).includes(fold(archiveQuery)));
  const sort = useSortable<NotePresetAdmin>({ items: active, getId: groupId, getLabel: (n: NotePresetAdmin) => n.text, onReorder: (ids) => reorder.mutateAsync(mergeOrder(all.map((n) => n.id), ids)) });
  // d1c: elle sırayı bir kez alfabetik yapar; önceki sıra "Geri al" ile döner.
  const [sorted, setSorted] = useState<{ before: string[] } | null>(null);
  const alpha = alphabeticalOrder(active);
  const sortAlpha = () => {
    if (!alpha) return;
    const before = all.map((n) => n.id);
    reorder.mutate(mergeOrder(before, alpha), { onSuccess: () => setSorted({ before }) });
  };
  const undoSort = () => sorted && reorder.mutate(sorted.before, { onSuccess: () => setSorted(null) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return setProblem(translate('Notu yazın.'));
    setProblem(null);
    const lines = [...new Set(t.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
    if (lines.some(line => line.length > 60)) return setProblem(translate('Her not en çok 60 karakter olabilir.'));
    if (lines.length > 50) return setProblem(translate('Bir seferde en çok 50 not ekleyin.'));
    if (!add.isPending) add.mutate(lines, { onSuccess: () => setText('') });
  };

  return (
    <SectionCard
      title={translate('Hazır notlar')}
      subtitle={translate('Satış ekranında kalem notu yazarken tek dokunuşla eklenir. Son {gun} günde en çok kullanılan {adet} not satış ekranında öne çıkar; gerisi buradaki sırayla gelir. Kapsam verilen not yalnız o ürün ya da kategoride görünür.', { gun: q.data?.usageDays ?? 30, adet: q.data?.top ?? 5 })}
      action={
        <Tooltip title={alpha ? translate('Notları bir kez alfabetik sıraya dizer; sonra sürükleyerek değiştirebilirsiniz.') : translate('Notlar zaten alfabetik sırada.')}>
          <span>
            <Button variant="outlined" size="small" onClick={sortAlpha} disabled={!alpha || reorder.isPending} sx={touchSx}>
              {translate('A→Z sırala')}
            </Button>
          </span>
        </Tooltip>
      }
    >
      {sorted && (
        <Alert
          severity="success"
          role="status"
          sx={{ mb: 2 }}
          onClose={() => setSorted(null)}
          action={
            <Button color="inherit" size="small" onClick={undoSort} disabled={reorder.isPending} sx={touchSx}>
              {translate('Geri al')}
            </Button>
          }
        >
          {translate('Notlar alfabetik sıraya dizildi; satış ekranında da bu sırayla görünür.')}
        </Alert>
      )}
      {q.data?.suggestions && <NoteSuggestions businessId={businessId} />}
      <Box component="form" onSubmit={submit} noValidate aria-label={translate('Not ekle')} sx={{ mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
          <TextField
            size="small"
            label={translate('Yeni not')}
            placeholder={translate('Örn. Az pişmiş, Soğansız, Bol buzlu')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            error={!!problem}
            helperText={problem ?? translate('Her satır bir not · En çok 60 karakter. Shift+Enter ile yeni satır, Enter ile ekle.')}
            multiline minRows={2} maxRows={6} disabled={add.isPending}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }}
            sx={{ flex: 1, maxWidth: 420 }}
          />
          <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={add.isPending} sx={touchSx}>
            {translate('Ekle')}
          </Button>
        </Stack>
        <Box sx={{ mt: add.error ? 1 : 0 }}>
          <ErrorAlert error={add.error} />
        </Box>
      </Box>
      <ErrorAlert error={q.error ?? reorder.error ?? archive.error} onRetry={q.isError ? () => q.refetch() : undefined} />
      {q.isPending ? (
        <Loading rows={3} />
      ) : active.length === 0 && !q.isError ? (
        <EmptyState title={translate('Hazır not yok')} text={translate('Az pişmiş, Soğansız, Acısız, Bol buzlu gibi sık yazılan notları ekleyin; satış ekranında kalem notuna tek dokunuşla eklenir.')} />
      ) : (
        <>
          {sort.live}
          <Stack component="ul" aria-label={translate('Hazır notlar')} spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {sort.ordered.map((n) => (
              <NoteRow key={n.id} note={n} handle={sort.handle(n)} rowProps={sort.rowProps(n)} onArchive={() => archive.mutate({ id: n.id, archived: true })} busy={archive.isPending}
                scope={scopeText(n, { items: new Map(scopeOptions.items.map((o) => [o.id, o.name])), categories: new Map(scopeOptions.categories.map((o) => [o.id, o.name])) })}
                onScope={() => setScoping(n)} />
            ))}
          </Stack>
        </>
      )}
      {archived.length > 0 && (
        <Box sx={{ mt: 2.5 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>{translate('Arşivdeki notlar ({bulunan}/{toplam})', { bulunan: matches.length, toplam: archived.length })}</Typography>
          <TextField label={translate('Arşivde not ara')} type="search" value={archiveQuery} onChange={(e) => setArchiveQuery(e.target.value)} size="small" sx={{ my: 1 }} />
          {!matches.length && <Typography role="status" variant="body2">{translate('Arşivde bu metne uyan not yok.')}</Typography>}
          <Stack component="ul" aria-label={translate('Arşivdeki notlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {matches.map((n) => (
              <Stack key={n.id} component="li" direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2" color="text.secondary">
                  {n.text}
                </Typography>
                <Button size="small" disabled={archive.isPending} onClick={() => archive.mutate({ id: n.id, archived: false })} aria-label={translate('"{metin}" notunu arşivden geri al', { metin: n.text })} sx={touchSx}>
                  {translate('Geri al|arşiv')}
                </Button>
              </Stack>
            ))}
          </Stack>
        </Box>
      )}
      {scoping && <NoteScopeDialog key={scoping.id} note={scoping} items={scopeOptions.items} categories={scopeOptions.categories} onClose={() => setScoping(null)} />}
    </SectionCard>
  );
}

function NoteRow({ note, handle, rowProps, onArchive, busy, scope, onScope }: { note: NotePresetAdmin; handle: ReactNode; rowProps: Record<string, string | undefined>; onArchive(): void; busy: boolean; scope: string; onScope(): void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.text);
  const save = useAccountMutation((api, t: string) => api.patch(`/pos/note-presets/${note.id}`, { text: t }), POS_NOTES_INVALIDATE);
  const cancel = () => {
    setEditing(false);
    setText(note.text);
    save.reset();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (t === note.text) return cancel();
    save.mutate(t, { onSuccess: () => setEditing(false) });
  };
  return (
    <Card component="li" variant="outlined" {...rowProps} sx={{ px: 1, py: 0.5, ...draggingSx }}>
      {editing ? (
        <Box component="form" onSubmit={submit} noValidate aria-label={translate('"{metin}" notunu düzenle', { metin: note.text })} sx={{ py: 0.5 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField
              size="small"
              label={translate('Not')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                }
              }}
              autoFocus
              slotProps={{ htmlInput: { maxLength: 60 } }}
              sx={{ flex: 1 }}
            />
            <Stack direction="row" spacing={0.5}>
              <Button type="submit" size="small" variant="contained" disabled={save.isPending || !text.trim()} sx={touchSx}>
                {translate('Kaydet')}
              </Button>
              <Button size="small" onClick={cancel} sx={touchSx}>
                {translate('Vazgeç')}
              </Button>
            </Stack>
          </Stack>
          <Box sx={{ mt: save.error ? 1 : 0 }}>
            <ErrorAlert error={save.error} />
          </Box>
        </Box>
      ) : (
        <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap={{ xs: 'wrap', sm: 'nowrap' }}>
          {handle}
          <Box sx={{ flex: { xs: '1 1 calc(100% - 56px)', sm: 1 }, minWidth: 0 }}>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {note.text}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {scope} · {note.uses ? translate('son 30 günde {uses} satırda', { uses: note.uses }) : translate('son 30 günde kullanılmadı')}
            </Typography>
          </Box>
          <Button size="small" onClick={onScope} aria-label={translate('"{metin}" notunun kapsamı', { metin: note.text })} sx={touchSx}>
            {translate('Kapsam')}
          </Button>
          <Button size="small" onClick={() => setEditing(true)} aria-label={translate('"{metin}" notunu düzenle', { metin: note.text })} sx={touchSx}>
            {translate('Düzenle')}
          </Button>
          <Button size="small" color="error" disabled={busy} onClick={onArchive} aria-label={translate('"{metin}" notunu arşivle', { metin: note.text })} sx={touchSx}>
            {translate('Arşivle')}
          </Button>
        </Stack>
      )}
    </Card>
  );
}
