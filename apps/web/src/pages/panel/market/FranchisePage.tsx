import ArrowBack from '@mui/icons-material/ArrowBack';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { branchLabel, searchKey, type Branch } from './catalog';
import { t, tx } from '../../../i18n';

const payers = { MASTER: tx('Merkez'), BRANCH: tx('Şube') };
const decisions = { DENY: tx('Talep kapalı'), REQUEST_APPROVAL: tx('Onay gerekir'), AWAIT_PAYMENT: tx('Ödeme gerekir'), ALLOW: tx('Kural uygun') };
type Rule = { payer: keyof typeof payers; allowed: boolean; approvalRequired: boolean; /** Eski sunucuda yoktur. */ mandatory?: boolean };
type Item = {
  key: string; label: string; default: Rule; defaultConfigured: boolean; override: Rule | null;
  /** Geçerli zorunluluk ve modülün şu an çalışıp çalışmadığı; eski sunucuda yoktur. */
  mandatory?: boolean; enabled?: boolean;
  revision: number; defaultRevision: number;
  preview: { decision: keyof typeof decisions; reason: string; payer: Rule['payer']; entitled: boolean };
};
type Policy = { branchId: string | null; simulation: true; canCheckout: boolean; items: Item[] };
type Draft = { item: Item; rule: Rule | null };
const path = '/modules/franchise';
const defaults: Rule = { payer: 'MASTER', allowed: true, approvalRequired: true };
const describe = (rule: Rule) => !rule.allowed ? t('Talep kapalı') :
  t('{odeyen} öder', { odeyen: t(payers[rule.payer]) }) + ' · ' + (rule.approvalRequired ? t('Onay gerekir') : t('Ek onay yok')) + (rule.mandatory ? ' · ' + t('Zorunlu modül') : '');

function matchesRule(saved: Rule | null, expected: Rule | null) {
  if (expected === null) return saved === null;
  return saved?.allowed === expected.allowed && saved.payer === expected.payer &&
    saved.approvalRequired === expected.approvalRequired && !!saved.mandatory === !!expected.mandatory;
}

export default function FranchisePage() {
  const { accountId } = useSession();
  return <Franchise key={accountId} />;
}

