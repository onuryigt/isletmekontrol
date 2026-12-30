/**
 * Belgeden okumanın onay adımı: seçilen fotoğraf ya da PDF hemen okunmaz;
 * okuyacak model ve bir sayfanın yaklaşık kredisi görünür (üst sınır değildir), kişi düğmeye basınca okunur.
 * Okuma bitince belge kalır, başka modelle yeniden okutulabilir.
 */
import CloseIcon from '@mui/icons-material/Close';
import { Button, Card, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { t } from '../../../i18n';
import { AI_PATH, fmtCredits } from '../../../lib/ai';
import type { InvoiceReaderStatus } from '../../../lib/ebelge';
import type { MyAccess } from '../../../api/types';
import { isOwner } from '../../../lib/permissions';

/** Okuyucuya giden (krediye tabi) belge mi? XML, tablo ve metin dosyaları kredisiz okunur. */
export const isReaderFile = (f: File) => /^image\/|^application\/pdf$/.test(f.type) || /\.(jpe?g|png|webp|gif|pdf)$/i.test(f.name);

/** Okumadan önce sorulacak bir şey var mı? Eski sunucuda yoktur: belge seçilince okunur. */
export const asksBeforeRead = (s: InvoiceReaderStatus | undefined) => !!s?.enabled && (!!s.models?.length || !!s.ownKey);

export function InvoiceReadCard({ file, status, busy, disabled, done, replaces, canLeave, onRead, onClear }: {
  file: File;
  status: InvoiceReaderStatus;
  busy: boolean;
  disabled: boolean;
  /** Bu belge en az bir kez okunmaya çalışıldı. */
  done: boolean;
  /** Formda okumanın yerine geçeceği kalem var. */
  replaces: boolean;
  /** Okuma sunucuda sürüyor: sayfadan çıkılabilir. */
  canLeave?: boolean;
  onRead(model: string | null): void;
  onClear(): void;
}) {
  const [model, setModel] = useState('');
  const models = status.models ?? [];
  const chosen = models.find((m) => m.key === model) ?? models[0];
  return (
    <Card variant="outlined" role="group" aria-label={t('Okunacak belge')} sx={{ mt: 1, p: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere', minWidth: 0 }}>
          <bdi>{file.name}</bdi>
        </Typography>
        <IconButton aria-label={t('Dosyayı kaldır')} disabled={busy} onClick={onClear} sx={{ minWidth: 44, minHeight: 44 }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mt: 1 }}>
        {models.length > 1 && (
          <TextField select size="small" label={t('Okuyacak model')} value={model} onChange={(e) => setModel(e.target.value)} disabled={busy} sx={{ minWidth: { sm: 260 } }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{t('Otomatik')} · {models[0].label}</MenuItem>
            {models.map((m) => (
              <MenuItem key={m.key} value={m.key} sx={{ whiteSpace: 'normal' }}>
                {m.label} · {t('bir sayfa için yaklaşık {kredi}', { kredi: fmtCredits(m.credits) })}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Button variant="contained" disabled={busy || disabled} onClick={() => onRead(model || null)} sx={{ minHeight: 44 }}>
          {busy ? t('Okunuyor…') : done ? t('Yeniden oku') : t('Belgeyi oku')}
        </Button>
      </Stack>
      {busy && canLeave && (
        <Typography variant="body2" role="status" sx={{ mt: 1 }}>{t('Bu sayfadan çıkabilirsiniz; okuma sürer, bitince bildirim gelir.')}</Typography>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {status.ownKey
          ? t('Kendi yapay zekâ anahtarınızla okunur; kredi harcamaz.')
          : chosen && t('Bir sayfa için yaklaşık {kredi}; uzun belge daha çok harcar. Okuyunca kullanılan kadarı düşer. Kalan: {kalan}.', { kredi: fmtCredits(chosen.credits), kalan: fmtCredits(status.balance ?? 0) })}
        {replaces && ` ${t('Okunan kalemler formdaki kalemlerin yerine geçer.')}`}
      </Typography>
    </Card>
  );
}

/** Kredi bittiği için okunamıyorsa: hesap sahibine satın alma, başkasına ne yapacağı. */
export function ReadCreditHelp({ status, error, access }: { status: InvoiceReaderStatus | undefined; error: unknown; access: MyAccess | undefined }) {
  const out = status?.code === 'CREDITS' || (error instanceof ApiError && error.code === 'AI_CREDITS_EXHAUSTED');
  if (!out) return null;
  // Yeni sekmede açılır: yarım kalan fatura kaybolmasın.
  return isOwner(access)
    ? <Button component={Link} to={`${AI_PATH}?sekme=kredi`} target="_blank" rel="noopener" size="small" variant="outlined" sx={{ mt: 1, minHeight: 44 }}>{t('Kredi satın al')}</Button>
    : <Typography variant="body2" sx={{ mt: 1 }}>{t('Krediyi hesap sahibi satın alabilir. Kalemleri elle girebilir ya da e-Fatura XML dosyasını yükleyebilirsiniz.')}</Typography>;
}
