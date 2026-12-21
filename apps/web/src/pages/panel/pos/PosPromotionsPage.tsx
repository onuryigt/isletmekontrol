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
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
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
  POS_PROMOS_INVALIDATE,
  startsInText,
  type UsageStats,
  usePosPromotions,
  usePromoSummary,
} from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { PromotionDialog } from './PromotionEditor';
import { draggingSx, useSortable } from './Sortable';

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
      return <StatusBadge status="ahead" label="Etkin şimdi" />;
    case 'SCHEDULED':
      return <StatusBadge status="info" label={startsInText(p.startsInMinutes) ?? 'Şu an saat/gün dışında'} />;
    case 'ENDED':
      return <StatusBadge status="locked" label="Bitti" />;
    case 'INACTIVE':
      return <StatusBadge status="behind" label="Pasif" />;
    case 'ARCHIVED':
      return <StatusBadge status="locked" label="Arşivde" />;
  }
}

type View = 'ALL' | PromoKind;
const views = { ALL: 'Tümü', CAMPAIGN: 'Kampanyalar', HAPPY_HOUR: 'Happy Hour', TIMED: 'Süreli indirimler' };
const emptyTitles = { ALL: 'Henüz promosyon yok', CAMPAIGN: 'Henüz kampanya yok', HAPPY_HOUR: 'Henüz Happy Hour yok', TIMED: 'Henüz süreli indirim yok' };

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
    {!!p.itemIds.length && <StatusBadge status="ontrack" label={'Ürün · ' + p.itemIds.length} />}
    {!!p.categoryIds.length && <StatusBadge status="ontrack" label={'Kategori · ' + p.categoryIds.length} />}
    {!p.itemIds.length && !p.categoryIds.length && <StatusBadge status="ontrack" label="Tüm ürünler" />}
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
  const promos = usePosPromotions(businessId, showArchived || !!detailId);
  const menu = usePosMenu(businessId);
  const [period, setPeriod] = useState<Period>('last30');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archiving, setArchiving] = useState<Promotion | null>(null);
  const [detail, setDetail] = useState<Promotion | null>(null);
  const patch = useAccountMutation((api, v: { id: string; active?: boolean; archived?: boolean }) => api.patch(`/pos/ops/promotions/${v.id}`, { ...(v.active !== undefined ? { active: v.active } : {}), ...(v.archived !== undefined ? { archived: v.archived } : {}) }), POS_PROMOS_INVALIDATE);
  const order = useAccountMutation((api, ids: string[]) => api.put('/pos/ops/promotions/order', { businessId, ids }), POS_PROMOS_INVALIDATE);
  const names = useMemo(() => new Map<string, string>([...(menu.data?.categories ?? []).map((c) => [c.id, c.name] as const), ...(menu.data?.items ?? []).map((i) => [i.id, i.name] as const)]), [menu.data]);

  const data = promos.data && promos.data.business.id === businessId ? promos.data : undefined;
  const all = data?.promotions ?? [];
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
    open(null, draft, view === 'ALL' ? 'Promosyon ekle' : PROMO_KINDS[view] + ' ekle');
  };

  if (detailId) {
    const p = all.find(x => x.id === detailId);
    return <Stack spacing={2}>
      <Box><Button onClick={() => setParams(businessId ? { isletme: businessId } : {})}>← Promosyonlara dön</Button></Box>
      {promos.isError || menu.isError ? <ErrorAlert error={promos.error ?? menu.error} /> :
        businessId && !ready ? <Loading /> : !p ? <EmptyState title="Promosyon bulunamadı" /> : <>
          <PageHeader title={p.name} subtitle={p.description || p.display?.period} action={!p.archived &&
            <Button variant="contained" onClick={() => open(p, draftOf(p, tz), p.name + ' promosyonu')}>Düzenle</Button>} />
          <SectionCard title="Koşullar" subtitle={promoSummary(p, names)}>
            <Stack spacing={1.5}>
              {p.conditions?.map((c, i) => <Box key={i}>
                <Typography fontWeight={600}>{c.title}</Typography>
                <Typography>{conditionText(c, names)}</Typography>
              </Box>)}
              <Typography>{p.branchIds.length ? menuData?.branches.filter(b => p.branchIds.includes(b.id)).map(b => b.name).join(', ') : 'Tüm şubeler'}</Typography>
              {p.display && <Typography>{p.display.period} · {p.display.days} · {p.display.hours}</Typography>}
              <Typography>Öncelik {p.priority} · {p.stackable ? 'Birleştirilebilir' : 'Tek başına uygulanır'}</Typography>
              <UsageLine p={p} period="allTime" />
            </Stack>
          </SectionCard>
          {editing && menuData && data && businessId && <PromotionDialog menu={menuData} businessId={businessId} timezone={data.business.timezone} promotionId={editing.id} initial={editing.draft} title={editing.title} onClose={() => setEditing(null)} />}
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
              {p.kind && <StatusBadge status="ontrack" label={PROMO_KINDS[p.kind]} />}
              <KindBadges p={p} />
              <StatusChip p={p} />
              {p.applyMode && p.applyMode !== 'AUTO' && <StatusBadge status="ontrack" label={p.applyMode === 'COUPON' && p.couponCode ? `Kupon: ${p.couponCode}` : APPLY_MODE_LABEL[p.applyMode]} />}
              <StatusBadge status="ontrack" label={`Öncelik ${p.priority}`} />
              {p.stackable && <StatusBadge status="ontrack" label="Birleştirilebilir" />}
            </Stack>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {promoSummary(p, names)}
            </Typography>
            {p.display && (p.schedule ?? []).length > 0 && (
              <Typography variant="body2" sx={{ color: ds.ink2 }}>
                Program: {p.display.hours}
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
              <Alert severity="info" icon={false} sx={{ mt: 1, py: 0.25 }} aria-label={`${p.name} özeti`}>
                <Typography sx={{ fontSize: 13 }}>
                  <strong>Bitti — özet:</strong> {p.endSummary.tickets.toLocaleString('tr-TR')} adisyon, {p.endSummary.items.toLocaleString('tr-TR')} adet, {fmtMoney(p.endSummary.discount)} indirim, {fmtMoney(p.endSummary.revenue)} ciro.
                </Typography>
              </Alert>
            )}
            {p.updatedByName && p.updatedAt && (
              <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>
                Son değişiklik: {p.updatedByName}, {fmtDateTime(p.updatedAt)}
              </Typography>
            )}
          </Box>
        </Stack>
        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ maxWidth: { md: 360 }, justifyContent: { md: 'flex-end' } }}>
          {p.archived ? (
            <Button disabled={patch.isPending} onClick={() => patch.mutate({ id: p.id, archived: false })} aria-label={`${p.name} promosyonunu arşivden çıkar`} sx={{ minHeight: 44 }}>
              Arşivden çıkar
            </Button>
          ) : (
            <>
              <FormControlLabel
                control={<Switch checked={p.active} disabled={patch.isPending} onChange={(e) => patch.mutate({ id: p.id, active: e.target.checked })} slotProps={{ input: { 'aria-label': `${p.name}: etkin` } }} />}
                label={p.active ? 'Aktif' : 'Pasif'}
                sx={{ mr: 0.5, minHeight: 44 }}
              />
              <Button onClick={() => open(p, draftOf(p, tz), `${p.name} promosyonu`)} aria-label={`${p.name} promosyonunu düzenle`} sx={{ minHeight: 44 }}>
                Düzenle
              </Button>
              <Button onClick={() => open(null, { ...draftOf(p, tz), name: `${p.name} (kopya)`, couponCode: '' }, 'Promosyon ekle')} aria-label={`${p.name} promosyonunu kopyala`} sx={{ minHeight: 44 }}>
                Kopyala
              </Button>
              <Button
                color="error"
                onClick={() => {
                  patch.reset();
                  setArchiving(p);
                }}
                aria-label={`${p.name} promosyonunu arşivle`}
                sx={{ minHeight: 44 }}
              >
                Arşivle
              </Button>
            </>
          )}
          <Button onClick={() => setParams({ isletme: businessId!, ayrinti: p.id })} aria-label={p.name + ' koşulları'} sx={{ minHeight: 44 }}>
            Koşullar
          </Button>
          <Button color="error" onClick={() => { remove.reset(); setDeleting(p); }} aria-label={p.name + ' kalıcı sil'} sx={{ minHeight: 44 }}>
            Kalıcı sil
          </Button>
          <Button onClick={() => setDetail(p)} aria-label={`${p.name} günlük kullanım`} sx={{ minHeight: 44 }}>
            Günlük kullanım
          </Button>
        </Stack>
      </Stack>
    </Card>
  );

  return (
    <>
      <PageHeader
        title="Promosyonlar"
        subtitle="Saatli, süreli ve ürüne bağlı indirimler; otomatik, kasiyerin seçtiği ya da kupon kodlu. Onay istemez; kalemde hangi promosyonun neden uygulandığı (ya da uygulanmadığı) görünür."
        action={
          businessId && (
            <Button variant="contained" startIcon={<AddIcon />} disabled={!ready} onClick={add} sx={{ whiteSpace: 'nowrap', flexShrink: 0, minHeight: 44 }}>
              {view === 'ALL' ? 'Promosyon ekle' : PROMO_KINDS[view] + ' ekle'}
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
            <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label="Arşivi göster" sx={{ minHeight: 44 }} />
            <ToggleButtonGroup exclusive size="small" value={period} onChange={(_, v: Period | null) => v && setPeriod(v)} aria-label="Kullanım dönemi">
              <ToggleButton value="last30" sx={{ minHeight: 44 }}>
                Son 30 gün
              </ToggleButton>
              <ToggleButton value="allTime" sx={{ minHeight: 44 }}>
                Tüm zamanlar
              </ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <ToggleButtonGroup data-tour="pos-promo-gorunum" exclusive size="small" value={view} onChange={(_, v: View | null) => v && setView(v)} aria-label="Promosyon görünümü" sx={{ flexWrap: 'wrap' }}>
              {Object.entries(views).map(([key, label]) => <ToggleButton key={key} value={key}>{label}</ToggleButton>)}
            </ToggleButtonGroup>
            <TextField select size="small" label="Liste sırası" value={listing} onChange={e => setListing(e.target.value)} sx={{ minWidth: 210 }}>
              <MenuItem value="priority">Öncelik</MenuItem>
              <MenuItem value="name">Başlık A–Z</MenuItem>
              <MenuItem value="nameDesc">Başlık Z–A</MenuItem>
              <MenuItem value="date">{view === 'TIMED' ? 'Dönem' : 'Tarih'} artan</MenuItem>
              <MenuItem value="dateDesc">{view === 'TIMED' ? 'Dönem' : 'Tarih'} azalan</MenuItem>
            </TextField>
          </Stack>
          {promos.isError || menu.isError ? (
            <ErrorAlert error={promos.error ?? menu.error} onRetry={() => void (promos.isError ? promos.refetch() : menu.refetch())} />
          ) : !ready ? (
            <Loading label="Promosyonlar yükleniyor" />
          ) : (
            <Stack spacing={2}>
              {view === 'ALL' && <SectionCard title="Hazır şablonlar" subtitle="Bir şablonla başlayın; ürünleri ve değerleri düzenleyip kaydedin.">
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {PROMO_TEMPLATES.map((t) => (
                    <Tooltip key={t.key} title={t.hint}>
                      <Button variant="outlined" onClick={() => open(null, t.draft(new Date(), tz), `Promosyon ekle: ${t.label}`)} aria-label={`Şablon: ${t.label}`} sx={{ minHeight: 44 }}>
                        {t.label}
                      </Button>
                    </Tooltip>
                  ))}
                </Stack>
              </SectionCard>}
              <ErrorAlert error={archiving ? null : (patch.error ?? order.error)} />
              {liveNow > 0 && (
                <Typography role="status" sx={{ fontSize: 13, color: ds.ink2 }}>
                  Şu an {liveNow} promosyon geçerli ({data.business.timezone} saatine göre).
                </Typography>
              )}
              {shown.length === 0 ? (
                <EmptyState
                  title={emptyTitles[view]}
                  text={view === 'ALL' ? 'Yukarıdaki şablonlardan biriyle başlayın.' : 'Üstteki ekleme düğmesiyle ilk kaydı oluşturun.'}
                />
              ) : (
                <>
                  {sort.live}
                  {canReorder ? <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>Yukarıdaki önce değerlendirilir. Sırayı tutamaktan sürükleyerek ya da tutamağa odaklanıp Boşluk ve oklarla değiştirin.</Typography> : <Typography variant="body2">Liste sırası uygulama önceliğini değiştirmez.</Typography>}
                  <Stack component="ul" spacing={1.5} aria-label={view === 'ALL' ? 'Promosyonlar' : views[view]} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                    {shown.map((p) => row(p, canReorder && live.length > 1))}
                  </Stack>
                </>
              )}
              {showArchived && (
                <SectionCard title="Arşivdeki promosyonlar" subtitle="Satış ekranında uygulanmaz. Arşivden çıkarınca pasif ya da etkin haliyle geri gelir.">
                  {archived.length === 0 ? (
                    <EmptyState title="Arşivde promosyon yok" />
                  ) : (
                    <Stack component="ul" spacing={1.5} aria-label="Arşivdeki promosyonlar" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                      {archived.map((p) => row(p, false))}
                    </Stack>
                  )}
                </SectionCard>
              )}
              <Alert severity="info" icon={false}>
                <Typography sx={{ fontSize: 13 }}>
                  Nasıl uygulanır: öncelik yüksek olan önce değerlendirilir. Birleştirilemeyen promosyon başka promosyon almış kaleme uygulanmaz. Elle indirim ya da ikram yapılmış kalem promosyon almaz. Kalem promosyonu kalemin sipariş saatine, adisyon promosyonu o anki saate
                  bakar; gece yarısını aşan saat aralığı (ör. 22:00–02:00) başladığı günün sayılır. Kullanım ve ciro ödenmiş adisyonlardan sayılır.
                </Typography>
              </Alert>
            </Stack>
          )}
        </>
      )}
      {editing && menuData && data && businessId && (
        <PromotionDialog menu={menuData} businessId={businessId} timezone={data.business.timezone} promotionId={editing.id} initial={editing.draft} title={editing.title} onClose={() => setEditing(null)} />
      )}
      {detail && <SummaryDialog promotion={detail} onClose={() => setDetail(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Promosyonu kalıcı sil"
        text={deleting ? `${deleting.name} kalıcı olarak silinsin mi? Bu işlem geri alınamaz. Geçmiş satışlarda promosyonun adı ve indirim tutarı korunur.` : ''}
        confirmLabel="Kalıcı sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
      <ConfirmDialog
        open={!!archiving}
        title="Promosyonu arşivle"
        text={archiving ? `${archiving.name} arşivlensin mi? Satış ekranında artık uygulanmaz; geçmiş adisyonlar değişmez. "Arşivi göster" ile görüp arşivden çıkarabilirsiniz.` : ''}
        confirmLabel="Arşivle"
        danger
        busy={patch.isPending}
        error={patch.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && patch.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
      />
    </>
  );
}

const diffText = (v: number | null) => (v === null ? null : `ort. sepet ${v >= 0 ? '+' : '−'}${fmtMoney(Math.abs(v))}`);

function UsageLine({ p, period }: { p: Promotion; period: Period }) {
  const ds = useDs();
  const s: UsageStats | undefined = p.stats?.[period];
  const u = p.usage;
  if (!s && !u) return null;
  const parts = s
    ? s.tickets
      ? [`${s.tickets.toLocaleString('tr-TR')} adisyon`, `${s.items.toLocaleString('tr-TR')} adet`, `${fmtMoney(s.discount)} indirim`, `${fmtMoney(s.revenue)} ciro`, diffText(s.avgBasketDiff)].filter(Boolean)
      : ['kullanılmadı']
    : [];
  return (
    <Typography sx={{ fontSize: 12.5, color: ds.ink2, mt: 0.5 }} aria-label={`${p.name} kullanımı`}>
      {s && `${period === 'last30' ? 'Son 30 gün' : 'Tüm zamanlar'}: ${parts.join(' · ')}`}
      {u && u.limit !== null ? `${s ? ' · ' : ''}Kullanım ${u.used.toLocaleString('tr-TR')} / ${u.limit.toLocaleString('tr-TR')} (${(u.left ?? 0).toLocaleString('tr-TR')} kaldı)` : ''}
    </Typography>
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
      <DialogTitle id="pos-promo-summary-title">{promotion.name}: günlük kullanım</DialogTitle>
      <DialogContent dividers>
        {q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <Loading label="Günlük kullanım yükleniyor" />
        ) : (
          <Stack spacing={1.5}>
            {q.data.promotion?.display && (
              <Typography variant="body2" sx={{ color: ds.ink2 }}>
                Dönem: {q.data.promotion.display.period} · {q.data.promotion.display.days} · {q.data.promotion.display.hours}
              </Typography>
            )}
            {days.length === 0 ? (
              <EmptyState title={`Son ${q.data.windowDays} günde kullanılmadı`} text="Promosyonun uygulandığı ödenmiş adisyon yok." />
            ) : (
              <>
                <Typography variant="body2">
                  Son {q.data.windowDays} gün: {total.tickets.toLocaleString('tr-TR')} adisyon, {fmtMoney(total.discount)} indirim, {fmtMoney(total.revenue)} ciro.
                </Typography>
                <Box component="table" aria-label="Günlük kullanım" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, '& td, & th': { py: 0.5, px: 0.75, borderBottom: `1px solid ${ds.line}`, textAlign: 'right' }, '& th:first-of-type, & td:first-of-type': { textAlign: 'left' } }}>
                  <thead>
                    <tr>
                      <th>Gün</th>
                      <th>Adisyon</th>
                      <th>Adet</th>
                      <th>İndirim</th>
                      <th>Ciro</th>
                      <th aria-hidden />
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => (
                      <tr key={d.date}>
                        <td>{fmtDate(d.date)}</td>
                        <td>{d.tickets.toLocaleString('tr-TR')}</td>
                        <td>{d.items.toLocaleString('tr-TR')}</td>
                        <td>{fmtMoney(d.discount)}</td>
                        <td>{fmtMoney(d.revenue)}</td>
                        <td aria-hidden style={{ width: 80 }}>
                          <Box sx={{ height: 8, borderRadius: 999, bgcolor: ds.accent, width: `${(d.discount / max) * 100}%`, ml: 'auto' }} />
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
          Kapat
        </Button>
      </DialogActions>
    </Dialog>
  );
}
