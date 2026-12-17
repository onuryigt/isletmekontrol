import {
  Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog, Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const path = '/platform/ai-settings';
const keyFormat = /^sk-[A-Za-z0-9_-]{20,240}$/;
type Branch = { id: string; name: string; accountName: string; businessName: string };
type Settings = {
  configured: boolean;
  hint: string | null;
  enabled: boolean;
  branchIds: string[];
  branches: Branch[];
  source: 'panel' | 'environment' | 'none';
};
type Action = 'save' | 'remove' | 'test';
type Notice = { severity: 'success' | 'warning' | 'error'; text: string };
const queryKey = ['platform', 'ai-settings'];
const labels = { panel: 'Yönetici paneli', environment: 'Sunucu ayarı', none: 'Anahtar yok' };
const describe = (b: Branch) => [b.accountName, b.businessName, b.name].join(' · ');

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
  const identity = JSON.stringify([state.configured, state.source, state.hint, state.enabled, state.branchIds]);
  return <>
    <PageHeader title="Yapay zekâ ayarları" subtitle="Menü hazırlama, ürün fotoğrafları ve kurulum rehberi için OpenAI erişimini yönetin." />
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
  const [ids, setIds] = useState(saved.branchIds);
  const [search, setSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [working, setWorking] = useState<Action>();
  const [dialog, setDialog] = useState<'remove' | 'save'>();
  const selected = new Set(ids);
  const busy = !!working;
  const dirty = keyState !== 'empty' || enabled !== saved.enabled ||
    saved.branchIds.length !== ids.length || saved.branchIds.some(id => !selected.has(id));
  const q = search.trim().toLocaleLowerCase('tr');
  const matches = saved.branches.filter(b =>
    (!selectedOnly || selected.has(b.id)) && describe(b).toLocaleLowerCase('tr').includes(q));
  const limit = 20;
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / limit) - 1));
  const suffix = saved.hint?.match(/[A-Za-z0-9_-]{4}$/)?.[0];
  const problem = keyState === 'invalid' ? 'OpenAI anahtarının biçimini kontrol edin.'
    : dirty && !saved.configured && keyState !== 'valid' ? 'Kaydetmek için API anahtarı girin.'
    : enabled && !ids.length ? 'Erişimi açmak için en az bir şube seçin.'
    : ids.length > 5000 ? 'En fazla 5000 şube seçebilirsiniz.' : '';

  function clearSecret() {
    if (input.current) input.current.value = '';
    setKeyState('empty');
  }
  function reset() {
    clearSecret();
    setEnabled(saved.enabled);
    setIds(saved.branchIds);
    tell();
  }
  async function run(action: Action) {
    if (busy || (action === 'save' && (problem || !dirty)) || (action === 'test' && (!saved.configured || dirty))) return;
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
        tell(ok ? { severity: 'success', text: 'Kayıtlı anahtarın model erişimi doğrulandı.' }
          : { severity: 'warning', text: 'Model erişimi doğrulanamadı. Anahtarı ve model izinlerini kontrol edin.' });
      } else {
        const next = action === 'remove' ? await platform.delete<Settings>(path)
          : await platform.put<Settings>(path, { enabled, branchIds: ids, ...(apiKey ? { apiKey } : {}) });
        setIds(next.branchIds);
        setEnabled(next.enabled);
        cache.setQueryData(queryKey, next);
        for (const key of ['setup-ai', 'pos-readiness']) void cache.invalidateQueries({ queryKey: [key] });
        tell({ severity: 'success', text: action === 'remove' ? 'Anahtar kaldırıldı ve şube erişimi kapatıldı.' : 'Yapay zekâ ayarları kaydedildi.' });
      }
    } catch {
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
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,4fr) minmax(0,5fr)' }, alignItems: 'start' }}>
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" useFlexGap gap={1} flexWrap="wrap">
            <Typography variant="h6" component="h2">OpenAI bağlantısı</Typography>
            <Chip color={saved.enabled ? 'success' : 'default'} label={saved.enabled ? 'Erişim açık' : 'Erişim kapalı'} />
          </Stack>
          <Typography variant="body2">
            {labels[saved.source]}{saved.configured && suffix ? ' · ••••' + suffix : ''} · {saved.branchIds.length} kayıtlı şube
          </Typography>
          {saved.source === 'environment' && <Alert severity="info">
            Sunucudaki anahtar kullanılıyor. Kaydedince bağlantıyı bu panelden yöneteceksiniz.
          </Alert>}
          <TextField label="OpenAI API anahtarı" type="password" autoComplete="new-password" inputRef={input}
            disabled={busy} error={keyState === 'invalid'}
            slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false, autoCorrect: 'off' } }}
            helperText={saved.configured ? 'Değiştirmek istemiyorsanız boş bırakın. Kayıtlı anahtar görüntülenemez.' : 'Anahtarı yalnızca buraya girin. Şube kullanıcıları anahtarı göremez.'}
            onChange={e => {
              const value = e.target.value.trim();
              setKeyState(!value ? 'empty' : keyFormat.test(value) ? 'valid' : 'invalid');
              tell();
            }} />
          <FormControlLabel control={<Switch checked={enabled} disabled={busy} onChange={e => { setEnabled(e.target.checked); tell(); }} />}
            label="Seçili şubelerde yapay zekâyı etkinleştir" />
          <Typography variant="body2" color="text.secondary">
            Test yalnız kayıtlı anahtarın GPT-4.1 mini model bilgilerine erişimini kontrol eder. Görsel üretimi veya menü okuma işlemi yapmaz.
          </Typography>
          <Stack direction="row" gap={1} useFlexGap flexWrap="wrap">
            <Button variant="outlined" disabled={busy || dirty || !saved.configured} onClick={() => void run('test')}>
              {working === 'test' ? 'Kontrol ediliyor…' : 'Model erişimini test et'}
            </Button>
            {saved.configured && <Button color="error" disabled={busy} onClick={() => setDialog('remove')}>Anahtarı kaldır</Button>}
          </Stack>
        </Stack>
      </Card>
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <Typography variant="h6" component="h2">Şube erişimi · {ids.length} seçili</Typography>
          <TextField size="small" label="Hesap, işletme veya şube ara" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
          <FormControlLabel control={<Checkbox checked={selectedOnly} onChange={e => { setSelectedOnly(e.target.checked); setPage(0); }} />}
            label="Yalnızca seçilenleri göster" />
          {!matches.length && <Typography variant="body2">Bu filtreyle eşleşen şube yok.</Typography>}
          <Box sx={{ maxHeight: 360, overflowY: 'auto' }}>
            {matches.slice(current * limit, (current + 1) * limit).map(b =>
              <FormControlLabel key={b.id} sx={{ display: 'flex', m: 0, minHeight: 48, overflowWrap: 'anywhere' }}
                label={describe(b)} control={<Checkbox checked={selected.has(b.id)} disabled={busy || (ids.length >= 5000 && !selected.has(b.id))}
                  onChange={e => { setIds(e.target.checked ? [...ids, b.id] : ids.filter(id => id !== b.id)); tell(); }} />} />)}
          </Box>
          {matches.length > limit && <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Button disabled={!current} onClick={() => setPage(current - 1)}>Önceki</Button>
            <Typography>{current + 1} / {Math.ceil(matches.length / limit)}</Typography>
            <Button disabled={(current + 1) * limit >= matches.length} onClick={() => setPage(current + 1)}>Sonraki</Button>
          </Stack>}
        </Stack>
      </Card>
    </Box>
    {problem && <Alert severity="warning">{problem}</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="flex-end">
      <Button disabled={busy || !dirty} onClick={reset}>Değişiklikleri geri al</Button>
      <Button variant="contained" disabled={busy || !dirty || !!problem} onClick={() => setDialog('save')}>Ayarları kaydet</Button>
    </Stack>
    <ConfirmDialog open={!!dialog} title={dialog === 'remove' ? 'Anahtar kaldırılsın mı?' : 'Yapay zekâ ayarları kaydedilsin mi?'}
      text={dialog === 'remove'
        ? 'Tüm şubelerin erişimi kapatılır. Sunucu anahtarına otomatik dönüş olmaz. OpenAI tarafındaki anahtar ayrıca iptal edilmelidir.'
        : (enabled ? ids.length + ' şubede OpenAI kullanımı açılır. Kullanım ücret oluşturabilir.' : 'Tüm şubelerde yapay zekâ erişimi kapatılır.')
          + (keyState === 'valid' ? ' Yeni anahtar kaydedilir.' : ' Kayıtlı anahtar korunur.')}
      danger={dialog === 'remove'} busy={busy} confirmLabel={dialog === 'remove' ? 'Erişimi kapat ve kaldır' : 'Onayla ve kaydet'}
      onClose={() => { if (!busy) setDialog(undefined); }} onConfirm={() => { if (dialog) void run(dialog); }} />
  </Stack>;
}
