import AccessTimeIcon from '@mui/icons-material/AccessTime';
import AddToHomeScreenIcon from '@mui/icons-material/AddToHomeScreen';
import AssignmentIcon from '@mui/icons-material/AssignmentTurnedIn';
import BeachAccessIcon from '@mui/icons-material/BeachAccess';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import DashboardIcon from '@mui/icons-material/SpaceDashboard';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import LogoutIcon from '@mui/icons-material/Logout';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PrivacyIcon from '@mui/icons-material/PrivacyTip';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { Alert, Box, Button, Card, CardActionArea, Container, IconButton, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { BRAND } from '../../config';
import { useInstallPrompt } from '../../lib/install';
import { openShiftCount } from '../../lib/availability';
import { accountStatusText, can, isManager, PermissionKey } from '../../lib/permissions';
import { useAvailableOpenShifts, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { NotificationBell } from '../../components/NotificationBell';
import { Logo } from '../auth/AuthShell';

interface StaffCard {
  key: string;
  title: string;
  text: string;
  icon: ReactNode;
  color: string;
  permission: PermissionKey;
  /** Kartın açtığı ekran. */
  to: string;
}

/** Personelin ana ekranındaki kartlar. Her kart, kişinin rolünde ilgili izin varsa görünür. */
export const STAFF_CARDS: StaffCard[] = [
  { key: 'attendance', title: 'Giriş - çıkış', text: 'İşe başlarken ve çıkarken dokunun.', icon: <AccessTimeIcon />, color: '#2e9d6a', permission: 'ATTENDANCE_SELF', to: '/m/giris-cikis' },
  { key: 'shift', title: 'Vardiyam', text: 'Bu haftaki çalışma saatleriniz.', icon: <CalendarMonthIcon />, color: '#4f5bd5', permission: 'SHIFT_VIEW', to: '/m/vardiya' },
  { key: 'openShifts', title: 'Açık vardiyalar', text: 'Boş vardiyalara başvurun.', icon: <EventAvailableIcon />, color: '#00897b', permission: 'SHIFT_VIEW', to: '/m/acik-vardiyalar' },
  { key: 'availability', title: 'Müsaitliğim', text: 'Hangi gün ve saatlerde çalışabileceğinizi bildirin.', icon: <EventBusyIcon />, color: '#6d4c41', permission: 'SHIFT_VIEW', to: '/m/musaitlik' },
  { key: 'tasks', title: 'Görevlerim', text: 'Size verilen işler ve kontrol listeleri.', icon: <AssignmentIcon />, color: '#d9822b', permission: 'TASK_VIEW', to: '/m/gorevler' },
  { key: 'leave', title: 'İzin talebi', text: 'Yıllık izin veya mazeret izni isteyin.', icon: <BeachAccessIcon />, color: '#c2417b', permission: 'LEAVE_REQUEST', to: '/m/izin' },
  { key: 'count', title: 'Gün sonu sayım', text: 'Kasayı ve ürünleri sayıp girin.', icon: <FactCheckIcon />, color: '#37796c', permission: 'COUNT_SUBMIT', to: '/m/sayim' },
  { key: 'bonus', title: 'Primim', text: 'Hedef ilerlemeniz, priminiz ve puanınız.', icon: <EmojiEventsIcon />, color: '#b8860b', permission: 'BONUS_SELF', to: '/m/prim' },
];

export function visibleCards(access: MyAccess | undefined) {
  return STAFF_CARDS.filter((c) => can(access, c.permission));
}

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return 'İyi geceler';
  if (h < 12) return 'Günaydın';
  if (h < 18) return 'İyi günler';
  return 'İyi akşamlar';
}

export function StaffHome() {
  const { data: access } = useAccess();
  const { user, accounts, logout, selectAccount } = useSession();
  const navigate = useNavigate();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const install = useInstallPrompt();
  const cards = visibleCards(access);
  const openShifts = useAvailableOpenShifts(can(access, 'SHIFT_VIEW'));
  const openCount = openShiftCount(openShifts.data);
  const myBranches = (branches.data ?? []).filter((b) => access?.units.branchIds.includes(b.id));
  const workplace = myBranches.length
    ? myBranches.map((b) => `${businesses.data?.find((x) => x.id === b.businessId)?.name ?? ''} ${b.name}`.trim()).join(', ')
    : (businesses.data ?? []).filter((b) => access?.units.businessIds.includes(b.id)).map((b) => b.name).join(', ');
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', pb: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <Box
        sx={{
          background: 'linear-gradient(135deg, #4f5bd5 0%, #7b61c9 100%)',
          color: '#fff',
          pt: 'calc(16px + env(safe-area-inset-top))',
          pb: 6,
          px: 2,
        }}
      >
        <Container maxWidth="sm" disableGutters>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Logo size={28} />
            <Typography fontWeight={700} sx={{ flex: 1 }}>
              {BRAND}
            </Typography>
            <NotificationBell variant="staff" color="inherit" />
            {accounts.length > 1 && (
              <IconButton
                color="inherit"
                aria-label="Hesap değiştir"
                onClick={() => {
                  selectAccount(null);
                  navigate('/hesaplar');
                }}
              >
                <SwapHorizIcon />
              </IconButton>
            )}
            <IconButton
              color="inherit"
              aria-label="Çıkış yap"
              onClick={() => {
                logout();
                navigate('/giris', { replace: true });
              }}
            >
              <LogoutIcon />
            </IconButton>
          </Stack>
          <Typography variant="h5" component="h1" sx={{ mt: 3, fontWeight: 700 }}>
            {greeting()}
            {firstName && `, ${firstName}`}
          </Typography>
          <Typography sx={{ opacity: 0.9, mt: 0.5 }}>
            {access?.account.name} · {access?.role.name}
          </Typography>
          {workplace && (
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1, opacity: 0.9 }}>
              <PlaceIcon fontSize="small" />
              <Typography variant="body2">{workplace}</Typography>
            </Stack>
          )}
        </Container>
      </Box>

      <Container maxWidth="sm" sx={{ mt: -4 }}>
        <Stack spacing={1.5}>
          {access && (access.account.status === 'READ_ONLY' || access.account.status === 'SUSPENDED') && (
            <Alert severity="warning">{accountStatusText(access.account.status, access.account.trialEndsAt)}</Alert>
          )}
          {isManager(access) && (
            <Card>
              <CardActionArea onClick={() => navigate('/panel')} sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center">
                  <IconBox color="#263238">
                    <DashboardIcon />
                  </IconBox>
                  <Box>
                    <Typography fontWeight={600}>Yönetim paneli</Typography>
                    <Typography variant="body2" color="text.secondary">
                      İşletmeler, şubeler ve ekip
                    </Typography>
                  </Box>
                </Stack>
              </CardActionArea>
            </Card>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
            {cards.map((c) => (
              <Card key={c.key} component="section" aria-label={c.title}>
                <CardActionArea onClick={() => navigate(c.to)} sx={{ p: 2, minHeight: 150, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                  <IconBox color={c.color}>{c.icon}</IconBox>
                  <Typography fontWeight={600} sx={{ mt: 1.5 }}>
                    {c.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {c.key === 'openShifts' && openCount > 0 ? `${openCount} vardiya başvuruya açık.` : c.text}
                  </Typography>
                </CardActionArea>
              </Card>
            ))}
          </Box>
          {cards.length === 0 && !isManager(access) && (
            <Alert severity="info">Rolünüzde bu ekranda gösterilecek bir iş yok. Yöneticinizle görüşebilirsiniz.</Alert>
          )}
          <Button variant="text" color="inherit" startIcon={<PrivacyIcon />} onClick={() => navigate('/m/verilerim')} sx={{ alignSelf: 'center', color: 'text.secondary' }}>
            Verilerim ve hesabım
          </Button>
          {install.kind && (
            <Card sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <IconBox color="#455a64">
                  <AddToHomeScreenIcon />
                </IconBox>
                <Box sx={{ flex: 1 }}>
                  <Typography fontWeight={600}>Ana ekrana ekleyin</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {install.kind === 'ios'
                      ? 'Safari\'de Paylaş düğmesine, sonra "Ana Ekrana Ekle"ye dokunun. Uygulama gibi açılır.'
                      : 'Telefonunuza indirmeden uygulama gibi kullanın.'}
                  </Typography>
                </Box>
                {install.kind === 'prompt' && (
                  <Button variant="contained" onClick={() => void install.install()}>
                    Ekle
                  </Button>
                )}
              </Stack>
            </Card>
          )}
        </Stack>
      </Container>
    </Box>
  );
}

function IconBox({ color, children }: { color: string; children: ReactNode }) {
  return (
    <Box sx={{ width: 44, height: 44, borderRadius: 2.5, bgcolor: color, color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>{children}</Box>
  );
}
