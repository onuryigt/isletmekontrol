import { Alert, Box, Button, Card, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { MODULE_LABEL, type ModuleKey } from '../../lib/modules';
import { useModules } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { t, t as translate } from '../../i18n';

interface Branch { id: string; businessName: string; name: string }
interface Item {
  branchId: string; businessName: string; name: string; revision: number;
  blocked: boolean; enabled: boolean; nextEnabled: boolean; affected: string[]; issue: string | null;
}
interface Response { items: Item[] }
type Action = 'preview' | 'apply' | 'undo';
const path = '/modules/branch-batches/';
const limit = 25;
const name = (b: { businessName: string; name: string }) => b.businessName + ' · ' + b.name;
const state = (value: boolean) => value ? t('Açık|anahtar') : t('Kapalı|anahtar');
const selectProps = { select: { native: true }, inputLabel: { shrink: true } };

// Never trust a partial result as an undo list. A second branch with the same
// name or an item omitted by the server must not change the confirmed scope.
function verify(rows: Item[], expected: string[]) {
  if (rows.length !== expected.length || new Set(rows.map(row => row.branchId)).size !== expected.length ||
    !rows.every(row => expected.includes(row.branchId) && Number.isInteger(row.revision) && row.revision >= 0 &&
      typeof row.blocked === 'boolean' && typeof row.enabled === 'boolean' && typeof row.nextEnabled === 'boolean' &&
      Array.isArray(row.affected) && (row.issue === null || typeof row.issue === 'string'))) {
    throw new Error(t('Şube listesi doğrulanamadı.'));
  }
}

export function BranchModuleBatch({ branches, lock, matches }: {
  branches: Branch[]; lock(value: boolean): void; matches(term: string, ...parts: string[]): boolean;
}) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const catalog = useModules();
  const cache = useQueryClient();
  const [key, setKey] = useState('');
  const [blocked, setBlocked] = useState(true);
  const [term, setTerm] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<Item[]>();
  const [result, setResult] = useState<{ rows: Item[]; undone: boolean }>();
  const [confirm, ask] = useState<'apply' | 'undo'>();
  const [working, setWorking] = useState<Action>();
  const [failure, setFailure] = useState('');
  const [page, setPage] = useState(0);
  const running = useRef(false);
  const writable = access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL';
  const module = catalog.data?.find(m => m.key === key);
  const list = branches.filter(b => matches(term, b.businessName, b.name));
  const current = Math.min(page, Math.max(0, Math.ceil(list.length / limit) - 1));
  const visible = list.slice(current * limit, (current + 1) * limit);
  const eligible = preview?.filter(row => !row.issue && row.blocked !== blocked) ?? [];
  const busy = !!working;
  const eligibleScope = writable && !!module && !catalog.isError && ids.length > 0 && ids.length <= limit &&
    ids.every(id => branches.some(b => b.id === id));
  const describe = (value: string) => catalog.data?.find(m => m.key === value)?.label ?? (MODULE_LABEL[value as ModuleKey] ? t(MODULE_LABEL[value as ModuleKey]) : value);
  const targets = confirm === 'undo' ? result?.rows ?? [] : eligible;
  const intent = confirm === 'undo' ? !blocked : blocked;
  useEffect(() => {
    lock(busy);
    return () => lock(false);
  }, [lock, busy]);

  function resetPreview() {
    setPreview(undefined);
    setFailure('');
    ask(undefined);
  }
  function choose(next: string[]) {
    if (next.length > limit || busy) return;
    setIds(next);
    resetPreview();
  }
  async function run(action: Action) {
    if (running.current || !eligibleScope || (action !== 'preview' && (!targets.length || action !== confirm))) return;
    running.current = true;
    setWorking(action);
    setFailure('');
    try {
      if (action === 'preview') {
        const { items } = await api.post<Response>(path + 'preview', { branchIds: ids, key, blocked });
        verify(items, ids);
        setPreview(items);
        return;
      }
      // Undo uses only the post-write revisions. Never rebase it on more recent changes.
      const { items } = await api.post<Response>(path + 'apply', {
        targets: targets.map(({ branchId, revision }) => ({ branchId, revision })), key, blocked: intent,
      });
      verify(items, targets.map(row => row.branchId));
      if (items.some(row => row.issue || row.blocked !== intent)) throw new Error(t('Değişiklik doğrulanamadı.'));
      setResult({ rows: items, undone: action === 'undo' });
      setPreview(undefined);
      await cache.invalidateQueries({ predicate: q => q.queryKey[1] === accountId });
    } catch (error) {
      // A stale undo is never retried on a new revision. Return to the exact
      // affected subset so a new preview can be reviewed as a separate action.
      if (action === 'undo') {
        setIds(targets.map(row => row.branchId));
        setBlocked(intent);
        setTerm('');
        setPage(0);
      }
      setPreview(undefined);
      setResult(undefined);
      if (error instanceof ApiError && error.status === 409) {
        setFailure(error.message + ' ' + (action === 'undo'
          ? t('Geri alma uygulanmadı. Yalnızca önceki işlemde değişen şubeler seçildi. Güncel durumu yeniden önizleyin.')
          : t('İşlem uygulanmadı. Güncel durumu yeniden önizleyin.')));
      } else {
        setFailure(action === 'preview' ? t('Önizleme alınamadı. Seçimleri kontrol edip yeniden deneyin.')
          : t('Sonuç doğrulanamadı. Tekrar işlem yapmadan önce güncel durumu önizleyin.'));
      }
    } finally {
      ask(undefined);
      setWorking(undefined);
      running.current = false;
    }
  }

  if (catalog.isPending) return <Loading />;
  if (catalog.isError) return <ErrorAlert error={catalog.error} />;
  return <Stack spacing={2}>
    {failure && <Alert severity="warning">{failure}</Alert>}
    {!writable && <Alert severity="info">{t('Bu hesapta toplu değişiklik yapılamıyor.')}</Alert>}
    {result ? <>
      <Alert severity="success">
        {describe(key)} · {result.undone ? t('{n} şubede değişiklik geri alındı.', { n: result.rows.length }) : t('{n} şubede ayarlar güncellendi.', { n: result.rows.length })}
      </Alert>
      <Box>
        {result.rows.map(row => <Typography key={row.branchId} variant="body2">
          {name(row)} · {state(row.enabled)} · {row.blocked ? t('Şube kısıtlaması var') : t('Hesap ayarı geçerli')}
        </Typography>)}
      </Box>
      {!result.undone && <Typography variant="body2">
        {t('Geri alma yalnızca bu işlemde değişen şubeleri kapsar. Bu ekrandan ayrıldığınızda geri alma seçeneği kapanır.')}
      </Typography>}
      <Stack direction="row" gap={1} flexWrap="wrap">
        {!result.undone && <Button variant="outlined" disabled={busy || !eligibleScope} onClick={() => ask('undo')}>{t('Toplu değişikliği geri al')}</Button>}
        <Button disabled={busy} onClick={() => {
          setResult(undefined); choose([]); setTerm(''); setPage(0);
        }}>{t('Yeni işlem')}</Button>
      </Stack>
    </> : <>
      <Typography variant="body2">{t('Tek modülü en fazla 25 şubede değiştirin. Diğer modüllerin şube kısıtlamaları korunur.')}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
        <TextField select fullWidth label={t('Değiştirilecek modül')} slotProps={selectProps} disabled={busy} value={key}
          onChange={e => { setKey(e.target.value); resetPreview(); }}>
          <option disabled value="">{t('Modül seçin')}</option>
          {catalog.data.map(m => <option key={m.key} value={m.key}>{m.enabled ? m.label : t('{modul} (hesapta kapalı)', { modul: m.label })}</option>)}
        </TextField>
        <TextField select fullWidth label={t('Toplu işlem')} slotProps={selectProps} disabled={busy} value={blocked ? 'block' : 'inherit'}
          onChange={e => { setBlocked(e.target.value === 'block'); resetPreview(); }}>
          <option value="block">{t('Şubelerde kapat')}</option>
          <option value="inherit">{t('Hesap ayarını kullan')}</option>
        </TextField>
      </Stack>
      {module && !module.enabled && <Alert severity="info">{t('Bu modül hesapta kapalı. Şube ayarı modülü hesapta etkinleştirmez.')}</Alert>}
      {!blocked && <Typography variant="body2">{t('Kısıtlamayı kaldırmak hesapta kapalı bir modülü açmaz. Bağlı modüllerin şartları geçerli kalır.')}</Typography>}
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1}>
          <TextField size="small" label={t('İşletme veya şube ara')} value={term} onChange={e => { setTerm(e.target.value); setPage(0); }} />
          <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            <Typography variant="body2" sx={{ mr: 'auto' }}>{t('{secilen} / {sinir} şube seçildi', { secilen: ids.length, sinir: limit })}</Typography>
            <Button size="small" disabled={busy || !visible.length || ids.length >= limit} onClick={() =>
              choose([...new Set([...ids, ...visible.map(b => b.id)])].slice(0, limit))}>{t('Bu sayfadan en fazla 25 seç')}</Button>
            <Button size="small" disabled={busy || !ids.length} onClick={() => choose([])}>{t('Seçimi temizle')}</Button>
          </Stack>
          <Box sx={{ maxHeight: 280, overflowY: 'auto' }}>
            {!visible.length && <Typography variant="body2">{t('Aramanıza uygun şube yok.')}</Typography>}
            {visible.map(b => <FormControlLabel key={b.id} sx={{ display: 'flex', m: 0 }} label={name(b)}
              control={<Checkbox checked={ids.includes(b.id)} disabled={busy || (ids.length >= limit && !ids.includes(b.id))}
                onChange={(_, value) => choose(value ? [...ids, b.id] : ids.filter(id => id !== b.id))} />} />)}
          </Box>
          {list.length > limit && <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Button disabled={!current} onClick={() => setPage(current - 1)}>{t('Önceki')}</Button>
            <Typography variant="body2">{current + 1} / {Math.ceil(list.length / limit)}</Typography>
            <Button disabled={(current + 1) * limit >= list.length} onClick={() => setPage(current + 1)}>{t('Sonraki')}</Button>
          </Stack>}
        </Stack>
      </Card>
      <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={!eligibleScope || busy} onClick={() => void run('preview')}>
        {working === 'preview' ? translate('Kontrol ediliyor…') : t('Değişikliği önizle')}
      </Button>
      {preview && <Card variant="outlined" sx={{ p: 2 }}>
        <Typography component="h3" fontWeight={700}>{t('{degisecek} şube değişecek · {atlanacak} şube atlanacak', { degisecek: eligible.length, atlanacak: preview.length - eligible.length })}</Typography>
        {preview.map(row => <Box key={row.branchId} sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography fontWeight={600}>{name(row)}</Typography>
          <Typography variant="body2" color={row.issue ? 'warning.main' : 'text.secondary'}>
            {row.issue || (row.blocked === blocked ? t('Bu ayar zaten geçerli.') :
              state(row.enabled) + ' → ' + state(row.nextEnabled) + (row.affected.length ?
                ' · ' + t('Etkilenen modüller · {moduller}', { moduller: row.affected.map(describe).join(', ') }) : ' · ' + t('Sadece şube kısıtlaması değişecek.')))}
          </Typography>
        </Box>)}
        <Button variant="contained" sx={{ mt: 2 }} disabled={!eligibleScope || busy || !eligible.length} onClick={() => ask('apply')}>{t('Uygun şubeleri değiştir')}</Button>
      </Card>}
    </>}
    <ConfirmDialog open={!!confirm} title={confirm === 'undo' ? t('Toplu değişiklik geri alınsın mı?') : t('Şube ayarları değiştirilsin mi?')}
      text={(intent ? t('{modul} kısıtlaması eklenecek.', { modul: describe(key) }) : t('{modul} kısıtlaması kaldırılacak.', { modul: describe(key) })) + ' ' +
        t('{n} şube · {subeler}.', { n: targets.length, subeler: targets.map(name).join(', ') }) + ' ' + t('Bağlı modüller, personel erişimi ve kasa işlemleri etkilenebilir.') + ' ' +
        t('Hesap genelindeki raporlar ve arka plan işlemleri devam edebilir. Bir şubede çakışma olursa hiçbir değişiklik uygulanmaz.')}
      confirmLabel={confirm === 'undo' ? t('Onayla ve geri al') : t('Onayla ve uygula')} danger={intent} busy={busy}
      onClose={() => { if (!busy) ask(undefined); }} onConfirm={() => { if (confirm) void run(confirm); }} />
  </Stack>;
}
