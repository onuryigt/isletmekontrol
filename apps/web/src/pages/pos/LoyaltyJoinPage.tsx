import { Alert, Button, Checkbox, Container, FormControlLabel, Link, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';

import { Barcode128 } from '../../components/Barcode128';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { useSession } from '../../lib/session';

export default function LoyaltyJoinPage() {
  const { hash } = useLocation();
  return <JoinForm key={hash} token={hash.slice(1)} />;
}

function JoinForm({ token }: { token: string }) {
  const { api } = useSession();
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const path = '/pos/loyalty-join';
  const init = { account: false, headers: { 'x-join-token': token } };
  const info = useQuery({
    queryKey: ['sadakat-katilim', token], retry: false, gcTime: 0,
    queryFn: () => api.get<{ business: string; program: string; codeFormat?: string; location?: string; mapUrl?: string | null }>(path, init),
  });
  const join = useMutation({ mutationFn: () => api.post<{ code: string }>(path, { name: name.trim(), consent }, init) });
  return <Container maxWidth="sm" sx={{ py: 4 }}>
    {info.isPending ? <Loading /> : info.data && <SectionCard title={info.data.program} subtitle={info.data.business}>
      {(info.data.location || info.data.mapUrl) && <Typography variant="body2" sx={{ mb: 2 }}>
        {info.data.location}{info.data.location && info.data.mapUrl ? ' · ' : ''}
        {info.data.mapUrl && <Link href={info.data.mapUrl} target="_blank" rel="noopener">Yol tarifi</Link>}
      </Typography>}
      {join.data ? <Stack spacing={2}>
        <Alert severity="success">Kartınız hazır. Kodu kaydedin ve kasada gösterin.</Alert>
        {info.data.codeFormat === 'BARCODE'
          ? <Barcode128 value={join.data.code} label={'Kart barkodu ' + join.data.code} />
          : <Typography variant="h4" align="center">{join.data.code}</Typography>}
      </Stack> : <Stack spacing={2} component="form" onSubmit={(e) => {
        e.preventDefault();
        if (consent && name.trim().length >= 2 && !join.isPending) join.mutate();
      }}>
        <TextField required label="Ad veya takma ad" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
        <FormControlLabel control={<Checkbox checked={consent} onChange={(_, value) => setConsent(value)} />}
          label="Bu işletmenin üyelik ve puan takibi için adımı ve kart hareketlerimi kaydetmesine izin veriyorum." />
        <Button type="submit" variant="contained" disabled={!consent || name.trim().length < 2 || join.isPending}>Kartımı oluştur</Button>
      </Stack>}
    </SectionCard>}
    <ErrorAlert error={info.error ?? join.error} />
  </Container>;
}
