import ApiOutlined from '@mui/icons-material/ApiOutlined';
import AssistantIcon from '@mui/icons-material/ChatBubbleOutline';
import CallOutlined from '@mui/icons-material/CallOutlined';
import ChevronRight from '@mui/icons-material/ChevronRight';
import CloudSyncOutlined from '@mui/icons-material/CloudSyncOutlined';
import ExtensionOutlined from '@mui/icons-material/ExtensionOutlined';
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined';
import LoyaltyOutlined from '@mui/icons-material/LoyaltyOutlined';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import PointOfSaleOutlined from '@mui/icons-material/PointOfSaleOutlined';
import QrCode2Outlined from '@mui/icons-material/QrCode2Outlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import RestaurantOutlined from '@mui/icons-material/RestaurantOutlined';
import Search from '@mui/icons-material/Search';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import TrendingUp from '@mui/icons-material/TrendingUp';
import { Alert, Box, Button, Card, CardActionArea, Chip, InputAdornment, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isFranchise } from '../../../lib/businessModel';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { brandColors, darkTokens } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { MODULES_PATH } from '../../../lib/modules';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { useSharedBranch } from '../../../lib/sharedBranch';
import { branchLabel, enabledHere, installPath, labels, newer, plans, searchKey,
  type Branch, type Catalog, type Entry, type Installs, type Policy } from './catalog';
import { MarketDetails } from './MarketDetails';
import { pagesOpenedBy, pagesSummary } from './modulePages';
import { t, tx } from '../../../i18n';

/** Kullanıma göre önerilen paket (sunucu son 30 günün sayılarıyla gerekçelendirir). */
export interface Recommendations {
  windowDays: number;
  items: { key: string; label: string; reason: string; score: number }[];
}

const icons: Record<string, typeof ApiOutlined> = {
  POS: PointOfSaleOutlined, SALES: TrendingUp, BONUS: LoyaltyOutlined, POS_HUB: CloudSyncOutlined,
  AI: AssistantIcon, API_ACCESS: ApiOutlined, FINANCE: PaymentsOutlined, STOCK: Inventory2Outlined,
  LOYALTY: LoyaltyOutlined, QR_MENU: QrCode2Outlined, ANDROID_CALLER_ID: CallOutlined,
  GETIR: RestaurantOutlined, YEMEKSEPETI: RestaurantOutlined, TRENDYOL: RestaurantOutlined, MIGROS: RestaurantOutlined,
  GOPOS: CloudSyncOutlined, GOPOS_CUSTOMERS: CloudSyncOutlined, LOCAL_AGENT: CloudSyncOutlined, KARDO: CloudSyncOutlined,
};
/**
 * Kategori çipleri: sekmedeki bütün kategoriler görünür (aramayla eşleşmeyen
 * kategori 0 sayısıyla kalır, böylece çipler aramada yer değiştirmez).
 */
