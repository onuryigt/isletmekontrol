/**
 * Müşteri uygulaması yönetimi (k-mobil): uygulama bağlantısı, hikâye, slider,
 * açılış duyurusu, bildirim kampanyası ve gönderim kaydı, üyeler arası
 * hediyeler ve uygulamadan alınan ödemeler.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { kurusOf } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { UnitSelects, useLoyaltyUnits } from './common';
import { AutoRulesTab, BranchesTab, CatalogTab, OrdersTab, RatingsTab, ReportsTab } from './MobileAppExtras';

type Kind = 'STORY' | 'SLIDER' | 'POPUP';
interface Content {
  id: string;
  kind: Kind;
  title: string;
  body: string | null;
  imageUrl: string | null;
  frames: { imageUrl: string; caption: string | null }[];
  linkUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  sortOrder: number;
  active: boolean;
  viewCount: number;
  updatedByName: string | null;
}
interface Campaign {
  id: string;
  title: string;
  body: string;
  url: string | null;
  audience: 'ALL' | 'MIN_BALANCE' | 'INACTIVE';
  audienceValue: number | null;
  status: 'DRAFT' | 'QUEUED' | 'SENDING' | 'SENT';
  noDevice?: number;
  targeted: number;
  delivered: number;
  failed: number;
  opened: number;
  sentAt: string | null;
  sentByName: string | null;
  createdByName: string;
  createdAt: string;
}
interface Overview {
  business: string;
  program: { active: boolean; name: string; type: string } | null;
  appToken: string;
  stats: { members: number; appUsers: number; withDevice: number };
  contents: Content[];
  campaigns: Campaign[];
  pushDriver: string;
  payDriver: string;
}
interface Delivery { id: string; memberName: string; kind: string; status: 'SENT' | 'FAILED' | 'NO_DEVICE'; error: string | null; devices: number; openedAt: string | null; createdAt: string }
interface Gift { id: string; fromName: string; toName: string; points: number; note: string | null; createdAt: string }
interface Payment { id: string; memberName: string; amount: number; note: string | null; status: 'PAID' | 'FAILED' | 'REFUNDED' | 'CANCELLED'; provider: string; closedByName: string | null; closeReason: string | null; createdAt: string }

export const MOBILE_APP_PATH = '/panel/sadakat/mobil-uygulama';
const KEYS = ['mobile-admin', 'mobile-deliveries', 'mobile-gifts', 'mobile-payments'];
const KIND_LABEL: Record<Kind, string> = { STORY: 'Hikâye', SLIDER: 'Slider', POPUP: 'Açılış duyurusu' };
const AUDIENCE_LABEL = { ALL: 'Bütün üyeler', MIN_BALANCE: 'Bakiyesi en az', INACTIVE: 'Şu kadar gündür gelmeyen' } as const;
const PAY_LABEL: Record<Payment['status'], string> = { PAID: 'Alındı', FAILED: 'Reddedildi', REFUNDED: 'İade edildi', CANCELLED: 'İptal edildi' };
const DELIVERY_LABEL: Record<Delivery['status'], string> = { SENT: 'Gönderildi', FAILED: 'Başarısız', NO_DEVICE: 'Cihaz yok' };
const CAMPAIGN_LABEL: Record<Campaign['status'], string> = { DRAFT: 'Taslak', QUEUED: 'Sırada', SENDING: 'Gönderiliyor', SENT: 'Gönderildi' };

function useAdmin<T>(key: string, path: string, businessId: string | undefined, extra: Record<string, string> = {}, refetchInterval?: (data: T | undefined) => number | false) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams({ businessId: businessId ?? '', ...extra }).toString();
  return useQuery({ queryKey: [key, accountId, qs], queryFn: () => api.get<T>(`${path}?${qs}`), enabled: !!businessId, refetchInterval: refetchInterval ? (q) => refetchInterval(q.state.data as T | undefined) : undefined });
}

/** Dosyayı küçük görsel (data adresi) olarak okur. */
function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 400_000) return reject(new Error('Görsel 400 KB altında olmalı.'));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Görsel okunamadı.'));
    r.readAsDataURL(file);
  });
}

