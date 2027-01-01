/**
 * Promosyonlar (POS-4, POS-4b): happy hour, süreli indirim, "X alana Y
 * indirimli" kampanya, "X al Y öde", kampanya koşulları; otomatik, elle
 * seçilen ya da kupon kodlu. Listede durum (etkin / başlamasına kalan /
 * bitti / pasif / arşivde), tek dokunuşla aç-kapa, kullanım sayacı ve ciro
 * etkisi, bitmiş promosyonun özeti, günlük kullanım ayrıntısı ve sürükleyerek
 * (ya da klavyeyle) öncelik sırası. Arşiv ve onaylı silme.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  TextField,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { LOYALTY_ALL } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { canAny } from '../../../lib/permissions';
import { usePosMenu } from '../../../lib/posPanel';
import {
  APPLY_MODE_LABEL,
  conditionText,
  type PromoKind,
  PROMO_KINDS,
  effectText,
  WEEKDAYS,
  draftOf,
  EMPTY_DRAFT,
  type PromoDraft,
  promoSummary,
  PROMO_TEMPLATES,
  type Promotion,
  type PromoDaySummary,
  POS_PROMOS_INVALIDATE,
  startsInText,
  trDate,
  type UsageStats,
  zonedOf,
  usePosPromotions,
  usePromoSummary,
} from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { CHOSEN_TITLE, useChosenMembers } from '../loyalty/chosenMembers';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { CouponsDialog } from './PromotionCoupons';
import { PromotionDialog } from './PromotionEditor';
import { draggingSx, useSortable } from './Sortable';
import { t as translate, tx, currentLocale } from '../../../i18n';

type Editing = { id: string | null; draft: PromoDraft; title: string };
type Period = 'last30' | 'allTime';

/** Liste durumu: sunucunun `status` alanı; eski yanıtta etkin/aktif bayrağından. */
function statusOf(p: Promotion) {
  if (p.status) return p.status;
  if (p.archived) return 'ARCHIVED';
  if (!p.active) return 'INACTIVE';
  return p.activeNow ? 'ACTIVE' : 'SCHEDULED';
}

function StatusChip({ p }: { p: Promotion }) {
  const s = statusOf(p);
  switch (s) {
    case 'ACTIVE':
      return <StatusBadge status="ahead" label={translate('Etkin şimdi')} />;
    case 'SCHEDULED':
      return <StatusBadge status="info" label={startsInText(p.startsInMinutes) ?? translate('Şu an saat/gün dışında')} />;
    case 'ENDED':
      return <StatusBadge status="locked" label={translate('Bitti')} />;
    case 'INACTIVE':
      return <StatusBadge status="behind" label={translate('Pasif')} />;
    case 'ARCHIVED':
      return <StatusBadge status="locked" label={translate('Arşivde')} />;
  }
}

type View = 'ALL' | PromoKind;
const views = { ALL: tx('Tümü'), CAMPAIGN: tx('Kampanyalar'), HAPPY_HOUR: tx('Happy Hour'), TIMED: tx('Süreli indirimler') };
const emptyTitles = { ALL: tx('Henüz promosyon yok'), CAMPAIGN: tx('Henüz kampanya yok'), HAPPY_HOUR: tx('Henüz Happy Hour yok'), TIMED: tx('Henüz süreli indirim yok') };

function KindBadges({ p }: { p: Promotion }) {
  if (p.kind === 'HAPPY_HOUR') {
    const days = p.schedule?.length ? p.schedule.map(s => s.weekday) : p.weekdays;
    return <>
      <StatusBadge status="info" label={effectText(p)} />
      {WEEKDAYS.filter(w => !days.length || days.includes(w.n)).map(w => <StatusBadge key={w.n} status="ontrack" label={w.short} />)}
    </>;
  }
  if (p.kind !== 'TIMED') return null;
  return <>
    {p.display && <StatusBadge status="info" label={p.display.period} />}
    {!!p.itemIds.length && <StatusBadge status="ontrack" label={translate('Ürün · ') + p.itemIds.length} />}
    {!!p.categoryIds.length && <StatusBadge status="ontrack" label={translate('Kategori · ') + p.categoryIds.length} />}
    {!p.itemIds.length && !p.categoryIds.length && <StatusBadge status="ontrack" label={translate('Tüm ürünler')} />}
  </>;
}

