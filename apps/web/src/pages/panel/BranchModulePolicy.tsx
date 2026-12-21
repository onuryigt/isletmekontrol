import { Alert, Box, Button, Card, Chip, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { useAccountQuery } from '../../lib/queries';
import { BranchModuleBatch } from './BranchModuleBatch';
import { useAccess, useSession } from '../../lib/session';
import { t } from '../../i18n';

interface Branch { id: string; businessName: string; name: string }
interface Item { key: string; label: string; accountEnabled: boolean; enabled: boolean; blocked: boolean; requires: string[] }
interface Policy { branchId: string; revision: number; modules: Item[] }

const normalize = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ı', 'i'); // i18n-ignore: arama için harf eşleme
export const matchesModule = (term: string, ...parts: string[]) => normalize(parts.join(' ')).includes(normalize(term.trim()));
const branchName = (b: Branch) => b.businessName + ' · ' + b.name;

// Preview dependencies without persisting implicit restrictions. Restoring a prerequisite
// must not accidentally reactivate a separately blocked module.
function preview(items: Item[], blocked: Set<string>) {
  const available = new Set(items.filter(m => m.accountEnabled && !blocked.has(m.key)).map(m => m.key));
  let previous: number;
  do {
    previous = available.size;
    for (const m of items) if (m.requires.some(key => !available.has(key))) available.delete(m.key);
  } while (previous !== available.size);
  return available;
}

export function BranchModulePolicy({ lockScope }: { lockScope(locked: boolean): void }) {
  const list = useAccountQuery<Branch[]>('module-branches', '/me/branches?permission=ACCOUNT_MANAGE');
  const [params] = useSearchParams();
  const [selected, setSelected] = useState(params.get('sube') ?? '');
  const [batch, setBatch] = useState(false);
  const [locked, setLocked] = useState(false);
  const branches = list.data ?? [];
  const branch = branches.find(b => b.id === selected) ?? (branches.length === 1 ? branches[0] : undefined);
  useEffect(() => {
    lockScope(locked);
    return () => lockScope(false);
  }, [lockScope, locked]);

  return <Stack spacing={2}>
    <Alert severity="info">
      {t('Şubeler varsayılan olarak hesap ayarlarını kullanır. Burada yalnızca hesapta açık modülleri sınırlayabilirsiniz. Abonelik bedeli değişmez. Hesap genelindeki raporlar, dışa aktarımlar ve arka plan işlemleri devam edebilir.')}
    </Alert>
    <ErrorAlert error={list.error} />
    {list.isSuccess && branches.length > 0 && (
      <Stack direction="row" gap={1} flexWrap="wrap" role="group" aria-label={t('Şube yönetimi')}>
        <Button variant={batch ? 'outlined' : 'contained'} aria-pressed={!batch} disabled={locked} onClick={() => setBatch(false)}>{t('Tek şube')}</Button>
        <Button variant={batch ? 'contained' : 'outlined'} aria-pressed={batch} disabled={locked} onClick={() => setBatch(true)}>{t('Toplu değişiklik')}</Button>
      </Stack>
    )}
    {list.isPending ? <Loading /> : list.isSuccess && (!branches.length ?
      <Typography>{t('Yönetebileceğiniz etkin şube bulunamadı.')}</Typography> :
      batch ? <BranchModuleBatch branches={branches} lock={setLocked} matches={matchesModule} /> :
      <TextField select label={t('Modül ayarları için şube')} value={branch?.id ?? ''} disabled={locked}
        helperText={locked ? t('Şube değiştirmek için taslağı kaydedin veya geri alın.') : undefined}
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }} onChange={e => setSelected(e.target.value)}>
        <option value="" disabled>{t('Şube seçin')}</option>
        {branches.map(b => <option key={b.id} value={b.id}>{branchName(b)}</option>)}
      </TextField>)}
    {!batch && branch && list.isSuccess && <Editor key={branch.id} branch={branch} lock={setLocked} />}
  </Stack>;
}

