import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ConfirmDialog, Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const path = '/platform/ai-settings';
const features = { guide: 'Kurulum rehberi', extract: 'Menü okuma', style: 'Ürün görselleri' };
const services = { openai: 'OpenAI', claude: 'Claude', gemini: 'Gemini' };
const ids = Object.keys(services) as ProviderId[];
const sources = { panel: 'Yönetici paneli', environment: 'Sunucu ayarı', none: 'Anahtar yok' };
type Feature = keyof typeof features;
type ProviderId = keyof typeof services;
type Model = { id: string; label: string; feature: Feature; enabled: boolean; credits: number; provider: ProviderId };
type Provider = { id: ProviderId; configured: boolean; hint: string | null; enabled: boolean; source: keyof typeof sources };
const probeLabels:Record<string,string>={
  OK:'Model bilgisi doğrulandı', AUTH:'Anahtar veya model izni reddedildi', NOT_FOUND:'Model bulunamadı',
  INVALID_RESPONSE:'Beklenen model kimliği doğrulanamadı', RATE_LIMIT:'Sağlayıcı istek sınırı doldu',
  STALE:'Test sırasında bağlantı değişti', NETWORK:'Bağlantı kurulamadı', MISSING_KEY:'Kayıtlı anahtar yok',
  PROVIDER:'Sağlayıcı isteği reddetti',
};
type Probe = {provider:ProviderId; model:string; code:string; createdAt:string; revision:number};
type Settings = { recentChecks?:Probe[]; enabled: boolean; revision: number; models: Model[]; providers: Provider[] };
type Notice = { severity: 'success' | 'warning' | 'error'; text: string };
type KeyStatus = 'empty' | 'valid' | 'invalid' | 'remove';
type Draft = Provider & { keyStatus: KeyStatus };
const queryKey = ['platform', 'ai-settings'];
const validCost = (cost: number) => Number.isInteger(cost) && cost >= 1 && cost <= 10000;
const modelKey = (m: Model) => m.feature + '/' + m.id;
const keyFormat = {
  openai: /^sk-(?!ant-)[A-Za-z0-9_-]{20,240}$/,
  claude: /^sk-ant-[A-Za-z0-9_-]{20,240}$/,
  gemini: /^(?:AIza|AQ\.)[A-Za-z0-9_-]{20,240}$/,
};
const ready = (p: Draft) => p.keyStatus === 'valid' || (p.configured && p.keyStatus === 'empty');
const initial = (saved: Settings): Draft[] => saved.providers.map(p => ({ ...p, keyStatus: 'empty' }));
const flex = { display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' };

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
  if (!Array.isArray(state.models) || !Number.isInteger(state.revision) || !Array.isArray(state.providers)
    || state.providers.length !== ids.length || ids.some(id => !state.providers.some(p => p.id === id))) {
    return <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Yenile</Button>}>
      Model kataloğu alınamadı. Sunucu sürümünü kontrol edin.
    </Alert>;
  }
  return <>
    <PageHeader title="Yapay zekâ ayarları" subtitle="Kurulum asistanının sağlayıcılarını, model seçeneklerini ve işlem başına kredi tutarlarını yönetin." />
    <Editor key={state.revision} saved={state} notice={notice} tell={setNotice} />
  </>;
}

function Cost({ value, change, label, disabled }: {
  value: number; change(n: number): void; label: string; disabled?: boolean;
}) {
  return <TextField size="small" sx={{ width: { xs: '100%', sm: 145 }, flexShrink: 0 }} disabled={disabled}
    label="Kredi / işlem" value={Number.isNaN(value) ? '' : String(value)}
    error={!validCost(value)} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5, 'aria-label': label } }}
    onChange={e => {
      if (/^\d{0,5}$/.test(e.target.value)) change(e.target.value ? Number(e.target.value) : NaN);
    }} />;
}

