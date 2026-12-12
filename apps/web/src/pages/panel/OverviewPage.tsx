import AccountTreeIcon from '@mui/icons-material/AccountTree';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CloseIcon from '@mui/icons-material/Close';
import GroupIcon from '@mui/icons-material/Group';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import StoreIcon from '@mui/icons-material/Storefront';
import { Alert, Box, Button, Card, CardContent, Grid, IconButton, List, ListItem, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { PageHeader } from '../../components/common';
import { MODULES_PATH, moduleOn } from '../../lib/modules';
import { accountStatusText, can, isOwner } from '../../lib/permissions';
import { useBranches, useBusinesses, useMembers } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { DailyOverview } from './DailyOverview';
import { SetupCard } from './SetupWizard';

function Stat({ icon, label, value, to }: { icon: ReactNode; label: string; value: number | string; to?: string }) {
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 44, height: 44, borderRadius: 2, bgcolor: 'primary.main', color: 'primary.contrastText', display: 'grid', placeItems: 'center' }}>{icon}</Box>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h5" component="div">
              {value}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {label}
            </Typography>
          </Box>
          {to && (
            <Button component={RouterLink} to={to} size="small">
              Aç
            </Button>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}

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
  const { user } = useSession();
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const members = useMembers(can(access, 'MEMBER_VIEW'));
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
      text: 'Şubenizin adresini ve konumunu girin',
      hint: 'Personel giriş-çıkışında konum kontrolü için gerekecek.',
      to: '/panel/subeler',
      show: can(access, 'BRANCH_UPDATE'),
    },
    {
      done: (members.data ?? []).length > 1,
      text: 'Ekip arkadaşlarınızı davet edin',
      hint: 'Bir bağlantı gönderin, telefonlarından katılsınlar.',
      to: '/panel/kisiler',
      show: can(access, 'MEMBER_MANAGE'),
    },
    {
      done: (businesses.data ?? []).some((b) => !!b.taxNumber),
      text: 'İşletme ve vergi bilgilerini tamamlayın',
      hint: 'Faturalarda ve raporlarda kullanılacak.',
      to: '/panel/isletmeler',
      show: can(access, 'BUSINESS_UPDATE'),
    },
    {
      done: false,
      text: 'Rolleri gözden geçirin',
      hint: 'Hazır roller çoğu işletmeye uyar; isterseniz değiştirin.',
      to: '/panel/roller',
      show: can(access, 'ROLE_MANAGE'),
    },
  ].filter((s) => s.show && !owner);

  return (
    <>
      <PageHeader title={`Merhaba ${firstName}`} subtitle={access ? `${access.account.name} · ${accountStatusText(access.account.status, access.account.trialEndsAt)}` : undefined} />
      {owner && <SetupCard />}
      {can(access, 'ACCOUNT_MANAGE') && !moduleOn(access, 'SALES') && !salesHintClosed && (
        <Alert
          severity="info"
          sx={{ mb: 3 }}
          action={
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Button component={RouterLink} to={MODULES_PATH} color="inherit" size="small">
                Modüller
              </Button>
              <IconButton color="inherit" size="small" aria-label="Öneriyi kapat" onClick={closeSalesHint}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          }
        >
          Kasanızdaki satışları, ciroyu ve hedefleri de burada görmek isterseniz Satış ve kasa modülünü açın. Kasanız uygun değilse kapalı kalabilir.
        </Alert>
      )}
      {(can(access, 'SALES_VIEW') || can(access, 'PAYROLL_VIEW')) && <DailyOverview />}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {can(access, 'BUSINESS_VIEW') && (
          <Grid size={{ xs: 12, sm: 4 }}>
            <Stat icon={<StoreIcon />} label="İşletme" value={businesses.data?.length ?? '–'} to="/panel/isletmeler" />
          </Grid>
        )}
        {can(access, 'BRANCH_VIEW') && (
          <Grid size={{ xs: 12, sm: 4 }}>
            <Stat icon={<AccountTreeIcon />} label="Şube" value={branches.data?.length ?? '–'} to="/panel/subeler" />
          </Grid>
        )}
        {can(access, 'MEMBER_VIEW') && (
          <Grid size={{ xs: 12, sm: 4 }}>
            <Stat icon={<GroupIcon />} label="Kişi" value={members.data?.length ?? '–'} to="/panel/kisiler" />
          </Grid>
        )}
      </Grid>
      {steps.length > 0 && (
        <Card>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Başlarken
            </Typography>
            <List disablePadding>
              {steps.map((s) => (
                <ListItem
                  key={s.text}
                  disableGutters
                  secondaryAction={
                    !s.done && (
                      <Button component={RouterLink} to={s.to} size="small">
                        Git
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
