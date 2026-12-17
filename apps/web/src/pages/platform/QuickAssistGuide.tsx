import DesktopWindowsOutlined from '@mui/icons-material/DesktopWindowsOutlined';
import { Alert, Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import type { SupportTicketDetail } from '../../api/phase54';
import { usePlatform, usePlatformMe } from './platformApi';

const store = 'https://apps.microsoft.com/detail/9p7bp5vnwkx5';
const guidance = 'https://learn.microsoft.com/tr-tr/windows/client-management/client-tools/quick-assist';

export function QuickAssistGuide({ ticket }: { ticket: SupportTicketDetail }) {
  const me = usePlatformMe();
  const { session } = usePlatform();
  const [open, setOpen] = useState(false);
  if (!session || me.isError || !me.data?.isPlatformAdmin ||
      !['ADMIN', 'SUPPORT'].includes(me.data.role) || ticket.status === 'CLOSED') return null;

  return <Card variant="outlined" sx={{ mt: 2, p: 2 }}>
    <Typography component="h2" variant="subtitle1" fontWeight={700}>Windows uzaktan destek</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
      Microsoft Hızlı Yardım için hazırlık adımları. Panel bağlantı başlatmaz veya oturumu izlemez.
    </Typography>
    <Button variant="outlined" fullWidth startIcon={<DesktopWindowsOutlined />} onClick={() => setOpen(true)}>
      Destek adımlarını aç
    </Button>
    {open && <Guide key={ticket.id} ticket={ticket} close={() => setOpen(false)} />}
  </Card>;
}

function Guide({ ticket, close }: { ticket: SupportTicketDetail; close: () => void }) {
  const [verified, setVerified] = useState(false);
  const [approved, setApproved] = useState(false);
  return <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="assist-title">
    <DialogTitle id="assist-title">Hızlı Yardım · Talep #{ticket.number}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        <Alert severity="warning">Parola, PIN ve doğrulama kodu istemeyin. Hızlı Yardım kodunu panele veya destek mesajına yazmayın.</Alert>
        <Box>
          <Typography component="h3" variant="subtitle1" fontWeight={700}>Önce müşteriyi doğrulayın</Typography>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere', mb: 1 }}>
            {ticket.account?.name && ticket.account.name + ' · '}{ticket.subject}
          </Typography>
          <Stack>
            <FormControlLabel control={<Checkbox checked={verified} onChange={e => {
              setVerified(e.target.checked);
              setApproved(false);
            }} />} label="İşletmenin önceden doğrulanmış telefonunu aradım. Yetkili kişiyle talep numarasını ve konuyu doğruladım." />
            <FormControlLabel control={<Checkbox checked={approved} disabled={!verified} onChange={e => setApproved(e.target.checked)} />}
              label="Müşteri bu görüşmede ekran paylaşımı istedi. Özel bilgiler ve ödeme ekranları kapatıldı." />
          </Stack>
        </Box>
        {verified && approved && <>
          <Box>
            <Typography component="h3" variant="subtitle1" fontWeight={700}>Destek bilgisayarında</Typography>
            <Typography variant="body2" gutterBottom>
              Windows’ta <strong>Ctrl + Win + Q</strong> ile Hızlı Yardım’ı açın. “Birine yardım et” seçeneğiyle kendi Microsoft hesabınızda oturum açın. Tek kullanımlık kodu yalnızca doğruladığınız telefon görüşmesinde müşteriye okuyun.
            </Typography>
            <Link href={store} target="_blank" rel="noopener noreferrer">Microsoft Store’dan Hızlı Yardım’ı edin</Link>
          </Box>
          <Box>
            <Typography component="h3" variant="subtitle1" fontWeight={700}>Müşterinin Windows kasasında</Typography>
            <Typography variant="body2">Müşteri ayrı <strong>Kasa Destek (KasaDestek.exe)</strong> uygulamasını açar ve kodu yalnızca Microsoft Hızlı Yardım’a girer.</Typography>
            <Stack component="ol" spacing={1} sx={{ pl: 2.5, mt: 1, mb: 0 }}>
              <Typography component="li" variant="body2"><strong>Ekran paylaşımı.</strong> Müşteri destek veren kişinin adını kontrol edip paylaşımı onaylar. Ad uyuşmazsa görüşmeyi sonlandırın.</Typography>
              <Typography component="li" variant="body2"><strong>Uzaktan denetim.</strong> Yalnızca gerekirse ne yapacağınızı açıklayıp denetim isteyin. Müşteri ayrıca izin vermedikçe fare ve klavye denetimi müşteride kalır.</Typography>
            </Stack>
          </Box>
          <Alert severity="info">Müşteri paylaşımı istediği an durdurabilir. İş bitince Hızlı Yardım’da oturumu sonlandırın. Bu rehberi kapatmak bağlantıyı kesmez.</Alert>
        </>}
        <Link href={guidance} target="_blank" rel="noopener noreferrer">Microsoft Hızlı Yardım rehberi</Link>
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={close}>Rehberi kapat</Button></DialogActions>
  </Dialog>;
}
