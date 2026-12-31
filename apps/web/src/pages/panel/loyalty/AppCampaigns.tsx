/** Bildirim kampanyaları: taslak, seçili üyeye gönderim, ileri tarih, ilerleme ve gönderim kaydı. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable, useNarrowScreen } from '../../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { kurusOf } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct, timeOf } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { type Audience, type Campaign, type CampaignState, KEYS, localTime, type Overview, stateOf, useAdmin } from './appAdmin';
import { AppImageField } from './AppMedia';
import { NotificationPreview } from './AppPreview';
import { CHOSEN_TITLE, useChosenMembers } from './chosenMembers';
import { MemberPicker, type PickedMember as Member } from './MemberPicker';

type Outcome = 'SENT' | 'FAILED' | 'NO_DEVICE' | 'SENDING' | 'UNKNOWN';
interface Delivery { id: string; memberName: string; kind: string; status: 'SENT' | 'FAILED' | 'NO_DEVICE'; outcome?: Outcome; error: string | null; devices: number; openedAt: string | null; createdAt: string }
const MAX_SELECTED = 1000;
const touch = { minHeight: 44 };
const AUDIENCE_LABEL: Record<Audience, string> = { ALL: tx('Bütün üyeler'), MIN_BALANCE: tx('Bakiyesi en az'), INACTIVE: tx('Şu kadar gündür gelmeyen'), MEMBERS: tx('Seçtiğim üyeler') };
const DELIVERY_LABEL: Record<Outcome, string> = { SENT: tx('Gönderildi'), FAILED: tx('Başarısız'), NO_DEVICE: tx('Cihaz yok'), SENDING: tx('Gönderiliyor'), UNKNOWN: tx('Sonucu bilinmiyor') };
const STATE_LABEL: Record<CampaignState, string> = { DRAFT: tx('Taslak'), SCHEDULED: tx('Zamanlandı'), QUEUED: tx('Sırada'), SENDING: tx('Gönderiliyor'), SENT: tx('Gönderildi') };
const day = (iso: string) => `${fmtDate(iso)} ${timeOf(iso)}`;

interface Result { days: number; running: boolean; currency: string | null; reached: { members: number; came: number; cameBefore: number; spend: number | null; spendBefore: number | null; opened: number; openedCame: number }; missed: { members: number; came: number; cameBefore: number }; unknown: number }

/** Bildirimden sonra gelen üyeler: bir hafta öncenin aynı günleri ve bildirim ulaşmayanlarla yan yana. Nedeni bildirimdir denmez. */
function CampaignResult({ businessId, campaign }: { businessId: string; campaign: Campaign }) {
  const q = useAdmin<Result>('mobile-deliveries', `/mobile-admin/campaigns/${campaign.id}/result`, businessId);
  if (!q.data) return q.isPending ? <Loading /> : <ErrorAlert error={q.error} />;
  const { days, running, currency, reached, missed, unknown } = q.data;
  const rate = (n: number, of: number) => fmtPct((n / of) * 100, 0);
  const lines = !reached.members ? [unknown ? t('Bildirimin ulaşıp ulaşmadığı bilinmiyor.') : t('Bildirim hiçbir üyeye ulaşmadı.')] : [
    t('Bildirim ulaşan {n} üyeden {gelen} üye geldi ({oran}). Bir hafta önce aynı günlerde {once} üye gelmişti ({onceki}).', { n: fmtNumber(reached.members), gelen: fmtNumber(reached.came), oran: rate(reached.came, reached.members), once: fmtNumber(reached.cameBefore), onceki: rate(reached.cameBefore, reached.members) }),
    reached.spend === null || reached.spendBefore === null
      ? t('Satışlar birden çok para biriminde olduğu için harcama toplanmadı.')
      : t('Harcadıkları: {tutar} · bir hafta önce: {once}', { tutar: fmtMoney(reached.spend, currency), once: fmtMoney(reached.spendBefore, currency) }),
    ...(reached.opened ? [t('Bildirimi açan {n} üyeden {gelen} üye geldi.', { n: fmtNumber(reached.opened), gelen: fmtNumber(reached.openedCame) })] : []),
    ...(missed.members ? [t('Bildirim ulaşmayan {n} üyeden {gelen} üye geldi ({oran}).', { n: fmtNumber(missed.members), gelen: fmtNumber(missed.came), oran: rate(missed.came, missed.members) })] : []),
  ];
  return (
    <Box component="section" aria-label={t('Bildirimden sonra gelenler')} sx={{ mb: 2 }}>
      <Typography variant="subtitle1" component="h3" fontWeight={600}>{t('Bildirimden sonraki {n} gün', { n: days })}</Typography>
      {lines.map((x, i) => <Typography key={i} variant="body2" sx={{ mt: 0.5 }}>{x}</Typography>)}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
        {running && t('Bildirimin üstünden {n} gün dolmadı; sayılar değişebilir.', { n: days })} {t('Kasada üyeye bağlanan ziyaretler sayılır. Bu üyelerin bir kısmı bildirim olmasa da gelebilirdi.')}
      </Typography>
    </Box>
  );
}

