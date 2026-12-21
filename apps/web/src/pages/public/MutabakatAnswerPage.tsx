/**
 * Mutabakat mektubunun oturumsuz cevap sayfası: e-postadaki imzalı bağlantı
 * açar. Cari mektubu görür, PDF indirir, "Mutabıkız" ya da "Mutabık değiliz"
 * cevabını (kendi kayıtlarındaki bakiyeyle) verir; cevap firmanın turuna düşer.
 */
import { Alert, Button, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';

import { errorText, Loading } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';

interface PublicLetter {
  businessName: string;
  partyName: string;
  cutoff: string;
  reference: string;
  payable: number;
  receivable: number;
  balance: number;
  response: 'PENDING' | 'AGREED' | 'DISAGREED' | 'NO_RESPONSE';
  responseLabel: string;
  reportedBalance: number | null;
  responseNote: string | null;
  respondedAt: string | null;
  answerable: boolean;
  closedReason: string | null;
}

/** Bakiyenin cari gözünden cümlesi (artı: cari firmaya borçlu). */
function sentence(l: PublicLetter) {
  if (l.balance > 0) return `${l.businessName} kayıtlarına göre ${l.partyName}, ${l.businessName}'e ${fmtMoney(l.balance)} borçlu görünüyor.`;
  if (l.balance < 0) return `${l.businessName} kayıtlarına göre ${l.partyName}'in ${l.businessName}'den ${fmtMoney(-l.balance)} alacağı görünüyor.`;
  return `${l.businessName} kayıtlarına göre aradaki bakiye sıfır.`;
}

/** "1.234,56" → kuruş; geçersizse null. */
function kurus(v: string): number | null {
  const t = v.trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function MutabakatAnswerPage() {
  const { token = '' } = useParams();
  const { api } = useSession();
  const q = useQuery({ queryKey: ['public-mutabakat', token], queryFn: () => api.get<PublicLetter>(`/public/mutabakat/${encodeURIComponent(token)}`, { account: false }), retry: false });
  const [response, setResponse] = useState<'AGREED' | 'DISAGREED'>('AGREED');
  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState<'OWE' | 'OWED'>('OWE');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const answer = useMutation({
    mutationFn: (body: object) => api.post<PublicLetter>(`/public/mutabakat/${encodeURIComponent(token)}/answer`, body, { account: false }),
    onSuccess: () => void q.refetch(),
  });
  const pdf = useMutation({
    mutationFn: async () => {
      const f = await api.download(`/public/mutabakat/${encodeURIComponent(token)}/pdf`, 'mutabakat.pdf', { account: false });
      saveBlob(f.blob, f.filename);
    },
  });
  const l = q.data;
  const parsed = kurus(amount);
  // Cari kendi gözünden yazar: "firmaya borcumuz" artı bakiyedir (firmanın alacağı).
  const reported = parsed === null ? null : direction === 'OWE' ? Math.abs(parsed) : -Math.abs(parsed);
  const invalid = name.trim().length < 2 || (response === 'DISAGREED' && reported === null);
  return (
    <AuthShell title="Cari hesap mutabakatı" subtitle={l ? `${l.businessName} · ${fmtDate(l.cutoff)} itibarıyla` : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && <Alert severity="error">{errorText(q.error)}</Alert>}
      {l && (
        <Stack spacing={2}>
          <Typography>{sentence(l)}</Typography>
          <Typography variant="body2" color="text.secondary">
            Başvuru no: {l.reference} · {l.partyName}
          </Typography>
          <Button variant="outlined" onClick={() => pdf.mutate()} disabled={pdf.isPending} sx={{ alignSelf: 'flex-start' }}>
            Mektubu PDF olarak indir
          </Button>
          {pdf.error && <Alert severity="error">{errorText(pdf.error)}</Alert>}
          {l.response !== 'PENDING' && (
            <Alert severity={l.response === 'AGREED' ? 'success' : 'info'} role="status">
              Kayıtlı cevap: {l.responseLabel}
              {l.response === 'DISAGREED' && l.reportedBalance !== null ? ` (bildirilen bakiye ${fmtMoney(Math.abs(l.reportedBalance))} ${l.reportedBalance >= 0 ? 'firmaya borç' : 'firmadan alacak'})` : ''}
              {l.respondedAt ? ` · ${fmtDate(l.respondedAt)}` : ''}
            </Alert>
          )}
          {!l.answerable && l.closedReason && <Alert severity="warning">{l.closedReason}</Alert>}
          {l.answerable && (
            <Stack spacing={1.5} component="form" onSubmit={(e) => e.preventDefault()}>
              <RadioGroup value={response} onChange={(e) => setResponse(e.target.value as 'AGREED' | 'DISAGREED')} aria-label="Cevap">
                <FormControlLabel value="AGREED" control={<Radio />} label="Mutabıkız: bakiye kayıtlarımızla uyuşuyor" />
                <FormControlLabel value="DISAGREED" control={<Radio />} label="Mutabık değiliz" />
              </RadioGroup>
              {response === 'DISAGREED' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <TextField size="small" label="Kayıtlarımızdaki bakiye (TL)" value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && parsed === null} inputProps={{ inputMode: 'decimal' }} />
                  <TextField size="small" select label="Yön" value={direction} onChange={(e) => setDirection(e.target.value as 'OWE' | 'OWED')} SelectProps={{ native: true }}>
                    <option value="OWE">Biz firmaya borçluyuz</option>
                    <option value="OWED">Firma bize borçlu</option>
                  </TextField>
                </Stack>
              )}
              <TextField size="small" label="Açıklama (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
              <TextField size="small" label="Adınız soyadınız" value={name} onChange={(e) => setName(e.target.value)} required inputProps={{ maxLength: 80 }} />
              {answer.error && <Alert severity="error">{errorText(answer.error)}</Alert>}
              {answer.isSuccess && (
                <Alert severity="success" role="status">
                  Cevabınız {l.businessName} firmasına iletildi. Teşekkürler.
                </Alert>
              )}
              <Button
                type="submit"
                variant="contained"
                disabled={invalid || answer.isPending}
                onClick={() => answer.mutate({ response, name: name.trim(), note: note.trim() || null, ...(response === 'DISAGREED' ? { reportedBalance: reported } : {}) })}
                sx={{ alignSelf: 'flex-start' }}
              >
                Cevabı gönder
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </AuthShell>
  );
}
