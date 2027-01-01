/** Misafir kartı: not, engel, son rezervasyonlar ve KVKK silme. Geçmiş izni yoksa engel ve gelmeme hiç anılmaz. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../../components/common';
import { t } from '../../../../i18n';
import { fmtDate, fmtDateTime } from '../../../../lib/format';
import { can } from '../../../../lib/permissions';
import { type Guest, phoneText, RESERVATION_STATUS_LABEL, type Reservation, useGuest, useGuestErase, useGuestSave } from '../../../../lib/reservations';
import { useAccess } from '../../../../lib/session';
import { useNarrow } from '../common';

function Card({ branchId, guest, reservations, onClose }: { branchId: string; guest: Guest; reservations?: Reservation[]; onClose(): void }) {
  const { data: access } = useAccess();
  const [note, setNote] = useState(guest.note ?? '');
  const [block, setBlock] = useState(guest.block?.note ?? '');
  const [erasing, setErasing] = useState(false);
  const save = useGuestSave(branchId, guest.id);
  const erase = useGuestErase(branchId, guest.id);
  const history = guest.blocked !== undefined;
  const body = {
    ...(note.trim() !== (guest.note ?? '') ? { note: note.trim() || null } : {}),
    ...(history && block.trim() !== (guest.block?.note ?? '') ? { block: block.trim() || null } : {}),
  };
  const busy = save.isPending || erase.isPending;
  return (
    <>
      <DialogContent>
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{guest.name}</Typography>
            <Typography variant="body2">{phoneText(guest.phone)}{guest.member ? ` · ${t('Üye {kod}', { kod: guest.member.code })}` : ''}</Typography>
            <Typography variant="body2" color="text.secondary">
              {[t('{n} ziyaret', { n: guest.visits }), guest.lastVisitAt && t('son {tarih}', { tarih: fmtDateTime(guest.lastVisitAt) }), guest.noShows ? t('{n} kez gelmedi', { n: guest.noShows }) : null, guest.cancelled ? t('{n} iptal edilen rezervasyon', { n: guest.cancelled }) : null].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
          <TextField size="small" label={t('Misafir notu')} value={note} onChange={(e) => setNote(e.target.value)} multiline fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          {history && (
            <TextField size="small" label={t('Engel nedeni')} value={block} onChange={(e) => setBlock(e.target.value)} multiline fullWidth slotProps={{ htmlInput: { maxLength: 500 } }}
              helperText={guest.block ? [guest.block.byName, fmtDateTime(guest.block.at), t('Boşaltıp kaydedince engel kalkar.')].filter(Boolean).join(' · ') : t('Doldurursanız bu misafire rezervasyon alınırken uyarı çıkar.')} />
          )}
          {reservations && reservations.length > 0 && (
            <Box component="section" aria-label={t('Son rezervasyonlar')}>
              <Typography variant="subtitle2">{t('Son rezervasyonlar')}</Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {reservations.map((r) => (
                  <Stack key={r.id} component="li" direction="row" justifyContent="space-between" spacing={2}>
                    <Typography variant="body2">{fmtDate(r.day)} {r.time} · {t('{n} kişi', { n: r.partySize })}</Typography>
                    <Typography variant="body2" color="text.secondary">{t(RESERVATION_STATUS_LABEL[r.status])}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
          {erasing && (
            <Alert severity="warning">{t('Kartı, adresleri ve notu silinir; rezervasyonları "Silinmiş misafir" adıyla sayı olarak kalır. Engel de silinir: kişi yeniden gelirse tanınmaz. Fatura, basılmış fiş ve işlem kayıtları kalır.')}</Alert>
          )}
          <ErrorAlert error={erase.error ?? save.error} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {can(access, 'POS_MANAGE') && (erasing
          ? <Button color="error" variant="contained" disabled={busy} onClick={() => erase.mutate(undefined, { onSuccess: onClose })}>{t('Evet, misafiri sil')}</Button>
          : <Button color="error" disabled={busy} onClick={() => setErasing(true)}>{t('Misafiri sil (KVKK)')}</Button>)}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={busy}>{t('Kapat')}</Button>
        <Button variant="contained" disabled={busy || !Object.keys(body).length} onClick={() => save.mutate(body)}>{t('Kaydet')}</Button>
      </DialogActions>
    </>
  );
}

export function GuestDialog({ branchId, id, onClose }: { branchId: string; id: string; onClose(): void }) {
  const narrow = useNarrow();
  const q = useGuest(branchId, id);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="rez-misafir">
      <DialogTitle id="rez-misafir">{t('Misafir kartı')}</DialogTitle>
      {q.data ? <Card branchId={branchId} guest={q.data.guest} reservations={q.data.reservations} onClose={onClose} /> : (
        <>
          <DialogContent>{q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : <Loading />}</DialogContent>
          <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
        </>
      )}
    </Dialog>
  );
}
