import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CloseIcon from '@mui/icons-material/Close';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { Alert, Box, Button, Card, CardContent, Grid, IconButton, List, ListItem, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { AssistantSuggestions } from '../../components/assistant/AssistantSuggestions';
import { PageHeader } from '../../components/common';
import { MODULES_PATH, moduleOn } from '../../lib/modules';
import { statusTextFor, can, isOwner } from '../../lib/permissions';
import { useBranches, useBusinesses, useMembers } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { AttentionCard } from './AttentionList';
import { DailyOverview } from './DailyOverview';
import { HomeNotes } from './HomeNotes';
import { MoodQuestion } from './MoodQuestion';
import { SetupCard } from './SetupWizard';
import { TeamSection } from './TeamToday';
import { PanoSection } from './pano/PanoSection';
import { hasStockWork, StockToday } from './stock/StockToday';
import { t as translate } from '../../i18n';

/** Sade sayaç kartı: sayı, ne olduğu ve yönetim sayfasına bağlantı. */
function Stat({ label, value, to }: { label: string; value: number | string; to?: string }) {
  return (
    <Card sx={{ p: { xs: 1.5, sm: 2.25 }, height: '100%' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={{ xs: 1, sm: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>{label}</Typography>
          <Typography component="div" sx={(t) => ({ fontFamily: t.typography.h1.fontFamily, fontSize: 24, fontWeight: 600, letterSpacing: '-0.02em', mt: 0.5 })}>
            {value}
          </Typography>
        </Box>
        {to && (
          <Button component={RouterLink} to={to} size="small" variant="outlined">
            {translate('Yönet')}
          </Button>
        )}
      </Stack>
    </Card>
  );
}

/** Dikkat listesine bir şey düşürebilen yetkiler. */
const ATTENTION_PERMISSIONS = ['ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE', 'SHIFT_MANAGE', 'COUNT_MANAGE', 'LEAVE_APPROVE', 'STOCK_VIEW', 'INVOICE_CREATE', 'FINANCE_VIEW'] as const;

/** Günün ekibi ya da görevler bölümünü getirebilen yetkiler. */
const TEAM_PERMISSIONS = ['SHIFT_VIEW', 'TASK_VIEW'] as const;

function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string) {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Tarayıcı depolaması kapalıysa öneri yalnızca bu sayfa için kapanır.
  }
}

export function OverviewPage() {
  const { user, view } = useSession();
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const members = useMembers(can(access, 'MEMBER_VIEW'));
  // Sayaç, yönetim sayfasına gider; yönetemeyene bir iş düşürmez, gösterilmez.
  const tiles = ([
    { label: translate('İşletme'), list: businesses.data, to: '/panel/isletmeler', see: 'BUSINESS_VIEW', manage: 'BUSINESS_UPDATE' },
    { label: translate('Şube'), list: branches.data, to: '/panel/subeler', see: 'BRANCH_VIEW', manage: 'BRANCH_UPDATE' },
    { label: translate('Kişi'), list: members.data, to: '/panel/kisiler', see: 'MEMBER_VIEW', manage: 'MEMBER_MANAGE' },
  ] as const).filter((x) => can(access, x.see) && can(access, x.manage));
  const firstName = user?.fullName.split(' ')[0] ?? '';
  // Hesap sahibi kurulum kartını görür; diğer yöneticilere kısa başlangıç listesi.
  const owner = !!access && isOwner(access);
  // Satış modülü kapalıyken gösterilen kısa öneri; kapatılırsa bu tarayıcıda bu hesap için bir daha çıkmaz.
  const hintKey = `ik.moduleHint.SALES.${access?.account.id ?? ''}`;
  const [, rerender] = useState(0);
  const salesHintClosed = readFlag(hintKey);
  const closeSalesHint = () => {
    writeFlag(hintKey);
    rerender((n) => n + 1);
  };

  const steps = [
    {
      done: (branches.data ?? []).some((b) => !!b.address),
      text: translate('Şubenizin adresini ve konumunu girin'),
      hint: translate('Personel giriş-çıkışında konum kontrolü için gerekecek.'),
      to: '/panel/subeler',
      show: can(access, 'BRANCH_UPDATE'),
    },
    {
      done: (members.data ?? []).length > 1,
      text: translate('Ekip arkadaşlarınızı davet edin'),
      hint: translate('Bir bağlantı gönderin, telefonlarından katılsınlar.'),
      to: '/panel/kisiler',
      show: can(access, 'MEMBER_MANAGE'),
    },
    {
      done: (businesses.data ?? []).some((b) => !!b.taxNumber),
      text: translate('İşletme ve vergi bilgilerini tamamlayın'),
      hint: translate('Faturalarda ve raporlarda kullanılacak.'),
      to: '/panel/isletmeler',
      show: can(access, 'BUSINESS_UPDATE'),
    },
    {
      done: false,
      text: translate('Rolleri gözden geçirin'),
      hint: translate('Hazır roller çoğu işletmeye uyar; isterseniz değiştirin.'),
      to: '/panel/roller',
      show: can(access, 'ROLE_MANAGE'),
    },
  ].filter((s) => s.show && !owner);

  return (
    <>
      <PageHeader title={translate('Merhaba {ad}', { ad: firstName })} subtitle={access ? [access.account.name, statusTextFor(access)].filter(Boolean).join(' · ') : undefined} />
      {owner && !view && (access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL') && (
        <SetupCard key={access.account.id + ':' + user?.id} />
      )}
      <HomeNotes />
      {can(access, 'ACCOUNT_MANAGE') && !moduleOn(access, 'SALES') && !salesHintClosed && (
        <Alert
          severity="info"
          sx={{ mb: 3 }}
          action={
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Button component={RouterLink} to={MODULES_PATH} color="inherit" size="small">
                {translate('Modüller')}
              </Button>
              <IconButton color="inherit" size="small" aria-label={translate('Öneriyi kapat')} onClick={closeSalesHint}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          }
        >
          {translate('Kasanızdaki satışları, ciroyu ve hedefleri de burada görmek isterseniz Satış ve kasa modülünü açın. Kasanız uygun değilse kapalı kalabilir.')}
        </Alert>
      )}
      {can(access, 'SALES_VIEW') || can(access, 'PAYROLL_VIEW') ? (
        <DailyOverview />
      ) : (
        <Box sx={{ mb: 3 }}>
          {hasStockWork(access) && <StockToday home />}
          {ATTENTION_PERMISSIONS.some((p) => can(access, p)) && <AttentionCard />}
          {TEAM_PERMISSIONS.some((p) => can(access, p)) && <TeamSection day="" branchId="" multiBranch={(branches.data?.length ?? 0) > 1} />}
        </Box>
      )}
      <PanoSection />
      <AssistantSuggestions />
      <MoodQuestion />
      {tiles.length > 0 && <Grid container spacing={2} sx={{ mb: 3 }}>
        {tiles.map((x) => (
          <Grid key={x.to} size={4}>
            <Stat label={x.label} value={x.list?.length ?? '–'} to={x.to} />
          </Grid>
        ))}
      </Grid>}
      {/* Hepsi bittiyse başlangıç listesi yer kaplamaz. */}
      {steps.some((s) => !s.done) && (
        <Card>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              {translate('Başlarken')}
            </Typography>
            <List disablePadding>
              {steps.map((s) => (
                <ListItem
                  key={s.text}
                  disableGutters
                  secondaryAction={
                    !s.done && (
                      <Button component={RouterLink} to={s.to} size="small">
                        {translate('Git')}
                      </Button>
                    )
                  }
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>{s.done ? <CheckCircleIcon color="success" /> : <RadioButtonUncheckedIcon color="disabled" />}</ListItemIcon>
                  <ListItemText primary={s.text} secondary={s.hint} sx={{ pr: 6, textDecoration: s.done ? 'line-through' : 'none' }} />
                </ListItem>
              ))}
            </List>
          </CardContent>
        </Card>
      )}
    </>
  );
}