export function categoryChips(visible: Pick<Entry, 'category'>[], searched: Pick<Entry, 'category'>[]) {
  const counts = new Map<string, number>();
  for (const item of visible) counts.set(item.category, 0);
  for (const item of searched) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

function CategoryChips({ chips, total, value, onChange }: {
  chips: { name: string; count: number }[]; total: number; value: string; onChange(v: string): void;
}) {
  if (!chips.length) return null;
  const all = [{ name: '', label: t('Tümü'), count: total }, ...chips.map(c => ({ ...c, label: c.name }))];
  return <Box role="group" aria-label={t('Kategoriler')} sx={{
    display: 'flex', gap: 1, mt: 1.5, pb: 0.5,
    // Dar ekranda tek satır, yatay kaydırılır; genişte satıra sığmazsa alta iner.
    flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' },
    scrollbarWidth: 'thin', WebkitOverflowScrolling: 'touch',
  }}>
    {all.map(c => {
      const selected = value === c.name;
      return <Chip key={c.name || '_all'} clickable
        label={c.label + ' (' + c.count + ')'}
        aria-pressed={selected}
        aria-label={t('{kategori}, {n} ürün', { kategori: c.label, n: c.count })}
        color={selected ? 'primary' : 'default'} variant={selected ? 'filled' : 'outlined'}
        onClick={() => onChange(selected && c.name ? '' : c.name)}
        sx={{ flexShrink: 0 }} />;
    })}
  </Box>;
}

const tabs = { all: tx('Tümü'), module: tx('Modüller'), integration: tx('Entegrasyonlar'), installed: tx('Kurulanlar'), updates: tx('Güncellemeler') };

export default function MarketPage() {
  const { accountId } = useSession();
  return <Market key={accountId} />;
}

function Market() {
  const ds = useDs();
  const { data: access } = useAccess();
  const { view } = useSession();
  const catalog = useAccountQuery<Catalog>('module-market', '/modules/market');
  const recommended = useAccountQuery<Recommendations>('module-market-recommendations', '/modules/market/recommendations');
  const list = useAccountQuery<Branch[]>('module-branches', '/me/branches?permission=ACCOUNT_MANAGE');
  const [selected, select] = useSharedBranch(list.data);
  const branches = list.data ?? [];
  const branch = list.isSuccess ? branches.find(b => b.id === selected) ?? (branches.length === 1 ? branches[0] : undefined) : undefined;
  const id = branch?.id ?? '';
  const installs = useAccountQuery<Installs>('market-installs', installPath(id), !!id, [id]);
  const policy = useAccountQuery<Policy>('branch-module-policy', '/modules/branches/' + id + '/policy', !!id, [id]);
  const [term, setTerm] = useState('');
  const [tab, setTab] = useState<keyof typeof tabs>('all');
  const [category, setCategory] = useState('');
  const [opened, open] = useState('');
  if (catalog.isPending) return <Loading />;
  if (!catalog.isSuccess) return <ErrorAlert error={catalog.error} />;
  const data = catalog.data;
  const base: Entry[] = [
    ...data.modules.map(item => ({ ...item, kind: 'module' as const })),
    ...data.integrations.map(item => ({ ...item, kind: 'integration' as const,
      open: item.open !== false && !item.requires.some(key => data.modules.some(m => m.key === key && m.open === false)) })),
  ];
  const current = policy.isSuccess && policy.data.branchId === id ? policy.data : undefined;
  const snapshot = installs.isSuccess && installs.data.branchId === id ? installs.data : undefined;
  // Keep the account-wide catalog cache untouched when moving between branches.
  const descriptions = new Map(snapshot?.descriptions?.map(row => [row.key, row]));
  const items: Entry[] = base.map(item => {
    const row = descriptions.get(item.key);
    if (!current || !row?.description.trim() || !item.enabled || !item.entitled || item.status === 'unverified') return item;
    const required = item.kind === 'module' ? [...item.requires, item.key] : item.requires;
    if (!required.every(key => enabledHere(current, key))) return item;
    return { ...item, description: row.description, descriptionRevision: row.revision };
  });
  const installed = new Map(snapshot?.items.map(row => [row.key, row]));
  const updates = items.filter(item => item.kind === 'integration' && item.status !== 'unverified' &&
    installed.has(item.key) && newer(item.version, installed.get(item.key)!.version));
  const visible = items.filter(item => {
    if (tab === 'updates') return updates.includes(item);
    if (tab === 'installed') return item.kind === 'integration' && installed.has(item.key);
    return tab === 'all' || tab === item.kind;
  });
  const searched = visible.filter(item =>
    searchKey([item.label, item.key, item.description, item.category, ...item.prerequisites].join(' ')).includes(searchKey(term.trim())));
  const chips = categoryChips(visible, searched);
  const matches = searched.filter(item => !category || item.category === category);
  const detail = items.find(item => item.key === opened);
  const writable = !view && (access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL');
  const loading = !!id && (policy.isFetching || installs.isFetching);
  function status(item: Entry) {
    if (item.kind === 'module') {
      if (!item.entitled) return item.open === false ? t('Satışa kapalı') : t('Paket dışı');
      if (!item.enabled) return t('Hesapta kapalı');
      if (current && !enabledHere(current, item.key)) return t('Şubede kapalı');
      return item.basis ? t(plans[item.basis]) : t('Hesapta açık');
    }
    const record = installed.get(item.key);
    if (item.status === 'unverified') return t(labels.unverified);
    if (!record && item.open === false) return t('Kuruluma kapalı');
    if (updates.includes(item)) return t('Güncelleme var');
    if (record) return record.enabled ? t('Kurulu') : t('Duraklatıldı');
    return item.status === 'pilot' ? t(labels.pilot) : t('Entegrasyon');
  }

  return <Stack spacing={2.5}>
    <Stack direction={{ xs: 'column', lg: 'row' }} justifyContent="space-between" gap={2} alignItems={{ lg: 'center' }}>
      <Box>
        <Stack direction="row" gap={1} alignItems="center">
          <StorefrontOutlined sx={{ fontSize: 28 }} />
          <Typography variant="h4" component="h1" fontWeight={750}>{t('Market')}</Typography>
        </Stack>
        <Typography color="text.secondary" variant="body2" sx={{ mt: 0.5 }}>
          {t('Hesabınıza modül ekleyin, şubelerinizin entegrasyonlarını yönetin.')}
        </Typography>
      </Box>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button startIcon={<RefreshOutlined />} disabled={loading || catalog.isFetching}
          onClick={() => {
            void catalog.refetch();
            if (id) { void policy.refetch(); void installs.refetch(); }
          }}>{t('Marketi yenile')}</Button>
        {isFranchise(access) && <Button component={Link} to="/panel/market/franchise">{t('Franchise kuralları')}</Button>}
        {isFranchise(access) && <Button component={Link} to="/panel/market/talepler">{t('Modül talepleri')}</Button>}
        {can(access, 'API_MANAGE') && <Button component={Link} to="/panel/market/api" startIcon={<ApiOutlined />}>{t('Şube API anahtarları')}</Button>}
        <Button data-tour="c-market-moduller" component={Link} to={MODULES_PATH} variant="outlined">{t('Modülleri yönet')}</Button>
      </Stack>
    </Stack>
    <Box sx={{ borderRadius: 2, bgcolor: brandColors.ink, color: darkTokens.ink, p: { xs: 2, sm: 2.5 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2} alignItems={{ md: 'center' }} justifyContent="space-between">
        <Box>
          <Typography fontWeight={650}>{t('Şube kurulumları')}</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            {!id ? t('Kurulumları görmek için bir şube seçin.') : snapshot
              ? t('{kurulum} kurulum · {guncelleme} güncelleme', { kurulum: installed.size, guncelleme: updates.length })
              : loading ? t('Kurulumlar okunuyor…') : t('Kurulumlar doğrulanamadı.')}
          </Typography>
        </Box>
        <TextField data-tour="c-market-sube" select label={t('Market şubesi')} value={id} disabled={!branches.length}
          onChange={e => { open(''); setCategory(''); select(e.target.value); }}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }} size="small"
          sx={{ bgcolor: 'background.paper', borderRadius: 1, width: { xs: '100%', md: 330 },
            '& .MuiInputLabel-root': { bgcolor: 'background.paper', px: 0.75, borderRadius: 0.5 } }}>
          <option disabled value="">{t('Şube seçin')}</option>
          {branches.map(b => <option key={b.id} value={b.id}>{branchLabel(b)}</option>)}
        </TextField>
      </Stack>
    </Box>
    <ErrorAlert error={list.error ?? (id ? installs.error ?? policy.error : null)} />
    {list.isSuccess && !branches.length && <Alert severity="info">{t('Henüz yönetebileceğiniz bir şube yok.')}</Alert>}
    {!writable && <Alert severity="info">{t('Bu oturumda Market salt okunur.')}</Alert>}
    <Box>
      <Tabs data-tour="c-market-bolumler" value={tab} variant="scrollable" scrollButtons="auto" aria-label={t('Market bölümleri')}
        onChange={(_, next) => { setTab(next); setCategory(''); }} sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => (
          <Tab key={key} value={key} label={t(tabs[key])} disabled={(key === 'installed' || key === 'updates') && !snapshot} />
        ))}
      </Tabs>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
        <TextField data-tour="c-market-ara" size="small" label={t('Markette ara')} placeholder={t('Modül veya entegrasyon adı')} type="search" value={term}
          sx={{ flex: 1 }} onChange={e => setTerm(e.target.value)}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> } }} />
      </Stack>
      <CategoryChips chips={chips} total={searched.length} value={category} onChange={setCategory} />
    </Box>
    {!!recommended.data?.items.length && tab === 'all' && !term && !category && <Box component="section" aria-labelledby="market-oneri"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
      <Typography id="market-oneri" component="h2" variant="subtitle1" fontWeight={700}>{t('Kullanımınıza göre önerilen')}</Typography>
      <Typography variant="caption" color="text.secondary">{t('Son {gun} günün kayıtlarından hesaplanır; satın alma yalnız sizin onayınızla olur.', { gun: recommended.data.windowDays })}</Typography>
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', m: 0, mt: 1, p: 0 }}>
        {recommended.data.items.map(r => <Stack component="li" key={r.key} direction={{ xs: 'column', sm: 'row' }} gap={1}
          alignItems={{ sm: 'center' }} justifyContent="space-between">
          <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={600}>{r.label}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{r.reason}</Typography>
          </Box>
          {items.some(i => i.key === r.key) && <Button size="small" variant="outlined" sx={{ flexShrink: 0 }}
            aria-label={t('{ad} ayrıntılarını aç', { ad: r.label })} onClick={() => open(r.key)}>{t('İncele')}</Button>}
        </Stack>)}
      </Stack>
    </Box>}
    {!matches.length && <EmptyState title={tab === 'updates' && !updates.length ? t('Listelenecek güncelleme yok.') :
      tab === 'installed' && !installed.size ? t('Bu şubede kayıtlı kurulum yok.') : t('Aramanızla eşleşen ürün yok.')}
      action={(!!term || !!category) && <Button onClick={() => { setTerm(''); setCategory(''); }}>{t('Filtreleri temizle')}</Button>} />}
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%, 286px),1fr))', gap: 2 }}>
      {matches.map(item => {
        const Icon = icons[item.key] ?? ExtensionOutlined;
        const integration = item.kind === 'integration';
        return <Card key={item.key} variant="outlined" sx={{ display: 'flex', '&:focus-within': { borderColor: ds.accent }, '&:hover': { borderColor: ds.controlLine } }}>
          <CardActionArea aria-label={t('{ad} ayrıntıları', { ad: item.label })} onClick={() => open(item.key)} sx={{
            display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', p: 2,
            minHeight: 226, gap: 1.5, overflowWrap: 'anywhere', '&.Mui-focusVisible': { outlineOffset: -3 } }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
              <Box sx={{ bgcolor: integration ? ds.accentSoft : ds.surface2, color: integration ? ds.accent : ds.ink,
                width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon /></Box>
              <Chip size="small" label={status(item)} variant="outlined"
                color={item.status === 'unverified' || updates.includes(item) ? 'warning' : 'default'} />
            </Stack>
            <Box sx={{ flexGrow: 1 }}>
              <Typography variant="caption" color="text.secondary">{item.category}</Typography>
              <Typography component="h2" variant="h6" fontWeight={700}>{item.label}</Typography>
              {item.descriptionRevision != null && <Typography variant="caption" color="text.secondary">
                {t('Şube açıklaması · Sürüm {surum}', { surum: item.descriptionRevision })}
              </Typography>}
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, display: '-webkit-box', WebkitLineClamp: 4,
                WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{item.description}</Typography>
              {!integration && pagesSummary(pagesOpenedBy(item.key, access)) && <Typography variant="caption" color="text.secondary"
                component="p" sx={{ mt: 0.75 }}>
                {t('Açtığı sayfalar:')}{' '}{pagesSummary(pagesOpenedBy(item.key, access))}
              </Typography>}
            </Box>
            <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
              <Typography variant="body2" fontWeight={600}>
                {item.standard ? t('Standart abonelikte') : item.monthlyKurus === null ? t('Modüle dahil') : t('{tutar} / şube / ay + KDV', { tutar: fmtMoney(item.monthlyKurus) })}
              </Typography>
              <ChevronRight fontSize="small" />
            </Stack>
          </CardActionArea>
        </Card>;
      })}
    </Box>
    <Typography variant="caption" color="text.secondary">
      {t('Katalog {surum} · Entegrasyon kurulumu sağlayıcı bağlantısını doğrulamaz. Dış hizmet ücretleri ayrıca uygulanabilir.', { surum: data.version })}
    </Typography>
    {detail && <MarketDetails key={id + detail.key} item={detail} catalog={data} branch={branch} policy={current}
      ready={!!snapshot && !!current && !loading && !catalog.isFetching} record={installed.get(detail.key)}
      writable={writable} close={() => open('')} />}
  </Stack>;
}