function AddModel({ models, close, add }: { models: Model[]; close(): void; add(model: Model): void }) {
  const [provider, setProvider] = useState<ProviderId>('openai');
  const [feature, setFeature] = useState<Feature>('guide');
  const [modelId, setModelId] = useState('');
  const [name, setName] = useState('');
  const [credits, setCredits] = useState(1);
  const id = modelId.trim();
  const label = name.trim();
  const prefixes = { openai: /^(?:gpt-[a-zA-Z0-9]|o[1-9])/, claude: /^claude-[a-zA-Z0-9]/, gemini: /^gemini-[a-zA-Z0-9]/ };
  const invalid = !prefixes[provider].test(id) || !/^[a-zA-Z0-9._-]{1,64}$/.test(id) || id.startsWith('gpt-image-');
  const issue = /(?:sk-|AIza|AQ\.)[\w-]{15,}/i.test(id + ' ' + label) ? 'Anahtarı yalnızca sağlayıcı bağlantısına girin.'
    : /[<>\p{Cc}\p{Cf}]/u.test(label) ? 'Ad içinde açı parantezi kullanmayın.'
    : id && invalid ? 'Sağlayıcının model kimliğini kontrol edin.'
    : models.some(m => m.id.toLowerCase() === id.toLowerCase() && m.feature === feature) ? 'Bu model kimliği aynı özellik için zaten kayıtlı.'
    : !validCost(credits) ? 'Kredi tutarı 1 ile 10.000 arasında bir tam sayı olmalı.' : '';
  return <Dialog open maxWidth="xs" fullWidth onClose={close}>
    <DialogTitle>Model ekle</DialogTitle>
    <DialogContent>
      <Stack spacing={2} pt={1}>
        <TextField select label="Sağlayıcı" value={provider} onChange={e => setProvider(e.target.value as ProviderId)}>
          {ids.map(v => <MenuItem key={v} value={v}>{services[v]}</MenuItem>)}
        </TextField>
        <TextField select label="Kullanım alanı" value={feature} onChange={e => setFeature(e.target.value as Feature)}>
          <MenuItem value="guide">{features.guide}</MenuItem>
          <MenuItem value="extract">{features.extract}</MenuItem>
        </TextField>
        <TextField label="Model kimliği" value={modelId} onChange={e => setModelId(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 64, spellCheck: false, autoCapitalize: 'none' } }}
          helperText="Sağlayıcının API’de kullandığı kimliği girin. Menü okuma için görsel girdiyi destekleyen model gerekir." />
        <TextField label="Müşteriye görünen ad" value={name} onChange={e => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <Cost value={credits} change={setCredits} label="Yeni model kredi tutarı" />
        <Typography variant="body2" color="text.secondary">Yeni model kapalı eklenir. Kaydettikten sonra erişimi test edin ve uygun olduğunda açın.</Typography>
        {issue && <Alert severity="warning">{issue}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close}>Vazgeç</Button>
      <Button variant="contained" disabled={!!issue || !id || !label} onClick={() => add({ provider, feature, id, label, credits, enabled: false })}>
        Kataloğa ekle
      </Button>
    </DialogActions>
  </Dialog>;
}