function DeliveriesDialog({ businessId, campaign, result, onClose }: { businessId: string; campaign: Campaign; result: boolean; onClose(): void }) {
  const q = useAdmin<{ items: Delivery[] }>('mobile-deliveries', '/mobile-admin/deliveries', businessId, { campaignId: campaign.id });
  const badge = (r: Delivery) => { const o = r.outcome ?? r.status; return <StatusBadge status={o === 'SENT' ? 'ontrack' : o === 'SENDING' ? 'info' : 'behind'} label={t(DELIVERY_LABEL[o] ?? o)} />; };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{t('Gönderim kaydı · {baslik}', { baslik: campaign.title })}</DialogTitle>
      <DialogContent>
        {result && <CampaignResult businessId={businessId} campaign={campaign} />}
        {q.isPending ? <Loading /> : <ErrorAlert error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Typography color="text.secondary">{t('Kayıt yok.')}</Typography> : (
          <ResponsiveTable label={t('Gönderim kaydı')} rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), badge: badge(r), fields: [{ label: t('Cihaz'), value: r.devices }, { label: t('Açıldı'), value: r.openedAt ? fmtDateTime(r.openedAt) : '–' }, !!r.error && { label: t('Hata'), value: r.error }] })}>
            <Table size="small" aria-label={t('Gönderim kaydı')}>
              <TableHead><TableRow><TableCell>{t('Üye')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell align="right">{t('Cihaz')}</TableCell><TableCell>{t('Açıldı')}</TableCell><TableCell>{t('Hata')}</TableCell></TableRow></TableHead>
              <TableBody>
                {q.data.items.map((r) => (
                  <TableRow key={r.id}><TableCell>{r.memberName}</TableCell><TableCell>{badge(r)}</TableCell><TableCell align="right">{r.devices}</TableCell><TableCell>{r.openedAt ? fmtDateTime(r.openedAt) : '–'}</TableCell><TableCell>{r.error ?? ''}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </ResponsiveTable>
        ))}
      </DialogContent>
      <DialogActions><Button sx={touch} onClick={onClose}>{t('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}

function MembersPicker({ businessId, value, onChange }: { businessId: string; value: Member[]; onChange(v: Member[]): void }) {
  const { api, accountId } = useSession();
  const ids = value.map((m) => m.id);
  const count = useQuery({ queryKey: ['mobile-admin', accountId, 'secili', businessId, ids], queryFn: () => api.post<{ members: number; withDevice: number; selected: number; noConsent: number }>('/mobile-admin/audience', { businessId, memberIds: ids }), enabled: ids.length > 0 });
  return (
    <Stack spacing={1}>
      <MemberPicker businessId={businessId} value={value} onChange={onChange} max={MAX_SELECTED} />
      {count.data && <Typography variant="body2" color="text.secondary">{t('{n} üyeye gider · {acik} üyenin bildirimi açık', { n: fmtNumber(count.data.members), acik: fmtNumber(count.data.withDevice) })}</Typography>}
      {!!count.data?.noConsent && <Alert severity="warning">{t('Ticari ileti izni olmayan {n} üyeye gönderilmez. İzin gönderim anında yeniden bakılır.', { n: fmtNumber(count.data.noConsent) })}</Alert>}
      <ErrorAlert error={count.error} />
    </Stack>
  );
}

const BLANK = { title: '', body: '', url: '', imageUrl: '', audience: 'ALL' as Audience, value: '', members: [] as Member[] };
type Draft = typeof BLANK;

/** Yeni taslak ya da taslağı düzenleme. Düzenlemede bütün alanlar yeniden gönderilir. */
function CampaignForm({ businessId, data, initial, id, onSaved, onCancel }: { businessId: string; data: Overview; initial: Draft; id?: string; onSaved(): void; onCancel?(): void }) {
  const currency = useLoyaltyCurrency();
  const [f, setF] = useState(initial);
  const [uploading, setUploading] = useState(false);
  const pick = data.features?.selectedMembers && data.permissions?.loyalty !== false;
  const chosen = f.audience === 'MEMBERS';
  const audienceValue = f.audience === 'MIN_BALANCE' ? kurusOf(f.value) : f.audience === 'INACTIVE' ? Number(f.value) || null : null;
  const count = useAdmin<{ members: number; withDevice: number }>('mobile-admin', '/mobile-admin/audience', chosen || (f.audience !== 'ALL' && audienceValue === null) ? undefined : businessId, { audience: chosen ? 'ALL' : f.audience, ...(audienceValue !== null ? { audienceValue: String(audienceValue) } : {}) });
  const save = useAccountMutation((api, body: unknown) => (id ? api.patch(`/mobile-admin/campaigns/${id}`, body) : api.post('/mobile-admin/campaigns', body)), KEYS);
  const valid = f.title.trim() && f.body.trim() && (f.audience === 'ALL' || (chosen ? f.members.length > 0 : audienceValue !== null));
  const submit = () => save.mutate({
    businessId, title: f.title, body: f.body, url: f.url || null, audience: f.audience, audienceValue,
    ...(data.features?.files ? { imageUrl: f.imageUrl || null } : {}), ...(chosen ? { memberIds: f.members.map((m) => m.id) } : {}),
  }, { onSuccess: () => { setF(BLANK); onSaved(); } });
  return (
    <Stack spacing={2} data-tour={id ? undefined : 'k-mobil-kampanya-form'}>
      <TextField required label={t('Başlık')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} slotProps={{ htmlInput: { maxLength: 60 } }} />
      <TextField required label={t('Metin')} multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
      <TextField label={t('Açılınca gidilecek sayfa (isteğe bağlı)')} placeholder={t('/menu ya da https://…')} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
      {data.features?.files && <AppImageField upload businessId={businessId} onBusy={setUploading} label={t('Görsel (isteğe bağlı)')} value={f.imageUrl} onChange={(v) => setF((x) => ({ ...x, imageUrl: v }))} />}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} data-tour={id ? undefined : 'k-mobil-kitle'}>
        <TextField select label={t('Kitle')} value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as Audience, value: '' })} sx={{ minWidth: 220 }}>
          {(Object.keys(AUDIENCE_LABEL) as Audience[]).filter((k) => k !== 'MEMBERS' || pick || initial.audience === 'MEMBERS').map((k) => <MenuItem key={k} value={k}>{t(AUDIENCE_LABEL[k])}</MenuItem>)}
        </TextField>
        {(f.audience === 'MIN_BALANCE' || f.audience === 'INACTIVE') && <TextField label={f.audience === 'MIN_BALANCE' ? (data.program?.type === 'STAMP' ? t('Damga (×100 kuruş girilir)') : unitLabel(t('Bakiye (TL)'), currency)) : t('Gün')} value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />}
        {!chosen && <Typography variant="body2" sx={{ alignSelf: 'center' }} color="text.secondary">{count.data ? t('{n} üye · {acik} üyenin bildirimi açık', { n: fmtNumber(count.data.members), acik: fmtNumber(count.data.withDevice) }) : ''}</Typography>}
      </Stack>
      {chosen && <MembersPicker businessId={businessId} value={f.members} onChange={(members) => setF((x) => ({ ...x, members }))} />}
      <NotificationPreview business={data.business} title={f.title} body={f.body} imageUrl={f.imageUrl} />
      <ErrorAlert error={save.error} />
      <Stack direction="row" spacing={1}>
        <Button variant="contained" sx={touch} disabled={!valid || uploading || save.isPending} onClick={submit}>{t('Taslak kaydet')}</Button>
        {onCancel && <Button sx={touch} disabled={save.isPending} onClick={onCancel}>{t('Vazgeç')}</Button>}
      </Stack>
    </Stack>
  );
}

