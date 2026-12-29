import { Box, Button, Card, Chip, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { dayKey, fmtDate } from '../../lib/format';
import type { AccountDetail, PlatformRole } from './platformApi';

function jump(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'start' });
}

export function AccountNavigator({ data, role }: { data: AccountDetail; role: PlatformRole | null }) {
  const { account, branches, businesses, subscription, invoices, notices } = data;
  const billing = role === 'OPERATIONS' || role === 'ADMIN';
  const technical = role === 'SUPPORT' || role === 'ADMIN';
  const active = branches.filter((b) => !b.archivedAt).length;
  const expiry = account.deletionScheduledFor || (account.status === 'TRIAL' ? account.trialEndsAt : account.accessEndsAt);
  const capacity = billing && subscription && subscription.status !== 'CANCELED' ? subscription.branchLimit : null;
  const invoiceCount = invoices?.filter((r) => r.status === 'FAILED' || r.status === 'MANUAL').length ?? 0;
  const mailCount = notices?.filter((r) => r.lastError && !(r.sentAt && r.recipientCount)).length ?? 0;
  const shortcuts = [
    ['bilgiler', 'Hesap bilgileri'], ['subeler', 'Şubeler'], ['kisiler', 'Ekip üyeleri'],
    ...(technical ? [['kasa', 'Kasa durumu'], ['oturumlar', 'Destek geçmişi']] : []),
    ...(role === 'ADMIN' ? [['franchise', 'Franchise'], ['ucretsiz', 'Ücretsiz süre'], ['kupon', 'İndirimler'], ['kredi', 'Kredi yönetimi']] : []),
    ...(billing && ['ACTIVE', 'TRIAL'].includes(account.effective.status) ? [['teslimat', 'Paket servis']] : []),
    ...(billing ? [['odemeler', 'Tahsilatlar'], ['faturalar', 'Fatura geçmişi'], ['iletiler', 'Gönderimler']] : []),
  ];
  return (
    <Card variant="outlined" sx={{ mb: 2, p: 2 }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 2 }}>
        {[
          ['Açık işletme', businesses.filter((b) => !b.archivedAt).length],
          [capacity ? 'Şube kullanımı' : 'Açık şube', capacity ? active + ' / ' + capacity : active],
          ['Aktif üye', data.members.length === 200 ? '200+' : data.members.length],
          [account.deletionScheduledFor ? 'Silinme tarihi' : account.status === 'TRIAL' ? 'Deneme sonu' : 'Erişim sonu', expiry ? fmtDate(dayKey(new Date(expiry))) : '—'],
        ].map(([label, value]) => (
          <Box key={label}><Typography color="text.secondary" variant="body2">{label}</Typography>
            <Typography fontSize={18} fontWeight={700}>{value}</Typography></Box>
        ))}
      </Box>
      {billing && (invoiceCount > 0 || mailCount > 0 || subscription?.status === 'PAST_DUE' || !!subscription?.cancelAtPeriodEnd) && (
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" sx={{ mt: 1.5 }}>
          <Typography variant="body2">Son kayıtlarda takip gerekenler</Typography>
          {subscription?.status === 'PAST_DUE' && <Chip onClick={() => jump('odemeler')} color="error" label="Geciken ödeme" />}
          {subscription?.cancelAtPeriodEnd && <Chip onClick={() => jump('bilgiler')} color="warning" label="Yenileme kapalı" />}
          {invoiceCount > 0 && <Chip onClick={() => jump('faturalar')} color="warning" label={invoiceCount + ' açık fatura'} />}
          {mailCount > 0 && <Chip onClick={() => jump('iletiler')} color="warning" label={mailCount + ' başarısız gönderim'} />}
        </Stack>
      )}
      <Stack component="nav" aria-label="Hesap bölümleri" direction="row" flexWrap="wrap" gap={0.5}
        sx={{ mt: 2, pt: 1.5, borderTop: 1, borderColor: 'divider', '& .MuiButton-root': { minHeight: 40 } }}>
        {shortcuts.map(([id, label]) => <Button key={id} color="inherit" onClick={() => jump(id)}>{label}</Button>)}
        {technical && <Button component={RouterLink} to={adminPath('/tanilama?hesap=') + account.id}>Hata kayıtlarını aç</Button>}
        {role === 'ADMIN' && <Button component={RouterLink} to={adminPath('/kayit?accountId=') + account.id}>Tüm yönetici işlemleri</Button>}
      </Stack>
    </Card>
  );
}

export function BranchDirectory({ businesses, branches }: Pick<AccountDetail, 'businesses' | 'branches'>) {
  const [term, setTerm] = useState('');
  const [mode, setMode] = useState<'all' | 'open' | 'archive'>('all');
  const [limit, setLimit] = useState(30);
  const matches = useMemo(() => {
    const byId = new Map(businesses.map((b) => [b.id, b]));
    const used = new Set(branches.map((b) => b.businessId));
    const q = term.trim().toLocaleLowerCase('tr');
    return [
      ...branches.map((b) => ({ id: b.id, name: b.name, company: byId.get(b.businessId)?.name, archived: !!(b.archivedAt || byId.get(b.businessId)?.archivedAt) })),
      ...businesses.filter((b) => !used.has(b.id)).map((b) => ({ id: b.id, name: 'Şube yok', company: b.name, archived: !!b.archivedAt })),
    ].filter((b) => (mode === 'all' || b.archived === (mode === 'archive')) &&
      [b.company, b.name, b.id].some((name) => name?.toLocaleLowerCase('tr').includes(q)));
  }, [businesses, branches, mode, term]);
  if (!businesses.length) return <Typography color="text.secondary">Henüz işletme yok.</Typography>;
  return <>
    <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'center' }} sx={{ mt: 2 }}>
      <TextField size="small" label="Şube adı, işletme veya kimlik" value={term} sx={{ flex: 1 }}
        onChange={(e) => { setTerm(e.target.value); setLimit(30); }} />
      <Stack direction="row" spacing={1}>
        {(['all', 'open', 'archive'] as const).map((key, i) => <Button key={key} aria-pressed={key === mode}
          variant={key === mode ? 'contained' : 'outlined'} onClick={() => { setMode(key); setLimit(30); }}>{['Tümü', 'Açık', 'Arşiv'][i]}</Button>)}
      </Stack>
    </Stack>
    <Typography variant="body2" color="text.secondary" sx={{ my: 1.5 }} role="status">{matches.length} kayıt</Typography>
    {matches.slice(0, limit).map((b) => (
      <Stack key={b.id} direction="row" gap={1} alignItems="center" justifyContent="space-between"
        sx={{ borderTop: 1, borderColor: 'divider', py: 1.5, overflowWrap: 'anywhere' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={600}>{b.name}</Typography>
          <Typography color="text.secondary" variant="body2">{b.company}</Typography>
          <Typography color="text.secondary" variant="caption" sx={{ userSelect: 'all' }}>{b.id}</Typography>
        </Box>
        {b.archived && <Chip label="Arşivde" size="small" />}
      </Stack>
    ))}
    {limit < matches.length && <Button onClick={() => setLimit((n) => n + 30)}>Daha fazla göster</Button>}
  </>;
}