function ImageField({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const [error, setError] = useState('');
  return (
    <Stack spacing={1}>
      <TextField size="small" label={label} value={value.startsWith('data:') ? 'Yüklenen görsel' : value} onChange={(e) => onChange(e.target.value)} helperText={error || 'https adresi ya da 400 KB altında dosya'} error={!!error} disabled={value.startsWith('data:')} />
      <Stack direction="row" spacing={1}>
        <Button component="label" size="small" variant="outlined">
          Dosya seç
          <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { const f = e.target.files?.[0]; if (f) readImage(f).then((v) => { setError(''); onChange(v); }, (err: Error) => setError(err.message)); }} />
        </Button>
        {value && <Button size="small" onClick={() => onChange('')}>Görseli kaldır</Button>}
      </Stack>
      {value && <Box component="img" src={value} alt="" sx={{ maxHeight: 120, maxWidth: '100%', borderRadius: 1, objectFit: 'cover' }} />}
    </Stack>
  );
}

const isoOrNull = (v: string) => (v ? new Date(v).toISOString() : null);
const local = (v: string | null) => (v ? new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

function ContentDialog({ businessId, kind, initial, onClose }: { businessId: string; kind: Kind; initial: Content | null; onClose(): void }) {
  const [f, setF] = useState({
    title: initial?.title ?? '',
    body: initial?.body ?? '',
    imageUrl: initial?.imageUrl ?? '',
    frames: initial?.frames.length ? initial.frames.map((x) => ({ imageUrl: x.imageUrl, caption: x.caption ?? '' })) : kind === 'STORY' ? [{ imageUrl: '', caption: '' }] : [],
    linkUrl: initial?.linkUrl ?? '',
    startsAt: local(initial?.startsAt ?? null),
    endsAt: local(initial?.endsAt ?? null),
    sortOrder: String(initial?.sortOrder ?? 0),
    active: initial?.active ?? true,
  });
  const save = useAccountMutation((api, body: unknown) => (initial ? api.patch(`/mobile-admin/contents/${initial.id}`, body) : api.post('/mobile-admin/contents', body)), KEYS);
  const submit = () =>
    save.mutate(
      {
        businessId,
        kind,
        title: f.title,
        body: f.body || null,
        imageUrl: f.imageUrl || null,
        frames: kind === 'STORY' ? f.frames.filter((x) => x.imageUrl).map((x) => ({ imageUrl: x.imageUrl, caption: x.caption || null })) : null,
        linkUrl: f.linkUrl || null,
        startsAt: isoOrNull(f.startsAt),
        endsAt: isoOrNull(f.endsAt),
        sortOrder: Number(f.sortOrder) || 0,
        active: f.active,
      },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{initial ? `${KIND_LABEL[kind]} düzenle` : `Yeni ${KIND_LABEL[kind].toLocaleLowerCase('tr')}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField required label="Başlık" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          {kind !== 'SLIDER' && <TextField label="Metin" multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 600 } }} />}
          {kind === 'STORY' ? (
            <>
              {f.frames.map((fr, i) => (
                <SectionCard key={i} title={`Kare ${i + 1}`} padding={1.5}>
                  <Stack spacing={1}>
                    <ImageField label="Görsel" value={fr.imageUrl} onChange={(v) => setF({ ...f, frames: f.frames.map((x, j) => (j === i ? { ...x, imageUrl: v } : x)) })} />
                    <TextField size="small" label="Kare yazısı" value={fr.caption} onChange={(e) => setF({ ...f, frames: f.frames.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) })} />
                    {f.frames.length > 1 && <Button size="small" color="error" onClick={() => setF({ ...f, frames: f.frames.filter((_, j) => j !== i) })}>Kareyi kaldır</Button>}
                  </Stack>
                </SectionCard>
              ))}
              {f.frames.length < 10 && <Button onClick={() => setF({ ...f, frames: [...f.frames, { imageUrl: '', caption: '' }] })}>Kare ekle</Button>}
            </>
          ) : (
            <ImageField label="Görsel" value={f.imageUrl} onChange={(v) => setF({ ...f, imageUrl: v })} />
          )}
          <TextField label="Bağlantı (isteğe bağlı)" placeholder="https://… ya da /menu" value={f.linkUrl} onChange={(e) => setF({ ...f, linkUrl: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="datetime-local" label="Yayın başlangıcı" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            <TextField type="datetime-local" label="Yayın bitişi" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
          </Stack>
          {kind !== 'POPUP' && <TextField type="number" label="Sıra" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} />}
          <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label={kind === 'POPUP' ? 'Yayında (diğer duyuru kapanır)' : 'Yayında'} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={!f.title.trim() || save.isPending}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}

function ContentsTab({ businessId, data }: { businessId: string; data: Overview }) {
  const [edit, setEdit] = useState<{ kind: Kind; item: Content | null } | null>(null);
  const del = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/contents/${id}?businessId=${businessId}`), KEYS);
  const now = Date.now();
  const state = (c: Content) => (!c.active ? 'Kapalı' : c.startsAt && new Date(c.startsAt).getTime() > now ? 'Bekliyor' : c.endsAt && new Date(c.endsAt).getTime() <= now ? 'Süresi doldu' : 'Yayında');
  return (
    <Stack spacing={2} data-tour="k-mobil-icerik">
      {(['STORY', 'SLIDER', 'POPUP'] as Kind[]).map((kind) => {
        const rows = data.contents.filter((c) => c.kind === kind);
        return (
          <SectionCard key={kind} title={kind === 'STORY' ? 'Hikâyeler' : kind === 'SLIDER' ? 'Slider' : 'Açılış duyurusu'} subtitle={kind === 'POPUP' ? 'Uygulama açılınca bir kez gösterilir; aynı anda tek duyuru yayında olur.' : kind === 'STORY' ? 'Üst şeritte daireler; her hikâyede birden çok kare.' : 'Ana sayfada kayan görseller.'} action={<Button size="small" variant="outlined" onClick={() => setEdit({ kind, item: null })}>Ekle</Button>}>
            {rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">Henüz yok.</Typography>
            ) : (
              <ResponsiveTable
                label={`${KIND_LABEL[kind]} listesi`}
                rows={rows}
                rowKey={(r) => r.id}
                card={(r) => ({ title: r.title, subtitle: state(r), badge: <StatusBadge status={state(r) === 'Yayında' ? 'ontrack' : 'info'} label={state(r)} />, fields: [kind !== 'SLIDER' && { label: 'Görüntülenme', value: r.viewCount }, { label: 'Yayın', value: `${r.startsAt ? fmtDateTime(r.startsAt) : 'hemen'} – ${r.endsAt ? fmtDateTime(r.endsAt) : 'süresiz'}` }], actions: <><Button size="small" onClick={() => setEdit({ kind, item: r })}>Düzenle</Button><Button size="small" color="error" onClick={() => del.mutate(r.id)}>Sil</Button></> })}
              >
                <Table size="small" aria-label={`${KIND_LABEL[kind]} listesi`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Başlık</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell>Yayın</TableCell>
                      {kind !== 'SLIDER' && <TableCell align="right">Görüntülenme</TableCell>}
                      <TableCell align="right">İşlem</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.title}{kind === 'STORY' ? ` · ${r.frames.length} kare` : ''}</TableCell>
                        <TableCell><StatusBadge status={state(r) === 'Yayında' ? 'ontrack' : 'info'} label={state(r)} /></TableCell>
                        <TableCell>{r.startsAt ? fmtDateTime(r.startsAt) : 'hemen'} – {r.endsAt ? fmtDateTime(r.endsAt) : 'süresiz'}</TableCell>
                        {kind !== 'SLIDER' && <TableCell align="right">{r.viewCount}</TableCell>}
                        <TableCell align="right">
                          <Button size="small" onClick={() => setEdit({ kind, item: r })}>Düzenle</Button>
                          <Button size="small" color="error" onClick={() => del.mutate(r.id)}>Sil</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ResponsiveTable>
            )}
          </SectionCard>
        );
      })}
      <ErrorAlert error={del.error} />
      {edit && <ContentDialog businessId={businessId} kind={edit.kind} initial={edit.item} onClose={() => setEdit(null)} />}
    </Stack>
  );
}