function EditCampaign({ businessId, data, id, onClose }: { businessId: string; data: Overview; id: string; onClose(): void }) {
  const narrow = useNarrowScreen();
  const { api, accountId } = useSession();
  // Seçili üyeler yalnız ayrıntıda gelir. Pencere kapanınca unutulur: taslak her açılışta yeniden okunur.
  const q = useQuery({ queryKey: ['mobile-campaign', accountId, id], queryFn: () => api.get<Campaign & { members: (Member & { consent: boolean })[] }>(`/mobile-admin/campaigns/${id}?businessId=${businessId}`), gcTime: 0, refetchOnWindowFocus: false });
  const c = q.data;
  const audience = c?.audienceType ?? c?.audience ?? 'ALL';
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={narrow} aria-labelledby="campaign-edit-title">
      <DialogTitle id="campaign-edit-title">{t('Bildirimi düzenle')}</DialogTitle>
      <DialogContent>
        <Box sx={{ pt: 1 }}>
          {!c ? (q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Loading />) : (
            <CampaignForm businessId={businessId} data={data} id={id} onSaved={onClose} onCancel={onClose}
              initial={{ title: c.title, body: c.body, url: c.url ?? '', imageUrl: c.imageUrl ?? '', audience, value: c.audienceValue === null ? '' : audience === 'MIN_BALANCE' ? String(c.audienceValue / 100).replace('.', ',') : String(c.audienceValue), members: c.members.map(({ id: m, name, code }) => ({ id: m, name, code })) }} />
          )}
        </Box>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({ business, campaign, audience, busy, error, onSend, onClose }: { business: string; campaign: Campaign; audience: string; busy: boolean; error: unknown; onSend(at: string | null): void; onClose(): void }) {
  const [later, setLater] = useState(false);
  const [at, setAt] = useState(() => localTime(new Date(Date.now() + 3_600_000).toISOString()));
  const when = at ? new Date(at) : null;
  const bad = later && (!when || !(when.getTime() > Date.now()));
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="campaign-send-title">
      <DialogTitle id="campaign-send-title">{t('Bildirimi gönder')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <NotificationPreview business={business} title={campaign.title} body={campaign.body} imageUrl={campaign.imageUrl} />
          <Typography variant="body2" color="text.secondary">{t('Kitle')}: {audience}</Typography>
          <RadioGroup value={later ? 'later' : 'now'} onChange={(e) => setLater(e.target.value === 'later')} aria-label={t('Gönderim zamanı')}>
            <FormControlLabel value="now" control={<Radio />} label={t('Hemen gönder')} sx={touch} />
            <FormControlLabel value="later" control={<Radio />} label={t('İleri bir tarihte gönder')} sx={touch} />
          </RadioGroup>
          {later && <TextField type="datetime-local" label={t('Tarih ve saat')} value={at} onChange={(e) => setAt(e.target.value)} error={bad} helperText={bad ? t('Gelecekte bir zaman seçin.') : t('Bu cihazın saatine göre.')} slotProps={{ inputLabel: { shrink: true } }} />}
          {!later && <Alert severity="info">{t('Gönderilen bildirim geri alınamaz.')}</Alert>}
          <ErrorAlert error={error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button sx={touch} disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" sx={touch} disabled={busy || bad} onClick={() => onSend(later ? when!.toISOString() : null)}>{later ? t('Zamanla') : t('Gönder')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function CampaignsTab({ businessId, data }: { businessId: string; data: Overview }) {
  const currency = useLoyaltyCurrency();
  const chosen = useChosenMembers(businessId);
  const ready = chosen && data.features?.selectedMembers && data.permissions?.loyalty !== false;
  const [log, setLog] = useState<Campaign | null>(null);
  const [sending, setSending] = useState<Campaign | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Campaign | null>(null);
  const planned = !!data.features?.schedule;
  const send = useAccountMutation((api, v: { id: string; at: string | null }) => api.post(`/mobile-admin/campaigns/${v.id}/send`, { businessId, ...(v.at ? { scheduledAt: v.at } : {}) }), KEYS);
  const unschedule = useAccountMutation((api, id: string) => api.post(`/mobile-admin/campaigns/${id}/unschedule`, { businessId }), KEYS);
  const remove = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/campaigns/${id}?businessId=${businessId}`), KEYS);
  const audience = (r: Campaign) => {
    const type = r.audienceType ?? r.audience;
    if (type === 'MEMBERS') return t('Seçilen üyeler: {n}', { n: fmtNumber(r.selectedCount ?? 0) });
    return t(AUDIENCE_LABEL[type]) + (r.audienceValue === null ? '' : ` ${type === 'MIN_BALANCE' ? fmtMoney(r.audienceValue, currency) : t('{n} gün', { n: r.audienceValue })}`);
  };
  const badge = (r: Campaign) => {
    const s = stateOf(r);
    return <StatusBadge status={s === 'SENT' ? 'ontrack' : s === 'DRAFT' || s === 'SCHEDULED' ? 'info' : 'behind'} label={s === 'SENT' && r.sentAt ? t('Gönderildi · {tarih}', { tarih: fmtDateTime(r.sentAt) }) : s === 'SCHEDULED' && r.scheduledAt ? t('Zamanlandı · {tarih}', { tarih: day(r.scheduledAt) }) : t(STATE_LABEL[s])} />;
  };
  const unknown = (r: Campaign) => (r.unknown ? t('{n} üyenin sonucu bilinmiyor', { n: fmtNumber(r.unknown) }) : '');
  const erase = (r: Campaign) => <Button color="error" sx={touch} aria-label={t('{ad}: sil', { ad: r.title })} onClick={() => { remove.reset(); setRemoving(r); }}>{t('Sil')}</Button>;
  const actions = (r: Campaign) => {
    const s = stateOf(r);
    if (s === 'DRAFT') return (
      <>
        <Button variant="contained" sx={touch} disabled={send.isPending} onClick={() => { send.reset(); if (planned) setSending(r); else send.mutate({ id: r.id, at: null }); }}>{t('Gönder')}</Button>
        {planned && <Button sx={touch} aria-label={t('{ad}: düzenle', { ad: r.title })} onClick={() => setEditing(r.id)}>{t('Düzenle')}</Button>}
        {erase(r)}
      </>
    );
    if (s === 'SCHEDULED') return <><Button sx={touch} disabled={unschedule.isPending} onClick={() => unschedule.mutate(r.id)}>{t('Taslağa al')}</Button>{erase(r)}</>;
    return <><Button sx={touch} onClick={() => setLog(r)}>{t('Gönderim kaydı')}</Button>{s === 'SENT' && planned && erase(r)}</>;
  };
  const waiting = (r: Campaign) => ['DRAFT', 'SCHEDULED'].includes(stateOf(r));
  return (
    <Stack spacing={2}>
      <SectionCard title={t('Yeni bildirim kampanyası')} subtitle={t('Uygulamada bildirime izin veren üyelerin telefonuna gider. Önce taslak olarak kaydedilir, sonra gönderilir.')}>
        {chosen && !ready && <Alert severity="warning" sx={{ mb: 2 }}>{t('Listeden seçtiğiniz üyeler taşınamadı: üye seçmek için işletmenin tamamında sadakat yetkisi gerekir. Aşağıdaki taslak seçtiğiniz kitleye gider.')}</Alert>}
        <CampaignForm businessId={businessId} data={data} initial={ready ? { ...BLANK, title: t(CHOSEN_TITLE[chosen.reason]), audience: 'MEMBERS', members: chosen.members } : BLANK} onSaved={() => undefined} />
      </SectionCard>
      <ErrorAlert error={(sending ? null : send.error) ?? unschedule.error} />
      {data.campaigns.length === 0 ? (
        <EmptyState title={t('Henüz kampanya yok')} text={t('İlk bildirimi yukarıdan hazırlayın.')} />
      ) : (
        <Box data-tour="k-mobil-gonderim">
          <ResponsiveTable
            label={t('Bildirim kampanyaları')}
            rows={data.campaigns}
            rowKey={(r) => r.id}
            card={(r) => ({ title: r.title, subtitle: r.body, badge: badge(r), fields: [{ label: t('Kitle'), value: audience(r) }, !waiting(r) && { label: t('Sonuç'), value: [t('{ulasti}/{hedef} ulaştı · {basarisiz} başarısız · {acildi} açıldı', { ulasti: fmtNumber(r.delivered), hedef: fmtNumber(r.targeted), basarisiz: fmtNumber(r.failed), acildi: fmtNumber(r.opened) }), unknown(r)].filter(Boolean).join(' · ') }], actions: actions(r) })}
          >
            <Table size="small" aria-label={t('Bildirim kampanyaları')}>
              <TableHead><TableRow><TableCell>{t('Kampanya')}</TableCell><TableCell>{t('Kitle')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell align="right">{t('Hedef')}</TableCell><TableCell align="right">{t('Ulaştı')}</TableCell><TableCell align="right">{t('Başarısız')}</TableCell><TableCell align="right">{t('Açıldı')}</TableCell><TableCell align="right">{t('İşlem|eylem')}</TableCell></TableRow></TableHead>
              <TableBody>
                {data.campaigns.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}><Typography variant="body2" fontWeight={600}>{r.title}</Typography><Typography variant="caption" color="text.secondary">{r.body}</Typography></TableCell>
                    <TableCell>{audience(r)}</TableCell>
                    <TableCell sx={{ '& [data-status]': { whiteSpace: 'normal' } }}>{badge(r)}{unknown(r) && <Typography variant="caption" color="text.secondary" component="p">{unknown(r)}</Typography>}</TableCell>
                    {[r.targeted, r.delivered, r.failed, r.opened].map((n, i) => <TableCell key={i} align="right">{waiting(r) ? '–' : fmtNumber(n)}</TableCell>)}
                    <TableCell align="right">{actions(r)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ResponsiveTable>
        </Box>
      )}
      {log && <DeliveriesDialog businessId={businessId} campaign={log} result={!!data.features?.campaignResult && data.permissions?.loyalty !== false && stateOf(log) === 'SENT'} onClose={() => setLog(null)} />}
      {editing && <EditCampaign businessId={businessId} data={data} id={editing} onClose={() => setEditing(null)} />}
      {sending && <SendDialog business={data.business} campaign={sending} audience={audience(sending)} busy={send.isPending} error={send.error} onClose={() => setSending(null)} onSend={(at) => send.mutate({ id: sending.id, at }, { onSuccess: () => setSending(null) })} />}
      <ConfirmDialog
        open={!!removing}
        title={t('Bildirim silinsin mi?')}
        text={removing ? (stateOf(removing) === 'SENT' ? t('"{ad}" listeden kalkar. Üyelere giden bildirim geri alınmaz.', { ad: removing.title }) : t('"{ad}" silinir ve gönderilmez.', { ad: removing.title })) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Stack>
  );
}
