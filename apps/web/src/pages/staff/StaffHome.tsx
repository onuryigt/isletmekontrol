import InboxIcon from '@mui/icons-material/InboxOutlined';
import FolderSharedIcon from '@mui/icons-material/FolderSharedOutlined';
import AccountCircleIcon from '@mui/icons-material/AccountCircleOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import AddToHomeScreenIcon from '@mui/icons-material/AddToHomeScreen';
import AssignmentIcon from '@mui/icons-material/AssignmentTurnedIn';
import ChecklistRtlIcon from '@mui/icons-material/ChecklistRtl';
import BeachAccessIcon from '@mui/icons-material/BeachAccess';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import DashboardIcon from '@mui/icons-material/SpaceDashboard';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import InventoryIcon from '@mui/icons-material/Inventory';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import LogoutIcon from '@mui/icons-material/Logout';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PrivacyIcon from '@mui/icons-material/PrivacyTip';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import LoyaltyIcon from '@mui/icons-material/Loyalty';
import StarsIcon from '@mui/icons-material/Stars';
import { Alert, Box, Button, Card, CardActionArea, Container, IconButton, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { BRAND } from '../../config';
import { useInstallPrompt } from '../../lib/install';
import { dsOf } from '../../design/ds';
import { openShiftCount } from '../../lib/availability';
import { accountStatusText, can, isManager, PermissionKey } from '../../lib/permissions';
import { MY_ANNOUNCEMENTS_PATH, useMyAnnouncements } from '../../lib/notices';
import { useAvailableOpenShifts, useBranches, useBusinesses, useMyAckDocuments } from '../../lib/queries';
import { MY_TRAINING_PATH, useMyTraining } from '../../lib/training';
import { useAccess, useSession } from '../../lib/session';
import { ColorModeButton } from '../../components/ColorModeButton';
import { NotificationBell } from '../../components/NotificationBell';
import { StatusBadge } from '../../components/ui';
import { Logo } from '../auth/AuthShell';
import { OfflineBanner } from '../../components/OfflineBanner';
import { touchTargetsSx } from '../../design/touch';
import { MySurveyCard } from './MySurveyPage';
import { MyTargetCard } from './MyTargetCard';

interface StaffCard {
  key: string;
  title: string;
  text: string;
  icon: ReactNode;
  permission: PermissionKey;
  /** Verilirse bu izinlerden biri yeter. */
  anyOf?: PermissionKey[];
  /** Kartın açtığı ekran. */
  to: string;
}

/** Personelin ana ekranındaki kartlar. Her kart, kişinin rolünde ilgili izin varsa görünür. */
export const STAFF_CARDS: StaffCard[] = [
  { key: 'attendance', title: 'Giriş - çıkış', text: 'İşe başlarken ve çıkarken dokunun.', icon: <AccessTimeIcon />, permission: 'ATTENDANCE_SELF', to: '/m/giris-cikis' },
  { key: 'shift', title: 'Vardiyam', text: 'Bu haftaki çalışma saatleriniz.', icon: <CalendarMonthIcon />, permission: 'SHIFT_VIEW', to: '/m/vardiya' },
  { key: 'openShifts', title: 'Açık vardiyalar', text: 'Boş vardiyalara başvurun.', icon: <EventAvailableIcon />, permission: 'SHIFT_VIEW', to: '/m/acik-vardiyalar' },
  { key: 'availability', title: 'Müsaitliğim', text: 'Hangi gün ve saatlerde çalışabileceğinizi bildirin.', icon: <EventBusyIcon />, permission: 'SHIFT_VIEW', to: '/m/musaitlik' },
  { key: 'tasks', title: 'Görevlerim', text: 'Size verilen işler ve kontrol listeleri.', icon: <AssignmentIcon />, permission: 'TASK_VIEW', to: '/m/gorevler' },
  { key: 'leave', title: 'İzin talebi', text: 'Yıllık izin veya mazeret izni isteyin.', icon: <BeachAccessIcon />, permission: 'LEAVE_REQUEST', to: '/m/izin' },
  { key: 'count', title: 'Gün sonu sayım', text: 'Kasayı ve ürünleri sayıp girin.', icon: <FactCheckIcon />, permission: 'COUNT_SUBMIT', to: '/m/sayim' },
  // Kapanış formu panelde açılır; dar ekranda tam ekran çalışır (47. aşama).
  { key: 'closing', title: 'Kasa kapanışı', text: 'Gün sonunda kasayı sayıp kapanışı gönderin.', icon: <PointOfSaleIcon />, permission: 'CASH_CLOSE_SUBMIT', to: '/panel/finans/kasa-kapanisi' },
  // Onay kutusu panelde açılır; dar ekranda da çalışır (41. aşama). Mesai, vardiya ya da izin onayı olan görür.
  { key: 'approvals', title: 'Onay kutusu', text: 'İzin, vardiya, fazla mesai ve gün içi talepleri yanıtlayın.', icon: <InboxIcon />, permission: 'ATTENDANCE_MANAGE', anyOf: ['ATTENDANCE_MANAGE', 'SHIFT_MANAGE', 'LEAVE_APPROVE'], to: '/panel/onaylar' },
  // Zayi kaydı panelde açılır; dar ekranda tam ekran çalışır (49. aşama).
  { key: 'waste', title: 'Zayi kaydı', text: 'Bozulan ya da dökülen ürünü kaydedin.', icon: <DeleteSweepIcon />, permission: 'STOCK_WASTE', to: '/panel/stok/zayi' },
  { key: 'inspections', title: 'Denetimlerim', text: 'Şube denetimini telefondan yapın: yanıt, not ve fotoğraf.', icon: <ChecklistRtlIcon />, permission: 'INSPECTION_PERFORM', to: '/m/denetimler' },
  // Envanter sayımı panelde açılır; dar ekranda da çalışır (50. aşama).
  { key: 'stockCount', title: 'Envanter sayımı', text: 'Depodaki ürünleri sayıp girin.', icon: <InventoryIcon />, permission: 'STOCK_COUNT', to: '/panel/stok/sayim' },
  { key: 'loyalty', title: 'Sadakat', text: 'Müşteriye puan verin, ödülünü kullandırın.', icon: <LoyaltyIcon />, permission: 'LOYALTY_OPERATE', anyOf: ['LOYALTY_OPERATE', 'LOYALTY_MANAGE'], to: '/m/sadakat' },
  { key: 'bonus', title: 'Primim', text: 'Hedef ilerlemeniz, priminiz ve puanınız.', icon: <EmojiEventsIcon />, permission: 'BONUS_SELF', to: '/m/prim' },
  // POS-5: personel puanıyla ücretsiz ürün (satış ekranı kullanan personel).
  { key: 'staffPoints', title: 'Puanım', text: 'Kalan puanınız ve puanla alabileceğiniz ürünler.', icon: <StarsIcon />, permission: 'POS_SELL', to: '/m/puanim' },
];

export function visibleCards(access: MyAccess | undefined) {
  return STAFF_CARDS.filter((c) => (c.anyOf ? c.anyOf.some((k) => can(access, k)) : can(access, c.permission)));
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
  // Belgelerim (45. aşama): kişiye sunulan belge varsa görünür; izin istemez.
  const myDocs = useMyAckDocuments();
  // Eğitimlerim (kapanış turu): kişiye atanmış kurs ya da sertifika varsa kart görünür.
  const myTraining = useMyTraining();
  const trainingCount = (myTraining.data?.courses.length ?? 0) + (myTraining.data?.certificates.length ?? 0);
  const trainingOpen = (myTraining.data?.courses ?? []).filter((c) => c.state !== 'COMPLETED').length;
  const trainingOverdue = (myTraining.data?.courses ?? []).filter((c) => c.overdue).length;
  const docCount = myDocs.data?.documents.length ?? 0;
  const docsPending = myDocs.data?.pendingCount ?? 0;
  // Duyurular (42. aşama): kişiye gönderilmiş duyuru varsa görünür; izin istemez.
  const myAnnouncements = useMyAnnouncements();
  const announcementCount = myAnnouncements.data?.items.length ?? 0;
  const announcementsUnread = myAnnouncements.data?.unread ?? 0;
  const myBranches = (branches.data ?? []).filter((b) => access?.units.branchIds.includes(b.id));
  const workplace = myBranches.length
    ? myBranches.map((b) => `${businesses.data?.find((x) => x.id === b.businessId)?.name ?? ''} ${b.name}`.trim()).join(', ')
    : (businesses.data ?? []).filter((b) => access?.units.businessIds.includes(b.id)).map((b) => b.name).join(', ');
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';

  return (
    <Box sx={[{ minHeight: '100dvh', bgcolor: 'background.default', pb: 'calc(24px + env(safe-area-inset-bottom))' }, touchTargetsSx as object]}>
      <OfflineBanner />
      <Box
        sx={{
          bgcolor: 'background.paper',
          color: 'text.primary',
          borderBottom: '1px solid',
          borderColor: 'divider',
          pt: 'calc(16px + env(safe-area-inset-top))',
          pb: 3,
          px: 2,
        }}
      >
        <Container maxWidth="sm" disableGutters>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Logo size={28} />
            <Typography fontWeight={700} sx={{ flex: 1 }}>
              {BRAND}
            </Typography>
            <ColorModeButton color="inherit" />
            <NotificationBell variant="staff" />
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
          <Typography variant="h5" component="h1" sx={{ mt: 3 }}>
            {greeting()}
            {firstName && `, ${firstName}`}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {access?.account.name} · {access?.role.name}
          </Typography>
          {workplace && (
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1, color: 'text.secondary' }}>
              <PlaceIcon fontSize="small" />
              <Typography variant="body2">{workplace}</Typography>
            </Stack>
          )}
        </Container>
      </Box>

      <Container maxWidth="sm" sx={{ mt: 2 }}>
        <Stack spacing={1.5}>
          {access && (access.account.status === 'READ_ONLY' || access.account.status === 'SUSPENDED') && (
            <Alert severity="warning">{accountStatusText(access.account.status, access.account.trialEndsAt)}</Alert>
          )}
          {isManager(access) && (
            <Card>
              <CardActionArea onClick={() => navigate('/panel')} sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center">
                  <IconBox>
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
          {announcementCount > 0 && (
            <Card component="section" aria-label="Duyurular">
              <CardActionArea onClick={() => navigate(MY_ANNOUNCEMENTS_PATH)} sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center">
                  <IconBox>
                    <CampaignIcon />
                  </IconBox>
                  <Box sx={{ flex: 1 }}>
                    <Typography fontWeight={600}>Duyurular</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {announcementsUnread > 0 ? `${announcementsUnread} okunmamış duyuru var.` : 'Yöneticinizin gönderdiği duyurular.'}
                    </Typography>
                  </Box>
                  {announcementsUnread > 0 && <StatusBadge status="info" label="Yeni" />}
                </Stack>
              </CardActionArea>
            </Card>
          )}
          {/* u-personel: hedef ilerlemesi ana ekranda canlı; günlük anket vardiya başında. */}
          {can(access, 'BONUS_SELF') && <MyTargetCard />}
          <MySurveyCard />
          {trainingCount > 0 && (
            <Card component="section" aria-label="Eğitimlerim">
              <CardActionArea onClick={() => navigate(MY_TRAINING_PATH)} sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center">
                  <IconBox>
                    <SchoolIcon />
                  </IconBox>
                  <Box sx={{ flex: 1 }}>
                    <Typography fontWeight={600}>Eğitimlerim</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {trainingOpen > 0 ? `${trainingOpen} eğitim sizi bekliyor${trainingOverdue ? `, ${trainingOverdue} eğitimin süresi geçti` : ''}.` : 'Tamamladığınız eğitimler ve sertifikalarınız.'}
                    </Typography>
                  </Box>
                  {trainingOpen > 0 && <StatusBadge status={trainingOverdue ? 'critical' : 'behind'} label="Bekliyor" />}
                </Stack>
              </CardActionArea>
            </Card>
          )}
          {docCount > 0 && (
            <Card component="section" aria-label="Belgelerim">
              <CardActionArea onClick={() => navigate('/m/belgelerim')} sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center">
                  <IconBox>
                    <DescriptionIcon />
                  </IconBox>
                  <Box sx={{ flex: 1 }}>
                    <Typography fontWeight={600}>Belgelerim</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {docsPending > 0
                        ? `${docsPending} belge onayınızı bekliyor${myDocs.data?.overdueCount ? `, ${myDocs.data.overdueCount} belgenin süresi geçti` : ''}.`
                        : 'Size sunulan sözleşme, yönetmelik ve talimatlar.'}
                    </Typography>
                  </Box>
                  {docsPending > 0 && <StatusBadge status={myDocs.data?.overdueCount ? 'critical' : 'behind'} label="Onay bekliyor" />}
                </Stack>
              </CardActionArea>
            </Card>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
            {cards.map((c) => (
              <Card key={c.key} component="section" aria-label={c.title}>
                <CardActionArea onClick={() => navigate(c.to)} sx={{ p: 2, minHeight: 150, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                  <IconBox>{c.icon}</IconBox>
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
          <Card component="section" aria-label="Dosyam">
            <CardActionArea onClick={() => navigate('/m/dosyam')} sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <IconBox>
                  <FolderSharedIcon />
                </IconBox>
                <Box>
                  <Typography fontWeight={600}>Dosyam</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Özlük bilgileriniz, belgeleriniz ve dosyanızdaki kayıtlar.
                  </Typography>
                </Box>
              </Stack>
            </CardActionArea>
          </Card>
          <Card component="section" aria-label="Haftalık özetim">
            <CardActionArea onClick={() => navigate('/m/haftalik-ozet')} sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <IconBox>
                  <InsightsIcon />
                </IconBox>
                <Box>
                  <Typography fontWeight={600}>Haftalık özetim</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Geçen hafta çalıştığınız saatler, vardiyalar ve görevler.
                  </Typography>
                </Box>
              </Stack>
            </CardActionArea>
          </Card>
          <Card component="section" aria-label="Profilim">
            <CardActionArea onClick={() => navigate('/m/profil')} sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <IconBox>
                  <AccountCircleIcon />
                </IconBox>
                <Box>
                  <Typography fontWeight={600}>Profilim</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Profil fotoğrafınızı yükleyin ya da değiştirin.
                  </Typography>
                </Box>
              </Stack>
            </CardActionArea>
          </Card>
          {cards.length === 0 && docCount === 0 && !isManager(access) && (
            <Alert severity="info">Rolünüzde bu ekranda gösterilecek bir iş yok. Yöneticinizle görüşebilirsiniz.</Alert>
          )}
          <Button variant="text" color="inherit" startIcon={<ManageAccountsIcon />} onClick={() => navigate('/m/hesabim')} sx={{ alignSelf: 'center', color: 'text.secondary' }}>
            Hesabım, şifre ve oturumlar
          </Button>
          <Button variant="text" color="inherit" startIcon={<PrivacyIcon />} onClick={() => navigate('/m/verilerim')} sx={{ alignSelf: 'center', color: 'text.secondary' }}>
            Verilerim ve hesabım
          </Button>
          {install.kind && (
            <Card sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <IconBox>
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

/** Sakin ikon kutusu: renk durum içindir, ekran türü için değil. */
function IconBox({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        width: 40,
        height: 40,
        borderRadius: 2,
        bgcolor: (t) => dsOf(t).surface2,
        border: '1px solid',
        borderColor: 'divider',
        color: 'text.primary',
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
        '& svg': { fontSize: 21 },
      }}
    >
      {children}
    </Box>
  );
}
