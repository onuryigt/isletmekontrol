/**
 * Fatura itirazının oturumsuz cevap sayfası (u-muhasebe B15): e-postadaki
 * imzalı bağlantı açar. Tedarikçi itirazı görür, "Kabul ediyoruz" ya da
 * "Kabul etmiyoruz" cevabını açıklamasıyla verir; cevap firmanın faturasına düşer.
 */
import { Alert, Button, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';

import { errorText, Loading } from '../../components/common';
import { fmtDate, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';

interface PublicDispute {
  businessName: string;
  partyName: string;
  documentNo: string;
  documentDate: string;
  invoiceTotal: number;
  amount: number;
  reason: string;
  reply: 'ACCEPTED' | 'REJECTED' | null;
  replyNote: string | null;
  repliedAt: string | null;
  answerable: boolean;
  closedReason: string | null;
}

export function ItirazAnswerPage() {
  const { token = '' } = useParams();
  const { api } = useSession();
  const path = `/public/itiraz/${encodeURIComponent(token)}`;
  const q = useQuery({ queryKey: ['public-itiraz', token], queryFn: () => api.get<PublicDispute>(path, { account: false }), retry: false });
  const [reply, setReply] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const answer = useMutation({
    mutationFn: (body: object) => api.post<PublicDispute>(`${path}/answer`, body, { account: false }),
    onSuccess: () => void q.refetch(),
  });
  const d = q.data;
  const invalid = name.trim().length < 2 || (reply === 'REJECTED' && !note.trim());
  return (
    <AuthShell title="Fatura itirazı" subtitle={d ? `${d.businessName} · ${d.documentNo}` : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && <Alert severity="error">{errorText(q.error)}</Alert>}
      {d && (
        <Stack spacing={2}>
          <Typography>
            {d.businessName}, {fmtDate(d.documentDate)} tarihli {d.documentNo} numaralı {fmtMoney(d.invoiceTotal)} tutarlı faturanızın {fmtMoney(d.amount)} tutarındaki bölümüne itiraz ediyor.
          </Typography>
          <Typography variant="body2">
            <strong>Gerekçe:</strong> {d.reason}
          </Typography>
          {d.reply && (
            <Alert severity={d.reply === 'ACCEPTED' ? 'success' : 'info'} role="status">
              Kayıtlı cevabınız: {d.reply === 'ACCEPTED' ? 'Kabul ediyoruz' : 'Kabul etmiyoruz'}
              {d.replyNote ? ` · ${d.replyNote}` : ''}
              {d.repliedAt ? ` · ${fmtDate(d.repliedAt)}` : ''}
            </Alert>
          )}
          {!d.answerable && d.closedReason && <Alert severity="warning">{d.closedReason}</Alert>}
          {d.answerable && (
            <Stack spacing={1.5} component="form" onSubmit={(e) => e.preventDefault()}>
              <RadioGroup value={reply} onChange={(e) => setReply(e.target.value as 'ACCEPTED' | 'REJECTED')} aria-label="Cevap">
                <FormControlLabel value="ACCEPTED" control={<Radio />} label="Kabul ediyoruz: iade ya da fark faturası düzenleyeceğiz" />
                <FormControlLabel value="REJECTED" control={<Radio />} label="Kabul etmiyoruz" />
              </RadioGroup>
              <TextField
                size="small"
                label={reply === 'REJECTED' ? 'Açıklama' : 'Açıklama (isteğe bağlı)'}
                required={reply === 'REJECTED'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                multiline
                minRows={2}
                inputProps={{ maxLength: 1000 }}
              />
              <TextField size="small" label="Adınız soyadınız" value={name} onChange={(e) => setName(e.target.value)} required inputProps={{ maxLength: 80 }} />
              {answer.error && <Alert severity="error">{errorText(answer.error)}</Alert>}
              {answer.isSuccess && (
                <Alert severity="success" role="status">
                  Cevabınız {d.businessName} firmasına iletildi. Teşekkürler.
                </Alert>
              )}
              <Button type="submit" variant="contained" disabled={invalid || answer.isPending} onClick={() => answer.mutate({ reply, name: name.trim(), note: note.trim() || null })} sx={{ alignSelf: 'flex-start' }}>
                Cevabı gönder
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </AuthShell>
  );
}
