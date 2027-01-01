/** Misafirin internetten rezervasyon istediği sayfa: bağlantısı ve kuralları. Yalnız satış ekranını yöneten değiştirir. */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../../components/common';
import { t } from '../../../../i18n';
import { type ReservationPageSettings, useReservationPage, useReservationPageSave } from '../../../../lib/reservations';

const NUMBERS = {
  noticeMinutes: { min: 0, max: 10080 },
  daysAhead: { min: 1, max: 180 },
  maxParty: { min: 1, max: 50 },
  durationMinutes: { min: 30, max: 480 },
  lastMinutes: { min: 0, max: 360 },
} as const;
type NumberKey = keyof typeof NUMBERS;
const PHONE = /^[+\d][\d ()-]{4,19}$/;

function Form({ branchId, saved, onClose }: { branchId: string; saved: ReservationPageSettings; onClose(): void }) {
  const [enabled, setEnabled] = useState(saved.enabled);
  const [queue, setQueue] = useState(!!saved.queue);
  const [preorder, setPreorder] = useState(!!saved.preorder);
  const [step, setStep] = useState(saved.stepMinutes);
  const [phone, setPhone] = useState(saved.phone ?? '');
  const [note, setNote] = useState(saved.note ?? '');
  const [numbers, setNumbers] = useState(() => Object.fromEntries((Object.keys(NUMBERS) as NumberKey[]).map((k) => [k, String(saved[k])])) as Record<NumberKey, string>);
  const [copied, setCopied] = useState<boolean | null>(null);
  const save = useReservationPageSave(branchId);
  const labels: Record<NumberKey, { label: string; help: string }> = {
    maxParty: { label: t('En çok kişi'), help: t('Daha kalabalık gruplar sizi arar.') },
    daysAhead: { label: t('Kaç gün ilerisi'), help: t('Misafir en çok bu kadar gün sonrasını seçer.') },
    noticeMinutes: { label: t('En az kaç dakika önce'), help: t('Daha yakın saatler gösterilmez.') },
    durationMinutes: { label: t('Masa süresi (dakika)'), help: t('Bir rezervasyonun masayı tuttuğu süre.') },
    lastMinutes: { label: t('Kapanıştan önce (dakika)'), help: t('Son rezervasyon kapanıştan bu kadar önce başlar.') },
  };
  const bad = (k: NumberKey) => !/^\d{1,5}$/.test(numbers[k]) || Number(numbers[k]) < NUMBERS[k].min || Number(numbers[k]) > NUMBERS[k].max;
  const phoneBad = !!phone.trim() && !PHONE.test(phone.trim());
  const invalid = phoneBad || (Object.keys(NUMBERS) as NumberKey[]).some(bad);
  const locked = !saved.canEdit || save.isPending;
  const submit = () => save.mutate({
    enabled, stepMinutes: step, phone: phone.trim() || null, note: note.trim() || null, version: saved.version, ...(saved.queue === undefined ? {} : { queue }), ...(saved.preorder === undefined ? {} : { preorder }),
    ...(Object.fromEntries((Object.keys(NUMBERS) as NumberKey[]).map((k) => [k, Number(numbers[k])])) as Record<NumberKey, number>),
  }, { onSuccess: onClose });
  return (
    <>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2">{t('Misafir boş bir gün ve saat seçip istek bırakır. İstek listenize düşer, siz onaylayınca kesinleşir; onaya kadar masa tutulmaz.')}</Typography>
          {!saved.canEdit && <Alert severity="info">{t('Bu ayarları satış ekranını yöneten kişi değiştirir.')}</Alert>}
          {saved.tables === 0 && <Alert severity="warning">{t('Bu şubede masa yok; masa eklenene kadar sayfada boş saat görünmez.')}</Alert>}
          <FormControlLabel control={<Switch checked={enabled} disabled={locked} onChange={(e) => setEnabled(e.target.checked)} />} label={t('Sayfa açık')} />
          <TextField size="small" label={t('Sayfanın bağlantısı')} value={saved.url} slotProps={{ htmlInput: { readOnly: true, dir: 'ltr' } }} onFocus={(e) => e.target.select()} helperText={saved.enabled ? t('Sitenize, sosyal medya hesabınıza ya da harita kaydınıza ekleyin.') : t('Sayfa açılınca bu bağlantı çalışır.')} fullWidth />
          <Button
            variant="outlined"
            sx={{ alignSelf: 'flex-start' }}
            onClick={async () => {
              try { await navigator.clipboard.writeText(saved.url); setCopied(true); } catch { setCopied(false); }
            }}
          >
            {t('Bağlantıyı kopyala')}
          </Button>
          {copied !== null && <Alert severity={copied ? 'success' : 'warning'} role="status">{copied ? t('Bağlantı kopyalandı.') : t('Kopyalanamadı. Bağlantıyı seçip elle kopyalayın.')}</Alert>}
          <TextField select size="small" label={t('Saat aralığı')} value={step} disabled={locked} onChange={(e) => setStep(Number(e.target.value))}>
            {[15, 30, 60].map((n) => <MenuItem key={n} value={n}>{t('{n} dakikada bir', { n })}</MenuItem>)}
          </TextField>
          {(Object.keys(labels) as NumberKey[]).map((k) => (
            <TextField key={k} size="small" label={labels[k].label} value={numbers[k]} disabled={locked} error={bad(k)} onChange={(e) => setNumbers({ ...numbers, [k]: e.target.value.trim() })}
              helperText={bad(k) ? t('{min} ile {max} arasında bir sayı yazın.', { ...NUMBERS[k] }) : labels[k].help} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          ))}
          <TextField size="small" label={t('Misafirin arayacağı telefon (isteğe bağlı)')} value={phone} disabled={locked} error={phoneBad} helperText={phoneBad ? t('Geçerli bir telefon girin.') : t('Sayfada herkes görür.')} onChange={(e) => setPhone(e.target.value)} slotProps={{ htmlInput: { inputMode: 'tel', maxLength: 20 } }} />
          <TextField size="small" label={t('Misafire not (isteğe bağlı)')} value={note} disabled={locked} multiline minRows={2} helperText={t('Sayfada herkes görür.')} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {saved.preorder !== undefined && (
            <Stack spacing={1} component="section" aria-labelledby="rez-on-siparis">
              <Typography id="rez-on-siparis" variant="subtitle1" component="h3">{t('Yemeği önceden seçme')}</Typography>
              <FormControlLabel control={<Switch checked={preorder} disabled={locked} onChange={(e) => setPreorder(e.target.checked)} />} label={t('Misafir yemeğini gelmeden seçebilsin')} />
              <Typography variant="body2" color="text.secondary">{t('Misafir kendi rezervasyon sayfasında QR menünüzden seçer. Masaya oturtunca seçtikleri adisyona eklenir; siz bakıp mutfağa gönderirsiniz.')}</Typography>
              {preorder && saved.preorderReady === false && <Alert severity="warning">{t('QR menünüz yayında değil. Yayınlayana kadar misafire sorulmaz.')}</Alert>}
            </Stack>
          )}
          {saved.queue !== undefined && (
            <Stack spacing={1.5} component="section" aria-labelledby="rez-sira">
              <Typography id="rez-sira" variant="subtitle1" component="h3">{t('Bekleme listesi')}</Typography>
              <FormControlLabel control={<Switch checked={queue} disabled={locked} onChange={(e) => setQueue(e.target.checked)} />} label={t('Kapıdaki misafir sıraya karekodla girsin')} />
              <Typography variant="body2" color="text.secondary">{t('Karekodu kapıya asın. Misafir adını ve telefonunu yazıp sıraya girer, önündekileri ve masasının hazır olduğunu telefonundan görür. Sayfa kapalıyken de çalışır.')}</Typography>
              {queue && saved.queueQr && (
                <Stack direction="row" spacing={2} alignItems="center">
                  <img src={saved.queueQr} alt={t('Sıra karekodu')} width={132} height={132} />
                  <Button component="a" variant="outlined" href={saved.queueQr} download="sira-karekodu.png">{t('Karekodu indir')}</Button>
                </Stack>
              )}
            </Stack>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{saved.canEdit ? t('Vazgeç') : t('Kapat')}</Button>
        {saved.canEdit && <Button variant="contained" disabled={invalid || save.isPending} onClick={submit}>{t('Kaydet')}</Button>}
      </DialogActions>
    </>
  );
}

export function OnlinePageDialog({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const q = useReservationPage(branchId);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="rez-sayfa">
      <DialogTitle id="rez-sayfa">{t('İnternetten rezervasyon')}</DialogTitle>
      {q.data ? <Form key={q.data.version} branchId={branchId} saved={q.data} onClose={onClose} /> : (
        <>
          <DialogContent>{q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : <Loading />}</DialogContent>
          <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
        </>
      )}
    </Dialog>
  );
}
