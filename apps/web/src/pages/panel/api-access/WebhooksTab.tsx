/**
 * Dış sisteme olay bildirimi (docs/sozlesme/dis-olay-bildirimi.md): adresler,
 * deneme gönderimi, imza anahtarı ve gönderimlerin izlenmesi.
 *
 * İmza anahtarı yalnız oluşturma ve yenileme yanıtında gelir; ekranda da bir
 * kez gösterilir, hiçbir yerde saklanmaz.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  FormLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import type { WebhookDelivery, WebhookDeliveryDetail, WebhookEndpoint, WebhookList, WebhookSecret, WebhookTestResult } from '../../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t as translate } from '../../../i18n';
import { durationText, query } from '../../../lib/apiAccess';
import { fmtDateTime, fmtNumber } from '../../../lib/format';
import { ago } from '../../../lib/posHub';
import { useBranches, useOnce } from '../../../lib/queries';
import { answerLost } from '../../../lib/safePost';
import { useSession } from '../../../lib/session';
import { DELIVERY_STATUS, eventLabel, GRACE_HOURS, webhookErrorText, webhookUrlProblem } from '../../../lib/webhooks';
import { SecretDialog } from './SecretDialog';

const LIST = 'api-webhooks';
const DELIVERIES = 'api-webhook-deliveries';

/** Yanıt kaybolsa da liste yenilenir: kayıt sunucuda yazılmış olabilir. */
function useWebhookMutation<V, R = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: V) => Promise<R>) {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: V) => fn(api, vars),
    onSettled: () => Promise.all([LIST, DELIVERIES].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

export function WebhooksTab() {
  const { api, accountId } = useSession();
  const list = useQuery({ queryKey: [LIST, accountId], queryFn: () => api.get<WebhookList>('/api-access/webhooks'), enabled: !!accountId });
  const [editing, setEditing] = useState<WebhookEndpoint | 'new' | null>(null);
  const [secret, setSecret] = useState<(WebhookSecret & { name: string }) | null>(null);
  const [rotating, setRotating] = useState<WebhookEndpoint | null>(null);
  const [deleting, setDeleting] = useState<WebhookEndpoint | null>(null);
  const [pausing, setPausing] = useState<WebhookEndpoint | null>(null);
  const [watching, setWatching] = useState<string | null>(null);
  const setActive = useWebhookMutation<{ id: string; active: boolean }>((a, v) => a.patch(`/api-access/webhooks/${v.id}`, { active: v.active }));
  const remove = useWebhookMutation<string>((a, id) => a.delete(`/api-access/webhooks/${id}`));
  const data = list.data;

  if (list.error instanceof ApiError && list.error.status === 404 && !data) {
    return <EmptyState title={translate('Bildirim adresi bu sürümde yok')} text={translate('Sunucu güncellenince bu bölüm kendiliğinden açılır.')} />;
  }
  const full = !!data && data.endpoints.length >= data.limits.maxEndpoints;
  const watched = data?.endpoints.find((e) => e.id === watching);
  return (
    <Stack spacing={2}>
      <ErrorAlert error={list.error} />
      {list.isPending && <Loading />}
      {data && (
        <>
          <Typography variant="body2" color="text.secondary">
            {translate('Satış tamamlandığında, değiştiğinde, iptal ya da iade edildiğinde ve stok hareket ettiğinde kendi yazılımınıza haber gider. Yazılımınızın sürekli sorması gerekmez.')}
          </Typography>
          {!data.outboundOpen && <Alert severity="info">{translate('Bu kurulumda bildirim gönderilmez. Adres kaydedebilirsiniz; denemeler başarısız görünür.')}</Alert>}
          <Box>
            <Button variant="contained" disabled={full} onClick={() => setEditing('new')}>
              {translate('+ Bildirim adresi ekle')}
            </Button>
            {full && (
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                {translate('En çok {n} adres eklenebilir. Yenisi için birini silin.', { n: data.limits.maxEndpoints })}
              </Typography>
            )}
          </Box>
          {data.endpoints.length === 0 ? (
            <EmptyState
              title={translate('Henüz bildirim adresi yok')}
              text={translate('Muhasebe, stok ya da kendi yazılımınızın verdiği https adresini ekleyin. Kaydettikten sonra tek dokunuşla deneme gönderebilirsiniz.')}
            />
          ) : (
            data.endpoints.map((e) => (
              <EndpointCard
                key={e.id}
                endpoint={e}
                busy={setActive.isPending && setActive.variables?.id === e.id}
                error={setActive.variables?.id === e.id ? setActive.error : null}
                onEdit={() => setEditing(e)}
                onRotate={() => setRotating(e)}
                onDelete={() => { remove.reset(); setDeleting(e); }}
                onDeliveries={() => setWatching(e.id)}
                onActive={(active) => { setActive.reset(); if (active) setActive.mutate({ id: e.id, active }); else setPausing(e); }}
              />
            ))
          )}
          <SectionCard title={translate('Yazılımcı için')} subtitle={translate('Bu bilgileri bildirimi alacak yazılımı kuran kişiye verin.')}>
            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.75, typography: 'body2' } }}>
              <li>{translate('İstek POST ile ve JSON gövdeyle gelir. {n} saniye içinde 2xx yanıt vermek kabul demektir; işi sonra yapın.', { n: data.limits.timeoutSeconds })}</li>
              <li>{translate('Her isteğin X-Roof-Signature başlığında imza vardır: "saniye.ham gövde" metninin imza anahtarıyla HMAC-SHA256 özeti. İmzası tutmayan ya da beş dakikadan eski isteği reddedin.')}</li>
              <li>{translate('Aynı olay birden çok kez ya da sırası değişmiş gelebilir. Olayı id alanıyla ayıklayın; aynı fişte createdAt değeri en büyük olan geçerlidir.')}</li>
              <li>{translate('Yanıt alınamazsa bildirim yaklaşık iki gün boyunca {n} kez daha denenir. Gönderim kayıtları {gun} gün saklanır.', { n: data.limits.retryMinutes.length, gun: data.limits.retentionDays })}</li>
            </Box>
          </SectionCard>
        </>
      )}
      {editing && (
        <EndpointDialog
          endpoint={editing === 'new' ? null : editing}
          events={data?.events ?? []}
          onClose={() => setEditing(null)}
          onCreated={(created) => { setEditing(null); setSecret(created); }}
        />
      )}
      {rotating && <RotateDialog endpoint={rotating} onClose={() => setRotating(null)} onDone={(s) => { setRotating(null); setSecret(s); }} />}
      {secret && (
        <SecretDialog
          title={translate('İmza anahtarı')}
          warning={translate('İmza anahtarını şimdi kopyalayın. Bu pencere kapanınca bir daha gösterilmez; kaybederseniz yenilersiniz.')}
          value={secret.secret}
          note={secret.previousSecretUntil ? translate('{ad} · eski anahtar {tarih} anına kadar geçerli', { ad: secret.name, tarih: fmtDateTime(secret.previousSecretUntil) }) : secret.name}
          onClose={() => setSecret(null)}
        />
      )}
      {watched && <DeliveriesDialog endpoint={watched} events={data?.events ?? []} onClose={() => setWatching(null)} />}
      <ConfirmDialog
        open={!!pausing}
        title={translate('Bildirimler durdurulsun mu?')}
        text={translate('"{ad}" durduğu sürece olan olaylar sıraya girmez ve sonradan da gönderilmez. Şu an sırada bekleyenler yeniden açtığınızda gönderilir.', { ad: pausing?.name ?? '' })}
        confirmLabel={translate('Durdur')}
        busy={setActive.isPending}
        error={setActive.error}
        onConfirm={() => pausing && setActive.mutate({ id: pausing.id, active: false }, { onSuccess: () => setPausing(null) })}
        onClose={() => setPausing(null)}
      />
      <ConfirmDialog
        open={!!deleting}
        title={translate('Bildirim adresi silinsin mi?')}
        text={translate('"{ad}" adresine artık bildirim gitmez, sırada bekleyen {n} bildirim iptal olur. Geri alınamaz.', { ad: deleting?.name ?? '', n: deleting?.pending ?? 0 })}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

