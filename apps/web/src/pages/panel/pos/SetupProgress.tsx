import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t, tx } from '../../../i18n';
import type { PosUnitBranch } from '../../../lib/posPanel';
import { useSession } from '../../../lib/session';

const labels = {
  BUSINESS: tx('İşletme'), HOURS: tx('Çalışma saatleri'), MENU: tx('Menü'), TABLES: tx('Salon ve masalar'),
  PAYMENT: tx('Ödeme yöntemleri'), TEAM: tx('Personel'), DEVICES: tx('Cihazlar'), TRIAL: tx('Kasa provası'),
};
type Key = keyof typeof labels;
const routes: Record<Key, string> = { BUSINESS: 'isletme', HOURS: 'isletme', MENU: 'menu', TABLES: 'menu', PAYMENT: 'cihazlar', TEAM: 'ekip', DEVICES: 'ekip', TRIAL: 'prova' };
const services = { tables: tx('Masa servisi'), counter: tx('Tezgâh'), delivery: tx('Paket servis'), qr: tx('QR menü') };
const methods = { AI: tx('Menü asistanı'), SAMPLE: tx('Örnek menü'), EXCEL: tx('Excel'), MANUAL: tx('Elle') };
type Answer = { services?: string[]; method?: string };
type Step = {
  key: Key; help: string; relevant: boolean; required: boolean; ready: boolean;
  status: 'DONE' | 'OPEN' | 'SKIPPED'; answer: Answer;
  summary: { suggestedServices?: string[]; zeroPrice?: number };
};
type Setup = {
  branchId: string; businessId: string; version: number; currentStep: Key;
  finishedAt: string | null; steps: Step[];
};

function knownServices(list: unknown) {
  return list === undefined || (Array.isArray(list) && list.every(id => Object.keys(services).includes(id)));
}

function checked(data: Setup, branch: PosUnitBranch, minimum = 0) {
  const keys = Object.keys(labels);
  if (data?.branchId !== branch.id || data.businessId !== branch.businessId ||
    !Number.isSafeInteger(data.version) || data.version < minimum || !Array.isArray(data.steps) ||
    !keys.includes(data.currentStep) || data.steps.length !== keys.length || !keys.every(key => data.steps.some(s => s?.key === key &&
      typeof s.ready === 'boolean' && typeof s.relevant === 'boolean' && typeof s.required === 'boolean' &&
      s.required === ['BUSINESS', 'MENU', 'PAYMENT'].includes(key) && (!s.required || s.relevant) &&
      s.answer && s.summary && typeof s.help === 'string' && ['OPEN','DONE','SKIPPED'].includes(s.status) &&
      knownServices(s.answer.services) && knownServices(s.summary.suggestedServices) &&
      (!s.answer.method || Object.keys(methods).includes(s.answer.method))))) {
    throw new Error(t('Seçili şube doğrulanamadı. Şubeyi yeniden seçin.'));
  }
  return data;
}

export function SetupProgress({ branch, go }: { branch: PosUnitBranch; go(slug: string): void }) {
  const { view, accountId, user } = useSession();
  const [open, setOpen] = useState(false);
  const storageKey = JSON.stringify(['setup-return', accountId, user?.id, branch.id, branch.businessId]);
  const [resume, setResume] = useState<Key | undefined>(() => {
    try {
      const key = sessionStorage.getItem(storageKey);
      if (key && Object.hasOwn(labels, key)) return key as Key;
    } catch { /* Depolama kapalıyken sayfa içi dönüş sürer. */ }
    return undefined;
  });
  function leave(key?: Key) {
    setOpen(false);
    setResume(key);
    try {
      if (key) sessionStorage.setItem(storageKey, key);
      else sessionStorage.removeItem(storageKey);
    } catch { /* Geçici seçim bellekte kalır. */ }
    if (key) go(routes[key]);
  }
  if (view) return null;
  return <>
    <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} variant="contained" onClick={() => setOpen(true)}>
      {resume ? t('Kuruluma devam et') : t('Kurulum sihirbazı')}
    </Button>
    {open && <ProgressDialog branch={branch} close={() => leave()} resume={resume} settings={leave} />}
  </>;
}

