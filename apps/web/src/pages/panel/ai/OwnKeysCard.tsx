/**
 * Kendi yapay zekâ anahtarı: dört sağlayıcı kartı. Anahtar bir kez girilir,
 * mühürlü saklanır ve bir daha gösterilmez (yalnız son 4 karakteri). Kaydedince
 * sunucu ücretsiz sınar; yalnız çalışan anahtar "Kullan" ile etkinleşir.
 */
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Grid,
  IconButton,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { OWN_KEY_STEPS } from './ownKeySteps';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { AI_INVALIDATE, type AiEffort, COST_LABEL, EFFORT_LABEL, EFFORTS, OWN_KEY_TASK_LABEL, type OwnKeyList, type OwnKeyProvider, type OwnKeyTask, type OwnKeyTestResult, ownKeyTone, useModelComparison, useOwnKeys } from '../../../lib/ai';
import { fmtDateTime, fmtDay } from '../../../lib/format';
import { ModelComparison } from './ModelComparison';
import { OwnKeyCapForm } from './OwnKeyCap';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { currentLocale, t as translate } from '../../../i18n';

const num = (n: number) => n.toLocaleString(currentLocale());

function ProviderCard({ p, anyActive, price }: { p: OwnKeyProvider; anyActive: boolean; /** Kayıtlı modelin liste fiyatı. */ price?: { inputUsd: number; outputUsd: number } | null }) {
  const { api } = useSession();
  const [apiKey, setApiKey] = useState('');
  const [show, setShow] = useState(false);
  const [model, setModel] = useState(p.model ?? p.defaultModel);
  const [tasks, setTasks] = useState<Record<OwnKeyTask, string>>({
    ASSISTANT: p.taskModels?.ASSISTANT ?? '',
    INVOICE_READ: p.taskModels?.INVOICE_READ ?? '',
    SHIFT_EXPLAIN: p.taskModels?.SHIFT_EXPLAIN ?? '',
  });
  const [efforts, setEfforts] = useState<Partial<Record<OwnKeyTask, AiEffort>>>(p.taskEfforts ?? {});
  const [live, setLive] = useState<string[] | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [testResult, setTestResult] = useState<OwnKeyTestResult | null>(null);
  const base = `/ai/own-keys/${p.provider}`;

  const save = useAccountMutation((a, body: { apiKey?: string; model: string; activate?: boolean; taskModels?: Record<OwnKeyTask, string | null>; taskEfforts?: Record<OwnKeyTask, AiEffort | null> }) => a.put<OwnKeyList>(base, body), AI_INVALIDATE);
  const test = useAccountMutation((a, _: void) => a.post<OwnKeyTestResult>(`${base}/test`, {}), AI_INVALIDATE);
  const activate = useAccountMutation((a, _: void) => a.post<OwnKeyList>(`${base}/activate`, {}), AI_INVALIDATE);
  const deactivate = useAccountMutation((a, _: void) => a.post<OwnKeyList>('/ai/own-keys/deactivate', {}), AI_INVALIDATE);
  const remove = useAccountMutation((a, _: void) => a.delete<OwnKeyList>(base), AI_INVALIDATE);
  const chatSwap = useAccountMutation((a, body: { add: string[]; remove: string[] }) => a.put<OwnKeyList>(`${base}/chat-models`, body), AI_INVALIDATE);

  const trimmed = model.trim();
  const modelBad = !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(trimmed);
  const taskKeys = Object.keys(OWN_KEY_TASK_LABEL) as OwnKeyTask[];
  const taskBad = taskKeys.some((t) => tasks[t].trim() !== '' && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(tasks[t].trim()));
  const tasksDirty = taskKeys.some((t) => tasks[t].trim() !== (p.taskModels?.[t] ?? ''));
  const effortsDirty = !!p.taskEfforts && taskKeys.some((t) => (efforts[t] ?? '') !== (p.taskEfforts?.[t] ?? ''));
  const dirty = apiKey.trim() !== '' || (p.configured && (trimmed !== p.model || tasksDirty || effortsDirty));
  const canSave = !modelBad && !taskBad && (p.configured ? dirty : apiKey.trim() !== '');
  const busy = save.isPending || test.isPending || activate.isPending || deactivate.isPending || remove.isPending || chatSwap.isPending;
  const options = [...new Set([...p.suggestions.map((s) => s.id), ...(live ?? [])])];
  const fieldId = `own-key-${p.provider}`;
  /** Ana anahtar değil ama modeli sohbette seçilebiliyor. */
  const inChat = anyActive && !p.active && !!p.chatModels?.length && p.status !== 'INVALID_KEY' && p.status !== 'UNTESTED';

  /** Kapanan modelin yerine önerileni alanlara yazar; kişi kaydedince sınanır. Sohbet listesindeki model sınanıp hemen değişir. */
  function replaceModel(from: string, to: string) {
    if (trimmed === from) setModel(to);
    setTasks((prev) => Object.fromEntries(taskKeys.map((k) => [k, prev[k].trim() === from ? to : prev[k]])) as Record<OwnKeyTask, string>);
    if (p.chatModels?.includes(from)) chatSwap.mutate({ add: [to], remove: [from] });
  }

  async function loadModels() {
    setLoadingModels(true);
    setLiveError(null);
    try {
      const res = await api.get<{ models: string[] }>(`${base}/models`);
      setLive(res.models);
    } catch (e) {
      setLiveError(e instanceof Error ? e.message : translate('Model listesi alınamadı.'));
    } finally {
      setLoadingModels(false);
    }
  }

  async function onSave() {
    setTestResult(null);
    await save.mutateAsync({ ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), model: trimmed, ...(tasksDirty ? { taskModels: Object.fromEntries(taskKeys.map((t) => [t, tasks[t].trim() || null])) as Record<OwnKeyTask, string | null> } : {}), ...(effortsDirty ? { taskEfforts: Object.fromEntries(taskKeys.map((t) => [t, efforts[t] ?? null])) as Record<OwnKeyTask, AiEffort | null> } : {}), ...(!anyActive ? { activate: true } : {}) });
    setApiKey('');
    setShow(false);
  }

  return (
    <Card variant="outlined" sx={{ p: 2, height: '100%' }} component="section" aria-label={translate('{saglayici} anahtarı', { saglayici: p.label })}>
      <Stack spacing={1.5}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Typography fontWeight={600}>{p.label}</Typography>
          <Stack direction="row" gap={0.5}>
            {p.active && <StatusBadge status="info" label={translate('Kullanımda')} />}
            {inChat && <StatusBadge status="info" label={translate('Sohbette')} />}
            <StatusBadge status={ownKeyTone(p.status)} label={p.statusLabel} />
          </Stack>
        </Stack>

        <ErrorAlert error={save.error ?? test.error ?? activate.error ?? deactivate.error ?? remove.error ?? chatSwap.error} />
        {testResult && <Alert severity={testResult.ok ? 'success' : 'warning'}>{testResult.message}</Alert>}
        {p.lastError && !p.active && p.status !== 'OK' && !testResult && <Alert severity="warning">{p.lastError.message}</Alert>}
        {p.lastError && p.active && p.status !== 'OK' && (
          <Alert severity="error">
            {p.lastError.message}{' '}{translate('Anahtar düzelene kadar serbest soru ve fatura okuma durur; hazır sorular çalışmaya devam eder.')}
          </Alert>
        )}

        {p.closing?.map((c) => (
          <Alert key={c.model} severity={c.closed ? 'error' : 'warning'} action={
            <Button color="inherit" size="small" sx={{ minHeight: 44 }} disabled={busy} onClick={() => replaceModel(c.model, c.replacement)}>{translate('Yenisini seç')}</Button>
          }>
            {c.closed
              ? translate('{model} modelini sağlayıcı kapattı. Yerine {yeni} öneriliyor.', { model: c.model, yeni: c.replacement })
              : translate('{model} modelini sağlayıcı {tarih} tarihinde kapatacak. Yerine {yeni} öneriliyor.', { model: c.model, tarih: fmtDay(c.on), yeni: c.replacement })}
          </Alert>
        ))}

        <TextField
          id={fieldId}
          label={p.configured ? translate('Yeni anahtar (değiştirmek için)') : translate('API anahtarı')}
          type={show ? 'text' : 'password'}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={p.configured && p.hint ? translate('Kayıtlı: {ipucu}', { ipucu: p.hint }) : p.keyPlaceholder}
          autoComplete="off"
          size="small"
          fullWidth
          inputProps={{ spellCheck: false, 'data-lpignore': 'true' }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label={show ? translate('Anahtarı gizle') : translate('Anahtarı göster')} onClick={() => setShow((v) => !v)} edge="end" size="small">
                  {show ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                </IconButton>
              </InputAdornment>
            ),
          }}
          helperText={p.configured && p.hint ? translate('Kayıtlı anahtar: {ipucu}. Anahtar bir daha gösterilmez.', { ipucu: p.hint }) : translate('Anahtar şifreli saklanır, bir daha gösterilmez.')}
        />

        <Autocomplete
          freeSolo
          options={options}
          value={model}
          inputValue={model}
          onInputChange={(_, v) => setModel(v)}
          onChange={(_, v) => setModel(typeof v === 'string' ? v : '')}
          getOptionLabel={(o) => o}
          renderOption={(props, o) => {
            const s = p.suggestions.find((x) => x.id === o);
            return (
              <li {...props} key={o}>
                <Box>
                  <Typography variant="body2">{s?.label ?? o}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {s ? `${o} · ${translate(COST_LABEL[s.cost])} · ${s.note}` : translate('{model} · anahtarınızla erişilebilir', { model: o })}
                  </Typography>
                </Box>
              </li>
            );
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              label={translate('Model')}
              size="small"
              error={trimmed !== '' && modelBad}
              helperText={trimmed !== '' && modelBad ? translate('Model adı harf, rakam, nokta, tire ve alt çizgiden oluşur.') : translate('Listeden seçin ya da model adını yazın.')}
            />
          )}
        />
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          {p.configured && (
            <Button size="small" onClick={loadModels} disabled={loadingModels || busy}>
              {loadingModels ? translate('Modeller alınıyor…') : translate('Anahtarın modellerini getir')}
            </Button>
          )}
          <Link href={p.keyUrl} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            {translate('Anahtar al')}{' '}<OpenInNewIcon sx={{ fontSize: 14 }} aria-hidden />
          </Link>
          <Link href={p.modelsUrl} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            {translate('Model listesi')}{' '}<OpenInNewIcon sx={{ fontSize: 14 }} aria-hidden />
          </Link>
        </Stack>
        {OWN_KEY_STEPS[p.provider] && (
          <Box component="details">
            <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>{translate('Anahtar nasıl alınır?')}</Typography>
            <Box component="ol" aria-label={translate('Anahtar alma adımları')} sx={{ m: 0, mt: 1, pl: 2.5, '& li': { mb: 0.75 } }}>
              {OWN_KEY_STEPS[p.provider]!.map((s) => <Typography key={s} component="li" variant="body2" color="text.secondary">{translate(s)}</Typography>)}
            </Box>
          </Box>
        )}
        {live && <Typography variant="caption" color="text.secondary">{live.length ? translate('Anahtarınızla {n} model erişilebilir; listeye eklendi.', { n: live.length }) : translate('Sağlayıcı bu anahtar için sohbet modeli döndürmedi.')}</Typography>}
        {liveError && <Alert severity="warning">{liveError}</Alert>}
        <Box component="details" data-testid={`own-key-tasks-${p.provider}`}>
          <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>{translate('Görev başına model (isteğe bağlı)')}</Typography>
          <Stack gap={1} sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">{translate('Boş bırakılan görev yukarıdaki modeli kullanır. Kaydedince her model ayrıca sınanır.')}</Typography>
            {p.taskEfforts && <Typography variant="caption" color="text.secondary">{translate('Derinlik arttıkça model daha uzun düşünür ve daha çok birim harcar. Modelde olmayan düzeyde en yakını kullanılır.')}</Typography>}
            {taskKeys.map((t) => (
              <Stack key={t} direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField
                size="small"
                fullWidth
                label={translate(OWN_KEY_TASK_LABEL[t])}
                placeholder={trimmed || p.defaultModel}
                value={tasks[t]}
                onChange={(e) => setTasks((prev) => ({ ...prev, [t]: e.target.value }))}
                error={tasks[t].trim() !== '' && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(tasks[t].trim())}
              />
              {p.taskEfforts && (
                <TextField select size="small" fullWidth sx={{ maxWidth: { sm: 180 } }} label={translate('Düşünme derinliği')} value={efforts[t] ?? ''} onChange={(e) => setEfforts((prev) => ({ ...prev, [t]: (e.target.value || undefined) as AiEffort | undefined }))}
                  slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-labelledby': undefined, 'aria-label': translate('{is} düşünme derinliği', { is: translate(OWN_KEY_TASK_LABEL[t]) }) } }, inputLabel: { shrink: true } }}>
                  <MenuItem value="">{translate('Varsayılan')}</MenuItem>
                  {EFFORTS.map((e) => <MenuItem key={e} value={e}>{translate(EFFORT_LABEL[e])}</MenuItem>)}
                </TextField>
              )}
              </Stack>
            ))}
          </Stack>
        </Box>
        {!p.readsPdf && <Typography variant="caption" color="text.secondary">{translate('Fatura okumada yalnız fotoğraf (JPEG/PNG) okunur; PDF okunmaz.')}</Typography>}

        {p.configured && (
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {p.requestCount ? translate('{istek} istek · {jeton} jeton', { istek: num(p.requestCount), jeton: num(p.inputUnits + p.outputUnits) }) : translate('Henüz kullanılmadı')}
            {p.errorCount ? translate(' · {n} hata', { n: num(p.errorCount) }) : ''}
            {p.lastUsedAt ? translate(' · son kullanım {tarih}', { tarih: fmtDateTime(p.lastUsedAt) }) : ''}
            {p.checkedAt ? translate(' · son sınama {tarih}', { tarih: fmtDateTime(p.checkedAt) }) : ''}
          </Typography>
        )}
        {p.configured && <OwnKeyCapForm key={`${p.provider}-${p.cap?.monthlyCapUsd ?? 'yok'}-${p.cap?.inputPricePerMillionUsd}-${p.cap?.outputPricePerMillionUsd}`} provider={p.provider} label={p.label} cap={p.cap} price={price} />}

        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="contained" size="small" disabled={!canSave || busy} onClick={onSave}>
            {save.isPending ? translate('Kaydediliyor…') : p.configured ? translate('Kaydet ve sına') : translate('Kaydet ve sına')}
          </Button>
          {p.configured && (
            <Button
              size="small"
              variant="outlined"
              disabled={busy || dirty}
              onClick={async () => setTestResult(await test.mutateAsync())}
            >
              {test.isPending ? translate('Sınanıyor…') : translate('Sına')}
            </Button>
          )}
          {p.configured && !p.active && (
            <Button size="small" variant="outlined" disabled={busy || dirty || p.status !== 'OK'} onClick={() => activate.mutate()}>
              {translate('Kullan|eylem')}
            </Button>
          )}
          {p.active && (
            <Button size="small" variant="outlined" disabled={busy} onClick={() => deactivate.mutate()}>
              {translate('Bırak')}
            </Button>
          )}
          {p.configured && (
            <Button size="small" color="error" disabled={busy} onClick={() => setConfirmRemove(true)}>
              {translate('Kaldır')}
            </Button>
          )}
        </Stack>
      </Stack>
      <ConfirmDialog
        open={confirmRemove}
        title={translate('{saglayici} anahtarı kaldırılsın mı?', { saglayici: p.label })}
        text={
          p.active
            ? translate('Anahtar kalıcı olarak silinir ve asistan yeniden yapay zekâ kredisiyle çalışır. Geri almak için anahtarı yeniden girmeniz gerekir.')
            : translate('Anahtar kalıcı olarak silinir. Geri almak için anahtarı yeniden girmeniz gerekir.')
        }
        confirmLabel={translate('Kaldır')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setConfirmRemove(false)}
        onConfirm={async () => {
          await remove.mutateAsync();
          setConfirmRemove(false);
          setApiKey('');
          setTestResult(null);
        }}
      />
    </Card>
  );
}

