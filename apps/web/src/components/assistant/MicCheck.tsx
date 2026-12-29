/** Mikrofon denemesi: canlı ses seviyesi ve takılı mikrofonlar. Ses kaydedilmez, hiçbir yere gönderilmez. */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, List, ListItem, ListItemText, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { t as translate, tx } from '../../i18n';

const FAILED: Record<string, string> = {
  NotAllowedError: tx('Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.'),
  NotFoundError: tx('Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.'),
  NotReadableError: tx('Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.'),
};

export function MicCheck({ onClose }: { onClose(): void }) {
  const [level, setLevel] = useState(0);
  const [mics, setMics] = useState<{ id: string; label: string; active: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let closed = false;
    let stream: MediaStream | null = null;
    let audio: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const release = () => {
      clearInterval(timer);
      stream?.getTracks().forEach((x) => x.stop());
      stream = null;
      void audio?.close();
      audio = null;
    };
    void (async () => {
      try {
        const got = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Pencere izin beklerken kapandıysa mikrofon açık kalmasın.
        if (closed) return got.getTracks().forEach((x) => x.stop());
        stream = got;
        const track = got.getAudioTracks()[0];
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
        if (closed) return;
        const used = track?.getSettings().deviceId;
        setMics(devices.map((d, i) => ({ id: d.deviceId || String(i), label: d.label || translate('Mikrofon {n}', { n: i + 1 }), active: used ? d.deviceId === used : d.label === track?.label })));
        audio = new AudioContext();
        const meter = audio.createAnalyser();
        audio.createMediaStreamSource(got).connect(meter);
        const data = new Uint8Array(meter.fftSize);
        timer = setInterval(() => {
          meter.getByteTimeDomainData(data);
          const loud = Math.sqrt(data.reduce((a, v) => a + ((v - 128) / 128) ** 2, 0) / data.length);
          setLevel(Math.min(100, Math.round(loud * 300)));
        }, 100);
      } catch (e) {
        release();
        if (!closed) setError(translate(FAILED[(e as Error)?.name] ?? tx('Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.')));
      }
    })();
    return () => {
      closed = true;
      release();
    };
  }, []);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="mic-check-title">
      <DialogTitle id="mic-check-title">{translate('Mikrofonu dene')}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="warning">{error}</Alert> : (
          <Stack spacing={1.5}>
            <Typography variant="body2">{translate('Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.')}</Typography>
            <LinearProgress variant="determinate" value={level} aria-label={translate('Ses seviyesi')} sx={{ height: 10, borderRadius: 5 }} />
            {mics.length > 0 && (
              <List dense disablePadding aria-label={translate('Mikrofonlar')}>
                {mics.map((m) => <ListItem key={m.id} disableGutters><ListItemText primary={m.label} secondary={m.active ? translate('Kullanılıyor') : undefined} /></ListItem>)}
              </List>
            )}
            {mics.length > 1 && <Typography variant="caption" color="text.secondary">{translate('Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.')}</Typography>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{translate('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}