function DeliveriesDialog({ businessId, campaign, onClose }: { businessId: string; campaign: Campaign; onClose(): void }) {
  const q = useAdmin<{ items: Delivery[] }>('mobile-deliveries', '/mobile-admin/deliveries', businessId, { campaignId: campaign.id });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Gönderim kaydı · {campaign.title}</DialogTitle>
      <DialogContent>
        {q.isPending ? <Loading /> : <ErrorAlert error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Typography color="text.secondary">Kayıt yok.</Typography> : (
          <ResponsiveTable label="Gönderim kaydı" rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), badge: <StatusBadge status={r.status === 'SENT' ? 'ontrack' : 'behind'} label={DELIVERY_LABEL[r.status]} />, fields: [{ label: 'Cihaz', value: r.devices }, { label: 'Açıldı', value: r.openedAt ? fmtDateTime(r.openedAt) : '–' }, !!r.error && { label: 'Hata', value: r.error }] })}>
            <Table size="small" aria-label="Gönderim kaydı">
              <TableHead><TableRow><TableCell>Üye</TableCell><TableCell>Durum</TableCell><TableCell align="right">Cihaz</TableCell><TableCell>Açıldı</TableCell><TableCell>Hata</TableCell></TableRow></TableHead>
              <TableBody>
                {q.data.items.map((r) => (
                  <TableRow key={r.id}><TableCell>{r.memberName}</TableCell><TableCell>{DELIVERY_LABEL[r.status]}</TableCell><TableCell align="right">{r.devices}</TableCell><TableCell>{r.openedAt ? fmtDateTime(r.openedAt) : '–'}</TableCell><TableCell>{r.error ?? ''}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </ResponsiveTable>
        ))}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Kapat</Button></DialogActions>
    </Dialog>
  );
}

