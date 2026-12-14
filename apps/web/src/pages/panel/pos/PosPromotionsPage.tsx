/**
 * Promosyonlar (POS-4): happy hour, süreli indirim, "X alana Y indirimli"
 * kampanya ve "X al Y öde". Satış ekranında otomatik uygulanır (onay
 * istemez); kalemde promosyon çipi ve "neden uygulandı/uygulanmadı" notu
 * görünür. Silme yok; arşivlenir.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Card, FormControlLabel, Stack, Switch, Tooltip, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ArchiveToggle, type ArchiveView } from '../../../components/table/ArchiveToggle';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
import { usePosMenu } from '../../../lib/posPanel';
import { bodyOf, draftOf, EMPTY_DRAFT, type PromoDraft, promoSummary, PROMO_TEMPLATES, type Promotion, POS_PROMOS_INVALIDATE, usePosPromotions } from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { PromotionDialog } from './PromotionEditor';

type Editing = { id: string | null; draft: PromoDraft; title: string };

export function PosPromotionsPage() {
  const ds = useDs();
  const { units, businessId, setBusinessId } = usePosBusiness();
  const promos = usePosPromotions(businessId);
  const menu = usePosMenu(businessId);
  const [view, setView] = useState<ArchiveView>('active');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archiving, setArchiving] = useState<Promotion | null>(null);
  const update = useAccountMutation((api, v: { p: Promotion; patch: Partial<ReturnType<typeof bodyOf>> & { archived?: boolean } }) => api.put(`/pos/ops/promotions/${v.p.id}`, { ...bodyOf(v.p), ...v.patch }), POS_PROMOS_INVALIDATE);
  const names = useMemo(() => new Map<string, string>([...(menu.data?.categories ?? []).map((c) => [c.id, c.name] as const), ...(menu.data?.items ?? []).map((i) => [i.id, i.name] as const)]), [menu.data]);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = promos.data && promos.data.business.id === businessId ? promos.data : undefined;
  const menuData = menu.data && menu.data.business.id === businessId ? menu.data : undefined;
  const ready = !!data && !!menuData;
  const all = data?.promotions ?? [];
  const rows = all.filter((p) => p.archived === (view === 'archived'));
  const liveNow = all.filter((p) => p.activeNow).length;

  return (
    <>
      <PageHeader
        title="Promosyonlar"
        subtitle="Saatli, süreli ve ürüne bağlı indirimler. Satış ekranında kendiliğinden uygulanır, onay istemez; kalemde hangi promosyonun neden uygulandığı (ya da uygulanmadığı) görünür."
        action={
          businessId && (
            <Button variant="contained" startIcon={<AddIcon />} disabled={!ready} onClick={() => setEditing({ id: null, draft: EMPTY_DRAFT, title: 'Promosyon ekle' })}>
              Promosyon ekle
            </Button>
          )
        }
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center">
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
            {ready && <ArchiveToggle value={view} onChange={setView} counts={{ active: all.filter((p) => !p.archived).length, archived: all.filter((p) => p.archived).length }} />}
          </Stack>
          {promos.isError || menu.isError ? (
            <ErrorAlert error={promos.error ?? menu.error} onRetry={() => void (promos.isError ? promos.refetch() : menu.refetch())} />
          ) : !ready ? (
            <Loading label="Promosyonlar yükleniyor" />
          ) : (
            <Stack spacing={2}>
              <SectionCard title="Hazır şablonlar" subtitle="Bir şablonla başlayın; ürünleri ve değerleri düzenleyip kaydedin.">
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {PROMO_TEMPLATES.map((t) => (
                    <Tooltip key={t.key} title={t.hint}>
                      <Button variant="outlined" size="small" onClick={() => setEditing({ id: null, draft: t.draft(), title: `Promosyon ekle: ${t.label}` })} aria-label={`Şablon: ${t.label}`}>
                        {t.label}
                      </Button>
                    </Tooltip>
                  ))}
                </Stack>
              </SectionCard>
              <ErrorAlert error={archiving ? null : update.error} />
              {view === 'active' && liveNow > 0 && (
                <Typography role="status" sx={{ fontSize: 13, color: ds.ink2 }}>
                  Şu an {liveNow} promosyon geçerli ({data.business.timezone} saatine göre).
                </Typography>
              )}
              {rows.length === 0 ? (
                <EmptyState
                  title={view === 'archived' ? 'Arşivde promosyon yok' : 'Henüz promosyon yok'}
                  text={view === 'archived' ? undefined : 'Yukarıdaki şablonlardan biriyle başlayın: hafta içi happy hour, bir haftalık indirim, "burger alana içecek %50" ya da "3 al 2 öde".'}
                />
              ) : (
                <Stack component="ul" spacing={1.5} aria-label={view === 'archived' ? 'Arşivdeki promosyonlar' : 'Promosyonlar'} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                  {rows.map((p) => (
                    <Card key={p.id} component="li" variant="outlined" aria-label={p.name} sx={{ p: 1.5, borderColor: p.activeNow ? ds.good : undefined }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography fontWeight={700}>{p.name}</Typography>
                            {p.archived ? (
                              <StatusBadge status="locked" label="Arşivde" />
                            ) : !p.active ? (
                              <StatusBadge status="behind" label="Kapalı" />
                            ) : p.activeNow ? (
                              <StatusBadge status="ahead" label="Şu an etkin" />
                            ) : (
                              <StatusBadge status="info" label="Şu an saat/gün dışında" />
                            )}
                            <StatusBadge status="info" label={`Öncelik ${p.priority}`} />
                            {p.stackable && <StatusBadge status="ontrack" label="Birleştirilebilir" />}
                          </Stack>
                          <Typography variant="body2" sx={{ mt: 0.5 }}>
                            {promoSummary(p, names)}
                          </Typography>
                          {p.description && (
                            <Typography variant="body2" color="text.secondary">
                              {p.description}
                            </Typography>
                          )}
                          {p.updatedByName && p.updatedAt && (
                            <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>
                              Son değişiklik: {p.updatedByName}, {fmtDateTime(p.updatedAt)}
                            </Typography>
                          )}
                        </Box>
                        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
                          {p.archived ? (
                            <Button size="small" disabled={update.isPending} onClick={() => update.mutate({ p, patch: { archived: false } })} aria-label={`${p.name} promosyonunu arşivden geri al`}>
                              Geri al
                            </Button>
                          ) : (
                            <>
                              <FormControlLabel
                                control={<Switch size="small" checked={p.active} disabled={update.isPending} onChange={(e) => update.mutate({ p, patch: { active: e.target.checked } })} slotProps={{ input: { 'aria-label': `${p.name}: etkin` } }} />}
                                label="Etkin"
                                sx={{ mr: 0.5 }}
                              />
                              <Button size="small" onClick={() => setEditing({ id: p.id, draft: draftOf(p), title: `${p.name} promosyonu` })} aria-label={`${p.name} promosyonunu düzenle`}>
                                Düzenle
                              </Button>
                              <Button size="small" onClick={() => setEditing({ id: null, draft: { ...draftOf(p), name: `${p.name} (kopya)` }, title: 'Promosyon ekle' })} aria-label={`${p.name} promosyonunu kopyala`}>
                                Kopyala
                              </Button>
                              <Button
                                size="small"
                                color="error"
                                onClick={() => {
                                  update.reset();
                                  setArchiving(p);
                                }}
                                aria-label={`${p.name} promosyonunu arşivle`}
                              >
                                Arşivle
                              </Button>
                            </>
                          )}
                        </Stack>
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              )}
              <Alert severity="info" icon={false}>
                <Typography sx={{ fontSize: 13 }}>
                  Nasıl uygulanır: öncelik yüksek olan önce değerlendirilir. Birleştirilemeyen promosyon başka promosyon almış kaleme uygulanmaz. Elle indirim ya da ikram yapılmış kalem promosyon almaz. Kalem promosyonu kalemin sipariş saatine, adisyon promosyonu o anki saate
                  bakar; gece yarısını aşan saat aralığı (ör. 22:00–02:00) başladığı günün sayılır.
                </Typography>
              </Alert>
            </Stack>
          )}
        </>
      )}
      {editing && menuData && data && businessId && (
        <PromotionDialog menu={menuData} businessId={businessId} timezone={data.business.timezone} promotionId={editing.id} initial={editing.draft} title={editing.title} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={!!archiving}
        title="Promosyonu arşivle"
        text={archiving ? `${archiving.name} arşivlensin mi? Satış ekranında artık uygulanmaz; geçmiş adisyonlar değişmez. Arşivden geri alabilirsiniz.` : ''}
        confirmLabel="Arşivle"
        danger
        busy={update.isPending}
        error={update.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && update.mutate({ p: archiving, patch: { archived: true } }, { onSuccess: () => setArchiving(null) })}
      />
    </>
  );
}