function EndpointCard({ endpoint: e, busy, error, onEdit, onRotate, onDelete, onDeliveries, onActive }: {
  endpoint: WebhookEndpoint;
  busy: boolean;
  error: unknown;
  onEdit(): void;
  onRotate(): void;
  onDelete(): void;
  onDeliveries(): void;
  onActive(active: boolean): void;
}) {
  const test = useWebhookMutation<void, WebhookTestResult>((a) => a.post(`/api-access/webhooks/${e.id}/test`));
  const testOnce = useOnce(test);
  const state = e.active
    ? e.consecutiveFailures > 0
      ? { status: 'behind' as const, label: translate('Gönderilemiyor') }
      : { status: 'ahead' as const, label: translate('Açık|adres') }
    : e.pausedReason === 'FAILING'
      ? { status: 'critical' as const, label: translate('Kendiliğinden durdu') }
      : { status: 'locked' as const, label: translate('Durduruldu') };
  const r = test.data;
  return (
    <Box component="section" aria-label={e.name} data-testid={`webhook-${e.id}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography component="h3" variant="subtitle1">{e.name}</Typography>
          <StatusBadge status={state.status} label={state.label} />
        </Stack>
        <Typography variant="body2" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>{e.url}</Typography>
        <Typography variant="body2" color="text.secondary">
          {e.events.map(eventLabel).join(', ')} · {e.allBranches ? translate('Bütün şubeler') : e.branches.map((b) => b.name).join(', ')}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {e.lastSuccessAt ? translate('Son başarılı gönderim: {zaman}', { zaman: ago(e.lastSuccessAt) }) : translate('Henüz başarılı gönderim yok')}
          {' · '}{translate('Sırada {n}', { n: fmtNumber(e.pending) })}
          {' · '}{translate('Gönderilemeyen {n}', { n: fmtNumber(e.failed) })}
          {e.previousSecretUntil ? ` · ${translate('Eski imza anahtarı {tarih} anına kadar geçerli', { tarih: fmtDateTime(e.previousSecretUntil) })}` : ''}
        </Typography>
        {!e.active && e.pausedReason === 'FAILING' && (
          <Alert severity="warning">{translate('Üç gündür hiçbir bildirim ulaşmadığı için durduruldu. Durduğu sürede olan olaylar sonradan gönderilmez. Alıcı düzelince yeniden açın.')}</Alert>
        )}
        <ErrorAlert error={error ?? test.error} />
        {r && (
          <Alert severity={r.ok ? 'success' : 'warning'} onClose={() => test.reset()}>
            {r.ok
              ? translate('Deneme ulaştı ({sure}).', { sure: durationText(r.durationMs) })
              : translate('Deneme ulaşmadı: {neden}', { neden: webhookErrorText(r.error, r.status) })}
          </Alert>
        )}
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button size="small" variant="outlined" disabled={test.isPending} onClick={() => testOnce()}>
            {test.isPending ? translate('Gönderiliyor…') : translate('Deneme gönder')}
          </Button>
          <Button size="small" onClick={onDeliveries}>{translate('Gönderimler')}</Button>
          <Button size="small" onClick={onEdit}>{translate('Düzenle')}</Button>
          <Button size="small" onClick={onRotate}>{translate('İmza anahtarını yenile')}</Button>
          <Button size="small" disabled={busy} onClick={() => onActive(!e.active)}>{e.active ? translate('Durdur') : translate('Yeniden aç')}</Button>
          <Button size="small" color="error" onClick={onDelete}>{translate('Sil')}</Button>
        </Stack>
      </Stack>
    </Box>
  );
}

function EndpointDialog({ endpoint, events, onClose, onCreated }: {
  endpoint: WebhookEndpoint | null;
  events: string[];
  onClose(): void;
  onCreated(s: WebhookSecret & { name: string }): void;
}) {
  const branches = useBranches();
  const [name, setName] = useState(endpoint?.name ?? '');
  const [url, setUrl] = useState(endpoint?.url ?? '');
  const [picked, setPicked] = useState<string[]>(endpoint?.events ?? events.filter((x) => x.startsWith('sale.')));
  const [all, setAll] = useState(endpoint?.allBranches ?? true);
  const [branchIds, setBranchIds] = useState<string[]>(endpoint?.branches.map((b) => b.id) ?? []);
  // Kapatılmış şube seçimden çıkarılabilsin diye adıyla listede kalır.
  const options = [
    ...(branches.data ?? []).filter((b) => !b.archivedAt).map((b) => ({ id: b.id, name: b.name })),
    ...(branches.data ? (endpoint?.branches ?? []).filter((x) => !branches.data.some((b) => b.id === x.id && !b.archivedAt)).map((b) => ({ id: b.id, name: translate('{ad} (kapalı)', { ad: b.name }) })) : []),
  ];
  const body = { name: name.trim(), url: url.trim(), events: picked, branchIds: all ? [] : branchIds };
  const save = useWebhookMutation<void, WebhookSecret>((a) => {
    if (!endpoint) return a.post('/api-access/webhooks', body);
    const same = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
    return a.patch(`/api-access/webhooks/${endpoint.id}`, {
      ...(body.name !== endpoint.name ? { name: body.name } : {}),
      ...(body.url !== endpoint.url ? { url: body.url } : {}),
      ...(!same(body.events, endpoint.events) ? { events: body.events } : {}),
      ...(!same(body.branchIds, endpoint.branches.map((b) => b.id)) ? { branchIds: body.branchIds } : {}),
    });
  });
  // Oluşturma isteğinin kimliği yok: yanıtı kaybolan kayıt yazılmış olabilir, ikinci kez gönderilmez.
  const unsure = !endpoint && !!save.error && answerLost(save.error);
  const saveOnce = useOnce(save);
  const problem = webhookUrlProblem(url);
  const ready = body.name.length >= 2 && !!url.trim() && !problem && picked.length > 0 && (all || branchIds.length > 0) && !unsure;
  const toggle = (e: string) => setPicked((p) => (p.includes(e) ? p.filter((x) => x !== e) : events.filter((x) => x === e || p.includes(x))));
  return (
    <Dialog open onClose={() => !save.isPending && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>{endpoint ? translate('Bildirim adresini düzenle') : translate('Bildirim adresi ekle')}</DialogTitle>
      <DialogContent>
        {unsure
          ? <Alert severity="warning">{translate('Yanıt alınamadı, adres kaydedilmiş olabilir. Pencereyi kapatıp listeye bakın. Listede varsa imza anahtarını yenileyerek görebilirsiniz.')}</Alert>
          : <ErrorAlert error={save.error} />}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} helperText={translate('Bildirimi alan yazılımın adı. Örneğin: Muhasebe.')} />
          <TextField
            label={translate('Adres (https)')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputProps={{ maxLength: 500, inputMode: 'url', autoCapitalize: 'none', spellCheck: false }}
            placeholder="https://"
            error={!!problem}
            helperText={problem ?? translate('Bildirimi alacak yazılımın verdiği, internetten açılan https adresi.')}
          />
          <FormControl component="fieldset" error={picked.length === 0}>
            <FormLabel component="legend">{translate('Hangi olaylarda haber gitsin?')}</FormLabel>
            <FormGroup>
              {events.map((e) => (
                <FormControlLabel key={e} control={<Checkbox checked={picked.includes(e)} onChange={() => toggle(e)} />} label={eventLabel(e)} />
              ))}
            </FormGroup>
            {picked.length === 0 && <FormHelperText>{translate('En az bir olay seçin.')}</FormHelperText>}
          </FormControl>
          <FormControlLabel control={<Checkbox checked={all} onChange={(e) => setAll(e.target.checked)} />} label={translate('Bütün şubeler (sonradan açılanlar dahil)')} />
          {!all && (
            <TextField
              select
              label={translate('Şubeler')}
              value={branchIds}
              onChange={(e) => setBranchIds(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}
              SelectProps={{ multiple: true }}
              error={branchIds.length === 0}
              helperText={branchIds.length === 0 ? translate('En az bir şube seçin.') : translate('Yalnız bu şubelerin olayları gönderilir.')}
            >
              {options.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{unsure ? translate('Kapat') : translate('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!ready || save.isPending}
          onClick={() => saveOnce(undefined, (r) => (endpoint ? onClose() : onCreated({ ...r, name: body.name })))}
        >
          {endpoint ? translate('Kaydet') : translate('Ekle')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RotateDialog({ endpoint, onClose, onDone }: { endpoint: WebhookEndpoint; onClose(): void; onDone(s: WebhookSecret & { name: string }): void }) {
  const [grace, setGrace] = useState(24);
  const rotate = useWebhookMutation<void, WebhookSecret>((a) => a.post(`/api-access/webhooks/${endpoint.id}/secret`, { graceHours: grace }));
  const rotateOnce = useOnce(rotate);
  const unsure = !!rotate.error && answerLost(rotate.error);
  return (
    <Dialog open onClose={() => !rotate.isPending && onClose()} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('İmza anahtarını yenile')}</DialogTitle>
      <DialogContent>
        {unsure
          ? <Alert severity="warning">{translate('Yanıt alınamadı, anahtar yenilenmiş olabilir. Yeni anahtarı görmek için yeniden yenileyin; o zaman alıcıda kayıtlı anahtar hemen geçersiz olur.')}</Alert>
          : <ErrorAlert error={rotate.error} />}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{translate('"{ad}" için yeni imza anahtarı oluşturulur. Seçtiğiniz süre boyunca istekler iki anahtarla da imzalanır; alıcıyı bu sürede güncelleyin.', { ad: endpoint.name })}</Typography>
          <TextField select label={translate('Eski anahtar ne kadar geçerli kalsın?')} value={grace} onChange={(e) => setGrace(Number(e.target.value))}>
            {GRACE_HOURS.map((h) => (
              <MenuItem key={h} value={h}>{h === 0 ? translate('Hemen geçersiz olsun') : h < 48 ? translate('{n} saat', { n: h }) : translate('{n} gün', { n: h / 24 })}</MenuItem>
            ))}
          </TextField>
          {grace === 0 && <Alert severity="warning">{translate('Alıcı yeni anahtarı girene kadar gelen istekleri reddeder.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={rotate.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={rotate.isPending} onClick={() => rotateOnce(undefined, (s) => onDone({ ...s, name: endpoint.name }))}>
          {translate('Yenile')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DeliveriesDialog({ endpoint, events, onClose }: { endpoint: WebhookEndpoint; events: string[]; onClose(): void }) {
  const { api, accountId } = useSession();
  const [status, setStatus] = useState('');
  const [event, setEvent] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const base = `/api-access/webhooks/${endpoint.id}`;
  const list = useInfiniteQuery({
    queryKey: [DELIVERIES, accountId, endpoint.id, status, event],
    queryFn: ({ pageParam }) => api.get<{ items: WebhookDelivery[]; nextCursor: string | null }>(`${base}/deliveries${query({ status, event, limit: 50, cursor: pageParam ?? undefined })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!accountId,
    // Sıradaki gönderim birkaç saniyede sonuçlanır; pencere açıkken kendiliğinden görünsün.
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.items.some((d) => d.status === 'PENDING')) ? 5_000 : false),
  });
  const retry = useWebhookMutation<string, { queued: number }>((a, id) => a.post(`${base}/deliveries/${id}/retry`));
  const retryAll = useWebhookMutation<void, { queued: number }>((a) => a.post(`${base}/retry-failed`));
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{translate('Gönderimler · {ad}', { ad: endpoint.name })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
              <MenuItem value="">{translate('Tümü')}</MenuItem>
              {Object.entries(DELIVERY_STATUS).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v.label)}</MenuItem>)}
            </TextField>
            <TextField select size="small" label={translate('Olay|bildirim')} value={event} onChange={(e) => setEvent(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Tümü')}</MenuItem>
              {[...events, 'webhook.test'].map((k) => <MenuItem key={k} value={k}>{eventLabel(k)}</MenuItem>)}
            </TextField>
            {endpoint.failed > 0 && (
              <Button disabled={!endpoint.active || retryAll.isPending} onClick={() => retryAll.mutate()}>
                {translate('Gönderilemeyenleri yeniden gönder ({n})', { n: fmtNumber(endpoint.failed) })}
              </Button>
            )}
          </Stack>
          {!endpoint.active && <Alert severity="info">{translate('Adres durdurulmuş. Yeniden göndermek için önce adresi açın.')}</Alert>}
          {(retry.data ?? retryAll.data) && !retry.error && !retryAll.error && (
            <Alert severity="success" onClose={() => { retry.reset(); retryAll.reset(); }}>
              {translate('{n} bildirim yeniden sıraya alındı.', { n: fmtNumber((retryAll.data ?? retry.data)!.queued) })}
            </Alert>
          )}
          <ErrorAlert error={list.error ?? retry.error ?? retryAll.error} />
          {list.isPending && <Loading />}
          {list.data && rows.length === 0 && <EmptyState title={translate('Gönderim yok')} text={translate('Seçilen olaylardan biri olunca ya da deneme gönderince burada görünür.')} />}
          {rows.length > 0 && (
            <Stack component="ul" spacing={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {rows.map((d) => {
                const last = d.log.at(-1);
                return (
                  <Box component="li" key={d.id} data-testid={`delivery-${d.id}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>{eventLabel(d.event)}</Typography>
                      <StatusBadge status={DELIVERY_STATUS[d.status].status} label={translate(DELIVERY_STATUS[d.status].label)} />
                      <Typography variant="body2" color="text.secondary">{fmtDateTime(d.createdAt)}</Typography>
                      <Box sx={{ flex: 1 }} />
                      <Button size="small" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? translate('Gizle') : translate('Ayrıntı')}</Button>
                      {(d.status === 'FAILED' || d.status === 'DELIVERED') && d.event !== 'webhook.test' && (
                        <Button size="small" disabled={!endpoint.active || retry.isPending} onClick={() => { retryAll.reset(); retry.mutate(d.id); }}>{translate('Yeniden gönder')}</Button>
                      )}
                    </Stack>
                    {last?.error && d.status !== 'DELIVERED' && <Typography variant="body2" color="text.secondary">{webhookErrorText(last.error, last.status)}</Typography>}
                    {d.status === 'PENDING' && d.attempts > 0 && d.nextAttemptAt && (
                      <Typography variant="body2" color="text.secondary">{translate('Sıradaki deneme: {tarih}', { tarih: fmtDateTime(d.nextAttemptAt) })}</Typography>
                    )}
                    {open === d.id && <DeliveryDetail base={base} id={d.id} />}
                  </Box>
                );
              })}
            </Stack>
          )}
          {list.hasNextPage && <Button onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>{translate('Daha fazla')}</Button>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function DeliveryDetail({ base, id }: { base: string; id: string }) {
  const { api, accountId } = useSession();
  const q = useQuery({ queryKey: [DELIVERIES, accountId, 'detail', id], queryFn: () => api.get<WebhookDeliveryDetail>(`${base}/deliveries/${id}`), enabled: !!accountId });
  const d = q.data;
  return (
    <Box sx={{ mt: 1 }}>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading />}
      {d && (
        <Stack spacing={1}>
          {d.log.length > 0 && (
            <Box component="ol" aria-label={translate('Denemeler')} sx={{ m: 0, pl: 2.5, typography: 'body2' }}>
              {d.log.map((l, i) => (
                <li key={`${l.at}-${i}`}>
                  {fmtDateTime(l.at)} · {l.error ? webhookErrorText(l.error, l.status) : translate('Ulaştı ({kod})', { kod: l.status ?? 200 })} · {durationText(l.durationMs)}
                </li>
              ))}
            </Box>
          )}
          <Typography variant="caption" color="text.secondary">{translate('Gönderilen içerik')}</Typography>
          <Box component="pre" tabIndex={0} aria-label={translate('Gönderilen içerik')} sx={{ m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12, maxHeight: 280, overflow: 'auto' }}>
            {JSON.stringify(d.payload, null, 2)}
          </Box>
        </Stack>
      )}
    </Box>
  );
}