function Franchise() {
  const { api, accountId, view } = useSession();
  const { data: access } = useAccess();
  const cache = useQueryClient();
  const list = useAccountQuery<Branch[]>('module-branches', '/me/branches?permission=ACCOUNT_MANAGE');
  const [branchId, setBranchId] = useState('');
  const [term, setTerm] = useState('');
  const [draft, edit] = useState<Draft>();
  const [notice, setNotice] = useState('');
  const branch = list.data?.find(row => row.id === branchId);
  const scope = branch ? branchLabel(branch) : t('Hesap varsayılanı');
  const valid = !branchId || (list.isSuccess && !!branch);
  const result = useAccountQuery<Policy>('franchise', path + (branchId ? '?branchId=' + encodeURIComponent(branchId) : ''), valid, [branchId]);
  const data = valid && result.isSuccess && result.data.simulation && result.data.branchId === (branchId || null) ? result.data : undefined;
  const writable = !!data && !view && (access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL');
  const save = useMutation({
    retry: false,
    mutationFn: async ({ item, rule }: Draft) => {
      const next = await api.put<Policy>(path + '/' + encodeURIComponent(item.key), {
        ...(branchId ? { branchId, expectedDefaultRevision: item.defaultRevision } : {}), revision: item.revision, rule,
      });
      const saved = next.items.find(row => row.key === item.key);
      if (!next.simulation || next.branchId !== (branchId || null) || !saved || saved.revision !== item.revision + 1 ||
          (branchId && saved.defaultRevision !== item.defaultRevision) ||
          !matchesRule(branchId ? saved.override : saved.defaultConfigured ? saved.default : null, rule)) {
        throw new ApiError(502, t('Kaydedilen kural doğrulanamadı. Kuralları yenileyip ödeyen tarafı ve onay koşulunu kontrol edin.'));
      }
      return next;
    },
    onSuccess: async (next, { item }) => {
      const queryKey = ['franchise', accountId];
      await cache.cancelQueries({ queryKey });
      await cache.invalidateQueries({ queryKey, refetchType: 'none' });
      await cache.invalidateQueries({ queryKey: ['franchise-requests', accountId] });
      cache.setQueryData([...queryKey, branchId], next);
      setNotice(t('{ad} için kural güncellendi. Karar önizlemesi güncellendi.', { ad: item.label }));
      edit(undefined);
    },
  });
  const rows = data?.items.filter(row => searchKey(row.label + ' ' + row.key).includes(searchKey(term.trim()))) ?? [];
  const close = () => { if (!save.isPending) edit(undefined); };
  const rule = draft?.rule;
  const inherited = draft && (branchId ? draft.item.default : defaults);
  const liveItem = data?.items.find(row => row.key === draft?.item.key);
  const conflict = (save.error instanceof ApiError && save.error.status === 409) || (!!draft && !save.isPending &&
    (!liveItem || liveItem.revision !== draft.item.revision || liveItem.defaultRevision !== draft.item.defaultRevision));
  return <Stack spacing={2.5}>
    <Box>
      <Button component={Link} to="/panel/market" startIcon={<ArrowBack />} sx={{ mb: 1 }}>{t('Markete dön')}</Button>
      <Button component={Link} to="/panel/market/talepler" sx={{ mb: 1 }}>{t('Modül talepleri')}</Button>
      <Stack direction="row" flexWrap="wrap" gap={1.5} alignItems="center">
        <Typography variant="h4" component="h1" fontWeight={750}>{t('Franchise kuralları')}</Typography>
        <Chip label={t('Simülasyon')} color="info" size="small" />
      </Stack>
      <Typography color="text.secondary" sx={{ mt: 1 }}>{t('Modül taleplerinde kimin ödeme yapacağını ve ne zaman onay gerekeceğini planlayın.')}</Typography>
    </Box>
    <Alert severity="info">
      {t('Kurallar şubelerin modül taleplerini yönlendirir. Karar önizlemesi bir simülasyondur. Şube adına satın alma yapılmaz, ödeme alınmaz ve modül erişimi verilmez.')}
      {data && <>{' '}{data.canCheckout ? t('Önizleme hesap sahibi olarak mevcut oturumunuza göre hesaplanır.') : t('Önizleme hesap yöneticisi olarak mevcut oturumunuza göre hesaplanır.')}</>}
    </Alert>
    <Card variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField label={t('Kural kapsamı')} value={branchId} fullWidth select disabled={save.isPending}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          onChange={e => { setBranchId(e.target.value); setNotice(''); }}>
          <option value="">{t('Hesap varsayılanı')}</option>
          {list.data?.map(b => <option key={b.id} value={b.id}>{branchLabel(b)}</option>)}
        </TextField>
        <TextField label={t('Modül ara')} value={term} fullWidth type="search" onChange={e => setTerm(e.target.value)} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        {branchId ? t('Şubeye özel kurallar hesap varsayılanının önüne geçer. Özel kuralı kaldırarak tekrar merkeze bağlayabilirsiniz.') :
          t('Varsayılanı değiştirirseniz kendi kuralı olmayan şubeler bu ayarı izler. Özel kurallar korunur.')}
      </Typography>
    </Card>
    <ErrorAlert error={list.error ?? result.error} />
    {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
    {!valid || (result.isSuccess && !data) ? <Alert severity="warning">{t('Kapsam doğrulanamadı. Hesap varsayılanına dönüp yeniden deneyin.')}</Alert>
      : result.isPending ? <Loading /> : data && <>
        {!writable && <Alert severity="info">{t('Bu oturumda kurallar salt okunur.')}</Alert>}
        {!rows.length && <EmptyState title={t('Eşleşen modül yok.')} />}
        <Stack spacing={1.5}>
          {rows.map(item => {
            const custom = branchId ? !!item.override : item.defaultConfigured;
            const active = item.override ?? item.default;
            return <Card variant="outlined" key={item.key} sx={{ p: 2, display: 'grid', alignItems: 'center', gap: 2,
              gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1fr) auto' } }}>
              <Box>
                <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                  <Typography component="h2" variant="h6" fontWeight={700}>{item.label}</Typography>
                  <Chip size="small" variant="outlined" label={branchId ? custom ? t('Şubeye özel') : t('Hesaptan') :
                    custom ? t('Hesap kuralı') : t('Sistem varsayılanı')} />
                </Stack>
                <Typography variant="body2" sx={{ mt: 0.5 }}>{describe(active)}</Typography>
                {branchId && custom && <Typography variant="caption" color="text.secondary">{t('Hesap ·')}{' '}{describe(item.default)}</Typography>}
              </Box>
              <Box sx={{ bgcolor: 'background.default', borderRadius: '10px', p: 1.5 }}>
                <Typography color="text.secondary" variant="caption">{t('Karar önizlemesi')}</Typography>
                <Typography fontWeight={700}>{t(decisions[item.preview.decision])}</Typography>
                <Typography variant="body2" color="text.secondary">{item.preview.reason}</Typography>
                {item.mandatory && item.enabled === false && item.preview.decision === 'ALLOW' && <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {t('Zorunlu modül şu an kapalı.')}{' '}
                  <Box component={Link} to={'/panel/ayarlar/moduller' + (branchId ? '?sube=' + encodeURIComponent(branchId) : '')} sx={{ color: 'inherit', fontWeight: 600 }}>{t('Modül ayarlarına git')}</Box>
                </Typography>}
              </Box>
              <Stack spacing={0.5}>
                <Button variant="outlined" disabled={!writable || result.isFetching}
                  aria-label={t('{ad} kuralını düzenle', { ad: item.label })}
                  onClick={() => { setNotice(''); save.reset(); edit({ item, rule: 'mandatory' in item ? { ...active, mandatory: !!active.mandatory } : active }); }}>
                  {branchId && !custom ? t('Şubeye özel kural') : t('Kuralı düzenle')}
                </Button>
                {custom && <Button disabled={!writable || result.isFetching}
                  onClick={() => { setNotice(''); save.reset(); edit({ item, rule: null }); }}>
                  {branchId ? t('Hesap kuralına dön') : t('Sistem ayarına dön')}
                </Button>}
              </Stack>
            </Card>;
          })}
        </Stack>
      </>}
    {draft && inherited && <Dialog open onClose={close} fullWidth maxWidth="xs" aria-labelledby="franchise-title">
      <DialogTitle id="franchise-title">{draft.item.label} · {scope}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          {rule ? <>
            <FormControlLabel label={t('Modül talebine izin ver')} control={<Switch checked={rule.allowed} disabled={save.isPending}
              onChange={(_, allowed) => edit({ ...draft, rule: { ...rule, allowed, ...(!allowed && rule.mandatory !== undefined ? { mandatory: false } : {}) } })} />} />
            <TextField select label={t('Ödemeyi üstlenen')} disabled={!rule.allowed || save.isPending} value={rule.payer}
              slotProps={{ select: { native: true } }}
              onChange={e => edit({ ...draft, rule: { ...rule, payer: e.target.value as Rule['payer'] } })}>
              <option value="MASTER">{t('Merkez')}</option><option value="BRANCH">{t('Şube')}</option>
            </TextField>
            <FormControlLabel label={t('Merkez onayı iste')} control={<Switch checked={rule.approvalRequired} disabled={!rule.allowed || save.isPending}
              onChange={(_, approvalRequired) => edit({ ...draft, rule: { ...rule, approvalRequired } })} />} />
            {rule.mandatory !== undefined && <Box>
              <FormControlLabel label={t('Şubede zorunlu olsun')} control={<Switch checked={rule.mandatory} disabled={!rule.allowed || save.isPending}
                onChange={(_, mandatory) => edit({ ...draft, rule: { ...rule, mandatory } })} />} />
              <Typography variant="body2" color="text.secondary">{t('Zorunlu modül açıldıktan sonra kapatılamaz. Zorunluluk modülü kendiliğinden açmaz ve ödeme hakkı vermez.')}</Typography>
            </Box>}
          </> : <Typography>{branchId ? t('Şubeye özel kural kaldırılacak ve hesap kuralı izlenecek.') : t('Hesap kuralı kaldırılacak. Şubeye özel kurallar korunacak.')}</Typography>}
          <Box sx={{ bgcolor: 'action.hover', p: 1.5, borderRadius: 1 }}>
            <Typography fontWeight={700}>{describe(rule ?? inherited)}</Typography>
            <Typography variant="body2">{t('Kaydettiğinizde yeni talepler bu kurala göre değerlendirilir. Ödeme alınmaz, erişim değişmez.')}</Typography>
          </Box>
          {conflict ? <Alert severity="warning">{t('Kural değişti. Güncel kuralları yükleyip tekrar deneyin.')}</Alert> : <ErrorAlert error={save.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={save.isPending}>{t('Vazgeç')}</Button>
        {save.isError || conflict ? <Button onClick={() => { close(); void result.refetch(); }}>{t('Kuralları yenile')}</Button> :
          <Button variant="contained" disabled={!writable || save.isPending || result.isFetching}
            onClick={() => save.mutate(draft)}>{t('Kuralı kaydet')}</Button>}
      </DialogActions>
    </Dialog>}
  </Stack>;
}