function CampaignsTab({ businessId, data }: { businessId: string; data: Overview }) {
  const [f, setF] = useState({ title: '', body: '', url: '', audience: 'ALL' as Campaign['audience'], value: '' });
  const [log, setLog] = useState<Campaign | null>(null);
  const audienceValue = f.audience === 'MIN_BALANCE' ? kurusOf(f.value) : f.audience === 'INACTIVE' ? Number(f.value) || null : null;
  const count = useAdmin<{ members: number; withDevice: number }>('mobile-admin', '/mobile-admin/audience', businessId, { audience: f.audience, ...(audienceValue !== null ? { audienceValue: String(audienceValue) } : {}) });
  const create = useAccountMutation((api, body: unknown) => api.post('/mobile-admin/campaigns', body), KEYS);
  const send = useAccountMutation((api, id: string) => api.post(`/mobile-admin/campaigns/${id}/send`, { businessId }), KEYS);
  const remove = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/campaigns/${id}?businessId=${businessId}`), KEYS);
  const valid = f.title.trim() && f.body.trim() && (f.audience === 'ALL' || audienceValue !== null);
  return (
    <Stack spacing={2}>
      <SectionCard title="Yeni bildirim kampanyası" subtitle="Uygulamada bildirime izin veren üyelerin telefonuna gider. Önce taslak olarak kaydedilir, sonra gönderilir.">
        <Stack spacing={2} data-tour="k-mobil-kampanya-form">
          <TextField required label="Başlık" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField required label="Metin" multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <TextField label="Açılınca gidilecek sayfa (isteğe bağlı)" placeholder="/menu ya da https://…" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} data-tour="k-mobil-kitle">
            <TextField select label="Kitle" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as Campaign['audience'], value: '' })} sx={{ minWidth: 220 }}>
              {(Object.keys(AUDIENCE_LABEL) as Campaign['audience'][]).map((k) => <MenuItem key={k} value={k}>{AUDIENCE_LABEL[k]}</MenuItem>)}
            </TextField>
            {f.audience !== 'ALL' && <TextField label={f.audience === 'MIN_BALANCE' ? (data.program?.type === 'STAMP' ? 'Damga (×100 kuruş girilir)' : 'Bakiye (TL)') : 'Gün'} value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />}
            <Typography variant="body2" sx={{ alignSelf: 'center' }} color="text.secondary">
              {count.data ? `${count.data.members} üye · ${count.data.withDevice} üyenin bildirimi açık` : ''}
            </Typography>
          </Stack>
          <ErrorAlert error={create.error} />
          <Box><Button variant="contained" disabled={!valid || create.isPending} onClick={() => create.mutate({ businessId, title: f.title, body: f.body, url: f.url || null, audience: f.audience, audienceValue }, { onSuccess: () => setF({ title: '', body: '', url: '', audience: 'ALL', value: '' }) })}>Taslak kaydet</Button></Box>
        </Stack>
      </SectionCard>
      <ErrorAlert error={send.error ?? remove.error} />
      {data.campaigns.length === 0 ? (
        <EmptyState title="Henüz kampanya yok" text="İlk bildirimi yukarıdan hazırlayın." />
      ) : (
        <Box data-tour="k-mobil-gonderim">
          <ResponsiveTable
            label="Bildirim kampanyaları"
            rows={data.campaigns}
            rowKey={(r) => r.id}
            card={(r) => ({ title: r.title, subtitle: r.body, badge: <StatusBadge status={r.status === 'SENT' ? 'ontrack' : r.status === 'DRAFT' ? 'info' : 'behind'} label={CAMPAIGN_LABEL[r.status]} />, fields: [{ label: 'Kitle', value: AUDIENCE_LABEL[r.audience] + (r.audienceValue !== null ? ` ${r.audience === 'MIN_BALANCE' ? fmtMoney(r.audienceValue) : r.audienceValue + ' gün'}` : '') }, r.status !== 'DRAFT' && { label: 'Sonuç', value: `${r.delivered}/${r.targeted} ulaştı · ${r.failed} başarısız · ${r.opened} açıldı` }], actions: r.status === 'DRAFT' ? <><Button size="small" variant="contained" onClick={() => send.mutate(r.id)} disabled={send.isPending}>Gönder</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>Sil</Button></> : <Button size="small" onClick={() => setLog(r)}>Gönderim kaydı</Button> })}
          >
            <Table size="small" aria-label="Bildirim kampanyaları">
              <TableHead><TableRow><TableCell>Kampanya</TableCell><TableCell>Kitle</TableCell><TableCell>Durum</TableCell><TableCell align="right">Hedef</TableCell><TableCell align="right">Ulaştı</TableCell><TableCell align="right">Başarısız</TableCell><TableCell align="right">Açıldı</TableCell><TableCell align="right">İşlem</TableCell></TableRow></TableHead>
              <TableBody>
                {data.campaigns.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell><Typography variant="body2" fontWeight={600}>{r.title}</Typography><Typography variant="caption" color="text.secondary">{r.body}</Typography></TableCell>
                    <TableCell>{AUDIENCE_LABEL[r.audience]}{r.audienceValue !== null ? ` ${r.audience === 'MIN_BALANCE' ? fmtMoney(r.audienceValue) : r.audienceValue + ' gün'}` : ''}</TableCell>
                    <TableCell>{r.status === 'SENT' ? `Gönderildi · ${r.sentAt ? fmtDateTime(r.sentAt) : ''}` : CAMPAIGN_LABEL[r.status]}</TableCell>
                    <TableCell align="right">{r.targeted}</TableCell>
                    <TableCell align="right">{r.delivered}</TableCell>
                    <TableCell align="right">{r.failed}</TableCell>
                    <TableCell align="right">{r.opened}</TableCell>
                    <TableCell align="right">
                      {r.status === 'DRAFT' ? <><Button size="small" variant="contained" onClick={() => send.mutate(r.id)} disabled={send.isPending}>Gönder</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>Sil</Button></> : <Button size="small" onClick={() => setLog(r)}>Gönderim kaydı</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ResponsiveTable>
        </Box>
      )}
      {log && <DeliveriesDialog businessId={businessId} campaign={log} onClose={() => setLog(null)} />}
    </Stack>
  );
}

function GiftsTab({ businessId, type }: { businessId: string; type?: string }) {
  const q = useAdmin<{ items: Gift[] }>('mobile-gifts', '/mobile-admin/gifts', businessId);
  const unit = (n: number) => (type === 'STAMP' ? `${n} damga` : fmtMoney(n));
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  if (!q.data.items.length) return <EmptyState title="Henüz hediye yok" text="Üyeler uygulamada kart kodunu girerek birbirine puan gönderebilir (günde en çok 3)." />;
  return (
    <ResponsiveTable label="Üyeler arası hediyeler" rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: `${r.fromName} → ${r.toName}`, subtitle: fmtDateTime(r.createdAt), amount: unit(r.points), fields: [!!r.note && { label: 'Not', value: r.note }] })}>
      <Table size="small" aria-label="Üyeler arası hediyeler">
        <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Gönderen</TableCell><TableCell>Alan</TableCell><TableCell align="right">Miktar</TableCell><TableCell>Not</TableCell></TableRow></TableHead>
        <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.fromName}</TableCell><TableCell>{r.toName}</TableCell><TableCell align="right">{unit(r.points)}</TableCell><TableCell>{r.note ?? ''}</TableCell></TableRow>)}</TableBody>
      </Table>
    </ResponsiveTable>
  );
}

function PaymentsTab({ businessId }: { businessId: string }) {
  const q = useAdmin<{ items: Payment[]; provider: string }>('mobile-payments', '/mobile-admin/payments', businessId);
  const close = useAccountMutation((api, v: { id: string; action: 'REFUND' | 'CANCEL' }) => api.post(`/mobile-admin/payments/${v.id}/close`, { businessId, action: v.action, reason: v.action === 'REFUND' ? 'Panelden iade' : 'Panelden iptal' }), KEYS);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  const actions = (r: Payment) => (r.status === 'PAID' ? <><Button size="small" onClick={() => close.mutate({ id: r.id, action: 'REFUND' })}>İade et</Button><Button size="small" color="error" onClick={() => close.mutate({ id: r.id, action: 'CANCEL' })}>İptal</Button></> : null);
  return (
    <Stack spacing={2}>
      {q.data.provider === 'FAKE' && <Alert severity="warning">Ödeme sağlayıcısı deneme kipinde: gerçek tahsilat ve iade yapılmaz. Gerçek tahsilat bir ödeme kuruluşu hesabı ister.</Alert>}
      <ErrorAlert error={close.error} />
      {!q.data.items.length ? <EmptyState title="Henüz uygulama ödemesi yok" /> : (
        <ResponsiveTable label="Uygulama ödemeleri" rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), amount: fmtMoney(r.amount), badge: <StatusBadge status={r.status === 'PAID' ? 'ontrack' : 'info'} label={PAY_LABEL[r.status]} />, fields: [!!r.note && { label: 'Not', value: r.note }, !!r.closedByName && { label: 'Kapatan', value: `${r.closedByName} · ${r.closeReason ?? ''}` }], actions: actions(r) })}>
          <Table size="small" aria-label="Uygulama ödemeleri">
            <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Üye</TableCell><TableCell align="right">Tutar</TableCell><TableCell>Durum</TableCell><TableCell>Not</TableCell><TableCell align="right">İşlem</TableCell></TableRow></TableHead>
            <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell align="right">{fmtMoney(r.amount)}</TableCell><TableCell>{PAY_LABEL[r.status]}{r.closedByName ? ` · ${r.closedByName}` : ''}</TableCell><TableCell>{r.note ?? ''}</TableCell><TableCell align="right">{actions(r)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}

export function MobileAppPage() {
  const units = useLoyaltyUnits();
  const [tab, setTab] = useState(0);
  const q = useAdmin<Overview>('mobile-admin', '/mobile-admin', units.businessId, {}, (d) => (d?.campaigns.some((c) => c.status === 'QUEUED' || c.status === 'SENDING') ? 5000 : false));
  const link = q.data ? `${window.location.origin}/uye#${q.data.appToken}` : '';
  return (
    <>
      <PageHeader title="Müşteri uygulaması" subtitle="Telefona kurulan uygulama: kart ve puan, kampanyalar, hikâye ve slider, açılış duyurusu, hediye kataloğu, masadan sipariş, değerlendirme, şubeler, otomatik bildirim ve raporlar." />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <UnitSelects units={units} showBranch={false} />
      </Stack>
      {(units.scope.isPending || q.isPending) && <Loading />}
      <ErrorAlert error={units.scope.error ?? q.error} />
      {q.data && units.businessId && (
        <Stack spacing={2}>
          {!q.data.program?.active && <Alert severity="info">Sadakat programı kapalı: uygulama müşteriye açılmaz. Önce programı etkinleştirin.</Alert>}
          <SectionCard title="Uygulama bağlantısı" subtitle="Müşteri bu bağlantıyı telefonda açar ve “Ana ekrana ekle” ile kurar. Mağaza hesabı gerekmez.">
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} data-tour="k-mobil-baglanti">
              <TextField size="small" fullWidth value={link} slotProps={{ htmlInput: { readOnly: true, 'aria-label': 'Uygulama adresi' } }} />
              <Button variant="outlined" onClick={() => void navigator.clipboard?.writeText(link)}>Kopyala</Button>
              <Button href={link} target="_blank" rel="noopener">Aç</Button>
            </Stack>
          </SectionCard>
          <Grid container spacing={2} data-tour="k-mobil-ozet">
            <Grid size={{ xs: 4 }}><StatTile label="Üye" value={String(q.data.stats.members)} /></Grid>
            <Grid size={{ xs: 4 }}><StatTile label="Uygulamayı kullanan" value={String(q.data.stats.appUsers)} /></Grid>
            <Grid size={{ xs: 4 }}><StatTile label="Bildirimi açık" value={String(q.data.stats.withDevice)} /></Grid>
          </Grid>
          <Tabs value={tab} onChange={(_, v: number) => setTab(v)} variant="scrollable" allowScrollButtonsMobile aria-label="Uygulama bölümleri" data-tour="k-mobil-sekmeler">
            <Tab label="İçerik" />
            <Tab label="Bildirimler" />
            <Tab label="Otomatik" />
            <Tab label="Hediye kataloğu" />
            <Tab label="Değerlendirmeler" />
            <Tab label="Şubeler" />
            <Tab label="Siparişler" />
            <Tab label="Raporlar" />
            <Tab label="Hediyeler" />
            <Tab label="Ödemeler" />
          </Tabs>
          {tab === 0 && <ContentsTab businessId={units.businessId} data={q.data} />}
          {tab === 1 && <CampaignsTab businessId={units.businessId} data={q.data} />}
          {tab === 2 && <AutoRulesTab businessId={units.businessId} type={q.data.program?.type} />}
          {tab === 3 && <CatalogTab businessId={units.businessId} type={q.data.program?.type} />}
          {tab === 4 && <RatingsTab businessId={units.businessId} />}
          {tab === 5 && <BranchesTab businessId={units.businessId} />}
          {tab === 6 && <OrdersTab businessId={units.businessId} />}
          {tab === 7 && <ReportsTab businessId={units.businessId} />}
          {tab === 8 && <GiftsTab businessId={units.businessId} type={q.data.program?.type} />}
          {tab === 9 && <PaymentsTab businessId={units.businessId} />}
        </Stack>
      )}
    </>
  );
}
