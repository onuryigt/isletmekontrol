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
  TableContainer,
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
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { conditionList, firstLimitProblem, type LimitDraft, limitDrafts, limitList, marginStatus, netPrice, POS_LINKS_INVALIDATE, POS_MENU_INVALIDATE, POS_PATHS, sameConditions, usePosOptionGroups, usePosUnits } from '../../../lib/posPanel';
import { type MenuAdmin, type MenuItem as PosMenuItem, marginText, type PriceChange, taxLabel } from '../../../lib/pos';
import { SALE_UNIT_LABEL } from '../../../lib/posCatalog';
import { CATEGORY_KIND_LABEL, categoryPath, fillDays, itemPath, kindOf, useItemSales } from '../../../lib/posD1b';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { StockLinkDialog } from './StockLinkDialog';
import { useArchiveConfirm } from './CatalogSettings';
import { STOCK2_INVALIDATE, STOCK2_PATHS, useRecipe } from '../../../lib/stock2';
import { RecipeNutritionBox } from '../stock/Nutrition';
import { RecipeDialog, type RecipeTarget } from '../stock/RecipesPage';
import { allergenText, BarcodesField, barcodeTaken, courseInheritance, ItemImageField, ScheduledPrices } from './CatalogExtras';
import { useArchiveUndo } from './CatalogD1b';
import { ColorDot, PART, withPart } from './common';
import { imageSrc } from '../../pos/CatalogPane';
import { type BranchDailyLimit, groupBody, inGroup, limitSummary, parseLimit, useItemDailyLimits, useSaveDailyLimit, useSaveReportGroup, WEEK_DAYS } from '../../../lib/posCatalogBulk';
import { REPORTS_PATH, useReportGroups } from '../../../lib/salesReports';
import { OptionGroupLinks, SetSlotLinks, type SlotLink } from './ItemLinks';
import { BranchPricesDialog, ItemDialog } from './PosCatalogPage';
import { fieldText } from '../../../lib/itemInfo';
import { ancestors } from '../../../lib/menuTree';
import { saleWindowText } from './SaleWindowField';
import { t } from '../../../i18n';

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
        <BackLink to={POS_PATHS.catalog} label={t('Satış kataloğu')} />
        <ErrorAlert error={error} />
        <EmptyState title={t('Ürün bulunamadı')} text={t('Ürün silinmiş, başka bir hesaba ait ya da bu işletmenin kataloğunu görme yetkiniz yok.')} />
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
      <BackLink to={category ? categoryPath(category.id, businessId) : `${POS_PATHS.catalog}?isletme=${businessId}&gorunum=urunler`} label={category ? t('{ad} kategorisi', { ad: category.name }) : t('Satış kataloğu')} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 3 }} justifyContent="space-between" alignItems={{ md: 'flex-start' }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <ColorDot color={item.color} />
            <Typography variant="h5" component="h1" sx={{ overflowWrap: 'anywhere' }}>
              {item.name}
            </Typography>
          </Stack>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {[...parents.map((c) => c.name), category?.name ?? t('Kategorisiz')].join(' › ')}
            {item.code ? t(' · Kod {kod}', { kod: item.code }) : ''}
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            {item.archived ? <StatusBadge status="locked" label={t('Arşivde')} /> : item.active ? <StatusBadge status="ontrack" label={t('Satışta')} /> : <StatusBadge status="behind" label={t('Satışa kapalı')} />}
            {isSet && <StatusBadge status="info" label={t('Menü ürünü')} />}
            {item.saleUnit === 'KG' && <StatusBadge status="info" label={t('Kilogramla satılır')} />}
            {kindOf(category) !== 'MAIN' && <StatusBadge status={kindOf(category) === 'EXCLUDED' ? 'behind' : 'info'} label={t(CATEGORY_KIND_LABEL[kindOf(category)])} />}
          </Stack>
        </Box>
        {canEdit && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!item.archived && (
              <Button variant="contained" startIcon={<EditOutlinedIcon />} onClick={() => setEditing(true)} sx={{ minHeight: 44 }}>
                {t('Düzenle')}
              </Button>
            )}
            {!item.archived && (
              <Button variant="outlined" startIcon={<ContentCopyIcon />} disabled={copy.isPending} onClick={() => copy.mutate(undefined, { onSuccess: (c) => navigate(itemPath(c.id, businessId)) })} sx={{ minHeight: 44 }}>
                {t('Kopyala')}
              </Button>
            )}
            {item.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => archive.mutate(false)} sx={{ minHeight: 44 }}>
                {t('Arşivden geri al')}
              </Button>
            ) : (
              <Button color="error" disabled={archive.isPending} onClick={() => confirm.ask(item.name, () => archive.mutate(true, { onSuccess: () => undo.notify(item.id, item.name) }))} sx={{ minHeight: 44 }}>
                {t('Arşivle')}
              </Button>
            )}
          </Stack>
        )}
      </Stack>
      {confirm.dialog}
      <ErrorAlert error={copy.error ?? archive.error} />

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={item.saleUnit === 'KG' ? t('Fiyat (1 kg)') : item.saleUnit === 'LODGING' ? t('Gecelik fiyat') : t('Fiyat')} value={fmtMoney(item.price)} note={t('KDV {oran} · net {tutar}', { oran: taxLabel(item.taxRateBp), tutar: fmtMoney(net) })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Maliyet')} value={isSet ? (item.setCost ? fmtMoney(item.setCost.min) : '—') : cost !== null ? fmtMoney(cost) : '—'} note={isSet ? t('en ucuz bileşenlerle') : item.recipe ? item.recipe.name : t('reçete bağlı değil')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Kâr marjı')} value={marginText(item.marginBp)} trend={item.marginBp === null ? 'neutral' : marginStatus(item.marginBp) === 'critical' ? 'bad' : 'neutral'} note={item.grossProfit != null ? t('Brüt kâr {tutar}', { tutar: fmtMoney(item.grossProfit) }) : t('net fiyata göre')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={t('Son {gun} gün', { gun: sales.data?.days ?? 30 })}
            value={sales.data ? `${fmtNumber(sales.data.quantity, 3)} ${item.saleUnit === 'KG' ? 'kg' : item.saleUnit === 'LODGING' ? t('gece') : t('adet')}` : '—'}
            note={sales.data ? t('{tutar} · {fis} fiş', { tutar: fmtMoney(sales.data.revenue), fis: sales.data.receipts }) : sales.isError ? t('yüklenemedi') : t('yükleniyor')}
          />
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Stack spacing={2}>
            <SalesCard itemId={item.id} unit={item.saleUnit === 'KG' ? 'kg' : item.saleUnit === 'LODGING' ? t('gece') : t('adet')} />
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
            <SectionCard title={t('Görsel')} subtitle={t('Satış ekranındaki kutucukta görünür.')}>
              {canEdit && !item.archived ? <ItemImageField itemId={item.id} imageUrl={item.imageUrl} /> : item.imageUrl ? <ItemImageField itemId={item.id} imageUrl={item.imageUrl} /> : <Typography color="text.secondary">{t('Görsel yok.')}</Typography>}
            </SectionCard>
            <MenuInfoCard menu={menu} item={item} canEdit={canEdit && !item.archived} onEdit={() => setEditing(true)} />
            <SectionCard title={t('Kiosk görseli')} subtitle={t('Kioskta ürün görseli yerine gösterilir (ör. dikey, daha büyük fotoğraf). Boşsa ürün görseli kullanılır.')}>
              {canEdit && !item.archived ? (
                <ItemImageField itemId={item.id} imageUrl={item.kioskImageUrl ?? null} endpoint={`/pos/menu/items/${item.id}/kiosk-image`} resultKey="kioskImageUrl" label={t('Kiosk görseli')} noun={t('Kiosk')} />
              ) : item.kioskImageUrl ? (
                <Box component="img" src={imageSrc(item.kioskImageUrl)} alt={t('{ad} kiosk görseli', { ad: item.name })} sx={{ width: 120, borderRadius: 2 }} />
              ) : (
                <Typography color="text.secondary">{t('Kiosk görseli yok; ürün görseli kullanılır.')}</Typography>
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
  const course = item.courseNo != null ? t('{servis}. servis', { servis: item.courseNo }) : inherited.value != null ? t('{servis}. servis (kategoriden: {kategori})', { servis: inherited.value, kategori: inherited.from ?? '' }) : t('Yok');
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
      title={t('Menü bilgileri')}
      subtitle={t('QR menüde, kioskta ve satış ekranında kullanılır.')}
      action={
        canEdit ? (
          <Button size="small" onClick={onEdit} aria-label={t('Menü bilgilerini düzenle')} sx={{ minHeight: 40 }}>
            {t('Düzenle')}
          </Button>
        ) : undefined
      }
    >
      <FormControlLabel
        control={<Switch checked={!!item.favorite} disabled={!canEdit || fav.isPending} onChange={(e) => fav.mutate(e.target.checked)} />}
        label={t('Favori (satış ekranında Favoriler sekmesinde)')}
      />
      <ErrorAlert error={fav.error} />
      {line(t('Varsayılan servis sırası'), course)}
      {line(t('Açıklama'), item.description || t('Yok'))}
      {line(t('Açıklama (diğer diller)'), Object.entries(item.descriptionI18n ?? {}).map(([l, n]) => `${l}: ${n}`).join(', ') || t('Yok'))}
      {line(t('Alerjenler'), allergenText(item.allergens) || t('Belirtilmedi'))}
      {!!menu.tags?.length && line(t('Etiketler'), menu.tags.filter((x) => item.tagIds?.includes(x.id)).map((x) => x.name).join(', ') || t('Yok'))}
      {(menu.itemFields ?? []).filter((f) => item.fields?.[f.id]).map((f) => <Box key={f.id}>{line(f.name, fieldText(f.kind, item.fields![f.id]))}</Box>)}
      {line(t('Kalori'), item.calories != null ? `${fmtNumber(item.calories)} kcal` : t('Belirtilmedi'))}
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
    <SectionCard title={t('Son 30 gün satış')} subtitle={t('Tamamlanan fişlerden, iadeler düşülmüş; gün gün adet.')}>
      {q.isPending ? (
        <Loading rows={2} label={t('Satışlar yükleniyor')} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data || q.data.quantity === 0 ? (
        <Typography color="text.secondary">{t('Son 30 günde bu ürün satılmadı.')}</Typography>
      ) : (
        <>
          <Box role="img" aria-label={t('Son {gun} günde {miktar} {birim}, {tutar}', { gun: q.data.days, miktar: fmtNumber(q.data.quantity), birim: unit, tutar: fmtMoney(q.data.revenue) })} sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 80, mb: 1 }}>
            {days.map((d) => (
              <Tooltip key={d.day} title={`${d.day.split('-').reverse().join('.')}: ${fmtNumber(d.quantity)} ${unit}, ${fmtMoney(d.revenue)}`}>
                <Box sx={{ flex: 1, minWidth: 2, height: `${Math.max(d.quantity ? 6 : 2, (d.quantity / max) * 100)}%`, bgcolor: d.quantity ? ds.accent : ds.line, borderRadius: '2px 2px 0 0' }} />
              </Tooltip>
            ))}
          </Box>
          <Typography variant="body2" color="text.secondary">
            {t('Toplam {miktar} {birim} · {tutar} · {fis} fiş · günde ortalama {ortalama} {birim}', { miktar: fmtNumber(q.data.quantity, 3), birim: unit, tutar: fmtMoney(q.data.revenue), fis: q.data.receipts, ortalama: fmtNumber(q.data.quantity / q.data.days, 1) })}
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
    <SectionCard title={t('Fiyat geçmişi')} subtitle={t('Her değişiklik kim, ne zaman ve hangi nedenle yaptıysa yazılır; fiyat değişikliği raporunda da görünür.')}>
      {q.isPending ? (
        <Loading rows={2} label={t('Fiyat geçmişi yükleniyor')} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : changes.length === 0 ? (
        <Typography color="text.secondary">{t('Bu ürünün fiyatı henüz değişmedi. Şu anki fiyat {fiyat}.', { fiyat: fmtMoney(item.price) })}</Typography>
      ) : (
        <List dense disablePadding aria-label={t('Fiyat değişiklikleri')}>
          {changes.slice(0, 20).map((c) => (
            <ListItem key={c.id} disableGutters divider>
              <ListItemText
                primary={`${c.oldPrice !== null ? fmtMoney(c.oldPrice) : '—'} → ${c.newPrice !== null ? fmtMoney(c.newPrice) : t('varsayılan')} · ${c.branchId ? (c.branchName ?? t('Şube')) : t('Varsayılan fiyat')}`}
                secondary={[fmtDateTime(c.changedAt), c.changedByName, c.reason].filter(Boolean).join(' · ')}
              />
            </ListItem>
          ))}
          {first && first.oldPrice !== null && (
            <ListItem disableGutters>
              <ListItemText primary={<>{t('İlk fiyat {fiyat}', { fiyat: fmtMoney(first.oldPrice) })} <StatusBadge status="info" label={t('İlk fiyat')} /></>} />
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
  const own = item.branchPrices.filter((p) => p.price !== null || !p.available || p.taxRateBp != null);
  const taxed = own.some((p) => p.taxRateBp != null);
  const branchName = (id: string) => menu.branches.find((b) => b.id === id)?.name ?? t('Şube');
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
      title={t('Satış bilgileri')}
      action={
        menu.branches.length > 0 && !item.archived ? (
          <Button size="small" onClick={onPrices} sx={{ minHeight: 40 }}>
            {t('Şube fiyatları')}
          </Button>
        ) : undefined
      }
    >
      {row(t('Kategori tipi'), t(CATEGORY_KIND_LABEL[kindOf(category)]))}
      {row(t('KDV'), taxLabel(item.taxRateBp))}
      {row(t('Rapor kategorisi'), report?.name ?? t('Seçilmedi'))}
      {row(t('Satış birimi'), item.saleUnit === 'LODGING' ? t('Konaklama (gece)') : t(SALE_UNIT_LABEL[item.saleUnit]))}
      {item.saleWindow && row(t('Satış saatleri'), saleWindowText(item.saleWindow))}
      {item.openPrice && row(t('Açık fiyat'), t('Satış sırasında sorulur'))}
      {row(t('Paket servis fiyatı'), item.deliveryPrices?.map((p) => `${branchName(p.branchId)} · ${fmtMoney(p.price)}`).join(', ') || t('Şube fiyatı geçerli'))}
      {row(t('Diğer diller'), Object.entries(item.nameI18n ?? {}).map(([l, n]) => `${l}: ${n}`).join(', ') || t('Yok'))}
      {row(t('Son değişiklik'), `${fmtDateTime(item.updatedAt)}${item.updatedByName ? `, ${item.updatedByName}` : ''}`)}
      <Typography variant="body2" fontWeight={600} sx={{ mt: 2, mb: 0.5 }}>
        {t('Şube fiyatları')}
      </Typography>
      {own.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bütün şubelerde varsayılan fiyat ({fiyat}) geçer.', { fiyat: fmtMoney(item.price) })}
        </Typography>
      ) : (
        <TableContainer>
          <Table size="small" aria-label={t('Şube fiyatları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell align="right">{t('Fiyat')}</TableCell>
                {taxed && <TableCell align="right">{t('KDV')}</TableCell>}
                <TableCell>{t('Durum')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {own.map((p) => (
                <TableRow key={p.branchId}>
                  <TableCell>{branchName(p.branchId)}</TableCell>
                  <TableCell align="right">{fmtMoney(p.price ?? item.price)}</TableCell>
                  {taxed && <TableCell align="right">{taxLabel(p.taxRateBp ?? item.taxRateBp)}</TableCell>}
                  <TableCell>{p.available ? t('Satışta') : t('Satışa kapalı')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </SectionCard>
  );
}

// ---- Seçenekler ----

export function OptionsCard({ businessId, item, canEdit }: { businessId: string; item: PosMenuItem; canEdit: boolean }) {
  const isSet = item.kind === 'SET';
  const [groupIds, setGroupIds] = useState<string[]>(item.optionGroupIds);
  const [conditions, setConditions] = useState<Record<string, string[]>>(item.optionGroupConditions ?? {});
  const savedLimits = limitDrafts(item.optionGroupLimits);
  const [limits, setLimits] = useState<Record<string, LimitDraft>>(savedLimits);
  const groupsQ = usePosOptionGroups(businessId, !isSet && canEdit);
  const limitsChanged = JSON.stringify(limitList(groupIds, limits)) !== JSON.stringify(limitList(groupIds, savedLimits));
  const limitErr = firstLimitProblem(groupsQ.data?.groups ?? [], groupIds, limits, groupsQ.data?.itemLimitMax ?? 0);
  const [slots, setSlots] = useState<SlotLink[]>(item.setSlots);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation(
    (api) =>
      isSet
        ? api.put(`/pos/menu/items/${item.id}/set-slots`, { slots: slots.map((x) => ({ slotId: x.slotId, alternativeGroup: x.alternativeGroup?.trim() || null })) })
        : api.put(`/pos/menu/items/${item.id}/option-groups`, { groupIds, conditions: conditionList(groupIds, conditions), ...(limitsChanged ? { limits: limitList(groupIds, limits) } : {}) }),
    POS_LINKS_INVALIDATE,
  );
  const dirty = isSet
    ? slots.length !== item.setSlots.length || slots.some((x, i) => x.slotId !== item.setSlots[i].slotId || (x.alternativeGroup?.trim() || null) !== (item.setSlots[i].alternativeGroup || null))
    : groupIds.length !== item.optionGroupIds.length || groupIds.some((g, i) => g !== item.optionGroupIds[i]) || !sameConditions(conditions, item.optionGroupConditions ?? {}) || limitsChanged;
  const empty = isSet ? slots.length === 0 : groupIds.length === 0;
  return (
    <SectionCard title={isSet ? t('Menü bölümleri') : t('Seçenekler')} subtitle={isSet ? t('Müşterinin menüde seçeceği bölümler, satış ekranındaki sırayla.') : t('Satış ekranında bu ürün eklenirken sorulan seçim grupları (boy, süt, ekstra…), sırayla.')}>
      {empty && (
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          {isSet ? t('Bu menüye bağlı bölüm yok; bölümsüz menü satış ekranında görünmez.') : t('Bu ürüne bağlı seçim grubu yok; satış ekranında doğrudan eklenir.')}
        </Typography>
      )}
      {canEdit ? (
        <>
          {isSet ? <SetSlotLinks businessId={businessId} value={slots} onChange={setSlots} tried={false} /> : <OptionGroupLinks businessId={businessId} value={groupIds} onChange={setGroupIds} conditions={conditions} onConditions={setConditions} limits={limits} onLimits={setLimits} />}
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
            <Button variant="contained" disabled={!dirty || !!limitErr || save.isPending} onClick={() => { setSaved(false); save.mutate(undefined, { onSuccess: () => setSaved(true) }); }} sx={{ minHeight: 40 }}>
              {t('Seçenekleri kaydet')}
            </Button>
            {saved && !dirty && (
              <Typography variant="body2" role="status" sx={{ color: 'success.main' }}>
                {t('Kaydedildi.')}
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
      <SectionCard title={t('Reçete')} subtitle={t('Menü ürününün stok düşümü ve maliyeti bileşenlerin reçetelerinden gelir.')}>
        <Typography color="text.secondary">{t('Menü ürününün kendi reçetesi olmaz; bileşen ürünlerin reçeteleri kullanılır.')}</Typography>
      </SectionCard>
    );
  }
  const lines = recipe.data?.lines ?? [];
  return (
    <SectionCard
      title={t('Reçete')}
      subtitle={t('Satışta stoktan düşülen malzemeler; maliyet ve kâr marjı buradan hesaplanır.')}
      action={
        canWrite && !item.archived ? (
          <Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => setTarget(item.recipe ? { kind: 'MENU', recipeId: item.recipe.id } : { kind: 'MENU', recipeId: null, productKey: item.productKey, name: item.name, salePrice: item.price })} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
            {item.recipe ? t('Satırları düzenle') : t('Reçete yaz')}
          </Button>
        ) : undefined
      }
    >
      <details>
        <summary>{t('Ham madde rehberi')}</summary>
        <Typography variant="body2" sx={{ my: 1 }}>{t('Bir satış biriminde kullanılan her malzemeyi stok kartından seçin. Örneğin bir fincan için 18 g kahve girin. Alış fiyatı eksikse maliyet eksik kalır. Kartı değiştirmek için eski satırı silip yeni satır ekleyin.')}</Typography>
      </details>
      {!item.recipe ? (
        <>
          <Typography color="text.secondary">
            {t('Bu ürünün reçetesi yok; maliyet ve kâr marjı görünmez, satışta stok düşülmez.')}
            {!canWrite && canEdit ? t(' Reçete yazmak için stok yönetimi yetkisi gerekir.') : ''}
          </Typography>
          {canWrite && !item.archived && (
            <Button variant="outlined" onClick={() => setStocking(true)} sx={{ mt: 1.5, minHeight: 44 }}>
              {t('Stoğa ekle (hazır ürün)')}
            </Button>
          )}
        </>
      ) : recipe.isPending ? (
        <Loading rows={2} label={t('Reçete yükleniyor')} />
      ) : recipe.isError ? (
        <ErrorAlert error={recipe.error} onRetry={() => void recipe.refetch()} />
      ) : lines.length === 0 ? (
        <Typography color="text.secondary">{t('"{recete}" reçetesinde malzeme satırı yok.', { recete: item.recipe.name })}</Typography>
      ) : (
        <>
          <Table size="small" aria-label={t('Reçete satırları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Malzeme')}</TableCell>
                <TableCell align="right">{t('Miktar')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.productId}>
                  <TableCell>
                    {l.productName}
                    {l.archived ? t(' (arşivde)') : ''}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtNumber(l.quantity, 4)} {l.unit}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {recipe.data?.cost ? `${t('Maliyet {tutar}', { tutar: fmtMoney(recipe.data.cost.cost) })}${recipe.data.cost.incomplete ? t(' (eksik: bazı malzemelerin fiyatı yok)') : ''}` : t('Maliyet henüz hesaplanmadı.')}
            {recipe.data?.groups.length ? t(' · {adet} opsiyon grubu', { adet: recipe.data.groups.length }) : ''}
            {' · '}
            <Link component={RouterLink} to={`${STOCK2_PATHS.costs}?ara=${encodeURIComponent(item.recipe.name)}`}>
              {t('Birim maliyet ayrıntısı')}
            </Link>
          </Typography>
          {recipe.data?.nutrition && <RecipeNutritionBox data={recipe.data.nutrition} canEdit={canEdit && !item.archived} />}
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
    <SectionCard title={t('Barkodlar')} subtitle={t('Asıl barkod ve ek barkodlar (aynı ürünün farklı ambalajları). Bir barkod işletmede tek üründe olabilir.')}>
      {all.length === 0 && (
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Bu ürünün barkodu yok.')} {canEdit ? t('İç barkod üretip etiketleyebilirsiniz.') : ''}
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
            <Button color="inherit" onClick={() => setRemoveMain(true)}>{t('Asıl barkodu kaldır')}</Button>}>
            {t('Barkod boş olamaz. Barkod girin veya yeni bir barkod üretin.')}
          </Alert>}
          {emptyExtra && <Alert severity="error">{t('Ek barkod boş olamaz. Barkod girin veya boş satırı silin.')}</Alert>}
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
              {t('Barkodları kaydet')}
            </Button>
            {saved && !dirty && (
              <Typography variant="body2" role="status" sx={{ color: 'success.main' }}>
                {t('Kaydedildi.')}
              </Typography>
            )}
          </Stack>
          {!barcodeTaken(save.error) && <ErrorAlert error={save.error} />}
        </Box>
      ) : (
        all.length > 0 && (
          <List dense disablePadding aria-label={t('Barkodlar')}>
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
  const unit = item.saleUnit === 'KG' ? 'kg' : t('adet');
  return (
    <SectionCard title={t('Günlük satış sınırı')} subtitle={t('Şube bir günde en çok bu kadar {unit} satar; sınır dolunca ürün satış ekranında tükendi görünür. Boş gün sınırsızdır.', { unit })}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.branches.length ? (
        <Typography color="text.secondary">{t('Görebildiğiniz şube yok.')}</Typography>
      ) : (
        <List dense disablePadding aria-label={t('Şubelere göre günlük sınır')}>
          {q.data.branches.map((b) => (
            <ListItem
              key={b.branchId}
              disableGutters
              secondaryAction={
                b.canEdit && (
                  <Button size="small" onClick={() => setEditing(b)} aria-label={t('{sube} şubesinin günlük sınırını düzenle', { sube: b.branchName })} sx={{ minHeight: 40 }}>
                    {t('Düzenle')}
                  </Button>
                )
              }
              sx={{ pr: b.canEdit ? 11 : 0 }}
            >
              <ListItemText
                primary={b.branchName}
                secondary={limitSummary(b.limits) + (b.remaining !== null ? t(' · bugün kalan {miktar} {birim}', { miktar: fmtNumber(b.remaining), birim: unit }) : '')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-daily-limit-title">
      <DialogTitle id="pos-daily-limit-title">{t('Günlük satış sınırı')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {t('{urun} · {sube}. Boş bırakılan gün sınırsızdır. Gün, şubenin iş günü kesim saatine göre başlar.', { urun: itemName, sube: row.branchName })}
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
                helperText={parsed[i] === null ? t('0–99999 arası tam sayı') : undefined}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
            </Grid>
          ))}
        </Grid>
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
          <Button size="small" disabled={!values[0].trim() || parsed[0] === null} onClick={() => setValues(Array(7).fill(values[0]))}>
            {t('Pazartesiyi her güne uygula')}
          </Button>
          <Button size="small" onClick={() => setValues(Array(7).fill(''))}>
            {t('Sınırı kaldır')}
          </Button>
        </Stack>
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={invalid || save.isPending} onClick={() => save.mutate({ branchId: row.branchId, limits: parsed as number[] }, { onSuccess: onClose })}>
          {t('Kaydet')}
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
    <SectionCard title={t('Rapor grupları')} subtitle={t('Satış raporlarında ürünü kendi kümelerinizle (ör. sıcak içecekler) birlikte görmek için.')}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorAlert error={q.error} />
      ) : !groups.length ? (
        <Typography color="text.secondary">
          {withPart(t('Henüz rapor grubu yok. {sayfa} açabilirsiniz.', { sayfa: PART }), (
            <Link component={RouterLink} to={REPORTS_PATH + '/gruplar'}>
              {t('Rapor grupları sayfasında')}
            </Link>
          ))}
        </Typography>
      ) : canManage ? (
        <Stack role="group" aria-label={t('{ad} ürününün rapor grupları', { ad: item.name })}>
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
        <Typography color="text.secondary">{t('Bu ürün hiçbir rapor grubunda değil. Grupları hesap genelinde satış yönetimi yetkisi olan kişi düzenler.')}</Typography>
      )}
      <Typography variant="body2" sx={{ mt: 1 }}>
        <Link component={RouterLink} to={REPORTS_PATH + '/gruplar'}>
          {t('Bütün rapor grupları')}
        </Link>
      </Typography>
    </SectionCard>
  );
}
