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
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { AI_INVALIDATE, COST_LABEL, OWN_KEY_TASK_LABEL, type OwnKeyList, type OwnKeyProvider, type OwnKeyTask, type OwnKeyTestResult, ownKeyTone, useOwnKeys } from '../../../lib/ai';
import { fmtDateTime } from '../../../lib/format';
import { OwnKeyCapForm } from './OwnKeyCap';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

const num = (n: number) => n.toLocaleString('tr-TR');

function ProviderCard({ p, anyActive }: { p: OwnKeyProvider; anyActive: boolean }) {
  const { api } = useSession();
  const [apiKey, setApiKey] = useState('');
  const [show, setShow] = useState(false);
  const [model, setModel] = useState(p.model ?? p.defaultModel);
  const [tasks, setTasks] = useState<Record<OwnKeyTask, string>>({
    ASSISTANT: p.taskModels?.ASSISTANT ?? '',
    INVOICE_READ: p.taskModels?.INVOICE_READ ?? '',
    SHIFT_EXPLAIN: p.taskModels?.SHIFT_EXPLAIN ?? '',
  });
  const [live, setLive] = useState<string[] | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [testResult, setTestResult] = useState<OwnKeyTestResult | null>(null);
  const base = `/ai/own-keys/${p.provider}`;

  const save = useAccountMutation((a, body: { apiKey?: string; model: string; activate?: boolean; taskModels?: Record<OwnKeyTask, string | null> }) => a.put<OwnKeyList>(base, body), AI_INVALIDATE);
  const test = useAccountMutation((a, _: void) => a.post<OwnKeyTestResult>(`${base}/test`, {}), AI_INVALIDATE);
  const activate = useAccountMutation((a, _: void) => a.post<OwnKeyList>(`${base}/activate`, {}), AI_INVALIDATE);
  const deactivate = useAccountMutation((a, _: void) => a.post<OwnKeyList>('/ai/own-keys/deactivate', {}), AI_INVALIDATE);
  const remove = useAccountMutation((a, _: void) => a.delete<OwnKeyList>(base), AI_INVALIDATE);

  const trimmed = model.trim();
  const modelBad = !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(trimmed);
  const taskKeys = Object.keys(OWN_KEY_TASK_LABEL) as OwnKeyTask[];
  const taskBad = taskKeys.some((t) => tasks[t].trim() !== '' && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(tasks[t].trim()));
  const tasksDirty = taskKeys.some((t) => tasks[t].trim() !== (p.taskModels?.[t] ?? ''));
  const dirty = apiKey.trim() !== '' || (p.configured && (trimmed !== p.model || tasksDirty));
  const canSave = !modelBad && !taskBad && (p.configured ? dirty : apiKey.trim() !== '');
  const busy = save.isPending || test.isPending || activate.isPending || deactivate.isPending || remove.isPending;
  const options = [...new Set([...p.suggestions.map((s) => s.id), ...(live ?? [])])];
  const fieldId = `own-key-${p.provider}`;

  async function loadModels() {
    setLoadingModels(true);
    setLiveError(null);
    try {
      const res = await api.get<{ models: string[] }>(`${base}/models`);
      setLive(res.models);
    } catch (e) {
      setLiveError(e instanceof Error ? e.message : 'Model listesi alınamadı.');
    } finally {
      setLoadingModels(false);
    }
  }

  async function onSave() {
    setTestResult(null);
    await save.mutateAsync({ ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), model: trimmed, ...(tasksDirty ? { taskModels: Object.fromEntries(taskKeys.map((t) => [t, tasks[t].trim() || null])) as Record<OwnKeyTask, string | null> } : {}), ...(!anyActive ? { activate: true } : {}) });
    setApiKey('');
    setShow(false);
  }

  return (
    <Card variant="outlined" sx={{ p: 2, height: '100%' }} component="section" aria-label={`${p.label} anahtarı`}>
      <Stack spacing={1.5}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Typography fontWeight={600}>{p.label}</Typography>
          <Stack direction="row" gap={0.5}>
            {p.active && <StatusBadge status="info" label="Kullanımda" />}
            <StatusBadge status={ownKeyTone(p.status)} label={p.statusLabel} />
          </Stack>
        </Stack>

        <ErrorAlert error={save.error ?? test.error ?? activate.error ?? deactivate.error ?? remove.error} />
        {testResult && <Alert severity={testResult.ok ? 'success' : 'warning'}>{testResult.message}</Alert>}
        {p.lastError && !p.active && p.status !== 'OK' && !testResult && <Alert severity="warning">{p.lastError.message}</Alert>}
        {p.lastError && p.active && p.status !== 'OK' && (
          <Alert severity="error">
            {p.lastError.message} Anahtar düzelene kadar serbest soru ve fatura okuma durur; hazır sorular çalışmaya devam eder.
          </Alert>
        )}

        <TextField
          id={fieldId}
          label={p.configured ? 'Yeni anahtar (değiştirmek için)' : 'API anahtarı'}
          type={show ? 'text' : 'password'}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={p.configured && p.hint ? `Kayıtlı: ${p.hint}` : p.keyPlaceholder}
          autoComplete="off"
          size="small"
          fullWidth
          inputProps={{ spellCheck: false, 'data-lpignore': 'true' }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label={show ? 'Anahtarı gizle' : 'Anahtarı göster'} onClick={() => setShow((v) => !v)} edge="end" size="small">
                  {show ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                </IconButton>
              </InputAdornment>
            ),
          }}
          helperText={p.configured && p.hint ? `Kayıtlı anahtar: ${p.hint}. Anahtar bir daha gösterilmez.` : 'Anahtar şifreli saklanır, bir daha gösterilmez.'}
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
                    {s ? `${o} · ${COST_LABEL[s.cost]} · ${s.note}` : `${o} · anahtarınızla erişilebilir`}
                  </Typography>
                </Box>
              </li>
            );
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Model"
              size="small"
              error={trimmed !== '' && modelBad}
              helperText={trimmed !== '' && modelBad ? 'Model adı harf, rakam, nokta, tire ve alt çizgiden oluşur.' : 'Listeden seçin ya da model adını yazın.'}
            />
          )}
        />
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          {p.configured && (
            <Button size="small" onClick={loadModels} disabled={loadingModels || busy}>
              {loadingModels ? 'Modeller alınıyor…' : 'Anahtarın modellerini getir'}
            </Button>
          )}
          <Link href={p.keyUrl} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            Anahtar al <OpenInNewIcon sx={{ fontSize: 14 }} aria-hidden />
          </Link>
          <Link href={p.modelsUrl} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            Model listesi <OpenInNewIcon sx={{ fontSize: 14 }} aria-hidden />
          </Link>
        </Stack>
        {live && <Typography variant="caption" color="text.secondary">{live.length ? `Anahtarınızla ${live.length} model erişilebilir; listeye eklendi.` : 'Sağlayıcı bu anahtar için sohbet modeli döndürmedi.'}</Typography>}
        {liveError && <Alert severity="warning">{liveError}</Alert>}
        <Box component="details" data-testid={`own-key-tasks-${p.provider}`}>
          <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>Görev başına model (isteğe bağlı)</Typography>
          <Stack gap={1} sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">Boş bırakılan görev yukarıdaki modeli kullanır. Kaydedince her model ayrıca sınanır.</Typography>
            {taskKeys.map((t) => (
              <TextField
                key={t}
                size="small"
                label={OWN_KEY_TASK_LABEL[t]}
                placeholder={trimmed || p.defaultModel}
                value={tasks[t]}
                onChange={(e) => setTasks((prev) => ({ ...prev, [t]: e.target.value }))}
                error={tasks[t].trim() !== '' && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(tasks[t].trim())}
              />
            ))}
          </Stack>
        </Box>
        {!p.readsPdf && <Typography variant="caption" color="text.secondary">Fatura okumada yalnız fotoğraf (JPEG/PNG) okunur; PDF okunmaz.</Typography>}

        {p.configured && (
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {p.requestCount ? `${num(p.requestCount)} istek · ${num(p.inputUnits + p.outputUnits)} jeton` : 'Henüz kullanılmadı'}
            {p.errorCount ? ` · ${num(p.errorCount)} hata` : ''}
            {p.lastUsedAt ? ` · son kullanım ${fmtDateTime(p.lastUsedAt)}` : ''}
            {p.checkedAt ? ` · son sınama ${fmtDateTime(p.checkedAt)}` : ''}
          </Typography>
        )}
        {p.configured && <OwnKeyCapForm key={`${p.provider}-${p.cap?.monthlyCapUsd ?? 'yok'}`} provider={p.provider} label={p.label} cap={p.cap} />}

        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="contained" size="small" disabled={!canSave || busy} onClick={onSave}>
            {save.isPending ? 'Kaydediliyor…' : p.configured ? 'Kaydet ve sına' : 'Kaydet ve sına'}
          </Button>
          {p.configured && (
            <Button
              size="small"
              variant="outlined"
              disabled={busy || dirty}
              onClick={async () => setTestResult(await test.mutateAsync())}
            >
              {test.isPending ? 'Sınanıyor…' : 'Sına'}
            </Button>
          )}
          {p.configured && !p.active && (
            <Button size="small" variant="outlined" disabled={busy || dirty || p.status !== 'OK'} onClick={() => activate.mutate()}>
              Kullan
            </Button>
          )}
          {p.active && (
            <Button size="small" variant="outlined" disabled={busy} onClick={() => deactivate.mutate()}>
              Bırak
            </Button>
          )}
          {p.configured && (
            <Button size="small" color="error" disabled={busy} onClick={() => setConfirmRemove(true)}>
              Kaldır
            </Button>
          )}
        </Stack>
      </Stack>
      <ConfirmDialog
        open={confirmRemove}
        title={`${p.label} anahtarı kaldırılsın mı?`}
        text={
          p.active
            ? 'Anahtar kalıcı olarak silinir ve asistan yeniden yapay zekâ kredisiyle çalışır. Geri almak için anahtarı yeniden girmeniz gerekir.'
            : 'Anahtar kalıcı olarak silinir. Geri almak için anahtarı yeniden girmeniz gerekir.'
        }
        confirmLabel="Kaldır"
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
  return (
    <SectionCard
      title="Kendi anahtarınız"
      subtitle="Kendi sağlayıcı hesabınızın anahtarını girin: serbest soru, belge okuma, vardiya açıklaması ve fatura okuma bu anahtarla çalışır, yapay zekâ kredisi düşmez; ücreti sağlayıcınız alır. Aynı anda bir anahtar kullanılır."
    >
      {keys.isPending ? (
        <Loading rows={2} label="Anahtarlar yükleniyor" />
      ) : keys.error ? (
        <ErrorAlert error={keys.error} onRetry={() => keys.refetch()} />
      ) : (
        <Stack spacing={2}>
          {keys.data!.active ? (
            <Alert severity="success">
              Asistan şu an {keys.data!.active.label} anahtarınızla, {keys.data!.active.model} modeliyle çalışıyor.
            </Alert>
          ) : (
            <Alert severity="info">Kendi anahtarınız kullanılmıyor; asistan yapay zekâ kredisiyle çalışıyor.</Alert>
          )}
          <Grid container spacing={2}>
            {keys.data!.providers.map((p) => (
              <Grid key={`${p.provider}-${p.hint ?? ''}-${p.model ?? ''}`} size={{ xs: 12, md: 6 }}>
                <ProviderCard p={p} anyActive={!!keys.data!.active} />
              </Grid>
            ))}
          </Grid>
        </Stack>
      )}
    </SectionCard>
  );
}
