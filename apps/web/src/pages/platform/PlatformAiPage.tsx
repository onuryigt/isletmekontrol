import {
  Alert, Autocomplete, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ConfirmDialog, Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';
import { adminPath } from '../../lib/staffSite';

const path = '/platform/ai-settings';
const features = { guide: 'Kurulum rehberi', extract: 'Menü okuma', style: 'Ürün görselleri', assistant: 'Asistan ve belge okuma' };
const builtins = { openai: 'OpenAI', claude: 'Claude', gemini: 'Gemini' };
const ids = Object.keys(builtins) as BuiltinId[];
const slots = ['custom1', 'custom2', 'custom3', 'custom4', 'custom5'] as const;
type CustomId = typeof slots[number];
const custom = (id: ProviderId): id is CustomId => slots.some(slot => slot === id);
const sources = { panel: 'Yönetici paneli', environment: 'Sunucu ayarı', none: 'Anahtar yok' };
type Feature = keyof typeof features;
type BuiltinId = keyof typeof builtins;
type ProviderId = BuiltinId | CustomId;
type Model = { id: string; label: string; feature: Feature; enabled: boolean; credits: number; provider: ProviderId };
type Suggested = { guide: number; extract: number; assistant: number };
type Listed = { id: string; suggested: Suggested | null };
type Provider = { id: ProviderId; name?: string; baseUrl?: string; configured: boolean; hint: string | null; enabled: boolean; source: keyof typeof sources };
const probeLabels:Record<string,string>={
  OK:'Model bilgisi doğrulandı', AUTH:'Anahtar veya model izni reddedildi', NOT_FOUND:'Model bulunamadı',
  INVALID_RESPONSE:'Beklenen model kimliği doğrulanamadı', RATE_LIMIT:'Sağlayıcı istek sınırı doldu',
  STALE:'Test sırasında bağlantı değişti', NETWORK:'Sağlayıcıya bağlanılamadı. Anahtar denenemedi, biraz sonra yeniden deneyin',
  CLOSED:'Bu sunucunun bu adrese bağlantısı kapalı. Anahtar denenmedi, sorun anahtarınızda değil', MISSING_KEY:'Kayıtlı anahtar yok',
  PROVIDER:'Sağlayıcı isteği reddetti',
};
type Probe = {provider:ProviderId; model:string; code:string; createdAt:string; revision:number};
type Settings = { /** Model kimliğine göre liste fiyatından önerilen kredi. */ suggestions?: Record<string, Suggested>; recentChecks?:Probe[]; enabled: boolean; revision: number; models: Model[]; providers: Provider[] };
type Notice = { severity: 'success' | 'warning' | 'error'; text: string };
type KeyStatus = 'empty' | 'valid' | 'invalid' | 'remove';
type Draft = Provider & { keyStatus: KeyStatus };
const queryKey = ['platform', 'ai-settings'];
const validCost = (cost: number, feature: Feature) => feature === 'assistant'
  ? Number.isInteger(cost * 2) && cost >= 0.5 && cost <= 100
  : Number.isInteger(cost) && cost >= 1 && cost <= 10000;
/** Asistanda kredi, yanıtın uzunluğuyla bu çarpanın çarpımıdır. */
const multipliers = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 20, 30, 50, 100];
const amount = (n: number, feature: Feature) => feature === 'assistant' ? '×' + n.toLocaleString('tr-TR') : n + ' kredi';
const modelKey = (m: Model) => m.feature + '/' + m.id;
const keyFormat = {
  openai: /^sk-(?!ant-)[A-Za-z0-9_-]{20,240}$/,
  claude: /^sk-ant-[A-Za-z0-9_-]{20,240}$/,
  gemini: /^(?:AIza|AQ\.)[A-Za-z0-9_-]{20,240}$/,
};
const keyMatches = (id: ProviderId, key: string) =>
  custom(id) ? /^[\x21-\x7e]{20,260}$/.test(key) : keyFormat[id].test(key);
