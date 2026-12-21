/**
 * D1-6: ürün detay sayfası `/panel/satis-ekrani/katalog/urun/:id`.
 *
 * Pencerenin içeriği kartlara bölünür: satış bilgileri, son 30 gün satış,
 * fiyat geçmişi ve ileri tarihli fiyatlar, seçenekler (seçim grupları ya da
 * menü bölümleri), reçete (satırlar buradan düzenlenir), barkodlar,
 * görsel ve şube fiyatları. Sayfa doğrudan adresle açılır ve yenilemede
 * korunur; birden çok işletmede `?isletme=` ile, yoksa yönetilen
 * işletmelerin kataloglarında aranır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
  List,
  ListItem,
  ListItemText,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { ItemBranchSummary } from './BranchMatrix';
import { useDs } from '../../../design/ds';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { conditionList, marginStatus, netPrice, POS_LINKS_INVALIDATE, POS_MENU_INVALIDATE, POS_PATHS, sameConditions, usePosUnits } from '../../../lib/posPanel';
import { type MenuAdmin, type MenuItem as PosMenuItem, marginText, type PriceChange, taxLabel } from '../../../lib/pos';
import { SALE_UNIT_LABEL } from '../../../lib/posCatalog';
import { CATEGORY_KIND_LABEL, categoryPath, fillDays, itemPath, kindOf, useItemSales } from '../../../lib/posD1b';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { StockLinkDialog } from './StockLinkDialog';
import { useArchiveConfirm } from './CatalogSettings';
import { STOCK2_INVALIDATE, STOCK2_PATHS, useRecipe } from '../../../lib/stock2';
import { RecipeDialog, type RecipeTarget } from '../stock/RecipesPage';
import { allergenText, BarcodesField, barcodeTaken, courseInheritance, ItemImageField, ScheduledPrices } from './CatalogExtras';
import { useArchiveUndo } from './CatalogD1b';
import { ColorDot } from './common';
import { imageSrc } from '../../pos/CatalogPane';
import { type BranchDailyLimit, groupBody, inGroup, limitSummary, parseLimit, useItemDailyLimits, useSaveDailyLimit, useSaveReportGroup, WEEK_DAYS } from '../../../lib/posCatalogBulk';
import { REPORTS_PATH, useReportGroups } from '../../../lib/salesReports';
import { OptionGroupLinks, SetSlotLinks, type SlotLink } from './ItemLinks';
import { BranchPricesDialog, ItemDialog } from './PosCatalogPage';
import { ancestors } from '../../../lib/menuTree';

export function PosItemDetailPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const { api, accountId } = useSession();
  const units = usePosUnits();
  const wanted = params.get('isletme');
  const candidates = units.businesses.filter((b) => !wanted || b.id === wanted).map((b) => b.id);
  const menus = useQueries({
    queries: candidates.map((businessId) => ({
      queryKey: ['pos-menu', accountId, `/pos/menu?businessId=${businessId}`],
      queryFn: () => api.get<MenuAdmin>(`/pos/menu?businessId=${businessId}`),
      enabled: !!accountId,
    })),
  });
  const found = menus.map((m) => m.data).find((m) => m?.items.some((i) => i.id === id));
  const pending = units.query.isPending || menus.some((m) => m.isPending);
  const error = units.query.error ?? menus.find((m) => m.error)?.error;

  if (pending && !found) return <Loading />;
  if (!found) {
    return (
      <>
        <BackLink to={POS_PATHS.catalog} label="Satış kataloğu" />
        <ErrorAlert error={error} />
        <EmptyState title="Ürün bulunamadı" text="Ürün silinmiş, başka bir hesaba ait ya da bu işletmenin kataloğunu görme yetkiniz yok." />
      </>
    );
  }
  const item = found.items.find((i) => i.id === id)!;
  return <ItemDetail key={item.id} menu={found} item={item} />;
}

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Button component={RouterLink} to={to} startIcon={<ArrowBackIcon />} sx={{ mb: 1, minHeight: 44 }}>
      {label}
    </Button>
  );
}

function ItemDetail({ menu, item }: { menu: MenuAdmin; item: PosMenuItem }) {
  const navigate = useNavigate();
  const canEdit = menu.canEditCatalog;
  const businessId = menu.business.id;
  const [editing, setEditing] = useState(false);
  const [prices, setPrices] = useState(false);
  const category = menu.categories.find((c) => c.id === item.menuCategoryId);
  const parents = category ? ancestors(menu.categories, category.id) : [];
  const copy = useAccountMutation((api) => api.post<PosMenuItem>(`/pos/menu/items/${item.id}/copy`, {}), POS_MENU_INVALIDATE);
  const confirm = useArchiveConfirm();
  const archive = useAccountMutation((api, archived: boolean) => api.patch(`/pos/menu/items/${item.id}`, { archived }), POS_MENU_INVALIDATE);
  const undo = useArchiveUndo('item');
  const sales = useItemSales(item.id);
  const isSet = item.kind === 'SET';
  const net = netPrice(item.price, item.taxRateBp);
  const cost = isSet ? null : (item.recipe?.cost ?? null);

  return (
    <>
      <BackLink to={category ? categoryPath(category.id, businessId) : `${POS_PATHS.catalog}?isletme=${businessId}&gorunum=urunler`} label={category ? `${category.name} kategorisi` : 'Satış kataloğu'} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 3 }} justifyContent="space-between" alignItems={{ md: 'flex-start' }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <ColorDot color={item.color} />
            <Typography variant="h5" component="h1" sx={{ overflowWrap: 'anywhere' }}>
              {item.name}
            </Typography>
          </Stack>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {[...parents.map((c) => c.name), category?.name ?? 'Kategorisiz'].join(' › ')}
            {item.code ? ` · Kod ${item.code}` : ''}
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            {item.archived ? <StatusBadge status="locked" label="Arşivde" /> : item.active ? <StatusBadge status="ontrack" label="Satışta" /> : <StatusBadge status="behind" label="Satışa kapalı" />}
            {isSet && <StatusBadge status="info" label="Menü ürünü" />}
            {item.saleUnit === 'KG' && <StatusBadge status="info" label="Kilogramla satılır" />}
            {kindOf(category) !== 'MAIN' && <StatusBadge status={kindOf(category) === 'EXCLUDED' ? 'behind' : 'info'} label={CATEGORY_KIND_LABEL[kindOf(category)]} />}
          </Stack>
        </Box>
        {canEdit && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!item.archived && (
              <Button variant="contained" startIcon={<EditOutlinedIcon />} onClick={() => setEditing(true)} sx={{ minHeight: 44 }}>
                Düzenle
              </Button>
            )}
            {!item.archived && (
              <Button variant="outlined" startIcon={<ContentCopyIcon />} disabled={copy.isPending} onClick={() => copy.mutate(undefined, { onSuccess: (c) => navigate(itemPath(c.id, businessId)) })} sx={{ minHeight: 44 }}>
                Kopyala
              </Button>
            )}
            {item.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => archive.mutate(false)} sx={{ minHeight: 44 }}>
                Arşivden geri al
              </Button>
            ) : (
              <Button color="error" disabled={archive.isPending} onClick={() => confirm.ask(item.name, () => archive.mutate(true, { onSuccess: () => undo.notify(item.id, item.name) }))} sx={{ minHeight: 44 }}>
                Arşivle
              </Button>
            )}
          </Stack>
        )}
      </Stack>
      {confirm.dialog}
      <ErrorAlert error={copy.error ?? archive.error} />

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={item.saleUnit === 'KG' ? 'Fiyat (1 kg)' : item.saleUnit === 'LODGING' ? 'Gecelik fiyat' : 'Fiyat'} value={fmtMoney(item.price)} note={`KDV ${taxLabel(item.taxRateBp)} · net ${fmtMoney(net)}`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Maliyet" value={isSet ? (item.setCost ? fmtMoney(item.setCost.min) : '—') : cost !== null ? fmtMoney(cost) : '—'} note={isSet ? 'en ucuz bileşenlerle' : item.recipe ? item.recipe.name : 'reçete bağlı değil'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Kâr marjı" value={marginText(item.marginBp)} trend={item.marginBp === null ? 'neutral' : marginStatus(item.marginBp) === 'critical' ? 'bad' : 'neutral'} note={item.grossProfit != null ? 'Brüt kâr ' + fmtMoney(item.grossProfit) : 'net fiyata göre'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={`Son ${sales.data?.days ?? 30} gün`}
            value={sales.data ? `${sales.data.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 3 })} ${item.saleUnit === 'KG' ? 'kg' : item.saleUnit === 'LODGING' ? 'gece' : 'adet'}` : '—'}
            note={sales.data ? `${fmtMoney(sales.data.revenue)} · ${sales.data.receipts} fiş` : sales.isError ? 'yüklenemedi' : 'yükleniyor'}
          />
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Stack spacing={2}>
            <SalesCard itemId={item.id} unit={item.saleUnit === 'KG' ? 'kg' : item.saleUnit === 'LODGING' ? 'gece' : 'adet'} />
            <PriceCard menu={menu} item={item} canEdit={canEdit} />
            {menu.branches.length > 1 && <ItemBranchSummary businessId={businessId} itemId={item.id} />}
            <InfoCard menu={menu} item={item} onPrices={() => setPrices(true)} />
            {!item.archived && <DailyLimitCard item={item} />}
            <ReportGroupsCard item={item} />
          </Stack>
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Stack spacing={2}>
            <OptionsCard businessId={businessId} item={item} canEdit={canEdit && !item.archived} />
            <RecipeCard businessId={businessId} item={item} canEdit={canEdit} />
            <BarcodesCard businessId={businessId} item={item} canEdit={canEdit && !item.archived} />
            <SectionCard title="Görsel" subtitle="Satış ekranındaki kutucukta görünür.">
              {canEdit && !item.archived ? <ItemImageField itemId={item.id} imageUrl={item.imageUrl} /> : item.imageUrl ? <ItemImageField itemId={item.id} imageUrl={item.imageUrl} /> : <Typography color="text.secondary">Görsel yok.</Typography>}
            </SectionCard>
            <MenuInfoCard menu={menu} item={item} canEdit={canEdit && !item.archived} onEdit={() => setEditing(true)} />
            <SectionCard title="Kiosk görseli" subtitle="Kioskta ürün görseli yerine gösterilir (ör. dikey, daha büyük fotoğraf). Boşsa ürün görseli kullanılır.">
              {canEdit && !item.archived ? (
                <ItemImageField itemId={item.id} imageUrl={item.kioskImageUrl ?? null} endpoint={`/pos/menu/items/${item.id}/kiosk-image`} resultKey="kioskImageUrl" label="Kiosk görseli" noun="Kiosk" />
              ) : item.kioskImageUrl ? (
                <Box component="img" src={imageSrc(item.kioskImageUrl)} alt={`${item.name} kiosk görseli`} sx={{ width: 120, borderRadius: 2 }} />
              ) : (
                <Typography color="text.secondary">Kiosk görseli yok; ürün görseli kullanılır.</Typography>
              )}
            </SectionCard>
          </Stack>
        </Grid>
      </Grid>
      {undo.element}
      {editing && <ItemDialog menu={menu} businessId={businessId} item={item} defaultCategory={null} onClose={() => setEditing(false)} detailLink={false} />}
      {prices && <BranchPricesDialog menu={menu} item={item} onClose={() => setPrices(false)} />}
    </>
  );
}

// ---- menu2: menü bilgileri (favori, servis sırası, açıklama, alerjen, kalori) ----

export function MenuInfoCard({ menu, item, canEdit, onEdit }: { menu: MenuAdmin; item: PosMenuItem; canEdit: boolean; onEdit(): void }) {
  const fav = useAccountMutation((api, favorite: boolean) => api.patch(`/pos/menu/items/${item.id}`, { favorite }), POS_MENU_INVALIDATE);
  const inherited = courseInheritance(menu.categories, item.menuCategoryId);
  const course = item.courseNo != null ? `${item.courseNo}. servis` : inherited.value != null ? `${inherited.value}. servis (kategoriden: ${inherited.from})` : 'Yok';
  const line = (label: string, value: string) => (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={600} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>
        {value}
      </Typography>
    </Stack>
  );
  return (
    <SectionCard
      title="Menü bilgileri"
      subtitle="QR menüde, kioskta ve satış ekranında kullanılır."
      action={
        canEdit ? (
          <Button size="small" onClick={onEdit} aria-label="Menü bilgilerini düzenle" sx={{ minHeight: 40 }}>
            Düzenle
          </Button>
        ) : undefined
      }
    >
      <FormControlLabel
        control={<Switch checked={!!item.favorite} disabled={!canEdit || fav.isPending} onChange={(e) => fav.mutate(e.target.checked)} />}
        label="Favori (satış ekranında Favoriler sekmesinde)"
      />
      <ErrorAlert error={fav.error} />
      {line('Varsayılan servis sırası', course)}
      {line('Açıklama', item.description || 'Yok')}
      {line('Açıklama (diğer diller)', Object.entries(item.descriptionI18n ?? {}).map(([l, n]) => `${l}: ${n}`).join(', ') || 'Yok')}
      {line('Alerjenler', allergenText(item.allergens) || 'Belirtilmedi')}
      {line('Kalori', item.calories != null ? `${item.calories.toLocaleString('tr-TR')} kcal` : 'Belirtilmedi')}
    </SectionCard>
  );
}

// ---- Son 30 gün satış ----

export function SalesCard({ itemId, unit }: { itemId: string; unit: string }) {
  const ds = useDs();
  const q = useItemSales(itemId);
  const days = useMemo(() => (q.data ? fillDays(q.data.daily, q.data.days, q.data.today ? new Date(`${q.data.today}T00:00:00Z`) : undefined) : []), [q.data]);
  const max = Math.max(1, ...days.map((d) => d.quantity));
  return (
    <SectionCard title="Son 30 gün satış" subtitle="Tamamlanan fişlerden, iadeler düşülmüş; gün gün adet.">
      {q.isPending ? (
        <Loading rows={2} label="Satışlar yükleniyor" />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data || q.data.quantity === 0 ? (
        <Typography color="text.secondary">Son 30 günde bu ürün satılmadı.</Typography>
      ) : (
        <>
          <Box role="img" aria-label={`Son ${q.data.days} günde ${q.data.quantity.toLocaleString('tr-TR')} ${unit}, ${fmtMoney(q.data.revenue)}`} sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 80, mb: 1 }}>
            {days.map((d) => (
              <Tooltip key={d.day} title={`${d.day.split('-').reverse().join('.')}: ${d.quantity.toLocaleString('tr-TR')} ${unit}, ${fmtMoney(d.revenue)}`}>
                <Box sx={{ flex: 1, minWidth: 2, height: `${Math.max(d.quantity ? 6 : 2, (d.quantity / max) * 100)}%`, bgcolor: d.quantity ? ds.accent : ds.line, borderRadius: '2px 2px 0 0' }} />
              </Tooltip>
            ))}
          </Box>
          <Typography variant="body2" color="text.secondary">
            Toplam {q.data.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 3 })} {unit} · {fmtMoney(q.data.revenue)} · {q.data.receipts} fiş · günde ortalama{' '}
            {(q.data.quantity / q.data.days).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} {unit}
          </Typography>
        </>
      )}
    </SectionCard>
  );
}

// ---- Fiyat geçmişi ve ileri tarihli fiyat ----

export function PriceCard({ menu, item, canEdit }: { menu: MenuAdmin; item: PosMenuItem; canEdit: boolean }) {
  const { api, accountId } = useSession();
  const q = useQuery({
    queryKey: ['pos-price-history', accountId, item.id],
    queryFn: () => api.get<{ changes: PriceChange[] }>(`/pos/menu/items/${item.id}/price-history`),
    enabled: !!accountId,
  });
  const changes = q.data?.changes ?? [];
  const first = changes[changes.length - 1];
  return (
    <SectionCard title="Fiyat geçmişi" subtitle="Her değişiklik kim, ne zaman ve hangi nedenle yaptıysa yazılır; fiyat değişikliği raporunda da görünür.">
      {q.isPending ? (
        <Loading rows={2} label="Fiyat geçmişi yükleniyor" />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : changes.length === 0 ? (
        <Typography color="text.secondary">Bu ürünün fiyatı henüz değişmedi. Şu anki fiyat {fmtMoney(item.price)}.</Typography>
      ) : (
        <List dense disablePadding aria-label="Fiyat değişiklikleri">
          {changes.slice(0, 20).map((c) => (
            <ListItem key={c.id} disableGutters divider>
              <ListItemText
                primary={`${c.oldPrice !== null ? fmtMoney(c.oldPrice) : '—'} → ${c.newPrice !== null ? fmtMoney(c.newPrice) : 'varsayılan'} · ${c.branchId ? (c.branchName ?? 'Şube') : 'Varsayılan fiyat'}`}
                secondary={[fmtDateTime(c.changedAt), c.changedByName, c.reason].filter(Boolean).join(' · ')}
              />
            </ListItem>
          ))}
          {first && first.oldPrice !== null && (
            <ListItem disableGutters>
              <ListItemText primary={<>İlk fiyat {fmtMoney(first.oldPrice)} <StatusBadge status="info" label="İlk fiyat" /></>} />
            </ListItem>
          )}
        </List>
      )}
      {canEdit && !item.archived && (
        <Box sx={{ mt: 2 }}>
          <ScheduledPrices menu={menu} itemId={item.id} scheduled={item.scheduledPrices ?? []} canEditDefault={menu.canEditCatalog} />
        </Box>
      )}
    </SectionCard>
  );
}

// ---- Satış bilgileri ve şube fiyatları ----

function InfoCard({ menu, item, onPrices }: { menu: MenuAdmin; item: PosMenuItem; onPrices(): void }) {
  const category = menu.categories.find((c) => c.id === item.menuCategoryId);
  const report = menu.productCategories.find((p) => p.id === (item.productCategoryId ?? category?.productCategoryId));
  const own = item.branchPrices.filter((p) => p.price !== null || !p.available);
  const branchName = (id: string) => menu.branches.find((b) => b.id === id)?.name ?? 'Şube';
  const row = (label: string, value: string) => (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={600} sx={{ textAlign: 'right' }}>
        {value}
      </Typography>
    </Stack>
  );
  return (
    <SectionCard
      title="Satış bilgileri"
      action={
        menu.branches.length > 0 && !item.archived ? (
          <Button size="small" onClick={onPrices} sx={{ minHeight: 40 }}>
            Şube fiyatları
          </Button>
        ) : undefined
      }
    >
      {row('Kategori tipi', CATEGORY_KIND_LABEL[kindOf(category)])}
      {row('KDV', taxLabel(item.taxRateBp))}
      {row('Rapor kategorisi', report?.name ?? 'Seçilmedi')}
      {row('Satış birimi', item.saleUnit === 'LODGING' ? `${SALE_UNIT_LABEL[item.saleUnit]} (gece)` : SALE_UNIT_LABEL[item.saleUnit])}
      {item.openPrice && row('Açık fiyat', 'Satış sırasında sorulur')}
      {row('Paket servis fiyatı', item.deliveryPrices?.map((p) => `${branchName(p.branchId)} · ${fmtMoney(p.price)}`).join(', ') || 'Şube fiyatı geçerli')}
      {row('Diğer diller', Object.entries(item.nameI18n ?? {}).map(([l, n]) => `${l}: ${n}`).join(', ') || 'Yok')}
      {row('Son değişiklik', `${fmtDateTime(item.updatedAt)}${item.updatedByName ? `, ${item.updatedByName}` : ''}`)}
      <Typography variant="body2" fontWeight={600} sx={{ mt: 2, mb: 0.5 }}>
        Şube fiyatları
      </Typography>
      {own.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Bütün şubelerde varsayılan fiyat ({fmtMoney(item.price)}) geçer.
        </Typography>
      ) : (
        <Table size="small" aria-label="Şube fiyatları">
          <TableHead>
            <TableRow>
              <TableCell>Şube</TableCell>
              <TableCell align="right">Fiyat</TableCell>
              <TableCell>Durum</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {own.map((p) => (
              <TableRow key={p.branchId}>
                <TableCell>{branchName(p.branchId)}</TableCell>
                <TableCell align="right">{fmtMoney(p.price ?? item.price)}</TableCell>
                <TableCell>{p.available ? 'Satışta' : 'Satışa kapalı'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

// ---- Seçenekler ----

export function OptionsCard({ businessId, item, canEdit }: { businessId: string; item: PosMenuItem; canEdit: boolean }) {
  const isSet = item.kind === 'SET';
  const [groupIds, setGroupIds] = useState<string[]>(item.optionGroupIds);
  const [conditions, setConditions] = useState<Record<string, string[]>>(item.optionGroupConditions ?? {});
  const [slots, setSlots] = useState<SlotLink[]>(item.setSlots);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation(
    (api) =>
      isSet
        ? api.put(`/pos/menu/items/${item.id}/set-slots`, { slots: slots.map((x) => ({ slotId: x.slotId, alternativeGroup: x.alternativeGroup?.trim() || null })) })
        : api.put(`/pos/menu/items/${item.id}/option-groups`, { groupIds, conditions: conditionList(groupIds, conditions) }),
    POS_LINKS_INVALIDATE,
  );
  const dirty = isSet
    ? slots.length !== item.setSlots.length || slots.some((x, i) => x.slotId !== item.setSlots[i].slotId || (x.alternativeGroup?.trim() || null) !== (item.setSlots[i].alternativeGroup || null))
    : groupIds.length !== item.optionGroupIds.length || groupIds.some((g, i) => g !== item.optionGroupIds[i]) || !sameConditions(conditions, item.optionGroupConditions ?? {});
  const empty = isSet ? slots.length === 0 : groupIds.length === 0;
  return (
    <SectionCard title={isSet ? 'Menü bölümleri' : 'Seçenekler'} subtitle={isSet ? 'Müşterinin menüde seçeceği bölümler, satış ekranındaki sırayla.' : 'Satış ekranında bu ürün eklenirken sorulan seçim grupları (boy, süt, ekstra…), sırayla.'}>
      {empty && (
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          {isSet ? 'Bu menüye bağlı bölüm yok; bölümsüz menü satış ekranında görünmez.' : 'Bu ürüne bağlı seçim grubu yok; satış ekranında doğrudan eklenir.'}
        </Typography>
      )}
      {canEdit ? (
        <>
          {isSet ? <SetSlotLinks businessId={businessId} value={slots} onChange={setSlots} tried={false} /> : <OptionGroupLinks businessId={businessId} value={groupIds} onChange={setGroupIds} conditions={conditions} onConditions={setConditions} />}
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
            <Button variant="contained" disabled={!dirty || save.isPending} onClick={() => { setSaved(false); save.mutate(undefined, { onSuccess: () => setSaved(true) }); }} sx={{ minHeight: 40 }}>
              Seçenekleri kaydet
            </Button>
            {saved && !dirty && (
              <Typography variant="body2" role="status" sx={{ color: 'success.main' }}>
                Kaydedildi.
              </Typography>
            )}
          </Stack>
          <ErrorAlert error={save.error} />
        </>
      ) : null}
    </SectionCard>
  );
}

// ---- Reçete ----

export function RecipeCard({ businessId, item, canEdit }: { businessId: string; item: PosMenuItem; canEdit: boolean }) {
  const { data: access } = useAccess();
  const qc = useQueryClient();
  const recipe = useRecipe(item.recipe?.id ?? null);
  const [target, setTarget] = useState<RecipeTarget | null>(null);
  const [stocking, setStocking] = useState(false);
  const stockOn = access?.modules?.STOCK !== false;
  const canWrite = canEdit && stockOn && can(access, 'STOCK_MANAGE');
  const close = () => {
    setTarget(null);
    // Reçete değişince maliyet ve marj katalogda da değişir.
    void Promise.all([...POS_MENU_INVALIDATE, ...STOCK2_INVALIDATE].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };
  if (item.kind === 'SET') {
    return (
      <SectionCard title="Reçete" subtitle="Menü ürününün stok düşümü ve maliyeti bileşenlerin reçetelerinden gelir.">
        <Typography color="text.secondary">Menü ürününün kendi reçetesi olmaz; bileşen ürünlerin reçeteleri kullanılır.</Typography>
      </SectionCard>
    );
  }
  const lines = recipe.data?.lines ?? [];
  return (
    <SectionCard
      title="Reçete"
      subtitle="Satışta stoktan düşülen malzemeler; maliyet ve kâr marjı buradan hesaplanır."
      action={
        canWrite && !item.archived ? (
          <Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => setTarget(item.recipe ? { kind: 'MENU', recipeId: item.recipe.id } : { kind: 'MENU', recipeId: null, productKey: item.productKey, name: item.name, salePrice: item.price })} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
            {item.recipe ? 'Satırları düzenle' : 'Reçete yaz'}
          </Button>
        ) : undefined
      }
    >
      <details>
        <summary>Ham madde rehberi</summary>
        <Typography variant="body2" sx={{ my: 1 }}>Bir satış biriminde kullanılan her malzemeyi stok kartından seçin. Örneğin bir fincan için 18 g kahve girin. Alış fiyatı eksikse maliyet eksik kalır. Kartı değiştirmek için eski satırı silip yeni satır ekleyin.</Typography>
      </details>
      {!item.recipe ? (
        <>
          <Typography color="text.secondary">
            Bu ürünün reçetesi yok; maliyet ve kâr marjı görünmez, satışta stok düşülmez.
            {!canWrite && canEdit ? ' Reçete yazmak için stok yönetimi yetkisi gerekir.' : ''}
          </Typography>
          {canWrite && !item.archived && (
            <Button variant="outlined" onClick={() => setStocking(true)} sx={{ mt: 1.5, minHeight: 44 }}>
              Stoğa ekle (hazır ürün)
            </Button>
          )}
        </>
      ) : recipe.isPending ? (
        <Loading rows={2} label="Reçete yükleniyor" />
      ) : recipe.isError ? (
        <ErrorAlert error={recipe.error} onRetry={() => void recipe.refetch()} />
      ) : lines.length === 0 ? (
        <Typography color="text.secondary">"{item.recipe.name}" reçetesinde malzeme satırı yok.</Typography>
      ) : (
        <>
          <Table size="small" aria-label="Reçete satırları">
            <TableHead>
              <TableRow>
                <TableCell>Malzeme</TableCell>
                <TableCell align="right">Miktar</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.productId}>
                  <TableCell>
                    {l.productName}
                    {l.archived ? ' (arşivde)' : ''}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {l.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} {l.unit}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {recipe.data?.cost ? `Maliyet ${fmtMoney(recipe.data.cost.cost)}${recipe.data.cost.incomplete ? ' (eksik: bazı malzemelerin fiyatı yok)' : ''}` : 'Maliyet henüz hesaplanmadı.'}
            {recipe.data?.groups.length ? ` · ${recipe.data.groups.length} opsiyon grubu` : ''}
            {' · '}
            <Link component={RouterLink} to={`${STOCK2_PATHS.costs}?ara=${encodeURIComponent(item.recipe.name)}`}>
              Birim maliyet ayrıntısı
            </Link>
          </Typography>
        </>
      )}
      {target && <RecipeDialog target={{ ...target, catalog: true }} businessId={businessId} onClose={close} />}
      {stocking && <StockLinkDialog businessId={businessId} item={item} onClose={() => { setStocking(false); close(); }} />}
    </SectionCard>
  );
}

// ---- Barkodlar ----

export function BarcodesCard({ businessId, item, canEdit }: { businessId: string; item: PosMenuItem; canEdit: boolean }) {
  const [main, setMain] = useState(item.barcode ?? '');
  const [extras, setExtras] = useState<string[]>(item.barcodes ?? []);
  const [saved, setSaved] = useState(false);
  const generateRef = useRef<(() => void) | null>(null);
  const save = useAccountMutation((api, body: object) => api.patch(`/pos/menu/items/${item.id}`, body), POS_MENU_INVALIDATE);
  const [removeMain, setRemoveMain] = useState(false);
  const emptyMain = !main.trim() && !removeMain && (!!item.barcode || !!main);
  const emptyExtra = extras.some((b) => !b.trim());
  const clean = extras.map((b) => b.trim()).filter(Boolean);
  const dirty = main.trim() !== (item.barcode ?? '') || clean.length !== (item.barcodes ?? []).length || clean.some((b, i) => b !== item.barcodes[i]);
  const all = [item.barcode, ...(item.barcodes ?? [])].filter((b): b is string => !!b);
  return (
    <SectionCard title="Barkodlar" subtitle="Asıl barkod ve ek barkodlar (aynı ürünün farklı ambalajları). Bir barkod işletmede tek üründe olabilir.">
      {all.length === 0 && (
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          Bu ürünün barkodu yok. {canEdit ? 'İç barkod üretip etiketleyebilirsiniz.' : ''}
        </Typography>
      )}
      {canEdit ? (
        <Box
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
              e.preventDefault();
              generateRef.current?.();
            }
          }}
        >
          <BarcodesField businessId={businessId} main={main} onMain={value => { setMain(value); setRemoveMain(false); }} extras={extras} onExtras={setExtras} taken={barcodeTaken(save.error)} generateRef={generateRef} />
          {emptyMain && <Alert severity="error" action={item.barcode &&
            <Button color="inherit" onClick={() => setRemoveMain(true)}>Asıl barkodu kaldır</Button>}>
            Barkod boş olamaz. Barkod girin veya yeni bir barkod üretin.
          </Alert>}
          {emptyExtra && <Alert severity="error">Ek barkod boş olamaz. Barkod girin veya boş satırı silin.</Alert>}
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
            <Button
              variant="contained"
              disabled={!dirty || emptyMain || emptyExtra || save.isPending}
              onClick={() => {
                setSaved(false);
                save.mutate({ barcode: main.trim() || null, barcodes: clean }, { onSuccess: () => setSaved(true) });
              }}
              sx={{ minHeight: 40 }}
            >
              Barkodları kaydet
            </Button>
            {saved && !dirty && (
              <Typography variant="body2" role="status" sx={{ color: 'success.main' }}>
                Kaydedildi.
              </Typography>
            )}
          </Stack>
          {!barcodeTaken(save.error) && <ErrorAlert error={save.error} />}
        </Box>
      ) : (
        all.length > 0 && (
          <List dense disablePadding aria-label="Barkodlar">
            {all.map((b) => (
              <ListItem key={b} disableGutters>
                <ListItemText primary={b} />
              </ListItem>
            ))}
          </List>
        )
      )}
    </SectionCard>
  );
}

// ---- P3: günlük satış sınırı (panelden) ----

export function DailyLimitCard({ item }: { item: PosMenuItem }) {
  const q = useItemDailyLimits(item.id);
  const [editing, setEditing] = useState<BranchDailyLimit | null>(null);
  const unit = item.saleUnit === 'KG' ? 'kg' : 'adet';
  return (
    <SectionCard title="Günlük satış sınırı" subtitle={`Şube bir günde en çok bu kadar ${unit} satar; sınır dolunca ürün satış ekranında tükendi görünür. Boş gün sınırsızdır.`}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.branches.length ? (
        <Typography color="text.secondary">Görebildiğiniz şube yok.</Typography>
      ) : (
        <List dense disablePadding aria-label="Şubelere göre günlük sınır">
          {q.data.branches.map((b) => (
            <ListItem
              key={b.branchId}
              disableGutters
              secondaryAction={
                b.canEdit && (
                  <Button size="small" onClick={() => setEditing(b)} aria-label={`${b.branchName} şubesinin günlük sınırını düzenle`} sx={{ minHeight: 40 }}>
                    Düzenle
                  </Button>
                )
              }
              sx={{ pr: b.canEdit ? 11 : 0 }}
            >
              <ListItemText
                primary={b.branchName}
                secondary={limitSummary(b.limits) + (b.remaining !== null ? ` · bugün kalan ${b.remaining.toLocaleString('tr-TR')} ${unit}` : '')}
                slotProps={{ secondary: { sx: { overflowWrap: 'anywhere' } } }}
              />
            </ListItem>
          ))}
        </List>
      )}
      {editing && <DailyLimitDialog itemId={item.id} itemName={item.name} row={editing} onClose={() => setEditing(null)} />}
    </SectionCard>
  );
}

function DailyLimitDialog({ itemId, itemName, row, onClose }: { itemId: string; itemName: string; row: BranchDailyLimit; onClose(): void }) {
  const [values, setValues] = useState(() => row.limits.map((l) => (l ? String(l) : '')));
  const save = useSaveDailyLimit(itemId);
  const parsed = values.map(parseLimit);
  const invalid = parsed.some((v) => v === null);
  const setDay = (i: number, v: string) => setValues((all) => all.map((x, j) => (j === i ? v : x)));
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-daily-limit-title">
      <DialogTitle id="pos-daily-limit-title">Günlük satış sınırı</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {itemName} · {row.branchName}. Boş bırakılan gün sınırsızdır. Gün, şubenin iş günü kesim saatine göre başlar.
        </DialogContentText>
        <Grid container spacing={1.5}>
          {WEEK_DAYS.map((d, i) => (
            <Grid key={d} size={{ xs: 6 }}>
              <TextField
                fullWidth
                size="small"
                label={d}
                value={values[i]}
                onChange={(e) => setDay(i, e.target.value)}
                error={parsed[i] === null}
                helperText={parsed[i] === null ? '0–99999 arası tam sayı' : undefined}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
            </Grid>
          ))}
        </Grid>
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
          <Button size="small" disabled={!values[0].trim() || parsed[0] === null} onClick={() => setValues(Array(7).fill(values[0]))}>
            Pazartesiyi her güne uygula
          </Button>
          <Button size="small" onClick={() => setValues(Array(7).fill(''))}>
            Sınırı kaldır
          </Button>
        </Stack>
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={invalid || save.isPending} onClick={() => save.mutate({ branchId: row.branchId, limits: parsed as number[] }, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- P3: ürünün rapor grupları ----

export function ReportGroupsCard({ item }: { item: PosMenuItem }) {
  const { data: access } = useAccess();
  const allowed = can(access, 'SALES_VIEW');
  const q = useReportGroups(false, allowed);
  const save = useSaveReportGroup();
  if (!allowed) return null;
  const groups = q.data?.groups ?? [];
  const canManage = !!q.data?.canManage;
  const mine = groups.filter((g) => inGroup(g, item.productKey));
  return (
    <SectionCard title="Rapor grupları" subtitle="Satış raporlarında ürünü kendi kümelerinizle (ör. sıcak içecekler) birlikte görmek için.">
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorAlert error={q.error} />
      ) : !groups.length ? (
        <Typography color="text.secondary">
          Henüz rapor grubu yok.{' '}
          <Link component={RouterLink} to={REPORTS_PATH + '/gruplar'}>
            Rapor grupları sayfasında
          </Link>{' '}
          açabilirsiniz.
        </Typography>
      ) : canManage ? (
        <Stack role="group" aria-label={`${item.name} ürününün rapor grupları`}>
          {groups.map((g) => (
            <FormControlLabel
              key={g.id}
              control={
                <Checkbox
                  checked={inGroup(g, item.productKey)}
                  disabled={save.isPending}
                  onChange={(e) => save.mutate({ id: g.id, body: groupBody(g, item, e.target.checked) })}
                />
              }
              label={g.accountingCode ? `${g.name} (${g.accountingCode})` : g.name}
            />
          ))}
          <ErrorAlert error={save.error} />
        </Stack>
      ) : mine.length ? (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {mine.map((g) => (
            <StatusBadge key={g.id} status="info" label={g.name} />
          ))}
        </Stack>
      ) : (
        <Typography color="text.secondary">Bu ürün hiçbir rapor grubunda değil. Grupları hesap genelinde satış yönetimi yetkisi olan kişi düzenler.</Typography>
      )}
      <Typography variant="body2" sx={{ mt: 1 }}>
        <Link component={RouterLink} to={REPORTS_PATH + '/gruplar'}>
          Bütün rapor grupları
        </Link>
      </Typography>
    </SectionCard>
  );
}