function ProgressDialog({ branch, close, resume, settings }: { branch: PosUnitBranch; close(): void; resume?: Key; settings(key: Key): void }) {
  const { api, accountId, user } = useSession();
  const cache = useQueryClient();
  const path = '/pos/setup/' + branch.id;
  const queryKey = ['setup-progress', accountId, user?.id, branch.id];
  // Okunan sürüm düzenleme süresince sabit kalır. Arka planda yeni sürüme geçip eski seçimi üzerine yazma.
  const query = useQuery({ queryKey, queryFn: async () => checked(await api.get<Setup>(path), branch),
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const [selected, select] = useState<Key | undefined>(resume);
  const [draft, edit] = useState<Answer>();
  const [error, fail] = useState<unknown>();
  const [conflict, warn] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const data = query.data;
  const steps = data?.steps.filter(s => s.relevant) ?? [];
  const step = steps.find(s => s.key === selected) ?? steps.find(s => s.key === data?.currentStep) ?? steps[0];
  const missing = steps.filter(s => s.required && !s.ready);
  const stale = steps.filter(s => s.status === 'DONE' && !s.ready);
  const chosen = draft?.services ?? step?.answer.services ?? step?.summary.suggestedServices ?? [];
  const method = draft?.method ?? step?.answer.method ?? '';
  const finished = !!data?.finishedAt;
  const ready = step?.key === 'BUSINESS' ? chosen.length > 0 : step?.ready;
  const done = steps.filter(s => s.status === 'SKIPPED' || (s.status === 'DONE' && s.ready)).length;

  function change(key?: Key) {
    select(key);
    edit(undefined);
    warn(false);
    fail(undefined);
  }
  async function submit(action: 'save' | 'skip' | 'finish' | 'reopen') {
    if (lock.current || !data || !step || query.isError || (action === 'skip' && step.required)) return;
    lock.current = true;
    setBusy(true);
    fail(undefined);
    const version = data.version;
    try {
      const url = path + '/steps/' + step.key;
      const answer = step.key === 'BUSINESS' ? { services: chosen } : step.key === 'MENU' && method ? { method } : {};
      const result = action === 'save'
        ? await api.put<Setup>(url, { version, ...answer })
        : await api.post<Setup>(action === 'skip' ? url + '/skip' : path + '/' + action, { version });
      cache.setQueryData(queryKey, checked(result, branch, action === 'save' || action === 'skip' ? version + 1 : version));
      change();
      void cache.invalidateQueries({ queryKey: ['pos-setup-batches', accountId, branch.id] });
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'SETUP_CHANGED' || err.code === 'SETUP_INCOMPLETE')) {
        const fresh = await query.refetch();
        if (fresh.data?.steps.some(s => s.key === step.key && s.relevant)) {
          select(step.key);
          warn(err.code === 'SETUP_CHANGED');
        } else change();
        if (err.code === 'SETUP_INCOMPLETE') fail(err);
      } else fail(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <Dialog open fullWidth maxWidth="sm" aria-labelledby="setup-title" onClose={busy ? undefined : close}>
    <DialogTitle id="setup-title">{t('Kurulum sihirbazı')} · {branch.name}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        {query.isPending && <Loading />}
        <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />
        <ErrorAlert error={error} />
        {step && !query.isError && <>
          <LinearProgress aria-label={t('Kurulum sihirbazı')} variant="determinate" value={100 * done / steps.length} />
          {conflict && <Alert severity="warning">{t('Kurulum başka bir ekranda değişti. Seçimlerinizi kontrol edip yeniden kaydedin.')}</Alert>}
          {!!stale.length && <Alert severity="warning">{t('Bu adımlar artık hazır değil.')} <Stack direction="row" flexWrap="wrap">
            {stale.map(s => <Button key={s.key} disabled={busy} sx={{ minHeight: 44 }} onClick={() => change(s.key)}>{t(labels[s.key])}</Button>)}
          </Stack></Alert>}
          {finished && <Alert severity="success">{t('Tamamlandı')} · {t('Ayar kontrolü. Canlı satış onayı verilmedi.')}</Alert>}
          <TextField select label={t('Adım')} value={step.key} disabled={busy} onChange={e => change(e.target.value as Key)}>
            {steps.map((s,i) => <MenuItem key={s.key} value={s.key}>
              {i + 1}. {t(labels[s.key])} · {s.status === 'SKIPPED' ? t('Atlandı') : s.ready ? t('Hazır') : s.required ? t('Zorunlu') : t('Eksik')}
            </MenuItem>)}
          </TextField>
          <Typography>{step.help}</Typography>
          {step.key === 'BUSINESS' && <Stack>
            {Object.entries(services).map(([id, label]) => <FormControlLabel key={id} label={t(label)}
              control={<Checkbox disabled={busy || finished} checked={chosen.includes(id)}
                onChange={(_, on) => edit({ services: on ? [...chosen, id] : chosen.filter(v => v !== id) })} />} />)}
          </Stack>}
          {step.key === 'MENU' && <>
            <TextField select label={t('Yöntem')} value={method} disabled={busy || finished} onChange={e => edit({ method: e.target.value })}>
              {Object.entries(methods).map(([id,label]) => <MenuItem key={id} value={id}>{t(label)}</MenuItem>)}
            </TextField>
            {!!step.summary.zeroPrice && <Alert severity="warning">{t('Ücretsiz ürün')} · {step.summary.zeroPrice}</Alert>}
          </>}
          {!finished && <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button disabled={busy} onClick={() => settings(step.key)}>{t('Ayarları düzenle')}</Button>
            {!step.required && <Button disabled={busy} onClick={() => void submit('skip')}>{t('Atla')}</Button>}
            <Button variant="contained" disabled={busy || !ready} onClick={() => void submit('save')}>{t('Kaydet ve devam et')}</Button>
          </Stack>}
          {!finished && !!missing.length && <Typography variant="body2" color="text.secondary">
            {t('Zorunlu')} · {missing.map(s => t(labels[s.key])).join(', ')}
          </Typography>}
        </>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button disabled={busy} onClick={close}>{t('Kapat')}</Button>
      {step && !query.isError && <Button disabled={busy || (!finished && (!!missing.length || !!draft))}
        onClick={() => void submit(finished ? 'reopen' : 'finish')}>{finished ? t('Yeniden aç') : t('Kurulumu tamamla')}</Button>}
    </DialogActions>
  </Dialog>;
}