const displayName = (p: Provider) => custom(p.id) ? p.name?.trim() || 'Özel sağlayıcı ' + p.id.slice(-1) : builtins[p.id];
const secretPattern = /(?:sk-|AIza|AQ\.)[\w-]{15,}/i;
function customIssue(p: Draft) {
  if (!custom(p.id) || p.keyStatus === 'remove') return '';
  if (!p.name?.trim() || /[<>\p{Cc}\p{Cf}]/u.test(p.name) || secretPattern.test(p.name))
    return 'Özel sağlayıcıya geçerli bir ad verin.';
  const url = p.baseUrl?.trim() ?? '';
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::443)?(?:\/[a-z0-9_~-][a-z0-9_.~-]*)*\/?$/i.test(url) ||
      /\.(?:localhost|local|internal|home|lan|invalid|onion|arpa)(?::443)?(?:\/|$)/i.test(url) || secretPattern.test(url))
    return 'Sorgu parametresi veya anahtar içermeyen bir HTTPS API adresi girin.';
  return '';
}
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
    || state.providers.length !== new Set(state.providers.map(p => p.id)).size
    || state.providers.some(p => !custom(p.id) && !ids.includes(p.id))
    || state.models.some(m => !state.providers.some(p => p.id === m.provider))
    || ids.some(id => !state.providers.some(p => p.id === id))) {
    return <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Yenile</Button>}>
      Model kataloğu alınamadı. Sunucu sürümünü kontrol edin.
    </Alert>;
  }
  return <>
    <PageHeader title="Yapay zekâ ayarları" subtitle="Anahtarı girin, müşterilerin seçebileceği modelleri ve kredi tutarlarını belirleyin." />
    <Editor key={state.revision} saved={state} notice={notice} tell={setNotice} />
  </>;
}

function Cost({ feature, value, change, label, disabled }: {
  feature: Feature; value: number; change(n: number): void; label: string; disabled?: boolean;
}) {
  if (feature === 'assistant') return <TextField select size="small" sx={{ width: { xs: '100%', sm: 145 }, flexShrink: 0 }} disabled={disabled}
    label="Kredi çarpanı" value={Number.isNaN(value) ? '' : String(value)} error={!validCost(value, feature)}
    slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: { 'aria-label': label } }}
    onChange={e => change(e.target.value ? Number(e.target.value) : NaN)}>
    {Number.isNaN(value) && <option value="">Seçin</option>}
    {[...new Set([...multipliers, ...(validCost(value, feature) ? [value] : [])])].sort((a, b) => a - b).map(n =>
      <option key={n} value={n}>{amount(n, feature)}</option>)}
  </TextField>;
  return <TextField size="small" sx={{ width: { xs: '100%', sm: 145 }, flexShrink: 0 }} disabled={disabled}
    label="Kredi / işlem" value={Number.isNaN(value) ? '' : String(value)}
    error={!validCost(value, feature)} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5, 'aria-label': label } }}
    onChange={e => {
      if (/^\d{0,5}$/.test(e.target.value)) change(e.target.value ? Number(e.target.value) : NaN);
    }} />;
}

