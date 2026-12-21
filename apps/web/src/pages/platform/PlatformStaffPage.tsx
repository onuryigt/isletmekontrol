import { Alert, Box, Button, Card, Chip, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { useSession } from '../../lib/session';
import { roofPortal, TEAM_LOGIN } from '../../lib/staffSite';
import { fmtDateTime } from '../../lib/format';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const path = '/platform/staff';
const roles = { ADMIN: 'Yönetici', OPERATIONS: 'Müşteri operasyonları', SUPPORT: 'Teknik destek' };
type Role = Exclude<keyof typeof roles, 'ADMIN'>;
const rights: Record<Role, string> = {
  OPERATIONS: 'Müşteri hesaplarını, ödemeleri, deneme sürelerini, faturaları ve bildirimleri yönetebilir.',
  SUPPORT: 'Hesapları görüntüleyebilir, destek taleplerini yönetebilir ve kasa dağıtımını izleyebilir.',
};
type Member = {
  userId: string;
  email: string;
  role: keyof typeof roles;
  disabled: boolean;
  twoFactorEnabled: boolean;
  lastSessionAt: string | null;
};
type Change =
  | { kind: 'add'; email: string; role: Role }
  | { kind: 'role'; member: Member; role: Role }
  | { kind: 'access'; member: Member; disabled: boolean }
  | { kind: 'revoke'; member: Member };

function confirmation(change: Change) {
  if (change.kind === 'add') return {
    title: 'Ekip üyesi eklensin mi?', button: 'Üyeyi ekle',
    text: change.email + ' hesabına ' + roles[change.role] + ' yetkisi verilecek. ' + rights[change.role] + ' İlk girişte iki adımlı doğrulama gerekir.',
  };
  const { email, role } = change.member;
  if (change.kind === 'role') return {
    title: 'Görev değiştirilsin mi?', button: 'Görevi değiştir',
    text: email + ' için ' + roles[role] + ' yetkisi kalkacak. Yeni görev ' + roles[change.role] + ' olacak. ' + rights[change.role] + ' Yönetim oturumları kapatılacak.',
  };
  if (change.kind === 'access') return change.disabled
    ? { title: 'Erişim kapatılsın mı?', button: 'Erişimi kapat', text: email + ' yönetim paneline giremeyecek. Açık yönetim oturumları kapatılacak.' }
    : { title: 'Erişim açılsın mı?', button: 'Erişimi aç', text: email + ' yönetim paneline ' + roles[role] + ' yetkisiyle yeniden girebilecek.' };
  return { title: 'Yönetim oturumları kapatılsın mı?', button: 'Oturumları kapat',
    text: email + ' için tüm yönetim oturumları kapatılacak. Kullanıcı tekrar doğrulama yaparak erişebilir.' };
}

export function PlatformStaffPage() {
  const me = usePlatformMe();
  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorAlert error={me.error} />;
  if (!me.data.isPlatformAdmin || me.data.role !== 'ADMIN') {
    return <Alert severity="warning">Ekip erişimini yalnızca yöneticiler düzenleyebilir.</Alert>;
  }
  return <StaffManager />;
}

function StaffManager() {
  const platform = usePlatform();
  const { user } = useSession();
  const cache = useQueryClient();
  const staff = usePlatformQuery<{ items: Member[] }>(['staff'], path);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [confirm, setConfirm] = useState<Change | null>(null);
  const [notice, setNotice] = useState('');
  const save = useMutation({
    retry: false,
    mutationFn: async (change: Change) => {
      if (change.kind === 'add') return platform.post(path, { email: change.email, role: change.role });
      const m = staff.data?.items.find(row => row.userId === change.member.userId);
      if (!m || m.role === 'ADMIN' || m.role !== change.member.role || m.disabled !== change.member.disabled || m.email !== change.member.email) {
        throw new Error('Üye bilgileri değişti. İşlemi yeniden başlatın.');
      }
      const update = change.kind === 'role' ? { role: change.role } :
        change.kind === 'access' ? { disabled: change.disabled } : { revokeSessions: true };
      return platform.patch(path + '/' + encodeURIComponent(m.userId), update);
    },
    onSuccess: async (_, change) => {
      if (change.kind === 'add') { setEmail(''); setRole(''); }
      setConfirm(null);
      setNotice(change.kind === 'revoke' ? 'Yönetim oturumları kapatıldı.' : 'Ekip erişimi güncellendi.');
      await cache.invalidateQueries({ queryKey: ['platform', 'staff'] });
    },
  });

  const busy = save.isPending;
  const review = (change: Change) => { setNotice(''); save.reset(); setConfirm(change); };
  const details = confirm && confirmation(confirm);
  const normalized = email.trim().toLowerCase();
  const hq = roofPortal() === 'HQ';
  const invalidDomain = hq && !!normalized && !/^[^@\s]+@roofpos\.com$/i.test(normalized);
  const duplicate = staff.data?.items.some(row => row.email.toLowerCase() === normalized);
  if (staff.isPending) return <Loading />;
  if (staff.isError) return <ErrorAlert error={staff.error} />;
  return <>
    <PageHeader title="Şirket ekibi" subtitle="Yönetim paneline erişebilen çalışma arkadaşlarınızı ve görevlerini yönetin." />
    <Stack spacing={2}>
      {hq && <Alert severity="info">
        Ekip girişi <a href={TEAM_LOGIN} target="_blank" rel="noreferrer">team.roofpos.com</a> üzerinden yapılır.
        Çalışanın doğrulanmış @roofpos.com adresine görev atayın. HQ yalnızca şirket sahibine açıktır.
      </Alert>}
      {notice && <Alert role="status" severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack component="form" spacing={2} onSubmit={e => {
          e.preventDefault();
          if (normalized && !invalidDomain && !duplicate && role && !busy) review({ kind: 'add', email: normalized, role });
        }}>
          <Box>
            <Typography variant="h6" component="h2">Üye ekle</Typography>
            <Typography variant="body2" color="text.secondary">Mevcut hesabın doğrulanmış e-posta adresini girin. Yönetim paneli için iki adımlı doğrulama gerekir.</Typography>
          </Box>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'flex-start' }}>
            <TextField fullWidth size="small" label="E-posta adresi" type="email" value={email} required
              error={invalidDomain || !!duplicate} helperText={invalidDomain ? 'Çalışanın @roofpos.com adresini kullanın.' : duplicate ? 'Bu kişi zaten ekipte.' : undefined}
              disabled={busy} inputProps={{ maxLength: 254 }} onChange={e => setEmail(e.target.value)} />
            <TextField select label="Görev" fullWidth size="small" value={role} required disabled={busy}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
              onChange={e => setRole(e.target.value === 'OPERATIONS' || e.target.value === 'SUPPORT' ? e.target.value : '')}>
              <option value="">Görev seçin</option>
              <option value="OPERATIONS">{roles.OPERATIONS}</option>
              <option value="SUPPORT">{roles.SUPPORT}</option>
            </TextField>
            <Button type="submit" variant="contained" disabled={busy || !normalized || invalidDomain || duplicate || !role} sx={{ flexShrink: 0, minHeight: 40 }}>
              Yetkiyi incele
            </Button>
          </Stack>
          {role && <Typography variant="body2">{rights[role]}</Typography>}
        </Stack>
      </Card>
      <Typography variant="h6" component="h2">Üyeler · {staff.data.items.length}</Typography>
      {staff.data.items.map(m => {
        const gate = !hq ? null : m.role === 'ADMIN'
          ? (m.userId === user?.id ? 'HQ' : 'Portal erişimi yok')
          : (!/^[^@\s]+@roofpos\.com$/i.test(m.email) ? 'Şirket adresi gerekli' : 'Team');
        const closed = m.disabled || (gate !== null && gate !== 'HQ' && gate !== 'Team');
        const nextRole = m.role === 'SUPPORT' ? 'OPERATIONS' : 'SUPPORT';
        return <Card variant="outlined" component="article" aria-label={m.email} key={m.userId} sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} gap={1.5}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography component="h3" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{m.email}</Typography>
              <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" my={1}>
                <Chip size="small" label={roles[m.role]} />
                {gate && <Chip size="small" variant="outlined" label={gate} />}
                <Chip size="small" color={closed ? 'default' : 'success'} label={closed ? 'Erişim kapalı' : 'Erişim açık'} />
                <Typography variant="body2" color="text.secondary">{m.twoFactorEnabled ? 'İki adımlı doğrulama etkin' : 'Doğrulama kurulumu bekleniyor'}</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">{m.lastSessionAt ? 'Son yönetim oturumu · ' + fmtDateTime(m.lastSessionAt) : 'Henüz yönetim oturumu açmadı'}</Typography>
            </Box>
            {m.role !== 'ADMIN' && <Stack direction="row" gap={1} flexWrap="wrap">
              <Button disabled={busy} onClick={() => review({ kind: 'role', member: m, role: nextRole })}>Görevi değiştir</Button>
              {!m.disabled && <Button disabled={busy} onClick={() => review({ kind: 'revoke', member: m })}>Oturumları kapat</Button>}
              <Button variant="outlined" color={m.disabled ? 'primary' : 'error'} disabled={busy}
                onClick={() => review({ kind: 'access', member: m, disabled: !m.disabled })}>{m.disabled ? 'Erişimi aç' : 'Erişimi kapat'}</Button>
            </Stack>}
          </Stack>
        </Card>;
      })}
    </Stack>
    {details && confirm && <ConfirmDialog open title={details.title} text={details.text} confirmLabel={details.button}
      busy={busy} danger={confirm.kind === 'revoke' || (confirm.kind === 'access' && confirm.disabled)} error={save.error}
      onClose={() => { if (!busy) setConfirm(null); }} onConfirm={() => { if (!busy) save.mutate(confirm); }} />}
  </>;
}