function Editor({ saved, notice, tell }: { saved: Settings; notice?: Notice; tell(value?: Notice): void }) {
  const platform = usePlatform();
  const cache = useQueryClient();
  // Keys stay in password inputs only, never in React state or the query cache.
  const inputs = useRef<Partial<Record<ProviderId, HTMLInputElement | null>>>({});
  const [providers, setProviders] = useState(() => initial(saved));
  const [enabled, setEnabled] = useState(saved.enabled);
  const [models, setModels] = useState(saved.models);
  const [conflict, setConflict] = useState(false);
  const [working, setWorking] = useState<'save' | ProviderId>();
  const [dialog, setDialog] = useState<'add' | 'save'>();
  const [choices, setChoices] = useState<Partial<Record<ProviderId, string>>>({});
  const [results, setResults] = useState<Partial<Record<ProviderId, Notice>>>({});
  const locked = !!working || conflict;
  const live = (m: Model) => m.enabled && providers.some(p => p.id === m.provider && p.enabled && ready(p));
  const active = models.filter(live);
  const changed = models.filter(m => {
    const prev = saved.models.find(row => modelKey(row) === modelKey(m));
    return !prev || m.enabled !== prev.enabled || m.credits !== prev.credits || m.label !== prev.label;
  });
  const removed = saved.models.filter(m => !models.some(row => modelKey(row) === modelKey(m)));
  const touched = providers.filter((p, i) => p.enabled !== saved.providers[i].enabled || p.keyStatus !== 'empty');
  const dirty = enabled !== saved.enabled || !!(changed.length || touched.length || removed.length);
  const invalid = providers.find(p => p.keyStatus === 'invalid');
  const missing = providers.find(p => p.enabled && !ready(p));
  const problem = invalid ? services[invalid.id] + ' anahtarının biçimini kontrol edin.'
    : missing ? services[missing.id] + ' bağlantısı için API anahtarı girin veya sağlayıcıyı kapatın.'
    : models.some(m => !validCost(m.credits)) ? 'İşlem başına kredi 1 ile 10.000 arasında bir tam sayı olmalı.'
    : enabled && !active.length ? 'Hizmeti açmak için kayıtlı bir sağlayıcıyı ve en az bir modelini etkinleştirin.' : '';

  function update(id: ProviderId, changes: Partial<Pick<Draft, 'keyStatus' | 'enabled'>>) {
    setProviders(items => items.map(item => item.id === id ? { ...item, ...changes } : item));
    tell();
  }
  function edit(index: number, changes: Partial<Pick<Model, 'enabled' | 'credits'>>) {
    setModels(items => items.map((m, i) => i === index ? { ...m, ...changes } : m));
    tell();
  }
  function clearKeys() {
    for (const input of Object.values(inputs.current)) if (input) input.value = '';
    setProviders(items => items.map(p => ({ ...p, keyStatus: p.keyStatus === 'remove' ? 'remove' : 'empty' })));
  }
  function reset() {
    clearKeys();
    setProviders(initial(saved));
    setEnabled(saved.enabled);
    setModels(saved.models);
    tell();
  }
  async function test(provider: ProviderId, model: string) {
    if (locked || dirty || !model || !saved.providers.some(p => p.id === provider && p.configured)) return;
    setWorking(provider);
    tell();
    let result: Notice;
    try {
      const { ok,code } = await platform.post<{ ok: boolean;code?:string }>(path + '/test', { provider, model,revision:saved.revision });
      result = ok ? { severity: 'success', text: model + ' model bilgilerine erişim doğrulandı.' }
        : { severity: 'warning', text: (code && probeLabels[code]) || 'Erişim doğrulanamadı. Anahtarı ve model izinlerini kontrol edin.' };
    } catch {
      result = { severity: 'error', text: 'Model erişimi kontrol edilemedi.' };
    }
    void cache.invalidateQueries({queryKey});
    setResults(prev => ({ ...prev, [provider]: result }));
    setWorking(undefined);
  }
  async function save() {
    if (locked || problem || !dirty) return;
    const connections = providers.map(({ id, enabled, keyStatus }) => ({
      id, enabled, ...(keyStatus === 'valid' ? { apiKey: inputs.current[id]?.value.trim() ?? '' } : {}),
      ...(keyStatus === 'remove' ? { remove: true } : {}),
    }));
    if (connections.some(p => p.apiKey !== undefined && !keyFormat[p.id].test(p.apiKey))) {
      clearKeys();
      setDialog(undefined);
      tell({ severity: 'error', text: 'Anahtarı yeniden girin.' });
      return;
    }
    setWorking('save');
    tell();
    clearKeys();
    setResults({});
    try {
      const next = await platform.put<Settings>(path, {
        enabled, revision: saved.revision, providers: connections,
        models: models.map(({ id, label, provider, feature, credits, enabled }) => ({ id, label, provider, feature, credits, enabled })),
      });
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, next);
      for (const key of ['setup-ai', 'pos-readiness']) void cache.invalidateQueries({ queryKey: [key] });
      tell({ severity: 'success', text: 'Yapay zekâ ayarları kaydedildi.' });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setConflict(true);
      else tell({ severity: 'error', text: 'İşlem doğrulanamadı. Sayfayı yenileyip kayıtlı ayarı kontrol edin. Varsa yeni anahtarı tekrar girin.' });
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
    <Card variant="outlined" sx={{ p: 2 }}>
      <Box sx={flex}>
        <FormControlLabel control={<Switch checked={enabled} disabled={locked} onChange={e => { setEnabled(e.target.checked); tell(); }} />}
          label="Kurulum asistanında yapay zekâyı etkinleştir" />
        <Chip color={enabled && active.length ? 'success' : 'default'} label={enabled ? active.length + ' açık seçenek' : 'Hizmet kapalı'} />
        <Button component={Link} to="/yonetim/hesaplar" sx={{ ml: 'auto' }}>Hesap kredileri</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Seçili modelleri yalnızca sağlayıcısı ve hizmet açıkken müşteriler kullanabilir. Test kayıtlı anahtarla model bilgilerini sorgular.
        Başarılı yanıt, görsel işleme veya üretim yeteneğini garanti etmez.
      </Typography>
    </Card>
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 265px), 1fr))' }}>
      {providers.map(p => {
        const { id, configured, keyStatus } = p;
        const name = services[id];
        const removing = keyStatus === 'remove';
        const suffix = p.hint?.match(/[A-Za-z0-9_-]{4}$/)?.[0];
        const options = [...new Set(saved.models.filter(m => m.provider === id).map(m => m.id))];
        const model = choices[id] ?? options[0] ?? '';
        const result = results[id];
        const checks = saved.recentChecks?.filter(c=>c.provider===id && c.model===model).slice(0,5) ?? [];
        return <Card key={id} variant="outlined" sx={{ p: 2 }} component="section" aria-label={name + ' bağlantısı'}>
          <Stack spacing={1.5}>
            <Box sx={flex}>
              <Typography variant="h6" component="h2" sx={{ mr: 'auto' }}>{name}</Typography>
              <FormControlLabel sx={{ m: 0 }} control={<Switch disabled={locked || removing} checked={p.enabled}
                slotProps={{ input: { 'aria-label': name + ' bağlantısını etkinleştir' } }}
                onChange={(_, checked) => update(id, { enabled: checked })} />} label={p.enabled ? 'Açık' : 'Kapalı'} />
            </Box>
            <Typography variant="body2">{sources[p.source]}{configured && suffix ? ' · ••••' + suffix : ''}</Typography>
            {p.source === 'environment' && <Alert severity="info">İlk kayıttan sonra bu bağlantıyı yalnızca panelden yöneteceksiniz.</Alert>}
            <TextField label={name + ' API anahtarı'} type="password" autoComplete="new-password"
              inputRef={(element: HTMLInputElement | null) => { inputs.current[id] = element; }}
              disabled={locked || removing} error={keyStatus === 'invalid'}
              slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false, autoCorrect: 'off' } }}
              helperText={removing ? 'Kaydedince anahtar kaldırılır.' : configured ? 'Korumak için boş bırakın.' : 'Kaydedince yalnızca son dört karakter görünür.'}
              onChange={e => {
                const value = e.target.value.trim();
                update(id, { keyStatus: !value ? 'empty' : keyFormat[id].test(value) ? 'valid' : 'invalid' });
              }} />
            {configured && <Button color={removing ? 'primary' : 'error'} disabled={locked} onClick={() => {
              const input = inputs.current[id];
              if (input) input.value = '';
              update(id, { enabled: removing && saved.providers.some(row => row.id === id && row.enabled), keyStatus: removing ? 'empty' : 'remove' });
            }}>{removing ? 'Kaldırmayı geri al' : 'Anahtarı kaldır'}</Button>}
            {options.length ? <>
              <TextField select label="Test edilecek model" value={model} size="small" disabled={locked || dirty || !configured}
                onChange={e => { setChoices(prev => ({ ...prev, [id]: e.target.value })); setResults(prev => ({ ...prev, [id]: undefined })); }}>
                {options.map(o => <MenuItem key={o} value={o}>{o}</MenuItem>)}
              </TextField>
              <Button variant="outlined" disabled={locked || dirty || !configured} onClick={() => void test(id, model)}>
                {working === id ? 'Kontrol ediliyor…' : 'Model erişimini test et'}
              </Button>
              {result && !dirty && <Alert severity={result.severity} sx={{ overflowWrap: 'anywhere' }}>{result.text}</Alert>}
              {!!checks.length && <Box component="details">
                <Typography component="summary" sx={{cursor:'pointer'}} variant="body2">Son kontroller · {checks.length}</Typography>
                {checks.map((c,n)=><Box key={n} sx={{pt:1}}>
                  <Typography variant="caption" component="div">{new Date(c.createdAt).toLocaleString('tr-TR')} · {c.code}</Typography>
                  <Typography variant="body2" color={c.revision!==saved.revision?'text.secondary':c.code==='OK'?'success.main':'warning.main'}>
                    {c.revision!==saved.revision?'Eski ayar · ':''}{probeLabels[c.code] ?? 'Bilinmeyen yanıt'}
                  </Typography>
                </Box>)}
              </Box>}
            </> : <Typography variant="body2" color="text.secondary">Test için önce bu sağlayıcıya ait bir model ekleyip kaydedin.</Typography>}
          </Stack>
        </Card>;
      })}
    </Box>
    <Card variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Box sx={flex}>
          <Typography variant="h6" component="h2" sx={{ mr: 'auto' }}>Model kataloğu</Typography>
          <Typography variant="body2" color="text.secondary">{models.length} / 50</Typography>
          <Button variant="outlined" disabled={locked || models.length >= 50} onClick={() => setDialog('add')}>Model ekle</Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Her kullanımdaki kredi hesabın ortak bakiyesinden düşer. Sağlayıcı ücretleri ayrıca faturalandırılır.
          Ürün görselleri için OpenAI görüntü modellerinin hazır kalite seçenekleri kullanılır.
        </Typography>
        {(Object.keys(features) as Feature[]).map(feature => {
          const group = models.map((model, index) => ({ model, index })).filter(row => row.model.feature === feature);
          return <Stack key={feature} spacing={1.25} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
            <Box sx={flex}>
              <Typography component="h3" fontWeight={700}>{features[feature]}</Typography>
              <Chip label={enabled ? active.filter(m => m.feature === feature).length + ' kullanılabilir' : 'Hizmet kapalı'} size="small" />
            </Box>
            {group.map(({ model, index }) => {
              const builtIn = model.feature === 'style' || (model.provider === 'openai' && ['gpt-4.1-mini', 'gpt-4.1'].includes(model.id));
              const title = features[feature] + ' · ' + model.label;
              return <Stack key={modelKey(model)} direction={{ xs: 'column', sm: 'row' }} gap={1.25} alignItems={{ sm: 'center' }}>
                <FormControlLabel sx={{ flexGrow: 1, m: 0, minWidth: 0, overflowWrap: 'anywhere' }}
                  control={<Switch checked={model.enabled} disabled={locked} slotProps={{ input: { 'aria-label': title } }}
                    onChange={(_, value) => edit(index, { enabled: value })} />}
                  label={<Box component="span">{model.label}
                    <Typography component="span" display="block" variant="caption" color="text.secondary">
                      {services[model.provider]} · {model.id}
                    </Typography>
                  </Box>} />
                {model.enabled && !live(model) && <Chip size="small" color="warning" label="Bağlantı kapalı" />}
                {!builtIn && <Button size="small" color="error" disabled={locked} aria-label={title + ' modelini kaldır'}
                  onClick={() => { setModels(items => items.filter((_, i) => i !== index)); tell(); }}>Kaldır</Button>}
                <Cost value={model.credits} disabled={locked} label={title + ' kredi tutarı'} change={credits => edit(index, { credits })} />
              </Stack>;
            })}
          </Stack>;
        })}
      </Stack>
    </Card>
    {problem && <Alert severity="warning">{problem}</Alert>}
    <Box sx={{ ...flex, justifyContent: 'flex-end', position: 'sticky', bottom: 0, bgcolor: 'background.paper', zIndex: 1, py: 1.5, px: 2,
      borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto' }}>
        {dirty ? 'Kaydedilmemiş değişiklikler' : 'Kayıtlı ayarlar'}
      </Typography>
      <Button disabled={locked || !dirty} onClick={reset}>Değişiklikleri geri al</Button>
      <Button variant="contained" disabled={locked || !dirty || !!problem} onClick={() => setDialog('save')}>Ayarları kaydet</Button>
    </Box>
    {dialog === 'add' && <AddModel models={models} close={() => setDialog(undefined)}
      add={m => { setModels(items => [...items, m]); setDialog(undefined); tell(); }} />}
    <ConfirmDialog open={dialog === 'save'} title="Yapay zekâ ayarları kaydedilsin mi?"
      text={(enabled ? 'Hizmet ' + active.length + ' model seçeneğiyle açılır. Kullanım ücret oluşturabilir.' : 'Kurulum asistanında yapay zekâ devre dışı olacak.')
        + touched.map(p => ' ' + services[p.id] + (p.enabled ? ' açılır.' : ' kapanır.')
          + (p.keyStatus === 'remove' ? ' Anahtar kaldırılır. Sağlayıcı tarafında ayrıca iptal edin.' : p.keyStatus === 'valid' ? ' Yeni anahtar kaydedilir.' : '')).join('')
        + changed.map(m => ' ' + features[m.feature] + ' · ' + m.label + ' (' + (m.enabled ? 'açık' : 'kapalı') + ', ' + m.credits + ' kredi).').join('')
        + removed.map(m => ' ' + features[m.feature] + ' · ' + m.label + ' kaldırılır.').join('')}
      danger={removed.length > 0 || providers.some(p => p.keyStatus === 'remove')} busy={!!working} confirmLabel="Onayla ve kaydet"
      onClose={() => { if (!working) setDialog(undefined); }} onConfirm={() => void save()} />
  </Stack>;
}