function AddModel({ providers, models, close, add }: { providers: Draft[]; models: Model[]; close(): void; add(model: Model, suggested?: Suggested): void }) {
  const [provider, setProvider] = useState<ProviderId>('openai');
  const [feature, setFeature] = useState<Feature>('guide');
  const [modelId, setModelId] = useState('');
  const [name, setName] = useState('');
  const [credits, setCredits] = useState(NaN);
  const platform = usePlatform();
  const [list, setList] = useState<{ provider: ProviderId; state: 'loading' | 'ready' | 'failed'; models: Listed[]; text?: string }>();
  // Liste yalnız kayıtlı anahtarla istenir; anahtar bu pencereye hiç gelmez.
  const listable = !custom(provider) && providers.some(p => p.id === provider && p.configured && p.keyStatus === 'empty');
  useEffect(() => {
    if (!listable) return setList(undefined);
    let current = true;
    setList({ provider, state: 'loading', models: [] });
    platform.post<{ ok: boolean; code: string; models: Listed[] }>(path + '/models', { provider }).then(
      r => current && setList({ provider, state: r.ok ? 'ready' : 'failed', models: r.models, text: r.ok ? undefined : probeLabels[r.code] }),
      () => current && setList({ provider, state: 'failed', models: [] }),
    );
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- platform her çizimde yenidir
  }, [provider, listable]);
  const listed = list?.models ?? [];
  const suggestion = (code: string, area: Feature) => area === 'style' ? undefined : listed.find(m => m.id === code)?.suggested?.[area];
  function choose(code: string, area = feature) {
    // Kullanıcının kendi yazdığı ad korunur; listeden seçilen modelin adı kimliğinden gelir.
    if (!name.trim() || name === modelId.trim()) setName(listed.some(m => m.id === code) ? code : '');
    setModelId(code);
    setCredits(suggestion(code, area) ?? NaN);
  }
  const id = modelId.trim();
  const label = name.trim();
  const prefixes = { openai: /^(?:gpt-[a-zA-Z0-9]|o[1-9])/, claude: /^claude-[a-zA-Z0-9]/, gemini: /^gemini-[a-zA-Z0-9]/ };
  const invalid = custom(provider)
    ? id.length > 64 || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*(\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*)*$/.test(id)
    : !prefixes[provider].test(id) || !/^[a-zA-Z0-9._-]{1,64}$/.test(id) || id.startsWith('gpt-image-');
  const issue = /(?:sk-|AIza|AQ\.)[\w-]{15,}/i.test(id + ' ' + label) ? 'Anahtarı yalnızca sağlayıcı bağlantısına girin.'
    : /[<>\p{Cc}\p{Cf}]/u.test(label) ? 'Ad içinde açı parantezi kullanmayın.'
    : custom(provider) && feature === 'assistant' ? 'Asistan için hazır sağlayıcılardan birini seçin.'
    : id && invalid ? 'Sağlayıcının model kimliğini kontrol edin.'
    : models.some(m => m.id.toLowerCase() === id.toLowerCase() && m.feature === feature) ? 'Bu model kimliği aynı özellik için zaten kayıtlı.'
    : '';
  const advised = suggestion(id, feature);
  return <Dialog open maxWidth="xs" fullWidth onClose={close}>
    <DialogTitle>Model ekle</DialogTitle>
    <DialogContent>
      <Stack spacing={2} pt={1}>
        <TextField select label="Sağlayıcı" value={provider} onChange={e => {
          const next = e.target.value as ProviderId;
          setProvider(next);
          // Asistan özel sağlayıcıyla çalışmaz; listede olmayan alan seçili kalmasın.
          if (custom(next) && feature === 'assistant') setFeature('guide');
          choose('');
        }}>
          {providers.filter(p => !custom(p.id) || (p.keyStatus !== 'remove' && !customIssue(p)))
            .map(p => <MenuItem key={p.id} value={p.id}>{displayName(p)}</MenuItem>)}
        </TextField>
        <TextField select label="Kullanım alanı" value={feature} onChange={e => { const area = e.target.value as Feature; setFeature(area); setCredits(suggestion(id, area) ?? NaN); }}>
          <MenuItem value="guide">{features.guide}</MenuItem>
          <MenuItem value="extract">{features.extract}</MenuItem>
          {!custom(provider) && <MenuItem value="assistant">{features.assistant}</MenuItem>}
        </TextField>
        <Autocomplete freeSolo options={listed.map(m => m.id)} loading={list?.state === 'loading'} loadingText="Modeller alınıyor…"
          inputValue={modelId} onInputChange={(_, value, reason) => { if (reason !== 'blur') choose(value.slice(0, 64)); }}
          renderInput={params => <TextField {...params} label="Model kimliği"
            slotProps={{ inputLabel: params.InputLabelProps, input: params.InputProps, htmlInput: { ...params.inputProps, spellCheck: false, autoCapitalize: 'none' } }}
            helperText={(list?.state === 'loading' ? 'Anahtarınızın eriştiği modeller alınıyor…'
              : list?.state === 'ready' ? listed.length + ' model bulundu. Listeden seçin ya da kimliği yazın.'
              : list?.state === 'failed' ? 'Model listesi alınamadı' + (list.text ? ': ' + list.text + '.' : '.') + ' Kimliği yazabilirsiniz.'
              : 'Kayıtlı anahtar olunca modeller burada listelenir. Şimdilik sağlayıcının API’de kullandığı kimliği yazın.')
              + (feature === 'guide' ? '' : ' Fotoğraf okumak için görsel girdiyi destekleyen model gerekir.')} />} />
        <TextField label="Müşteriye görünen ad" value={name} onChange={e => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <Cost feature={feature} value={credits} change={setCredits} label="Yeni model kredi tutarı" />
        {!!id && !invalid && <Typography variant="body2" color="text.secondary">
          {advised != null ? 'Bu modelin liste fiyatına göre önerilen: ' + amount(advised, feature) + '. Pahalı model daha çok kredi düşürür.'
            : 'Bu modelin fiyatı kayıtlı değil. Sağlayıcının fiyatına bakıp krediyi siz girin.'}
        </Typography>}
        <Typography variant="body2" color="text.secondary">Yeni model kapalı eklenir. Kaydettikten sonra erişimi test edin ve uygun olduğunda açın.</Typography>
        {issue && <Alert severity="warning">{issue}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close}>Vazgeç</Button>
      <Button variant="contained" disabled={!!issue || !id || !label || !validCost(credits, feature)}
        onClick={() => add({ provider, feature, id, label, credits, enabled: false }, listed.find(m => m.id === id)?.suggested ?? undefined)}>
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
  // Yeni eklenen modelin önerisi, kaydedilene kadar listeden gelir.
  const [extra, setExtra] = useState<Record<string, Suggested>>({});
  const advised = (m: Model) => m.feature === 'style' || m.provider !== 'openai' ? undefined : (saved.suggestions?.[m.id] ?? extra[m.id])?.[m.feature];
  const [draftModels, setModels] = useState(saved.models);
  // Keep pending removals reversible until the administrator confirms the full change.
  const models = draftModels.filter(m => !providers.some(p => p.id === m.provider && custom(p.id) && p.keyStatus === 'remove'));
  const freeSlot = slots.find(slot => !providers.some(p => p.id === slot));
  const previous = (id: ProviderId) => saved.providers.find(p => p.id === id);
  const addressChanged = (p: Draft) => custom(p.id) && p.baseUrl?.trim() !== previous(p.id)?.baseUrl;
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
    return !prev || m.provider !== prev.provider || m.enabled !== prev.enabled || m.credits !== prev.credits || m.label !== prev.label;
  });
  const removed = saved.models.filter(m => !models.some(row => modelKey(row) === modelKey(m)));
  const touched = providers.filter(p => {
    const old = previous(p.id);
    return !old || p.enabled !== old.enabled || p.keyStatus !== 'empty' || addressChanged(p) || p.name !== old.name;
  });
  const dirty = enabled !== saved.enabled || !!(changed.length || touched.length || removed.length);
  const invalid = providers.find(p => p.keyStatus === 'invalid');
  const missing = providers.find(p => p.enabled && !ready(p));
  const needsKey = providers.find(p => custom(p.id) && p.keyStatus === 'empty' && (!p.configured || addressChanged(p)));
  const visible = [...providers.flatMap(p => [p.name, p.baseUrl]), ...models.flatMap(m => [m.id, m.label])];
  const exposesKey = providers.some(p => {
    const key = p.keyStatus === 'valid' && inputs.current[p.id]?.value.trim();
    return key && visible.some(field => field?.toLowerCase().includes(key.toLowerCase()));
  });
  const duplicateKey = providers.some(p => custom(p.id) && p.keyStatus === 'valid' && providers.some(other =>
    other.id !== p.id && other.keyStatus === 'valid' && inputs.current[p.id]?.value.trim() === inputs.current[other.id]?.value.trim()));
  const duplicateName = providers.some(p => custom(p.id) && p.keyStatus !== 'remove' && providers.some(other =>
    other.id !== p.id && other.keyStatus !== 'remove' && displayName(other).toLowerCase() === displayName(p).toLowerCase()));
  const problem = providers.map(customIssue).find(Boolean) || (exposesKey ? 'API anahtarını görünen alanlardan kaldırın.'
    : duplicateKey ? 'Her özel bağlantı için ayrı bir anahtar kullanın.'
    : duplicateName ? 'Her bağlantıya farklı bir ad verin.'
    : needsKey ? displayName(needsKey) + ' için yeni bir anahtar girin.'
    : invalid ? displayName(invalid) + ' anahtarının biçimini kontrol edin.'
    : missing ? displayName(missing) + ' bağlantısı için API anahtarı girin veya sağlayıcıyı kapatın.'
    : models.some(m => !validCost(m.credits, m.feature)) ? 'İşlem başına kredi 1 ile 10.000 arasında bir tam sayı, asistan çarpanı 0,5 ile 100 arasında olmalı.'
    : enabled && !active.length ? 'Hizmeti açmak için kayıtlı bir sağlayıcıyı ve en az bir modelini etkinleştirin.' : '');

  function update(id: ProviderId, changes: Partial<Pick<Draft, 'keyStatus' | 'enabled' | 'name' | 'baseUrl'>>) {
    setProviders(items => items.map(item => item.id === id ? { ...item, ...changes } : item));
    tell();
  }
  function edit(model: Model, changes: Partial<Pick<Model, 'enabled' | 'credits'>>) {
    setModels(items => items.map(m => m === model ? { ...m, ...changes } : m));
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
    const connections = providers.map(({ id, enabled, keyStatus, name, baseUrl }) => ({
      ...(custom(id) && keyStatus !== 'remove' ? { name: name?.trim(), baseUrl: baseUrl?.trim() } : {}),
      id, enabled, ...(keyStatus === 'valid' ? { apiKey: inputs.current[id]?.value.trim() ?? '' } : {}),
      ...(keyStatus === 'remove' ? { remove: true } : {}),
    }));
    if (connections.some(p => p.apiKey !== undefined && (!keyMatches(p.id, p.apiKey) || visible.some(field => field?.includes(p.apiKey!))))) {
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
      else if (error instanceof ApiError && error.status === 400 && touched.some(p => custom(p.id)))
        tell({ severity:'error', text:'Ayarlar kabul edilmedi. HTTPS adresini ve model kimliğini kontrol edin. Yeni adres için başka bir bağlantıda kullanılmayan farklı bir anahtar girin.' });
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
          label="Müşterilere yapay zekâyı aç" />
        <Chip color={enabled && active.length ? 'success' : 'default'} label={enabled ? active.length + ' açık seçenek' : 'Hizmet kapalı'} />
        <Button component={Link} to={adminPath('/hesaplar')} sx={{ ml: 'auto' }}>Hesap kredileri</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Seçili modelleri yalnızca sağlayıcısı ve hizmet açıkken müşteriler kullanabilir. Test kayıtlı anahtarla model bilgilerini sorgular.
        Başarılı yanıt, görsel işleme veya üretim yeteneğini garanti etmez.
      </Typography>
    </Card>
    <Box sx={flex}>
      <Typography variant="h6" component="h2" sx={{ mr: 'auto' }}>Sağlayıcı bağlantıları</Typography>
      <Typography variant="body2" color="text.secondary">{providers.length - ids.length} / {slots.length} özel bağlantı</Typography>
      <Button variant="outlined" disabled={locked || !freeSlot} onClick={() => {
        if (!freeSlot) return;
        setProviders(items => [...items, { id: freeSlot, name: '', baseUrl: '', keyStatus: 'empty', configured: false, enabled: false, hint: null, source: 'none' }]);
        tell();
      }}>Özel sağlayıcı ekle</Button>
    </Box>
    {providers.some(p => custom(p.id)) && <Alert severity="info">
      Özel bağlantılarda OpenAI uyumlu Chat Completions ve JSON nesnesi desteği gerekir. Model testi yalnızca /models üzerinden kimliği kontrol eder.
      Kullanım sırasında kurulum soruları, menü metinleri ve seçilen fotoğraflar ilgili sağlayıcıya gönderilir. Veri işleme koşullarını kontrol edin.
    </Alert>}
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 265px), 1fr))' }}>
      {providers.map(p => {
        const { id, configured, keyStatus } = p;
        const name = displayName(p);
        const removing = keyStatus === 'remove';
        const removeCount = draftModels.filter(m => m.provider === id).length;
        const suffix = p.hint?.match(/[A-Za-z0-9_-]{4}$/)?.[0];
        const options = [...new Set(saved.models.filter(m => m.provider === id).map(m => m.id))];
        const model = choices[id] ?? options[0] ?? '';
        const result = results[id];
        const checks = saved.recentChecks?.filter(c=>c.provider===id && c.model===model).slice(0,5) ?? [];
        return <Card key={id} variant="outlined" sx={{ p: 2 }} component="section" aria-label={name + ' bağlantısı'}>
          <Stack spacing={1.5}>
            <Box sx={flex}>
              <Typography variant="h6" component="h2" sx={{ mr: 'auto', overflowWrap: 'anywhere' }}>{name}</Typography>
              <FormControlLabel sx={{ m: 0 }} control={<Switch disabled={locked || removing} checked={p.enabled}
                slotProps={{ input: { 'aria-label': name + ' bağlantısını etkinleştir' } }}
                onChange={(_, checked) => update(id, { enabled: checked })} />} label={p.enabled ? 'Açık' : 'Kapalı'} />
            </Box>
            <Typography variant="body2">{sources[p.source]}{configured && suffix ? ' · ••••' + suffix : ''}</Typography>
            {p.source === 'environment' && <Alert severity="info">İlk kayıttan sonra bu bağlantıyı yalnızca panelden yöneteceksiniz.</Alert>}
            {custom(id) && <>
              <TextField label="Sağlayıcı adı" value={p.name ?? ''} disabled={locked || removing}
                slotProps={{htmlInput:{maxLength:48}}} onChange={e => update(id, {name:e.target.value})} />
              <TextField label="API temel adresi" placeholder="https://api.example.com/v1" value={p.baseUrl ?? ''}
                disabled={locked || removing} helperText="Sürüm yolunu ekleyin. /chat/completions otomatik eklenir."
                slotProps={{htmlInput:{maxLength:256, spellCheck:false, autoCapitalize:'none', inputMode:'url'}}}
                onChange={e => {
                  const input = inputs.current[id];
                  if (input) input.value = '';
                  update(id, {baseUrl:e.target.value, keyStatus:'empty'});
                }} />
              {removing && <Alert severity="warning">Kaydedince bağlantı ve {removeCount} model seçeneği kaldırılır.</Alert>}
            </>}
            <TextField label={name + ' API anahtarı'} type="password" autoComplete="new-password"
              inputRef={(element: HTMLInputElement | null) => { inputs.current[id] = element; }}
              disabled={locked || removing} error={keyStatus === 'invalid'}
              slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false, autoCorrect: 'off' } }}
              helperText={removing ? 'Kaydedince anahtar kaldırılır.' : configured && addressChanged(p) ? 'Adres değişti. Bu sunucu için farklı bir anahtar girin.' : configured ? 'Korumak için boş bırakın.' : 'Kaydedince yalnızca son dört karakter görünür.'}
              onChange={e => {
                const value = e.target.value.trim();
                update(id, { keyStatus: !value ? 'empty' : keyMatches(id, value) ? 'valid' : 'invalid' });
              }} />
            {custom(id) && !configured && <Button disabled={locked} onClick={() => {
              setProviders(items => items.filter(item => item.id !== id));
              setModels(items => items.filter(item => item.provider !== id));
              tell();
            }}>Taslağı kaldır</Button>}
            {configured && <Button color={removing ? 'primary' : 'error'} disabled={locked} onClick={() => {
              const input = inputs.current[id];
              if (input) input.value = '';
              update(id, { enabled: removing && saved.providers.some(row => row.id === id && row.enabled), keyStatus: removing ? 'empty' : 'remove' });
            }}>{removing ? 'Kaldırmayı geri al' : custom(id) ? 'Bağlantıyı kaldır' : 'Anahtarı kaldır'}</Button>}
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
          <Typography variant="body2" color="text.secondary">{draftModels.length} / 50{draftModels.length > models.length && ` · ${draftModels.length - models.length} kaldırılacak`}</Typography>
          <Button variant="outlined" disabled={locked || draftModels.length >= 50} onClick={() => setDialog('add')}>Model ekle</Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Müşteri burada açtığınız modellerden birini kendisi seçer. Kurulumda işlem başına sabit kredi düşer; asistanda kredi yanıtın uzunluğu ile çarpanın çarpımıdır.
          Her kullanımdaki kredi hesabın ortak bakiyesinden düşer. Sağlayıcı ücretleri ayrıca faturalandırılır.
          Ürün görselleri için OpenAI görüntü modellerinin hazır kalite seçenekleri kullanılır.
        </Typography>
        {(Object.keys(features) as Feature[]).map(feature => {
          const group = models.filter(model => model.feature === feature);
          return <Stack key={feature} spacing={1.25} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
            <Box sx={flex}>
              <Typography component="h3" fontWeight={700}>{features[feature]}</Typography>
              <Chip label={enabled ? active.filter(m => m.feature === feature).length + ' kullanılabilir' : 'Hizmet kapalı'} size="small" />
            </Box>
            {group.map(model => {
              const builtIn = model.feature === 'style' || (model.provider === 'openai' && ['gpt-4.1-mini', 'gpt-4.1'].includes(model.id));
              const title = features[feature] + ' · ' + model.label;
              return <Stack key={modelKey(model)} direction={{ xs: 'column', sm: 'row' }} gap={1.25} alignItems={{ sm: 'center' }}>
                <FormControlLabel sx={{ flexGrow: 1, m: 0, minWidth: 0, overflowWrap: 'anywhere' }}
                  control={<Switch checked={model.enabled} disabled={locked} slotProps={{ input: { 'aria-label': title } }}
                    onChange={(_, value) => edit(model, { enabled: value })} />}
                  label={<Box component="span">{model.label}
                    <Typography component="span" display="block" variant="caption" color="text.secondary">
                      {displayName(providers.find(p => p.id === model.provider)!)} · {model.id}
                    </Typography>
                    {advised(model) != null && model.credits < advised(model)! && <Typography component="span" display="block" variant="caption" color="warning.main">
                      Liste fiyatına göre önerilen: {amount(advised(model)!, feature)}
                    </Typography>}
                  </Box>} />
                {model.enabled && !live(model) && <Chip size="small" color="warning" label="Bağlantı kapalı" />}
                {!builtIn && <Button size="small" color="error" disabled={locked} aria-label={title + ' modelini kaldır'}
                  onClick={() => { setModels(items => items.filter(item => item !== model)); tell(); }}>Kaldır</Button>}
                <Cost feature={feature} value={model.credits} disabled={locked} label={title + ' kredi tutarı'} change={credits => edit(model, { credits })} />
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
    {dialog === 'add' && <AddModel providers={providers} models={draftModels} close={() => setDialog(undefined)}
      add={(m, s) => { if (s) setExtra(all => ({ ...all, [m.id]: s })); setModels(items => [...items, m]); setDialog(undefined); tell(); }} />}
    <ConfirmDialog open={dialog === 'save'} title="Yapay zekâ ayarları kaydedilsin mi?"
      text={(enabled ? 'Hizmet ' + active.length + ' model seçeneğiyle açılır. Kullanım ücret oluşturabilir.' : 'Müşteriler platformun yapay zekâsını kullanamayacak.')
        + touched.map(p => ' ' + displayName(p)
          + (custom(p.id) && p.keyStatus !== 'remove' ? ' (' + p.baseUrl?.trim() + ')' : '') + (p.enabled ? ' açılır.' : ' kapanır.')
          + (p.keyStatus === 'remove' ? ' Anahtar kaldırılır. Sağlayıcı tarafında ayrıca iptal edin.' : p.keyStatus === 'valid' ? ' Yeni anahtar kaydedilir.' : '')).join('')
        + changed.map(m => ' ' + features[m.feature] + ' · ' + m.label + ' (' + (m.enabled ? 'açık' : 'kapalı') + ', ' + amount(m.credits, m.feature) + ').').join('')
        + removed.map(m => ' ' + features[m.feature] + ' · ' + m.label + ' kaldırılır.').join('')}
      danger={removed.length > 0 || providers.some(p => p.keyStatus === 'remove')} busy={!!working} confirmLabel="Onayla ve kaydet"
      onClose={() => { if (!working) setDialog(undefined); }} onConfirm={() => void save()} />
  </Stack>;
}