function Editor({ branch, lock }: { branch: Branch; lock(value: boolean): void }) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const writable = access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL';
  const qc = useQueryClient();
  const path = '/modules/branches/' + encodeURIComponent(branch.id) + '/policy';
  const query = useAccountQuery<Policy>('branch-module-policy', path, true, [branch.id]);
  const [draft, setDraft] = useState<{ revision: number; blocked: Set<string> }>();
  const [confirm, ask] = useState(false);
  const [term, setTerm] = useState('');
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (body: { revision: number; blocked: string[] }) => api.put<Policy>(path, body),
    retry: false,
    onSuccess: async next => {
      const key = ['branch-module-policy', accountId, branch.id];
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData(key, next);
      setDraft(undefined);
      ask(false);
      setSaved(true);
      await qc.invalidateQueries({ predicate: q => q.queryKey[1] === accountId && q.queryKey[0] !== 'branch-module-policy' });
    },
    onError: () => ask(false),
  });
  useEffect(() => {
    lock(!!draft || save.isPending);
    return () => lock(false);
  }, [lock, draft, save.isPending]);

  if (query.isPending) return <Loading />;
  if (query.isError || query.data.branchId !== branch.id) return <Stack spacing={1}>
    <Alert severity="warning">{t('Bu şubenin modül ayarları doğrulanamadı.')}</Alert>
    <Button onClick={() => void query.refetch()}>{t('Tekrar dene')}</Button>
  </Stack>;
  const policy = query.data;
  const items = policy.modules;
  const blocked = draft?.blocked ?? new Set(items.filter(m => m.blocked).map(m => m.key));
  const conflict = (!!draft && draft.revision !== policy.revision) || (save.error instanceof ApiError && save.error.status === 409);
  const editable = writable && !conflict && !save.isPending && !query.isFetching;
  const enabled = draft ? preview(items, blocked) : new Set(items.filter(m => m.enabled).map(m => m.key));
  const labels = new Map(items.map(m => [m.key, m.label]));
  const visible = items.filter(m => matchesModule(term, m.label, m.key));
  const added = items.filter(m => !m.enabled && enabled.has(m.key));
  const removed = items.filter(m => m.enabled && !enabled.has(m.key));
  const names = (rows: Item[]) => rows.map(m => m.label).join(', ');
  function update(next: Set<string>) {
    setSaved(false);
    save.reset();
    setDraft(items.some(m => m.blocked !== next.has(m.key)) ? { revision: policy.revision, blocked: next } : undefined);
  }

  return <>
    {!writable && <Alert severity="warning">{t('Bu hesabın modül ayarları şu anda salt okunur.')}</Alert>}
    {saved && <Alert severity="success">{t('{sube} için modül ayarları kaydedildi.', { sube: branchName(branch) })}</Alert>}
    <ErrorAlert error={save.error} />
    {conflict && <Alert severity="warning" action={<Button onClick={() => {
      setDraft(undefined); save.reset(); ask(false); void query.refetch();
    }}>{t('Güncel ayarları getir')}</Button>}>{t('Kaydetmeden önce şube ayarlarını yeniden kontrol edin. Yenileme taslağı temizler.')}</Alert>}
    <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
      <TextField label={t('Modül ara')} size="small" value={term} onChange={e => setTerm(e.target.value)} sx={{ flex: 1 }} />
      <Typography variant="body2">{t('{acik} açık · {kisit} şube kısıtlaması', { acik: enabled.size, kisit: blocked.size })}</Typography>
      <Button disabled={!editable || !blocked.size} onClick={() => update(new Set())}>{t('Hesap ayarlarına dön')}</Button>
    </Stack>
    <Card variant="outlined">
      {!visible.length && <Typography sx={{ p: 2 }}>{t('Aramaya uygun modül yok.')}</Typography>}
      {visible.map(m => {
        const missing = m.requires.filter(key => !enabled.has(key)).map(key => labels.get(key) ?? key);
        const explicit = blocked.has(m.key);
        const active = enabled.has(m.key);
        const state = !m.accountEnabled ? t('Hesapta kapalı') : explicit ? t('Şubede kapalı') : active ? t('Açık|anahtar') : t('Bağımlı modül kapalı');
        return <Stack key={m.key} direction="row" gap={1} alignItems="center"
          sx={{ p: 1.5, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
          <Box sx={{ flex: 1 }}>
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
              <Typography fontWeight={600}>{m.label}</Typography>
              <Chip size="small" variant="outlined" label={state} color={active ? 'primary' : 'default'} />
            </Stack>
            {missing.length > 0 && <Typography variant="body2" color="text.secondary">
              {t('Önce açılması gereken modüller · {moduller}', { moduller: missing.join(', ') })}
            </Typography>}
          </Box>
          <Switch checked={active} disabled={!editable || !m.accountEnabled || !!missing.length}
            slotProps={{ input: { 'aria-label': t('{modul} şube modülü', { modul: m.label }) } }}
            onChange={(_, on) => {
              const next = new Set(blocked);
              if (on) next.delete(m.key);
              else next.add(m.key);
              update(next);
            }} />
        </Stack>;
      })}
    </Card>
    {draft && <Stack spacing={1} sx={{ position: 'sticky', bottom: 0, bgcolor: 'background.paper', p: 2, borderTop: 1, borderColor: 'divider', zIndex: 1 }}>
      <Typography variant="body2">{blocked.size ? t('Şube kısıtlamaları değişecek.') : t('Tüm şube kısıtlamaları kaldırılacak.')}</Typography>
      <Stack direction="row" justifyContent="flex-end" gap={1} flexWrap="wrap">
        <Button disabled={save.isPending} onClick={() => { setDraft(undefined); ask(false); }}>{t('Taslağı geri al')}</Button>
        <Button variant="contained" disabled={!editable} onClick={() => ask(true)}>{t('Şube ayarlarını kaydet')}</Button>
      </Stack>
    </Stack>}
    <ConfirmDialog open={confirm && !!draft && !conflict} title={t('{sube} ayarları değişsin mi?', { sube: branchName(branch) })}
      text={[
        blocked.size ? '' : t('Tüm şube kısıtlamaları kaldırılacak.'),
        removed.length ? t('Kapanacak modüller · {moduller}.', { moduller: names(removed) }) : '',
        added.length ? t('Açılacak modüller · {moduller}.', { moduller: names(added) }) : '',
        t('Şube ekranları, personelin şube yetkileri, kasa eşleştirme ve kurulum adımları etkilenebilir.'),
        t('Hesap genelindeki raporlar, dışa aktarımlar ve arka plan işlemleri devam edebilir.'),
      ].filter(Boolean).join(' ')}
      confirmLabel={t('Değişiklikleri uygula')} danger={removed.length > 0} busy={save.isPending}
      onClose={() => { if (!save.isPending) ask(false); }}
      onConfirm={() => { if (editable && draft) save.mutate({ revision: draft.revision, blocked: [...draft.blocked] }); }} />
  </>;
}