export function OwnKeysCard() {
  const keys = useOwnKeys();
  const providers = keys.data?.providers ?? [];
  // Eski sunucuda alan yok: karşılaştırma istenmez.
  const compares = providers.some((p) => p.maxChatModels !== undefined);
  const comparison = useModelComparison(compares);
  const priceOf = (p: OwnKeyProvider) => comparison.data?.providers.find((x) => x.provider === p.provider)?.models.find((m) => m.id === p.model)?.price;
  return (
    <Stack spacing={3}>
    <SectionCard
      title={translate('Kendi anahtarınız')}
      subtitle={translate('Kendi sağlayıcı hesabınızın anahtarını girin: serbest soru, belge okuma, vardiya açıklaması ve fatura okuma bu anahtarla çalışır, yapay zekâ kredisi düşmez; ücreti sağlayıcınız alır. Bir anahtar asistanın ana anahtarıdır; öteki sağlayıcıların modelleri de sohbete eklenebilir.')}
    >
      {keys.isPending ? (
        <Loading rows={2} label={translate('Anahtarlar yükleniyor')} />
      ) : keys.error ? (
        <ErrorAlert error={keys.error} onRetry={() => keys.refetch()} />
      ) : (
        <Stack spacing={2}>
          {keys.data!.active ? (
            <Alert severity="success">
              {translate('Asistan şu an {saglayici} anahtarınızla, {model} modeliyle çalışıyor.', { saglayici: keys.data!.active.label, model: keys.data!.active.model })}
            </Alert>
          ) : (
            <Alert severity="info">{translate('Kendi anahtarınız kullanılmıyor; asistan yapay zekâ kredisiyle çalışıyor.')}</Alert>
          )}
          <Grid container spacing={2}>
            {keys.data!.providers.map((p) => (
              <Grid key={`${p.provider}-${p.hint ?? ''}-${p.model ?? ''}`} size={{ xs: 12, md: 6 }}>
                <ProviderCard p={p} anyActive={!!keys.data!.active} price={priceOf(p)} />
              </Grid>
            ))}
          </Grid>
        </Stack>
      )}
    </SectionCard>
    {compares && <ModelComparison keys={providers} start={(providers.find((p) => p.active) ?? providers.find((p) => p.configured) ?? providers[0]).provider} />}
    </Stack>
  );
}
