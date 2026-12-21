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
import { t as translate } from '../../i18n';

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
  if (l.balance > 0) return translate('{businessName} kayıtlarına göre {partyName}, {businessName2}\'e {fmtMoney} borçlu görünüyor.', { businessName: l.businessName, partyName: l.partyName, businessName2: l.businessName, fmtMoney: fmtMoney(l.balance) });
  if (l.balance < 0) return translate('{businessName} kayıtlarına göre {partyName}\'in {businessName2}\'den {fmtMoney} alacağı görünüyor.', { businessName: l.businessName, partyName: l.partyName, businessName2: l.businessName, fmtMoney: fmtMoney(-l.balance) });
  return translate('{businessName} kayıtlarına göre aradaki bakiye sıfır.', { businessName: l.businessName });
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
    <AuthShell title={translate('Cari hesap mutabakatı')} subtitle={l ? translate('{businessName} · {fmtDate} itibarıyla', { businessName: l.businessName, fmtDate: fmtDate(l.cutoff) }) : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && <Alert severity="error">{errorText(q.error)}</Alert>}
      {l && (
        <Stack spacing={2}>
          <Typography>{sentence(l)}</Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('Başvuru no:')}{' '}{l.reference} · {l.partyName}
          </Typography>
          <Button variant="outlined" onClick={() => pdf.mutate()} disabled={pdf.isPending} sx={{ alignSelf: 'flex-start' }}>
            {translate('Mektubu PDF olarak indir')}
          </Button>
          {pdf.error && <Alert severity="error">{errorText(pdf.error)}</Alert>}
          {l.response !== 'PENDING' && (
            <Alert severity={l.response === 'AGREED' ? 'success' : 'info'} role="status">
              {translate('Kayıtlı cevap:')}{' '}{l.responseLabel}
              {l.response === 'DISAGREED' && l.reportedBalance !== null
                ? ' ' + (l.reportedBalance >= 0
                  ? translate('(bildirilen bakiye {tutar} firmaya borç)', { tutar: fmtMoney(Math.abs(l.reportedBalance)) })
                  : translate('(bildirilen bakiye {tutar} firmadan alacak)', { tutar: fmtMoney(Math.abs(l.reportedBalance)) }))
                : ''}
              {l.respondedAt ? ` · ${fmtDate(l.respondedAt)}` : ''}
            </Alert>
          )}
          {!l.answerable && l.closedReason && <Alert severity="warning">{l.closedReason}</Alert>}
          {l.answerable && (
            <Stack spacing={1.5} component="form" onSubmit={(e) => e.preventDefault()}>
              <RadioGroup value={response} onChange={(e) => setResponse(e.target.value as 'AGREED' | 'DISAGREED')} aria-label={translate('Cevap')}>
                <FormControlLabel value="AGREED" control={<Radio />} label={translate('Mutabıkız: bakiye kayıtlarımızla uyuşuyor')} />
                <FormControlLabel value="DISAGREED" control={<Radio />} label={translate('Mutabık değiliz')} />
              </RadioGroup>
              {response === 'DISAGREED' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <TextField size="small" label={translate('Kayıtlarımızdaki bakiye (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && parsed === null} inputProps={{ inputMode: 'decimal' }} />
                  <TextField size="small" select label={translate('Yön')} value={direction} onChange={(e) => setDirection(e.target.value as 'OWE' | 'OWED')} SelectProps={{ native: true }}>
                    <option value="OWE">{translate('Biz firmaya borçluyuz')}</option>
                    <option value="OWED">{translate('Firma bize borçlu')}</option>
                  </TextField>
                </Stack>
              )}
              <TextField size="small" label={translate('Açıklama (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
              <TextField size="small" label={translate('Adınız soyadınız')} value={name} onChange={(e) => setName(e.target.value)} required inputProps={{ maxLength: 80 }} />
              {answer.error && <Alert severity="error">{errorText(answer.error)}</Alert>}
              {answer.isSuccess && (
                <Alert severity="success" role="status">
                  {translate('Cevabınız {firma} firmasına iletildi. Teşekkürler.', { firma: l.businessName })}
                </Alert>
              )}
              <Button
                type="submit"
                variant="contained"
                disabled={invalid || answer.isPending}
                onClick={() => answer.mutate({ response, name: name.trim(), note: note.trim() || null, ...(response === 'DISAGREED' ? { reportedBalance: reported } : {}) })}
                sx={{ alignSelf: 'flex-start' }}
              >
                {translate('Cevabı gönder')}
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </AuthShell>
  );
}
