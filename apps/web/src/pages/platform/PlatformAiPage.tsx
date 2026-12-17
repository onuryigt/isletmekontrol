import {
  Alert, Box, Button, Card, Chip, FormControlLabel, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ConfirmDialog, Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const path = '/platform/ai-settings';
const keyFormat = /^sk-[A-Za-z0-9_-]{20,240}$/;
const features = { guide: 'Kurulum rehberi', extract: 'Menü okuma', style: 'Ürün görselleri' };
type Feature = keyof typeof features;
type Model = { id: string; label: string; feature: Feature; enabled: boolean; credits: number };
const validCost = (cost: number) => Number.isInteger(cost) && cost >= 1 && cost <= 10000;
type Settings = {
  configured: boolean;
  hint: string | null;
  enabled: boolean;
  revision: number;
  models: Model[];
  source: 'panel' | 'environment' | 'none';
};
type Action = 'save' | 'remove' | 'test';
type Notice = { severity: 'success' | 'warning' | 'error'; text: string };
const queryKey = ['platform', 'ai-settings'];
const labels = { panel: 'Yönetici paneli', environment: 'Sunucu ayarı', none: 'Anahtar yok' };

export function PlatformAiPage() {
  const me = usePlatformMe();
  if (me.isPending) return <Loading />;
  if (!me.data?.isPlatformAdmin || me.data.role !== 'ADMIN') {
    return <Alert severity="warning">Yapay zekâ ayarları yalnızca platform yöneticilerine açıktır.</Alert>;
  }
  return <SettingsPage />;
}

function SettingsPage() {
  const query = usePlatformQuery<Settings>(['ai-settings'], path);
  const [notice, setNotice] = useState<Notice>();
  if (query.isPending) return <Loading />;
  if (query.isError) return <Alert severity="error" action={<Button onClick={() => void query.refetch()}>Tekrar dene</Button>}>
    Yapay zekâ ayarları alınamadı.
  </Alert>;
  const state = query.data;
  if (!Array.isArray(state.models) || !Number.isInteger(state.revision)) {
    return <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Yenile</Button>}>
      Model kataloğu alınamadı. Sunucu sürümünü kontrol edin.
    </Alert>;
  }
  const identity = JSON.stringify([state.revision, state.configured, state.source, state.hint, state.enabled]);
  return <>
    <PageHeader title="Yapay zekâ ayarları" subtitle="Kurulum asistanının OpenAI bağlantısını ve işlem başına kredi tutarlarını yönetin." />
    <Editor key={identity} saved={state} notice={notice} tell={setNotice} />
  </>;
}

