/**
 * Satış kataloğu (POS-1): kategoriler, ürünler, şube fiyatları ve kasadan
 * içe alma. Ürün kartında maliyet ve kâr marjı bağlı reçeteden gelir.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import DownloadIcon from '@mui/icons-material/Download';
import {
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
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { type FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { type MenuAdmin, type MenuCategory, type MenuItem as PosMenuItem, marginText, taxLabel } from '../../../lib/pos';
import { marginStatus, netPrice, POS_MENU_INVALIDATE, TAX_CHOICES, taxBpOf, usePosLinkOptions, usePosMenu } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { STOCK2_PATHS } from '../../../lib/stock2';
import { BusinessPicker, ColorDot, ColorField, NoUnits, useNarrow, usePosBusiness } from './common';

const NO_CATEGORY = '__none__';

export function PosCatalogPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const menu = usePosMenu(businessId);
  const data = menu.data;
  const [categoryFilter, setCategoryFilter] = useState('');
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<PosMenuItem | 'new' | null>(null);
  const [prices, setPrices] = useState<PosMenuItem | null>(null);
  const [importing, setImporting] = useState(false);
  const canEdit = !!data?.canEditCatalog;

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const items = (data?.items ?? []).filter((i) => {
    if (i.archived !== showArchived) return false;
    if (categoryFilter === NO_CATEGORY && i.menuCategoryId) return false;
    if (categoryFilter && categoryFilter !== NO_CATEGORY && i.menuCategoryId !== categoryFilter) return false;
    const t = q.trim().toLocaleLowerCase('tr');
    if (t && ![i.name, i.code ?? '', i.barcode ?? ''].some((s) => s.toLocaleLowerCase('tr').includes(t))) return false;
    return true;
  });
  const live = (data?.items ?? []).filter((i) => !i.archived);
  const margins = live.map((i) => i.marginBp).filter((m): m is number => m !== null);
  const avgMargin = margins.length ? Math.round(margins.reduce((a, b) => a + b, 0) / margins.length) : null;
  const noRecipe = live.filter((i) => !i.recipe).length;

  return (
    <>
      <PageHeader
        title="Satış kataloğu"
        subtitle="Satış ekranında görünen kategoriler, ürünler ve fiyatlar. Fiyatlar KDV dahildir; şubeye göre ayrı fiyat verilebilir."
        action={
          canEdit && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button startIcon={<DownloadIcon />} variant="outlined" onClick={() => setImporting(true)}>
                Kasadan gelen ürünleri içe al
              </Button>
              <Button startIcon={<AddIcon />} variant="contained" onClick={() => setEditing('new')}>
                Ürün ekle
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
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
          </Stack>
          <ErrorAlert error={menu.error} />
          {menu.isPending ? (
            <Loading />
          ) : data ? (
            <>
              {!canEdit && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  Kataloğu işletme düzeyinde yetkili kişiler düzenler. Siz yönettiğiniz şubelerin fiyatlarını ve satışa açık olup olmadığını değiştirebilirsiniz.
                </Alert>
              )}
              <Grid container spacing={1.5} sx={{ mb: 2 }}>
                <Grid size={{ xs: 6, md: 4 }}>
                  <StatTile label="Satıştaki ürün" value={live.filter((i) => i.active).length} note={`${data.categories.filter((c) => !c.archived).length} kategoride`} />
                </Grid>
                <Grid size={{ xs: 6, md: 4 }}>
                  <StatTile label="Ortalama kâr marjı" value={marginText(avgMargin)} note={margins.length ? `reçetesi olan ${margins.length} üründe` : 'maliyeti bilinen ürün yok'} />
                </Grid>
                <Grid size={{ xs: 12, md: 4 }}>
                  <StatTile label="Reçetesi olmayan" value={noRecipe} trend={noRecipe ? 'bad' : 'neutral'} note={noRecipe ? 'maliyet ve marj görünmez' : 'her ürünün maliyeti biliniyor'} />
                </Grid>
              </Grid>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 4 }}>
                  <CategoriesCard menu={data} canEdit={canEdit} selected={categoryFilter} onSelect={setCategoryFilter} />
                </Grid>
                <Grid size={{ xs: 12, md: 8 }}>
                  <SectionCard title="Ürünler" subtitle={`${live.length} ürün${data.items.length > live.length ? `, ${data.items.length - live.length} arşivde` : ''}`}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
                      <TextField size="small" label="Ara" placeholder="Ad, kod ya da barkod" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
                      <TextField select size="small" label="Kategori" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} sx={{ minWidth: 180 }}>
                        <MenuItem value="">Bütün kategoriler</MenuItem>
                        <MenuItem value={NO_CATEGORY}>Kategorisiz</MenuItem>
                        {data.categories.map((c) => (
                          <MenuItem key={c.id} value={c.id}>
                            {c.name}
                            {c.archived ? ' (arşivde)' : ''}
                          </MenuItem>
                        ))}
                      </TextField>
                      <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label="Arşivdekileri göster" />
                    </Stack>
                    {data.items.length === 0 ? (
                      <EmptyState
                        title="Katalogda ürün yok"
                        text={canEdit ? 'Ürünleri tek tek ekleyin ya da kasanızdan gelen satışlardaki ürünleri içe alın.' : 'İşletme kataloğu henüz hazırlanmadı.'}
                        action={
                          canEdit && (
                            <Button variant="contained" onClick={() => setImporting(true)}>
                              Kasadan gelen ürünleri içe al
                            </Button>
                          )
                        }
                      />
                    ) : items.length === 0 ? (
                      <Typography color="text.secondary" sx={{ py: 2 }}>
                        {showArchived ? 'Arşivde bu süzgece uyan ürün yok.' : 'Bu süzgece uyan ürün yok.'}
                      </Typography>
                    ) : (
                      <ItemList menu={data} items={items} canEdit={canEdit} onEdit={setEditing} onPrices={setPrices} />
                    )}
                  </SectionCard>
                </Grid>
              </Grid>
            </>
          ) : null}
        </>
      )}
      {editing && data && businessId && <ItemDialog menu={data} businessId={businessId} item={editing === 'new' ? null : editing} defaultCategory={categoryFilter && categoryFilter !== NO_CATEGORY ? categoryFilter : null} onClose={() => setEditing(null)} />}
      {prices && data && <BranchPricesDialog menu={data} item={data.items.find((i) => i.id === prices.id) ?? prices} onClose={() => setPrices(null)} />}
      {importing && data && businessId && <ImportDialog menu={data} businessId={businessId} onClose={() => setImporting(false)} />}
    </>
  );
}

// ---- Kategoriler ----

function CategoriesCard({ menu, canEdit, selected, onSelect }: { menu: MenuAdmin; canEdit: boolean; selected: string; onSelect(id: string): void }) {
  const [editing, setEditing] = useState<MenuCategory | 'new' | null>(null);
  const active = menu.categories.filter((c) => !c.archived);
  const archived = menu.categories.filter((c) => c.archived);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/menu/categories/order', { businessId: menu.business.id, ids }), POS_MENU_INVALIDATE);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/menu/categories/${v.id}`, { archived: v.archived }), POS_MENU_INVALIDATE);
  const move = (index: number, dir: -1 | 1) => {
    const ids = active.map((c) => c.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    reorder.mutate(ids);
  };
  return (
    <SectionCard
      title="Kategoriler"
      subtitle="Satış ekranında soldaki sırayla görünür."
      action={
        canEdit && (
          <Button size="small" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            Kategori ekle
          </Button>
        )
      }
    >
      <ErrorAlert error={reorder.error ?? archive.error} />
      {active.length === 0 ? (
        <Typography color="text.secondary" variant="body2">
          Henüz kategori yok. Kategorisiz ürünler satış ekranında "Diğer" altında görünür.
        </Typography>
      ) : (
        <List dense disablePadding aria-label="Kategoriler">
          {active.map((c, i) => (
            <ListItem
              key={c.id}
              disablePadding
              secondaryAction={
                canEdit && (
                  <Stack direction="row" spacing={0}>
                    <IconButton size="small" aria-label={`${c.name} yukarı taşı`} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" aria-label={`${c.name} aşağı taşı`} disabled={i === active.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                )
              }
              sx={{ pr: canEdit ? 10 : 0 }}
            >
              <ListItemButton selected={selected === c.id} onClick={() => onSelect(selected === c.id ? '' : c.id)} sx={{ borderRadius: 1.5, gap: 1 }}>
                <ColorDot color={c.color} />
                <ListItemText primary={c.name} secondary={`${c.itemCount} ürün`} />
              </ListItemButton>
              {canEdit && (
                <Button size="small" onClick={() => setEditing(c)} aria-label={`${c.name} kategorisini düzenle`} sx={{ minWidth: 0, ml: 0.5 }}>
                  Düzenle
                </Button>
              )}
            </ListItem>
          ))}
        </List>
      )}
      {archived.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>Arşivdeki kategoriler</Typography>
          {archived.map((c) => (
            <Stack key={c.id} direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <ColorDot color={c.color} />
                <Typography variant="body2">{c.name}</Typography>
              </Stack>
              {canEdit && (
                <Button size="small" disabled={archive.isPending} onClick={() => archive.mutate({ id: c.id, archived: false })} aria-label={`${c.name} kategorisini arşivden geri al`}>
                  Geri al
                </Button>
              )}
            </Stack>
          ))}
        </Box>
      )}
      {editing && <CategoryDialog menu={menu} category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onArchive={(id) => archive.mutate({ id, archived: true }, { onSuccess: () => setEditing(null) })} />}
    </SectionCard>
  );
}

function CategoryDialog({ menu, category, onClose, onArchive }: { menu: MenuAdmin; category: MenuCategory | null; onClose(): void; onArchive(id: string): void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [color, setColor] = useState<string | null>(category?.color ?? null);
  const [productCategoryId, setProductCategoryId] = useState(category?.productCategoryId ?? '');
  const save = useAccountMutation(
    (api, body: object) => (category ? api.patch(`/pos/menu/categories/${category.id}`, body) : api.post('/pos/menu/categories', { businessId: menu.business.id, ...body })),
    POS_MENU_INVALIDATE,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name: name.trim(), color, productCategoryId: productCategoryId || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-cat-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-cat-title">{category ? 'Kategoriyi düzenle' : 'Kategori ekle'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Kategori adı" value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
            <ColorField value={color} onChange={setColor} />
            <TextField
              select
              label="Rapor kategorisi"
              value={productCategoryId}
              onChange={(e) => setProductCategoryId(e.target.value)}
              helperText="Satış raporlarında bu kategorinin ürünleri hangi ürün kategorisinde toplansın."
            >
              <MenuItem value="">Seçilmedi</MenuItem>
              {menu.productCategories.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          {category && (
            <Button color="error" onClick={() => onArchive(category.id)} sx={{ mr: 'auto' }}>
              Arşivle
            </Button>
          )}
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {category ? 'Kaydet' : 'Kategoriyi ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- Ürün listesi ----

function MarginBadge({ item }: { item: Pick<PosMenuItem, 'recipe' | 'marginBp'> }) {
  if (!item.recipe) return <StatusBadge status="locked" label="Reçete yok" />;
  if (item.recipe.cost === null) return <StatusBadge status="info" label="Maliyet yok" />;
  return <StatusBadge status={marginStatus(item.marginBp)} label={`Marj ${marginText(item.marginBp)}`} />;
}

function stateLabel(i: PosMenuItem) {
  if (i.archived) return <StatusBadge status="locked" label="Arşivde" />;
  return i.active ? <StatusBadge status="ontrack" label="Satışta" /> : <StatusBadge status="behind" label="Satışa kapalı" />;
}

function ItemList({ menu, items, canEdit, onEdit, onPrices }: { menu: MenuAdmin; items: PosMenuItem[]; canEdit: boolean; onEdit(i: PosMenuItem): void; onPrices(i: PosMenuItem): void }) {
  const narrow = useNarrow();
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: false }), POS_MENU_INVALIDATE);
  const archive = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: true }), POS_MENU_INVALIDATE);
  const catName = (id: string | null) => menu.categories.find((c) => c.id === id)?.name ?? 'Kategorisiz';
  const own = (i: PosMenuItem) => i.branchPrices.filter((p) => p.price !== null || !p.available).length;
  const actions = (i: PosMenuItem) => (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'}>
      {canEdit && !i.archived && (
        <Button size="small" onClick={() => onEdit(i)} aria-label={`${i.name} ürününü düzenle`}>
          Düzenle
        </Button>
      )}
      {!i.archived && menu.branches.length > 0 && (
        <Button size="small" onClick={() => onPrices(i)} aria-label={`${i.name} şube fiyatları`}>
          Şube fiyatları{own(i) ? ` (${own(i)})` : ''}
        </Button>
      )}
      {canEdit &&
        (i.archived ? (
          <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(i.id)} aria-label={`${i.name} ürününü arşivden geri al`}>
            Geri al
          </Button>
        ) : (
          <Button size="small" color="error" disabled={archive.isPending} onClick={() => archive.mutate(i.id)} aria-label={`${i.name} ürününü arşivle`}>
            Arşivle
          </Button>
        ))}
    </Stack>
  );
  const recipeHint = (i: PosMenuItem) =>
    !i.recipe && canEdit && !i.archived ? (
      <Button size="small" onClick={() => onEdit(i)} sx={{ p: 0, minWidth: 0 }}>
        Reçete bağla
      </Button>
    ) : null;

  return (
    <>
      <ErrorAlert error={restore.error ?? archive.error} />
      {narrow ? (
        <Stack spacing={1} component="ul" aria-label="Ürünler" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {items.map((i) => (
            <Card key={i.id} component="li" variant="outlined" sx={{ p: 1.5 }} aria-label={i.name}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                  <ColorDot color={i.color} />
                  <Typography fontWeight={600} noWrap>
                    {i.name}
                  </Typography>
                </Stack>
                <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtMoney(i.price)}
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {catName(i.menuCategoryId)} · KDV {taxLabel(i.taxRateBp)}
                {i.code ? ` · Kod ${i.code}` : ''}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap alignItems="center">
                {stateLabel(i)}
                <MarginBadge item={i} />
                {recipeHint(i)}
              </Stack>
              <Box sx={{ mt: 1 }}>{actions(i)}</Box>
            </Card>
          ))}
        </Stack>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Ürünler">
            <TableHead>
              <TableRow>
                <TableCell>Ürün</TableCell>
                <TableCell>Kategori</TableCell>
                <TableCell align="right">Fiyat</TableCell>
                <TableCell align="right">KDV</TableCell>
                <TableCell align="right">Maliyet</TableCell>
                <TableCell>Marj</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell align="right">
                  <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                    İşlemler
                  </Box>
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <ColorDot color={i.color} />
                      <Box>
                        <Typography variant="body2" fontWeight={600}>
                          {i.name}
                        </Typography>
                        {(i.code || i.barcode) && (
                          <Typography variant="caption" color="text.secondary">
                            {[i.code && `Kod ${i.code}`, i.barcode && `Barkod ${i.barcode}`].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>{catName(i.menuCategoryId)}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(i.price)}
                  </TableCell>
                  <TableCell align="right">{taxLabel(i.taxRateBp)}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {i.recipe?.cost != null ? fmtMoney(i.recipe.cost) : '—'}
                  </TableCell>
                  <TableCell>
                    <Stack spacing={0.5} alignItems="flex-start">
                      <MarginBadge item={i} />
                      {recipeHint(i)}
                    </Stack>
                  </TableCell>
                  <TableCell>{stateLabel(i)}</TableCell>
                  <TableCell align="right">{actions(i)}</TableCell>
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

function ItemDialog({ menu, businessId, item, defaultCategory, onClose }: { menu: MenuAdmin; businessId: string; item: PosMenuItem | null; defaultCategory: string | null; onClose(): void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [categoryId, setCategoryId] = useState(item ? (item.menuCategoryId ?? '') : (defaultCategory ?? ''));
  const [code, setCode] = useState(item?.code ?? '');
  const [barcode, setBarcode] = useState(item?.barcode ?? '');
  const [price, setPrice] = useState(item ? tlInput(item.price) : '');
  const initialTax = item?.taxRateBp ?? 1000;
  const [taxMode, setTaxMode] = useState<string>((TAX_CHOICES as readonly number[]).includes(initialTax) ? String(initialTax) : 'custom');
  const [customTax, setCustomTax] = useState((TAX_CHOICES as readonly number[]).includes(initialTax) ? '' : String(initialTax / 100).replace('.', ','));
  const [color, setColor] = useState<string | null>(item?.color ?? null);
  const [active, setActive] = useState(item?.active ?? true);
  const [productCategoryId, setProductCategoryId] = useState(item?.productCategoryId ?? '');
  const [productKey, setProductKey] = useState('');
  const [priceReason, setPriceReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const links = usePosLinkOptions(businessId);
  const save = useAccountMutation((api, body: object) => (item ? api.patch<PosMenuItem>(`/pos/menu/items/${item.id}`, body) : api.post<PosMenuItem>('/pos/menu/items', body)), POS_MENU_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/menu/items/${id}`, { archived: false }), POS_MENU_INVALIDATE);

  const choices: LinkChoice[] = useMemo(
    () => [
      ...(links.data?.recipes ?? []).map((r) => ({ key: r.productKey, label: r.name + (r.category ? ` (${r.category})` : ''), group: 'Reçeteler' as const, price: r.salePrice })),
      ...(links.data?.soldProducts ?? []).map((s) => ({ key: s.productKey, label: `${s.name} · son fiyat ${fmtMoney(s.lastPrice)}`, group: 'Kasadan gelen ürünler' as const, price: s.lastPrice })),
    ],
    [links.data],
  );
  const priceK = kurusOf(price);
  const taxBp = taxMode === 'custom' ? taxBpOf(customTax) : Number(taxMode);
  const priceChanged = !!item && priceK !== null && priceK !== item.price;
  const cost = item?.recipe?.cost ?? null;
  const net = priceK !== null && taxBp !== null ? netPrice(priceK, taxBp) : null;
  const liveMargin = cost !== null && net ? Math.round(((net - cost) / net) * 10_000) : null;
  const archivedId = save.error instanceof ApiError && save.error.code === 'POS_ITEM_ARCHIVED_EXISTS' ? ((save.error.details as { itemId?: string } | undefined)?.itemId ?? null) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setProblem('Ürünün adını yazın.');
    if (priceK === null) return setProblem('Fiyatı TL olarak yazın (ör. 85 ya da 85,50).');
    if (taxBp === null) return setProblem('KDV oranını yüzde olarak yazın (ör. 8).');
    setProblem(null);
    const body: Record<string, unknown> = {
      name: name.trim(),
      menuCategoryId: categoryId || null,
      code: code.trim() || null,
      barcode: barcode.trim() || null,
      price: priceK,
      taxRateBp: taxBp,
      color,
      active,
    };
    if (productKey) body.productKey = productKey;
    if (item) {
      body.productCategoryId = productCategoryId || null;
      if (priceChanged) body.priceReason = priceReason.trim() || null;
    } else {
      body.businessId = businessId;
      if (productCategoryId) body.productCategoryId = productCategoryId;
    }
    save.mutate(body, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-item-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-item-title">{item ? 'Ürünü düzenle' : 'Ürün ekle'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Ürün adı" value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
            <TextField select label="Kategori" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <MenuItem value="">Kategorisiz</MenuItem>
              {menu.categories
                .filter((c) => !c.archived || c.id === categoryId)
                .map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.name}
                  </MenuItem>
                ))}
            </TextField>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Kısa kod" value={code} onChange={(e) => setCode(e.target.value)} helperText="Satış ekranında kodla hızlı bulmak için." slotProps={{ htmlInput: { maxLength: 30 } }} fullWidth />
              <TextField label="Barkod" value={barcode} onChange={(e) => setBarcode(e.target.value)} helperText="Okutunca adisyona eklenir." slotProps={{ htmlInput: { maxLength: 40 } }} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                label="Fiyat (KDV dahil)"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">TL</InputAdornment> } }}
                sx={{ maxWidth: { sm: 200 } }}
                fullWidth
              />
              <Box>
                <Typography id="pos-tax-label" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
                  KDV
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={taxMode} onChange={(_, v: string | null) => v && setTaxMode(v)} aria-labelledby="pos-tax-label">
                  {TAX_CHOICES.map((t) => (
                    <ToggleButton key={t} value={String(t)}>
                      {taxLabel(t)}
                    </ToggleButton>
                  ))}
                  <ToggleButton value="custom">Özel</ToggleButton>
                </ToggleButtonGroup>
                {taxMode === 'custom' && (
                  <TextField size="small" label="KDV oranı (%)" value={customTax} onChange={(e) => setCustomTax(e.target.value)} sx={{ mt: 1, display: 'block' }} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
                )}
              </Box>
            </Stack>
            {priceChanged && (
              <TextField
                label="Fiyat değişikliğinin nedeni"
                value={priceReason}
                onChange={(e) => setPriceReason(e.target.value)}
                helperText={`${fmtMoney(item!.price)} → ${fmtMoney(priceK!)}. Fiyat değişikliği raporunda görünür.`}
                slotProps={{ htmlInput: { maxLength: 200 } }}
              />
            )}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label="Maliyet ve marj">
              <StatusBadge status="ontrack" label={`Net fiyat ${net !== null ? fmtMoney(net) : '—'}`} />
              {cost !== null ? (
                <>
                  <StatusBadge status="ontrack" label={`Maliyet ${fmtMoney(cost)}`} />
                  <StatusBadge status={marginStatus(liveMargin)} label={`Kâr marjı ${marginText(liveMargin)}`} />
                </>
              ) : (
                <StatusBadge status="locked" label={item?.recipe ? 'Reçetenin maliyeti henüz hesaplanmadı' : 'Maliyet bilinmiyor'} />
              )}
            </Stack>
            <TextField
              select
              label={item?.recipe ? `Bağlı reçete: ${item.recipe.name}` : 'Reçeteye ya da satılan ürüne bağla'}
              value={productKey}
              onChange={(e) => {
                setProductKey(e.target.value);
                const c = choices.find((x) => x.key === e.target.value);
                if (c && !item && !price && c.price) setPrice(tlInput(c.price));
              }}
              helperText={
                item?.recipe
                  ? 'Başka bir reçeteye geçmek için seçin.'
                  : 'Reçete bağlanınca maliyet ve kâr marjı görünür, satışta stok düşülür. Kasadan gelen ürüne bağlamak raporlarda geçmiş satışlarla birleştirir.'
              }
              disabled={links.isPending && !links.isError}
            >
              <MenuItem value="">{item ? 'Değiştirme' : 'Bağlama'}</MenuItem>
              {choices.length === 0 && (
                <MenuItem value="__empty__" disabled>
                  Bağlanabilecek reçete ya da ürün yok
                </MenuItem>
              )}
              {choices.map((c) => (
                <MenuItem key={`${c.group}-${c.key}`} value={c.key}>
                  {c.group === 'Reçeteler' ? 'Reçete: ' : 'Kasadan: '}
                  {c.label}
                </MenuItem>
              ))}
            </TextField>
            {!item?.recipe && (
              <Typography variant="body2" color="text.secondary">
                Reçete yoksa <RouterLink to={STOCK2_PATHS.recipes}>Reçeteler</RouterLink> sayfasından ekleyip burada bağlayabilirsiniz.
              </Typography>
            )}
            <TextField select label="Rapor kategorisi" value={productCategoryId} onChange={(e) => setProductCategoryId(e.target.value)} helperText="Boş bırakılırsa satış kategorisinin rapor kategorisi kullanılır.">
              <MenuItem value="">Seçilmedi</MenuItem>
              {menu.productCategories.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <ColorField value={color} onChange={setColor} label="Düğme rengi" />
            <FormControlLabel control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />} label="Satışta" />
            {item && (
              <Typography variant="caption" color="text.secondary">
                Son değişiklik: {fmtDateTime(item.updatedAt)}
                {item.updatedByName ? `, ${item.updatedByName}` : ''}
              </Typography>
            )}
            {problem && <Alert severity="error">{problem}</Alert>}
            {archivedId ? (
              <Alert
                severity="warning"
                action={
                  <Button color="inherit" size="small" disabled={restore.isPending} onClick={() => restore.mutate(archivedId, { onSuccess: onClose })}>
                    Arşivden geri al
                  </Button>
                }
              >
                {(save.error as ApiError).message}
              </Alert>
            ) : (
              <ErrorAlert error={save.error} />
            )}
            <ErrorAlert error={restore.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {item ? 'Kaydet' : 'Ürünü ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- Şube fiyatları ----

function BranchPricesDialog({ menu, item, onClose }: { menu: MenuAdmin; item: PosMenuItem; onClose(): void }) {
  const narrow = useNarrow();
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-branch-title">
      <DialogTitle id="pos-branch-title">{item.name}: şube fiyatları</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Varsayılan fiyat {fmtMoney(item.price)}. Kendi fiyatı boş bırakılan şubede varsayılan fiyat geçer. Satışa kapalı şubenin satış ekranında ürün görünmez.
        </DialogContentText>
        <Stack spacing={1.5}>
          {menu.branches.map((b) => (
            <BranchPriceRow key={b.id} item={item} branch={b} />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>
          Kapat
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function BranchPriceRow({ item, branch }: { item: PosMenuItem; branch: MenuAdmin['branches'][number] }) {
  const current = item.branchPrices.find((p) => p.branchId === branch.id);
  const [price, setPrice] = useState(current?.price != null ? tlInput(current.price) : '');
  const [available, setAvailable] = useState(current?.available ?? true);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put(`/pos/menu/items/${item.id}/branches/${branch.id}`, body), POS_MENU_INVALIDATE);
  const effective = current?.price ?? item.price;
  const priceK = price.trim() ? kurusOf(price) : null;
  const dirty = (price.trim() ? priceK : null) !== (current?.price ?? null) || available !== (current?.available ?? true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (price.trim() && priceK === null) return setProblem('Fiyatı TL olarak yazın ya da boş bırakın.');
    setProblem(null);
    setSaved(false);
    save.mutate({ price: priceK, available, priceReason: reason.trim() || null }, { onSuccess: () => setSaved(true) });
  };
  return (
    <Card variant="outlined" component="form" onSubmit={submit} noValidate aria-label={`${branch.name} şubesi`} sx={{ p: 1.5 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <Box sx={{ minWidth: 160 }}>
          <Typography fontWeight={600}>{branch.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            Geçerli fiyat {fmtMoney(effective)}
            {current?.price == null ? ' (varsayılan)' : ''}
          </Typography>
        </Box>
        {branch.editable ? (
          <>
            <TextField
              size="small"
              label="Kendi fiyatı"
              placeholder={tlInput(item.price)}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              helperText="Boş: varsayılan fiyat"
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">TL</InputAdornment> } }}
              sx={{ maxWidth: { md: 150 } }}
            />
            <FormControlLabel control={<Switch checked={available} onChange={(e) => setAvailable(e.target.checked)} />} label="Satışta" />
            <TextField size="small" label="Neden" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Örn. AVM kirası" slotProps={{ htmlInput: { maxLength: 200 } }} sx={{ flex: 1 }} />
            <Button type="submit" variant="outlined" disabled={save.isPending || !dirty}>
              Kaydet
            </Button>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {current && !current.available ? 'Satışa kapalı. ' : ''}Bu şubenin fiyatını değiştirme yetkiniz yok.
          </Typography>
        )}
      </Stack>
      {problem && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {problem}
        </Alert>
      )}
      {saved && !dirty && (
        <Typography variant="body2" role="status" sx={{ mt: 1, color: 'success.main' }}>
          Kaydedildi.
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-import-title">
      <DialogTitle id="pos-import-title">Kasadan gelen ürünleri içe al</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Son 180 günde kasanızdan gelen satışlardaki, katalogda olmayan ürünler. Seçtikleriniz son satış fiyatıyla eklenir; raporlar geçmiş satışlarla birleşik görünür.
        </DialogContentText>
        {result && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {result.created} ürün kataloğa eklendi{result.skipped ? `, ${result.skipped} ürün zaten katalogda olduğu için atlandı` : ''}.
          </Alert>
        )}
        <ErrorAlert error={links.error ?? run.error} />
        {links.isPending ? (
          <Loading rows={2} />
        ) : sold.length === 0 ? (
          <EmptyState title="İçe alınacak ürün yok" text="Kasadan gelen bütün ürünler katalogda ya da henüz kasa bağlantısından satış gelmedi." />
        ) : (
          <>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1 }}>
              <TextField size="small" label="Ara" value={q} onChange={(e) => setQ(e.target.value)} fullWidth />
              <TextField select size="small" label="Eklenecek kategori" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 200 }}>
                <MenuItem value="">Kategorisiz</MenuItem>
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
              label="Görünenlerin hepsini seç"
            />
            <List dense aria-label="Kasadan gelen ürünler" sx={{ maxHeight: 360, overflowY: 'auto' }}>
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
                          Son fiyat {fmtMoney(s.lastPrice)} · {s.quantity.toLocaleString('tr-TR')} adet satıldı{s.category ? ` · ${s.category}` : ''}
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
        <Button onClick={onClose}>Kapat</Button>
        <Button variant="contained" onClick={submit} disabled={run.isPending || picked.size === 0}>
          {picked.size ? `${picked.size} ürünü içe al` : 'İçe al'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