export function PosPromotionsPage() {
  const ds = useDs();
  const { units, businessId: initialBusiness } = usePosBusiness();
  const [params, setParams] = useSearchParams();
  const businessId = units.businesses.find(b => b.id === params.get('isletme'))?.id ?? initialBusiness;
  const detailId = params.get('ayrinti');
  const [view, setView] = useState<View>('ALL');
  const [listing, setListing] = useState('priority');
  const [deleting, setDeleting] = useState<Promotion | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/pos/ops/promotions/${id}`), POS_PROMOS_INVALIDATE);
  const [showArchived, setShowArchived] = useState(false);
  const { data: access } = useAccess();
  const promos = usePosPromotions(businessId, showArchived || !!detailId);
  const menu = usePosMenu(businessId);
  const [period, setPeriod] = useState<Period>('last30');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archiving, setArchiving] = useState<Promotion | null>(null);
  const [detail, setDetail] = useState<Promotion | null>(null);
  const [coupons, setCoupons] = useState<Promotion | null>(null);
  const patch = useAccountMutation((api, v: { id: string; active?: boolean; archived?: boolean }) => api.patch(`/pos/ops/promotions/${v.id}`, { ...(v.active !== undefined ? { active: v.active } : {}), ...(v.archived !== undefined ? { archived: v.archived } : {}) }), POS_PROMOS_INVALIDATE);
  const order = useAccountMutation((api, ids: string[]) => api.put('/pos/ops/promotions/order', { businessId, ids }), POS_PROMOS_INVALIDATE);
  const names = useMemo(() => new Map<string, string>([...(menu.data?.categories ?? []).map((c) => [c.id, c.name] as const), ...(menu.data?.items ?? []).map((i) => [i.id, i.name] as const)]), [menu.data]);

  const data = promos.data && promos.data.business.id === businessId ? promos.data : undefined;
  const all = data?.promotions ?? [];
  // Üye koşulunu bilen sunucu alanı her kampanyada döner; liste boşken bilinemez, seçim yapılırsa sunucu söyler.
  const inApp = moduleOn(access, 'LOYALTY') && all.every((p) => p.app);
  const canUpload = canAny(access, ['MOBILE_CONTENT', 'MOBILE_NOTIFY']);
  const personal = canAny(access, LOYALTY_ALL) && moduleOn(access, 'LOYALTY') && all.every((p) => p.memberIds);
  const live = useMemo(() => all.filter((p) => !p.archived), [all]);
  const canReorder = view === 'ALL' && listing === 'priority';
  const visible = (rows: Promotion[]) => {
    const filtered = rows.filter(p => view === 'ALL' || p.kind === view);
    if (listing === 'priority') return filtered;
    const direction = listing.endsWith('Desc') ? -1 : 1;
    return filtered.sort((a, b) => {
      const name = a.name.localeCompare(b.name, 'tr');
      if (listing.startsWith('name')) return direction * name;
      const start = (a.startsAt ? Date.parse(a.startsAt) : -Infinity) - (b.startsAt ? Date.parse(b.startsAt) : -Infinity);
      const end = (a.endsAt ? Date.parse(a.endsAt) : Infinity) - (b.endsAt ? Date.parse(b.endsAt) : Infinity);
      return direction * (start || end) || name;
    });
  };
  const archived = visible(all.filter(p => p.archived));
  const sort = useSortable({ items: live, getId: (p) => p.id, getLabel: (p) => p.name, onReorder: (ids) => order.mutateAsync(ids), disabled: patch.isPending || !canReorder });
  const shown = visible(sort.ordered);

  // Üye raporundan gelindi: üyeleri seçili, bir ay geçerli, kişi başına bir kez taslak. Oranı işletme yazar.
  const chosen = useChosenMembers(businessId);
  const [taken, setTaken] = useState(false);
  const canTake = !!chosen && !taken && !!data && personal && menu.data?.business.id === businessId;
  useEffect(() => {
    if (!canTake || !chosen) return;
    setTaken(true);
    const day = (after: number) => trDate(zonedOf(new Date(Date.now() + after * 86_400_000).toISOString(), data?.business.timezone).date);
    setEditing({ id: null, title: translate('Promosyon ekle'), draft: { ...EMPTY_DRAFT, name: translate(CHOSEN_TITLE[chosen.reason]), members: chosen.members, customerLimitMode: 'ONCE', startDate: day(0), endDate: day(29) } });
  }, [canTake, chosen, data]);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const menuData = menu.data && menu.data.business.id === businessId ? menu.data : undefined;
  const ready = !!data && !!menuData;
  const tz = data?.business.timezone;
  const liveNow = shown.filter((p) => statusOf(p) === 'ACTIVE').length;
  const open = (p: Promotion | null, draft: PromoDraft, title: string) => setEditing({ id: p?.id ?? null, draft, title });

  const add = () => {
    const template = view === 'HAPPY_HOUR' ? 'happy-hour' : view === 'TIMED' ? 'timed' : null;
    const draft = PROMO_TEMPLATES.find(t => t.key === template)?.draft(new Date(), tz) ?? EMPTY_DRAFT;
    open(null, draft, view === 'ALL' ? translate('Promosyon ekle') : translate('{tur} ekle', { tur: translate(PROMO_KINDS[view]) }));
  };

  if (detailId) {
    const p = all.find(x => x.id === detailId);
    return <Stack spacing={2}>
      <Box><Button onClick={() => setParams(businessId ? { isletme: businessId } : {})}>{translate('← Promosyonlara dön')}</Button></Box>
      {promos.isError || menu.isError ? <ErrorAlert error={promos.error ?? menu.error} /> :
        businessId && !ready ? <Loading /> : !p ? <EmptyState title={translate('Promosyon bulunamadı')} /> : <>
          <PageHeader title={p.name} subtitle={p.description || p.display?.period} action={!p.archived &&
            <Button variant="contained" onClick={() => open(p, draftOf(p, tz), translate('{ad} promosyonu', { ad: p.name }))}>{translate('Düzenle')}</Button>} />
          <SectionCard title={translate('Koşullar')} subtitle={promoSummary(p, names)}>
            <Stack spacing={1.5}>
              {p.conditions?.map((c, i) => <Box key={i}>
                <Typography fontWeight={600}>{c.title}</Typography>
                <Typography>{conditionText(c, names)}</Typography>
              </Box>)}
              <Typography>{p.branchIds.length ? menuData?.branches.filter(b => p.branchIds.includes(b.id)).map(b => b.name).join(', ') : translate('Tüm şubeler')}</Typography>
              {p.display && <Typography>{p.display.period} · {p.display.days} · {p.display.hours}</Typography>}
              <Typography>{translate('Öncelik {n}', { n: p.priority })} · {p.stackable ? translate('Birleştirilebilir') : translate('Tek başına uygulanır')}</Typography>
              <UsageLine p={p} period="allTime" />
            </Stack>
          </SectionCard>
          {editing && menuData && data && businessId && <PromotionDialog menu={menuData} businessId={businessId} timezone={data.business.timezone} promotionId={editing.id} initial={editing.draft} title={editing.title} personal={personal} inApp={inApp} canUpload={canUpload} onClose={() => setEditing(null)} />}
        </>}
    </Stack>;
  }

  const row = (p: Promotion, sortable: boolean) => (
    <Card key={p.id} component="li" variant="outlined" aria-label={p.name} {...(sortable ? sort.rowProps(p) : {})} sx={{ p: 1.5, borderColor: statusOf(p) === 'ACTIVE' ? ds.good : undefined, ...draggingSx }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'flex-start' }}>
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ minWidth: 0, flex: 1 }}>
          {sortable && <Box sx={{ flexShrink: 0 }}>{sort.handle(p)}</Box>}
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography fontWeight={700}>{p.name}</Typography>
              {p.kind && <StatusBadge status="ontrack" label={translate(PROMO_KINDS[p.kind])} />}
              <KindBadges p={p} />
              <StatusChip p={p} />
              {p.applyMode && p.applyMode !== 'AUTO' && <StatusBadge status="ontrack" label={p.applyMode === 'COUPON' && p.couponCode ? translate('Kupon: {couponCode}', { couponCode: p.couponCode }) : p.couponKind === 'SINGLE' ? translate('Tek kullanımlık kodlar') : translate(APPLY_MODE_LABEL[p.applyMode])} />}
              <StatusBadge status="ontrack" label={translate('Öncelik {priority}', { priority: p.priority })} />
              {p.stackable && <StatusBadge status="ontrack" label={translate('Birleştirilebilir')} />}
            </Stack>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {promoSummary(p, names)}
            </Typography>
            {p.display && (p.schedule ?? []).length > 0 && (
              <Typography variant="body2" sx={{ color: ds.ink2 }}>
                {translate('Program: {saatler}', { saatler: p.display.hours })}
              </Typography>
            )}
            {p.effectType === 'CONDITIONS' &&
              (p.conditions ?? []).map((c, i) => (
                <Typography key={i} variant="body2" sx={{ color: ds.ink2 }}>
                  {c.title}: {conditionText(c, names)}
                </Typography>
              ))}
            {p.description && (
              <Typography variant="body2" color="text.secondary">
                {p.description}
              </Typography>
            )}
            <UsageLine p={p} period={period} />
            {p.endSummary && (
              <Alert severity="info" icon={false} sx={{ mt: 1, py: 0.25 }} aria-label={translate('{name} özeti', { name: p.name })}>
                <Typography sx={{ fontSize: 13 }}>
                  <strong>{translate('Bitti — özet:')}</strong> {translate('{adisyon} adisyon, {adet} adet, {indirim} indirim, {ciro} ciro.', { adisyon: p.endSummary.tickets.toLocaleString(currentLocale()), adet: p.endSummary.items.toLocaleString(currentLocale()), indirim: fmtMoney(p.endSummary.discount), ciro: fmtMoney(p.endSummary.revenue) })}
                </Typography>
              </Alert>
            )}
            {p.updatedByName && p.updatedAt && (
              <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>
                {translate('Son değişiklik: {kisi}, {tarih}', { kisi: p.updatedByName, tarih: fmtDateTime(p.updatedAt) })}
              </Typography>
            )}
          </Box>
        </Stack>
        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ maxWidth: { md: 360 }, justifyContent: { md: 'flex-end' } }}>
          {p.archived ? (
            <Button disabled={patch.isPending} onClick={() => patch.mutate({ id: p.id, archived: false })} aria-label={translate('{name} promosyonunu arşivden çıkar', { name: p.name })} sx={{ minHeight: 44 }}>
              {translate('Arşivden çıkar')}
            </Button>
          ) : (
            <>
              <FormControlLabel
                control={<Switch checked={p.active} disabled={patch.isPending} onChange={(e) => patch.mutate({ id: p.id, active: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{name}: etkin', { name: p.name }) } }} />}
                label={p.active ? translate('Aktif') : translate('Pasif')}
                sx={{ mr: 0.5, minHeight: 44 }}
              />
              <Button onClick={() => open(p, draftOf(p, tz), translate('{ad} promosyonu', { ad: p.name }))} aria-label={translate('{name} promosyonunu düzenle', { name: p.name })} sx={{ minHeight: 44 }}>
                {translate('Düzenle')}
              </Button>
              <Button onClick={() => open(null, { ...draftOf(p, tz), name: translate('{ad} (kopya)', { ad: p.name }), couponCode: '' }, translate('Promosyon ekle'))} aria-label={translate('{name} promosyonunu kopyala', { name: p.name })} sx={{ minHeight: 44 }}>
                {translate('Kopyala')}
              </Button>
              <Button
                color="error"
                onClick={() => {
                  patch.reset();
                  setArchiving(p);
                }}
                aria-label={translate('{name} promosyonunu arşivle', { name: p.name })}
                sx={{ minHeight: 44 }}
              >
                {translate('Arşivle')}
              </Button>
            </>
          )}
          {p.couponKind === 'SINGLE' && (
            <Button variant="outlined" onClick={() => setCoupons(p)} aria-label={translate('{name} kodları', { name: p.name })} sx={{ minHeight: 44 }}>
              {translate('Kodlar')}
            </Button>
          )}
          <Button onClick={() => setParams({ isletme: businessId!, ayrinti: p.id })} aria-label={p.name + translate(' koşulları')} sx={{ minHeight: 44 }}>
            {translate('Koşullar')}
          </Button>
          <Button color="error" onClick={() => { remove.reset(); setDeleting(p); }} aria-label={p.name + translate(' kalıcı sil')} sx={{ minHeight: 44 }}>
            {translate('Kalıcı sil')}
          </Button>
          <Button onClick={() => setDetail(p)} aria-label={translate('{name} günlük kullanım', { name: p.name })} sx={{ minHeight: 44 }}>
            {translate('Günlük kullanım')}
          </Button>
        </Stack>
      </Stack>
    </Card>
  );

  return (
    <>
      <PageHeader
        title={translate('Promosyonlar')}
        subtitle={translate('Saatli, süreli ve ürüne bağlı indirimler; otomatik, kasiyerin seçtiği ya da kupon kodlu. Onay istemez; kalemde hangi promosyonun neden uygulandığı (ya da uygulanmadığı) görünür.')}
        action={
          businessId && (
            <Button variant="contained" startIcon={<AddIcon />} disabled={!ready} onClick={add} sx={{ whiteSpace: 'nowrap', flexShrink: 0, minHeight: 44 }}>
              {view === 'ALL' ? translate('Promosyon ekle') : translate('{tur} ekle', { tur: translate(PROMO_KINDS[view]) })}
            </Button>
          )
        }
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center">
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={id => setParams({ isletme: id })} />
            <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={translate('Arşivi göster')} sx={{ minHeight: 44 }} />
            <ToggleButtonGroup exclusive size="small" value={period} onChange={(_, v: Period | null) => v && setPeriod(v)} aria-label={translate('Kullanım dönemi')}>
              <ToggleButton value="last30" sx={{ minHeight: 44 }}>
                {translate('Son 30 gün')}
              </ToggleButton>
              <ToggleButton value="allTime" sx={{ minHeight: 44 }}>
                {translate('Tüm zamanlar')}
              </ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <ToggleButtonGroup data-tour="pos-promo-gorunum" exclusive size="small" value={view} onChange={(_, v: View | null) => v && setView(v)} aria-label={translate('Promosyon görünümü')} sx={{ flexWrap: 'wrap' }}>
              {Object.entries(views).map(([key, label]) => <ToggleButton key={key} value={key}>{translate(label)}</ToggleButton>)}
            </ToggleButtonGroup>
            <TextField select size="small" label={translate('Liste sırası')} value={listing} onChange={e => setListing(e.target.value)} sx={{ minWidth: 210 }}>
              <MenuItem value="priority">{translate('Öncelik')}</MenuItem>
              <MenuItem value="name">{translate('Başlık A–Z')}</MenuItem>
              <MenuItem value="nameDesc">{translate('Başlık Z–A')}</MenuItem>
              <MenuItem value="date">{view === 'TIMED' ? translate('Dönem artan') : translate('Tarih artan')}</MenuItem>
              <MenuItem value="dateDesc">{view === 'TIMED' ? translate('Dönem azalan') : translate('Tarih azalan')}</MenuItem>
            </TextField>
          </Stack>
          {promos.isError || menu.isError ? (
            <ErrorAlert error={promos.error ?? menu.error} onRetry={() => void (promos.isError ? promos.refetch() : menu.refetch())} />
          ) : !ready ? (
            <Loading label={translate('Promosyonlar yükleniyor')} />
          ) : (
            <Stack spacing={2}>
              {view === 'ALL' && <SectionCard title={translate('Hazır şablonlar')} subtitle={translate('Bir şablonla başlayın; ürünleri ve değerleri düzenleyip kaydedin.')}>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {PROMO_TEMPLATES.map((t) => (
                    <Tooltip key={t.key} title={t.hint}>
                      <Button variant="outlined" onClick={() => open(null, t.draft(new Date(), tz), translate('Promosyon ekle: {sablon}', { sablon: t.label }))} aria-label={translate('Şablon: {label}', { label: t.label })} sx={{ minHeight: 44 }}>
                        {t.label}
                      </Button>
                    </Tooltip>
                  ))}
                </Stack>
              </SectionCard>}
              <ErrorAlert error={archiving ? null : (patch.error ?? order.error)} />
              {liveNow > 0 && (
                <Typography role="status" sx={{ fontSize: 13, color: ds.ink2 }}>
                  {translate('Şu an {n} promosyon geçerli ({saatDilimi} saatine göre).', { n: liveNow, saatDilimi: data.business.timezone })}
                </Typography>
              )}
              {shown.length === 0 ? (
                <EmptyState
                  title={translate(emptyTitles[view])}
                  text={view === 'ALL' ? translate('Yukarıdaki şablonlardan biriyle başlayın.') : translate('Üstteki ekleme düğmesiyle ilk kaydı oluşturun.')}
                />
              ) : (
                <>
                  {sort.live}
                  {canReorder ? <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('Yukarıdaki önce değerlendirilir. Sırayı tutamaktan sürükleyerek ya da tutamağa odaklanıp Boşluk ve oklarla değiştirin.')}</Typography> : <Typography variant="body2">{translate('Liste sırası uygulama önceliğini değiştirmez.')}</Typography>}
                  <Stack component="ul" spacing={1.5} aria-label={view === 'ALL' ? translate('Promosyonlar') : translate(views[view])} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                    {shown.map((p) => row(p, canReorder && live.length > 1))}
                  </Stack>
                </>
              )}
              {showArchived && (
                <SectionCard title={translate('Arşivdeki promosyonlar')} subtitle={translate('Satış ekranında uygulanmaz. Arşivden çıkarınca pasif ya da etkin haliyle geri gelir.')}>
                  {archived.length === 0 ? (
                    <EmptyState title={translate('Arşivde promosyon yok')} />
                  ) : (
                    <Stack component="ul" spacing={1.5} aria-label={translate('Arşivdeki promosyonlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                      {archived.map((p) => row(p, false))}
                    </Stack>
                  )}
                </SectionCard>
              )}
              <Alert severity="info" icon={false}>
                <Typography sx={{ fontSize: 13 }}>
                  {translate('Nasıl uygulanır: öncelik yüksek olan önce değerlendirilir. Birleştirilemeyen promosyon başka promosyon almış kaleme uygulanmaz. Elle indirim ya da ikram yapılmış kalem promosyon almaz. Kalem promosyonu kalemin sipariş saatine, adisyon promosyonu o anki saate bakar; gece yarısını aşan saat aralığı (ör. 22:00–02:00) başladığı günün sayılır. Kullanım ve ciro ödenmiş adisyonlardan sayılır.')}
                </Typography>
              </Alert>
            </Stack>
          )}
        </>
      )}
      {editing && menuData && data && businessId && (
        <PromotionDialog menu={menuData} businessId={businessId} timezone={data.business.timezone} promotionId={editing.id} initial={editing.draft} title={editing.title} personal={personal} inApp={inApp} canUpload={canUpload} onClose={() => setEditing(null)} />
      )}
      {coupons && data && <CouponsDialog promotion={coupons} timezone={data.business.timezone} onClose={() => setCoupons(null)} />}
      {detail && <SummaryDialog promotion={detail} onClose={() => setDetail(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Promosyonu kalıcı sil')}
        text={deleting ? translate('{name} kalıcı olarak silinsin mi? Bu işlem geri alınamaz. Geçmiş satışlarda promosyonun adı ve indirim tutarı korunur.', { name: deleting.name }) : ''}
        confirmLabel={translate('Kalıcı sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
      <ConfirmDialog
        open={!!archiving}
        title={translate('Promosyonu arşivle')}
        text={archiving ? translate('{name} arşivlensin mi? Satış ekranında artık uygulanmaz; geçmiş adisyonlar değişmez. "Arşivi göster" ile görüp arşivden çıkarabilirsiniz.', { name: archiving.name }) : ''}
        confirmLabel={translate('Arşivle')}
        danger
        busy={patch.isPending}
        error={patch.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && patch.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
      />
    </>
  );
}

const diffText = (v: number | null) => (v === null ? null : translate('ort. sepet {fark}', { fark: `${v >= 0 ? '+' : '−'}${fmtMoney(Math.abs(v))}` }));

function UsageLine({ p, period }: { p: Promotion; period: Period }) {
  const ds = useDs();
  const s: UsageStats | undefined = p.stats?.[period];
  const u = p.usage;
  if (!s && !u) return null;
  const parts = s
    ? s.tickets
      ? [translate('{n} adisyon', { n: s.tickets.toLocaleString(currentLocale()) }), translate('{n} adet', { n: s.items.toLocaleString(currentLocale()) }), translate('{tutar} indirim', { tutar: fmtMoney(s.discount) }), translate('{tutar} ciro', { tutar: fmtMoney(s.revenue) }), diffText(s.avgBasketDiff)].filter(Boolean)
      : [translate('kullanılmadı')]
    : [];
  return (
    <Typography sx={{ fontSize: 12.5, color: ds.ink2, mt: 0.5 }} aria-label={translate('{name} kullanımı', { name: p.name })}>
      {s && (period === 'last30' ? translate('Son 30 gün: {ozet}', { ozet: parts.join(' · ') }) : translate('Tüm zamanlar: {ozet}', { ozet: parts.join(' · ') }))}
      {u && u.limit !== null ? `${s ? ' · ' : ''}${translate('Kullanım {kullanilan} / {sinir} ({kalan} kaldı)', { kullanilan: u.used.toLocaleString(currentLocale()), sinir: u.limit.toLocaleString(currentLocale()), kalan: (u.left ?? 0).toLocaleString(currentLocale()) })}` : ''}
    </Typography>
  );
}

/** Kişiye özel kampanyanın sonucu: seçilen üyeler öncesine göre ne kadar geldi, ne harcadı. */
function MemberEffectView({ effect }: { effect: NonNullable<PromoDaySummary['memberEffect']> }) {
  const ds = useDs();
  const title = translate('Seçilen üyeler kampanyadan sonra');
  if ('readyOn' in effect) {
    return <Typography variant="body2" sx={{ color: ds.ink2 }}>{translate('Üyelerin önceki ve sonraki gelişi, ilk hafta dolunca {gun} günü burada karşılaştırılır.', { gun: fmtDate(effect.readyOn) })}</Typography>;
  }
  const n = (v: number) => v.toLocaleString(currentLocale());
  const money = (v: number | null) => (v === null ? '' : fmtMoney(v));
  const rows: [string, string, string][] = [
    [translate('Gelen üye'), n(effect.cameBefore), n(effect.came)],
    [translate('Geliş'), n(effect.visitsBefore), n(effect.visits)],
    ...(effect.spend === null ? [] : [[translate('Harcanan tutar'), money(effect.spendBefore), money(effect.spend)] as [string, string, string]]),
  ];
  const o = effect.others;
  const change = o && Math.round(((o.visits - o.visitsBefore) / o.visitsBefore) * 100);
  return (
    <Box component="section" aria-label={title}>
      <Typography variant="subtitle2" component="h3">{title}</Typography>
      {effect.members === 0 ? (
        <Typography variant="body2" sx={{ color: ds.ink2 }}>{translate('Seçilen üyelerin hepsi yeni; karşılaştıracak önceki dönem yok.')}</Typography>
      ) : (
        <>
          <Typography variant="body2" sx={{ color: ds.ink2 }}>{translate('{uye} üye; kampanyanın ilk {gun} günü, öncesindeki {gun} günle.', { uye: n(effect.members), gun: effect.days })}</Typography>
          <Box component="table" aria-label={title} sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, my: 1, '& td, & th': { py: 0.5, px: 0.75, borderBottom: `1px solid ${ds.line}`, textAlign: 'right' }, '& th:first-of-type': { textAlign: 'left', fontWeight: 400 } }}>
            <thead>
              <tr><th aria-hidden /><th scope="col">{translate('Kampanyadan önce')}</th><th scope="col">{translate('Kampanyadan sonra')}</th></tr>
            </thead>
            <tbody>
              {rows.map(([label, before, after]) => <tr key={label}><th scope="row">{label}</th><td>{before}</td><td>{after}</td></tr>)}
            </tbody>
          </Box>
          <Typography variant="body2">
            {[
              translate('Bu sürede verilen indirim {tutar}.', { tutar: fmtMoney(effect.discount) }),
              change === null ? null : change > 0 ? translate('Öteki üyelerin gelişi aynı sürede %{n} arttı.', { n: change }) : change < 0 ? translate('Öteki üyelerin gelişi aynı sürede %{n} azaldı.', { n: -change }) : translate('Öteki üyelerin gelişi aynı sürede değişmedi.'),
              effect.fresh ? translate('{n} üye yeni olduğu için karşılaştırılmadı.', { n: effect.fresh }) : null,
            ].filter(Boolean).join(' ')}
          </Typography>
          <Typography variant="caption" sx={{ color: ds.ink2 }}>{translate('Üye listesinin bugünkü hâliyle hesaplanır; artışın tek nedeni kampanya olmayabilir.')}</Typography>
        </>
      )}
    </Box>
  );
}

/** Günlük kullanım (son 30 gün): GET :id/summary. */
function SummaryDialog({ promotion, onClose }: { promotion: Promotion; onClose(): void }) {
  const ds = useDs();
  const q = usePromoSummary(promotion.id, 30);
  const days = q.data?.days ?? [];
  const max = Math.max(1, ...days.map((d) => d.discount));
  const total = days.reduce((a, d) => ({ tickets: a.tickets + d.tickets, discount: a.discount + d.discount, revenue: a.revenue + d.revenue }), { tickets: 0, discount: 0, revenue: 0 });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-promo-summary-title">
      <DialogTitle id="pos-promo-summary-title">{translate('{promosyon}: günlük kullanım', { promosyon: promotion.name })}</DialogTitle>
      <DialogContent dividers>
        {q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <Loading label={translate('Günlük kullanım yükleniyor')} />
        ) : (
          <Stack spacing={1.5}>
            {q.data.promotion?.display && (
              <Typography variant="body2" sx={{ color: ds.ink2 }}>
                {translate('Dönem: {donem}', { donem: q.data.promotion.display.period })} · {q.data.promotion.display.days} · {q.data.promotion.display.hours}
              </Typography>
            )}
            {q.data.memberEffect && <MemberEffectView effect={q.data.memberEffect} />}
            {days.length === 0 ? (
              <EmptyState title={translate('Son {windowDays} günde kullanılmadı', { windowDays: q.data.windowDays })} text={translate('Promosyonun uygulandığı ödenmiş adisyon yok.')} />
            ) : (
              <>
                <Typography variant="body2">
                  {translate('Son {gun} gün: {adisyon} adisyon, {indirim} indirim, {ciro} ciro.', { gun: q.data.windowDays, adisyon: total.tickets.toLocaleString(currentLocale()), indirim: fmtMoney(total.discount), ciro: fmtMoney(total.revenue) })}
                </Typography>
                <Box component="table" aria-label={translate('Günlük kullanım')} sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, '& td, & th': { py: 0.5, px: 0.75, borderBottom: `1px solid ${ds.line}`, textAlign: 'right' }, '& th:first-of-type, & td:first-of-type': { textAlign: 'left' } }}>
                  <thead>
                    <tr>
                      <th>{translate('Gün')}</th>
                      <th>{translate('Adisyon')}</th>
                      <th>{translate('Adet')}</th>
                      <th>{translate('İndirim')}</th>
                      <th>{translate('Ciro')}</th>
                      <th aria-hidden />
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => (
                      <tr key={d.date}>
                        <td>{fmtDate(d.date)}</td>
                        <td>{d.tickets.toLocaleString(currentLocale())}</td>
                        <td>{d.items.toLocaleString(currentLocale())}</td>
                        <td>{fmtMoney(d.discount)}</td>
                        <td>{fmtMoney(d.revenue)}</td>
                        <td aria-hidden style={{ width: 80 }}>
                          <Box sx={{ height: 8, borderRadius: '4px', bgcolor: ds.accent, width: `${(d.discount / max) * 100}%`, ml: 'auto' }} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Box>
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          {translate('Kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
