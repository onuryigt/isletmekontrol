import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { usePlatform, usePlatformQuery } from './platformApi';

interface Coupon {
  id: string;
  accountId: string | null;
  code: string;
  percent: number;
  module: string | null;
  branchId: string | null;
  expiresAt: string;
  disabledAt: string | null;
}
interface Catalog {
  items: Coupon[];
  branches: { id: string; name: string; businessName: string }[];
  modules: { key: string; label: string }[];
}

const date = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short',
});
const select = { select: { native: true }, inputLabel: { shrink: true } };
const blank = { code: '', percent: '', day: '', module: '', branchId: '', allAccounts: false };

export function AccountCoupons({ accountId, accountName }: { accountId: string; accountName: string }) {
  const platform = usePlatform();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const path = '/platform/accounts/' + accountId + '/coupons';
  const query = usePlatformQuery<Catalog>(['coupons', accountId], path, open);
  const [form, setForm] = useState(blank);
  const [confirm, setConfirm] = useState<'create' | Coupon>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  const data = query.data;
  const expires = new Date(form.day + 'T23:59:59.999+03:00');
  const validDay = expires.getTime() > Date.now();
  const validCode = /^[A-Z0-9_-]{4,40}$/.test(form.code);
  const validPercent = /^[1-9]\d?$/.test(form.percent);
  const valid = validCode && validPercent && validDay &&
    (!form.module || data?.modules.some(m => m.key === form.module)) &&
    (!form.branchId || (!form.allAccounts && form.module && data?.branches.some(b => b.id === form.branchId)));

  function scope(global: boolean, module: string | null, branchId: string | null) {
    const branch = data?.branches.find(b => b.id === branchId);
    return [
      global ? 'Tüm hesaplar' : accountName,
      module ? data?.modules.find(m => m.key === module)?.label ?? module : 'Abonelik toplamı',
      branchId ? (branch ? branch.businessName + ' / ' + branch.name : 'Şube ' + branchId) + ' (1 birim)' : 'Tüm şubeler',
    ].join(' · ');
  }

  function review(action: 'create' | Coupon) {
    setError(undefined);
    setMessage('');
    setConfirm(action);
  }

  async function save() {
    if (!confirm || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (confirm === 'create') {
        if (!valid) throw new Error('Kodu, indirim oranını ve geçerlilik tarihini kontrol edin.');
        await platform.post(path, {
          code: form.code, percent: Number(form.percent), expiresAt: expires.toISOString(),
          allAccounts: form.allAccounts,
          ...(form.module && { module: form.module }),
          ...(form.branchId && { branchId: form.branchId }),
        });
        setMessage(form.code + ' oluşturuldu.');
        setForm(blank);
      } else {
        await platform.delete(path + '/' + confirm.id);
        setMessage(confirm.code + ' devre dışı bırakıldı.');
      }
      setConfirm(undefined);
      await cache.invalidateQueries({ queryKey: ['platform', 'coupons'] });
    } catch (e) {
      setError(e);
      void query.refetch();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const revoke = confirm && confirm !== 'create' ? confirm : null;
  return (
    <Stack spacing={2}>
      <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" aria-expanded={open} disabled={busy}
        onClick={() => setOpen(!open)}>{open ? 'İndirim kodlarını gizle' : 'İndirim kodlarını göster'}</Button>
      {open && <>
        {message && <Alert severity="success">{message}</Alert>}
        {query.isLoading && <Loading />}
        <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />
        {data && <>
          <Typography variant="body2">
            Kod ilk abonelikte bir kez, KDV öncesi uygun tutara uygulanır. Yenilemeleri etkilemez.
            Devre dışı bırakılan kodlar yeniden oluşturulamaz.
          </Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
            <TextField label="İndirim kodu" value={form.code} autoComplete="off"
              onChange={e => setForm({ ...form, code: e.target.value.trim().toUpperCase() })}
              error={!!form.code && !validCode} helperText="4–40 karakter. A–Z, 0–9, alt çizgi ve tire." />
            <TextField label="İndirim oranı (%)" value={form.percent} error={!!form.percent && !validPercent}
              slotProps={{ htmlInput: { inputMode: 'numeric' } }} helperText="1 ile 99 arasında tam sayı"
              onChange={e => setForm({ ...form, percent: e.target.value })} />
            <TextField label="Son geçerlilik günü" type="date" value={form.day} slotProps={{ inputLabel: { shrink: true } }}
              error={!!form.day && !validDay} helperText={form.day && !validDay ? 'Geçmiş gün seçilemez.' : 'Türkiye saatiyle gün sonuna kadar'}
              onChange={e => setForm({ ...form, day: e.target.value })} />
            <TextField select label="Hesap kapsamı" slotProps={select} value={form.allAccounts ? 'all' : 'one'}
              onChange={e => setForm({ ...form, allAccounts: e.target.value === 'all', branchId: '' })}>
              <option value="one">Yalnız {accountName}</option>
              <option value="all">Tüm hesaplar</option>
            </TextField>
            <TextField select label="İndirim modülü" slotProps={select} value={form.module}
              onChange={e => setForm({ ...form, module: e.target.value, branchId: '' })}>
              <option value="">Abonelik toplamı</option>
              {data.modules.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
            </TextField>
            <TextField select label="Şube kapsamı" slotProps={select} value={form.branchId}
              disabled={form.allAccounts || !form.module}
              helperText={!form.allAccounts && !form.module ? 'Tek şube için önce bir modül seçin.' : undefined}
              onChange={e => setForm({ ...form, branchId: e.target.value })}>
              <option value="">Tüm şubeler</option>
              {data.branches.map(b => <option key={b.id} value={b.id}>{b.businessName} / {b.name}</option>)}
            </TextField>
          </Box>
          {form.allAccounts && <Alert severity="warning">Bu kodu bilen tüm uygun hesaplar indirimden yararlanabilir.</Alert>}
          {form.branchId && <Alert severity="info">Tüm şubeler ücretlendirilir. İndirim seçilen modülün yalnız bir şubelik bedeline uygulanır.</Alert>}
          <Button variant="contained" sx={{ alignSelf: 'flex-start' }} disabled={!valid || busy || query.isError}
            onClick={() => review('create')}>Kodu gözden geçir</Button>
          <Typography fontWeight={700}>Bu hesaba özel ve genel kodlar ({data.items.length})</Typography>
          {!data.items.length && <Typography variant="body2">Henüz indirim kodu yok.</Typography>}
          {data.items.map(item => {
            const expired = Date.parse(item.expiresAt) <= Date.now();
            const active = !expired && !item.disabledAt;
            return (
              <Stack key={item.id} direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }}
                spacing={1} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
                <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography fontWeight={700}>{item.code} · %{item.percent}</Typography>
                  <Typography variant="body2">{scope(item.accountId === null, item.module, item.branchId)}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.disabledAt ? 'Kapatıldı ' : 'Bitiş '}{date.format(new Date(item.disabledAt ?? item.expiresAt))} (TSİ)
                  </Typography>
                </Box>
                <Chip size="small" color={active ? 'success' : 'default'}
                  label={item.disabledAt ? 'Devre dışı' : expired ? 'Süresi doldu' : 'Aktif'} />
                {active && <Button color="error" disabled={busy || query.isError}
                  aria-label={item.code + ' kodunu devre dışı bırak'} onClick={() => review(item)}>Devre dışı bırak</Button>}
              </Stack>
            );
          })}
        </>}
      </>}
      <ConfirmDialog open={!!confirm} busy={busy} error={error} danger={!!revoke || form.allAccounts}
        title={revoke ? 'Kod devre dışı bırakılsın mı?' : form.allAccounts ? 'Tüm hesaplar için kod oluşturulsun mu?' : 'Kod oluşturulsun mu?'}
        text={revoke
          ? revoke.code + ' · ' + scope(revoke.accountId === null, revoke.module, revoke.branchId) + '. Bu işlem geri alınamaz.'
          : form.code + ' · %' + form.percent + ' · ' + scope(form.allAccounts, form.module, form.branchId) +
            (validDay ? '. Bitiş ' + date.format(expires) + ' (TSİ).' : '')}
        confirmLabel={revoke ? 'Devre dışı bırak' : 'Kodu oluştur'} onConfirm={() => void save()}
        onClose={() => { if (!busy) setConfirm(undefined); }} />
    </Stack>
  );
}
