import { Alert, Button, Container, Stack, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { useSession } from '../../lib/session';

/** Sadakat üyesinin e-postadaki bağlantıyla adresini doğruladığı sayfa (giriş gerekmez). */
export default function LoyaltyEmailPage() {
  const { hash } = useLocation();
  const { api } = useSession();
  const token = hash.slice(1);
  const verify = useMutation({
    mutationFn: () => api.post<{ verified: boolean; business: string; campaign: boolean }>('/pos/loyalty-email/verify', { token }, { account: false }),
  });
  return <Container maxWidth="sm" sx={{ py: 4 }}>
    <SectionCard title="E-posta doğrulama" subtitle={verify.data?.business || 'Sadakat kartı'}>
      {verify.data ? <Alert severity="success">
        Adresiniz doğrulandı. {verify.data.campaign ? 'Kampanya ve ödül duyuruları bu adrese gelecek.' : 'Kampanya iletisi için kasada izin vermeniz yeterli.'}
      </Alert> : <Stack spacing={2}>
        <Typography>Bu adresin size ait olduğunu onaylamak için düğmeye basın. İstemediyseniz sayfayı kapatın; adresiniz doğrulanmış sayılmaz.</Typography>
        {!token && <Alert severity="warning">Bağlantı eksik. E-postadaki bağlantıyı yeniden açın.</Alert>}
        <Button variant="contained" disabled={!token || verify.isPending} onClick={() => verify.mutate()}>Adresimi doğrula</Button>
      </Stack>}
      <ErrorAlert error={verify.error} />
    </SectionCard>
  </Container>;
}
