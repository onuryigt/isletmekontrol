/**
 * Kalem çıkarma/iptal/zayi sonrası "Geri al" bildirimi. Geri sayım sayacı bu
 * bileşenin kendi durumunda tutulur: saniye göstergesi yenilenirken yalnız bu
 * bildirim yeniden çizilir, satış ekranının geri kalanı çizilmez.
 */
import { Alert, Box, Button, Snackbar } from '@mui/material';
import { memo, useEffect, useState } from 'react';

export interface RemoveUndoNotice {
  text: string;
  /** Düğmenin kalktığı an (ms, Date.now() ölçeğinde). */
  until: number;
}

export const RemoveUndoSnack = memo(function RemoveUndoSnack({
  notice,
  busy,
  onUndo,
  onClose,
}: {
  notice: RemoveUndoNotice | null;
  busy: boolean;
  onUndo: () => void;
  /** Kapat düğmesi, kaçış tuşu ya da süre dolması. */
  onClose: () => void;
}) {
  const [, setTick] = useState(0);
  // Geri sayım: süre dolunca bildirim kalkar.
  useEffect(() => {
    if (!notice) return;
    const t = setInterval(() => {
      if (Date.now() >= notice.until) onClose();
      else setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(t);
  }, [notice, onClose]);

  const ru = notice && Date.now() < notice.until ? notice : null;
  return (
    <Snackbar open={!!ru} onClose={(_, r) => r !== 'clickaway' && onClose()} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      {ru ? (
        <Alert
          severity="info"
          variant="filled"
          onClose={onClose}
          sx={{ minWidth: 320, fontSize: 15, alignItems: 'center' }}
          action={
            <Button color="inherit" size="small" variant="outlined" onClick={onUndo} disabled={busy} aria-keyshortcuts="Control+Z" sx={{ minHeight: 44, minWidth: 88, fontWeight: 700 }}>
              Geri al
            </Button>
          }
        >
          {ru.text}{' '}
          <Box component="span" aria-hidden sx={{ opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}>
            · {Math.max(1, Math.ceil((ru.until - Date.now()) / 1000))} sn
          </Box>
        </Alert>
      ) : undefined}
    </Snackbar>
  );
});