function Editor({ saved, notice, tell }: { saved: Settings; notice?: Notice; tell(value?: Notice): void }) {
  const platform = usePlatform();
  const cache = useQueryClient();
  // Keep the secret out of React state, query keys, mutation variables, local storage and notices.
  const input = useRef<HTMLInputElement>(null);
  const [keyState, setKeyState] = useState<'empty' | 'valid' | 'invalid'>('empty');
  const [enabled, setEnabled] = useState(saved.enabled);
  const [models, setModels] = useState(saved.models);
  const [conflict, setConflict] = useState(false);
  function edit(index: number, changes: Partial<Pick<Model, 'enabled' | 'credits'>>) {
    setModels(items => items.map((model, i) => i === index ? { ...model, ...changes } : model));
    tell();
  }
  const [working, setWorking] = useState<Action>();
  const [dialog, setDialog] = useState<'remove' | 'save'>();
  const busy = !!working;
  const changed = models.filter((m, i) => m.enabled !== saved.models[i].enabled || m.credits !== saved.models[i].credits);
  const dirty = keyState !== 'empty' || enabled !== saved.enabled || changed.length > 0;
  const active = models.filter(m => m.enabled).length;
  const suffix = saved.hint?.match(/[A-Za-z0-9_-]{4}$/)?.[0];
  const problem = keyState === 'invalid' ? 'OpenAI anahtarının biçimini kontrol edin.'
    : enabled && !saved.configured && keyState !== 'valid' ? 'Hizmeti açmak için API anahtarı girin.'
    : models.some(m => !validCost(m.credits)) ? 'İşlem başına kredi 1 ile 10.000 arasında bir tam sayı olmalı.'
    : enabled && !active ? 'Hizmeti açmak için en az bir modeli etkinleştirin.' : '';

  function clearSecret() {
    if (input.current) input.current.value = '';
    setKeyState('empty');
  }
  function reset() {
    clearSecret();
    setEnabled(saved.enabled);
    setModels(saved.models);
    tell();
  }
  async function run(action: Action) {
    if (busy || conflict || (action === 'save' && (problem || !dirty)) || (action === 'test' && (!saved.configured || dirty))) return;
    const apiKey = action === 'save' && keyState === 'valid' ? input.current?.value.trim() : undefined;
    if (action === 'save' && (apiKey ? !keyFormat.test(apiKey) : keyState === 'valid')) {
      setDialog(undefined);
      setKeyState('invalid');
      return;
    }
    setWorking(action);
    tell();
    clearSecret();
    try {
      if (action === 'test') {
        const { ok } = await platform.post<{ ok: boolean }>(path + '/test');
        tell(ok ? { severity: 'success', text: 'Kayıtlı anahtarın GPT-4.1 mini model erişimi doğrulandı.' }
          : { severity: 'warning', text: 'Model erişimi doğrulanamadı. Anahtarı ve model izinlerini kontrol edin.' });
      } else {
        const next = action === 'remove' ? await platform.delete<Settings>(path)
          : await platform.put<Settings>(path, {
            enabled, revision: saved.revision, ...(apiKey ? { apiKey } : {}),
            models: models.map(({ id, feature, credits, enabled }) => ({ id, feature, credits, enabled })),
          });
        await cache.cancelQueries({ queryKey });
        cache.setQueryData(queryKey, next);
        for (const key of ['setup-ai', 'pos-readiness']) void cache.invalidateQueries({ queryKey: [key] });
        tell({ severity: 'success', text: action === 'remove' ? 'Anahtar kaldırıldı ve hizmet kapatıldı. Model ayarları korundu.' : 'Yapay zekâ ayarları kaydedildi.' });
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        return;
      }
      // Never show provider or validation messages that might contain credentials.
      tell({ severity: 'error', text: action === 'test' ? 'Model erişimi kontrol edilemedi.'
        : 'İşlem doğrulanamadı. Sayfayı yenileyip kayıtlı ayarı kontrol edin. Varsa yeni anahtarı tekrar girin.' });
    } finally {
      setWorking(undefined);
      setDialog(undefined);
    }
  }

  return <Stack spacing={2}>
    {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
    {conflict && <Alert severity="warning" action={<Button onClick={() => window.location.reload()}>Yenile</Button>}>
      Ayarlar başka bir oturumda değişti. Güncel değerleri almak için sayfayı yenileyin.
    </Alert>}
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,2fr) minmax(0,3fr)' }, alignItems: 'start' }}>
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" useFlexGap gap={1} flexWrap="wrap">
            <Typography variant="h6" component="h2">OpenAI bağlantısı</Typography>
            <Chip label={saved.enabled ? 'Hizmet açık' : 'Hizmet kapalı'} />
          </Stack>
          <Typography variant="body2">
            {labels[saved.source]}{saved.configured && suffix ? ' · ••••' + suffix : ''}
          </Typography>
          {saved.source === 'environment' && <Alert severity="info">
            Sunucudaki anahtar kullanılıyor. Kaydedince bağlantıyı bu panelden yöneteceksiniz.
          </Alert>}
          <TextField label="OpenAI API anahtarı" type="password" autoComplete="new-password" inputRef={input}
            disabled={busy || conflict} error={keyState === 'invalid'}
            slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false, autoCorrect: 'off' } }}
            helperText={saved.configured ? 'Değiştirmek istemiyorsanız boş bırakın. Kayıtlı anahtar görüntülenemez.' : 'Anahtar kaydedildikten sonra yalnızca son dört karakteri görünür.'}
            onChange={e => {
              const value = e.target.value.trim();
              setKeyState(!value ? 'empty' : keyFormat.test(value) ? 'valid' : 'invalid');
              tell();
            }} />
          <FormControlLabel control={<Switch checked={enabled} disabled={busy || conflict} onChange={e => { setEnabled(e.target.checked); tell(); }} />}
            label="Kurulum asistanında yapay zekâyı etkinleştir" />
          <Typography variant="body2" color="text.secondary">
            Bu ayar kurulum asistanı için geçerlidir. Model kullanımı hesabın ortak kredi bakiyesinden düşer.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Test yalnız kayıtlı anahtarın GPT-4.1 mini model bilgilerine erişimini kontrol eder. Görsel üretimi veya menü okuma işlemi yapmaz.
          </Typography>
          <Stack direction="row" gap={1} useFlexGap flexWrap="wrap">
            <Button variant="outlined" disabled={busy || conflict || dirty || !saved.configured} onClick={() => void run('test')}>
              {working === 'test' ? 'Kontrol ediliyor…' : 'Model erişimini test et'}
            </Button>
            {saved.configured && <Button color="error" disabled={busy || conflict || dirty} onClick={() => setDialog('remove')}>Anahtarı kaldır</Button>}
          </Stack>
        </Stack>
        <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <Typography fontWeight={600}>Hesap kredileri</Typography>
          <Typography variant="body2" color="text.secondary">
            Bakiye, kullanım ve elle kredi ekleme işlemlerini müşteri hesabından yönetin.
          </Typography>
          <Button component={Link} to="/yonetim/hesaplar" sx={{ mt: 1 }}>Hesaplara git</Button>
        </Box>
      </Card>
      <Card variant="outlined" sx={{ p: { xs: 1.5, sm: 2 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography variant="h6" component="h2">Model kataloğu</Typography>
            <Typography variant="body2" color="text.secondary">
              Her özellik için sunulacak modelleri seçin. Örneğin 5 kredilik bir modelle iki işlem 10 kredi kullanır.
              Kredi tutarı OpenAI faturasındaki parasal ücreti göstermez.
            </Typography>
          </Box>
          {(Object.keys(features) as Feature[]).map(feature => {
            const group = models.map((model, index) => ({ model, index })).filter(row => row.model.feature === feature);
            return <Stack key={feature} spacing={1.5} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                <Typography component="h3" fontWeight={700}>{features[feature]}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {group.some(({ model }) => model.enabled) ? group.filter(({ model }) => model.enabled).length + ' model seçili' : 'Kapalı'}
                </Typography>
              </Stack>
              {group.map(({ model, index }) => (
                <Stack key={model.id} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
                  <FormControlLabel sx={{ flexGrow: 1, m: 0, minWidth: 0, overflowWrap: 'anywhere' }}
                    control={<Switch checked={model.enabled} disabled={busy || conflict}
                      slotProps={{ input: { 'aria-label': features[feature] + ' · ' + model.label } }}
                      onChange={(_, value) => edit(index, { enabled: value })} />}
                    label={<Box component="span">{model.label}
                      <Typography component="span" display="block" variant="caption" color="text.secondary">{model.id}</Typography>
                    </Box>} />
                  <TextField size="small" sx={{ width: { xs: '100%', sm: 145 }, flexShrink: 0 }} disabled={busy || conflict}
                    label="Kredi / işlem" value={Number.isNaN(model.credits) ? '' : String(model.credits)}
                    error={!validCost(model.credits)} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5,
                      'aria-label': features[feature] + ' · ' + model.label + ' kredi tutarı' } }}
                    onChange={e => {
                      const value = e.target.value;
                      if (/^\d{0,5}$/.test(value)) edit(index, { credits: value ? Number(value) : NaN });
                    }} />
                </Stack>
              ))}
            </Stack>;
          })}
        </Stack>
      </Card>
    </Box>
    {problem && <Alert severity="warning">{problem}</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" justifyContent="flex-end"
      sx={{ position: 'sticky', bottom: 0, bgcolor: 'background.paper', zIndex: 1, py: 1.5, px: 2, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto' }}>
        {dirty ? 'Kaydedilmemiş değişiklikler' : 'Kayıtlı ayarlar'}
      </Typography>
      <Button disabled={busy || !dirty} onClick={reset}>Değişiklikleri geri al</Button>
      <Button variant="contained" disabled={busy || conflict || !dirty || !!problem} onClick={() => setDialog('save')}>Ayarları kaydet</Button>
    </Stack>
    <ConfirmDialog open={!!dialog} title={dialog === 'remove' ? 'Anahtar kaldırılsın mı?' : 'Yapay zekâ ayarları kaydedilsin mi?'}
      text={dialog === 'remove'
        ? 'Hizmet kapatılır. Model ayarları korunur. Sunucu anahtarına otomatik dönüş olmaz. Anahtarı OpenAI tarafında ayrıca iptal edin.'
        : (enabled ? 'Hizmet ' + active + ' model seçeneğiyle açılır. Kullanım ücret oluşturabilir.' : 'Kurulum asistanında yapay zekâ devre dışı olacak.')
          + (keyState === 'valid' ? ' Yeni anahtar kaydedilir.' : saved.configured ? ' Kayıtlı anahtar korunur.' : '')
          + changed.map(m => ' ' + features[m.feature] + ' · ' + m.label + ' (' + (m.enabled ? 'açık' : 'kapalı') + ', ' + m.credits + ' kredi).').join('')}
      danger={dialog === 'remove'} busy={busy} confirmLabel={dialog === 'remove' ? 'Erişimi kapat ve kaldır' : 'Onayla ve kaydet'}
      onClose={() => { if (!busy) setDialog(undefined); }} onConfirm={() => { if (dialog) void run(dialog); }} />
  </Stack>;
}
