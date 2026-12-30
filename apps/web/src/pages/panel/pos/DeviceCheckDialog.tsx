/**
 * "Bu cihazı dene": kasa olacak bilgisayar ya da tabletin ve internetinin
 * yeterliliğini, eşlemeden önce o cihazın tarayıcısında ölçer.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, LinearProgress, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { StatusBadge } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { browserCheck, type CheckKey, type CheckResult, type CheckState, hardwareChecks, networkChecks, overall } from '../../../lib/deviceCheck';

const STATE: Record<CheckState, { label: string; status: 'ahead' | 'behind' | 'critical' | 'locked' }> = {
  OK: { label: tx('Uygun'), status: 'ahead' },
  WEAK: { label: tx('Sınırda'), status: 'behind' },
  BAD: { label: tx('Yetersiz'), status: 'critical' },
  UNKNOWN: { label: tx('Ölçülemedi'), status: 'locked' },
};

const CHECK: Record<CheckKey, { label: string; advice: string }> = {
  browser: { label: tx('Tarayıcı'), advice: tx('Tarayıcıyı güncelleyin; gizli pencerede açtıysanız normal pencereye geçin.') },
  cpu: { label: tx('İşlemci'), advice: tx('Açık olan diğer programları kapatın; yoğun saatte ekran geç açılabilir.') },
  memory: { label: tx('Bellek'), advice: tx('En az 4 GB bellekli bir cihaz önerilir.') },
  screen: { label: tx('Ekran'), advice: tx('Kasa için en az 1024 × 700 ekran önerilir; küçük ekranı garson cihazı olarak kullanın.') },
  storage: { label: tx('Boş alan'), advice: tx('Cihazda yer açın; internet kesilince satışlar bu alanda bekler.') },
  clock: { label: tx('Cihaz saati'), advice: tx('Cihazın ayarlarından saati otomatik yapın.') },
  latency: { label: tx('Sunucu yanıtı'), advice: tx('Cihazı kabloyla bağlayın ya da kablosuz ağ cihazına yaklaştırın.') },
  speed: { label: tx('İndirme hızı'), advice: tx('Aynı ağdaki büyük indirmeleri durdurun ya da internet sağlayıcınızla görüşün.') },
};

const SUMMARY = {
  OK: { severity: 'success', text: tx('Bu cihaz kasa olarak kullanılabilir.') },
  WEAK: { severity: 'warning', text: tx('Bu cihaz kullanılabilir, ama aşağıdaki noktalar yoğun saatte yavaşlatabilir.') },
  BAD: { severity: 'error', text: tx('Bu cihaz kasa için uygun değil. Aşağıdaki noktaları düzeltip yeniden deneyin.') },
} as const;

export function DeviceCheckButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>{t('Bu cihazı dene')}</Button>
      {open && <DeviceCheckDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function DeviceCheckDialog({ onClose }: { onClose: () => void }) {
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [round, setRound] = useState(0);
  const running = useRef(0);

  useEffect(() => {
    const id = ++running.current;
    setResults(null);
    void (async () => {
      const local = [browserCheck(), ...(await hardwareChecks())];
      const net = await networkChecks();
      // Kapanan ya da yeniden başlatılan denemenin geç sonucu yazılmaz.
      if (running.current === id) setResults([...local, ...net]);
    })();
    return () => {
      running.current++;
    };
  }, [round]);

  const summary = results && SUMMARY[overall(results)];
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="cihaz-dene">
      <DialogTitle id="cihaz-dene">{t('Bu cihazı dene')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('Kasa olacak bilgisayarda ya da tablette açın. Ölçüm yalnız bu tarayıcıda yapılır, kaydedilmez.')}</DialogContentText>
        {!results && (
          <Stack spacing={1} role="status">
            <Typography>{t('Cihaz ve internet ölçülüyor…')}</Typography>
            <LinearProgress />
          </Stack>
        )}
        {results && summary && (
          <>
            <Alert severity={summary.severity} sx={{ mb: 2 }}>{t(summary.text)}</Alert>
            <Stack component="ul" spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {results.map((r) => (
                <li key={r.key} aria-label={t(CHECK[r.key].label)}>
                  <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center">
                    <Typography>
                      {t(CHECK[r.key].label)}
                      {r.state !== 'UNKNOWN' && <Typography component="span" color="text.secondary">{` · ${r.value}`}</Typography>}
                    </Typography>
                    <StatusBadge status={STATE[r.state].status} label={t(STATE[r.state].label)} />
                  </Stack>
                  {(r.state === 'WEAK' || r.state === 'BAD') && <Typography variant="body2" color="text.secondary">{t(CHECK[r.key].advice)}</Typography>}
                </li>
              ))}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>{t('Yazıcı, para çekmecesi ve kart cihazı bu denemeye girmez.')}</Typography>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
        <Button variant="contained" disabled={!results} onClick={() => setRound((n) => n + 1)}>{t('Yeniden dene')}</Button>
      </DialogActions>
    </Dialog>
  );
}
