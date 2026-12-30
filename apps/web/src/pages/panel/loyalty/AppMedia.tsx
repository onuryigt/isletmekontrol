/**
 * Müşteri uygulamasının görsel alanı (docs/sozlesme/uygulama-icerigi.md "Görsel yükleme"). Fotoğraf tarayıcıda uzun kenarı
 * 1920 piksele küçültülüp yüklenir, kayda dönen adres yazılır. `upload` yoksa sunucu eskidir: küçük dosya isteğe gömülür.
 * Yazının videosu olduğu gibi yüklenir.
 */
import { Box, Button, FormHelperText, Stack, TextField } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { t } from '../../../i18n';
import { useSession } from '../../../lib/session';
import { shrinkPhoto } from '../../staff/TaskPhotos';

const MAX = 10 * 1024 * 1024;

/** Dosyayı küçük görsel (data adresi) olarak okur. */
function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 400_000) return reject(new Error(t('Görsel 400 KB altında olmalı.')));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(t('Görsel okunamadı.')));
    r.readAsDataURL(file);
  });
}

export function AppImageField({ label, value, onChange, upload, businessId, helperText, onBusy }: { label: string; value: string; onChange(v: string): void; upload: boolean; businessId: string; helperText?: string; onBusy?(busy: boolean): void }) {
  const { api } = useSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const own = value.startsWith('data:') || value.startsWith('/api/');
  const pick = async (file: File) => {
    setError('');
    setBusy(true);
    onBusy?.(true);
    try {
      if (!upload) return onChange(await readImage(file));
      const blob = await shrinkPhoto(file, 1920, 0.88);
      if (blob.size > MAX) throw new Error(t('Görsel çok büyük. En çok 10 MB seçin.'));
      const form = new FormData();
      form.append('file', blob, file.name);
      onChange((await api.upload<{ url: string }>(`/mobile-admin/files?businessId=${businessId}`, form)).url);
    } catch (e) {
      const code = e instanceof ApiError ? (e.code ?? e.status) : null;
      setError(code === 'IMAGE_PIXELS' || code === 'FILE_TOO_LARGE' || code === 413 ? t('Görsel çok büyük. Küçültüp yeniden deneyin.') : code === 'BUSY' ? t('Şu anda çok görsel yükleniyor. Birkaç saniye sonra yeniden deneyin.') : e instanceof ApiError ? errorText(e) : (e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };
  return (
    <Stack spacing={1}>
      <TextField size="small" label={label} value={own ? t('Yüklenen görsel') : value} onChange={(e) => onChange(e.target.value)} helperText={helperText ?? (upload ? t('Fotoğraf seçin ya da https adresi yazın') : t('https adresi ya da 400 KB altında dosya'))} disabled={own} />
      <Stack direction="row" spacing={1}>
        <Button component="label" variant="outlined" sx={{ minHeight: 44 }} disabled={busy}>
          {busy ? t('Yükleniyor…') : upload ? t('Fotoğraf seç') : t('Dosya seç')}
          <input hidden type="file" aria-label={t('{ad}: dosya seç', { ad: label })} accept={upload ? 'image/png,image/jpeg,image/webp' : 'image/png,image/jpeg,image/webp,image/gif'} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
        </Button>
        {value && <Button sx={{ minHeight: 44 }} disabled={busy} onClick={() => { setError(''); onChange(''); }}>{t('Görseli kaldır')}</Button>}
      </Stack>
      {error && <FormHelperText error role="alert">{error}</FormHelperText>}
      {value && !(/^http:/.test(value)) && <Box component="img" src={value} alt="" sx={{ maxHeight: 120, maxWidth: '100%', borderRadius: 1, objectFit: 'cover', alignSelf: 'flex-start' }} />}
    </Stack>
  );
}

const VIDEO_MB = 25;

export function AppVideoField({ value, onChange, businessId, onBusy }: { value: string; onChange(v: string): void; businessId: string; onBusy?(busy: boolean): void }) {
  const { api } = useSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (file: File) => {
    setError(file.size > VIDEO_MB * 1024 * 1024 ? t('Video en çok {n} MB olabilir.', { n: VIDEO_MB }) : '');
    if (file.size > VIDEO_MB * 1024 * 1024) return;
    setBusy(true);
    onBusy?.(true);
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      onChange((await api.upload<{ url: string }>(`/mobile-admin/videos?businessId=${businessId}`, form)).url);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button component="label" variant="outlined" sx={{ minHeight: 44 }} disabled={busy}>
          {busy ? t('Yükleniyor…') : value ? t('Videoyu değiştir') : t('Video ekle (isteğe bağlı)')}
          <input hidden type="file" aria-label={t('Video dosyası seç')} accept="video/mp4,video/webm" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
        </Button>
        {value && <Button sx={{ minHeight: 44 }} disabled={busy} onClick={() => { setError(''); onChange(''); }}>{t('Videoyu kaldır')}</Button>}
      </Stack>
      {error ? <FormHelperText error role="alert">{error}</FormHelperText> : <FormHelperText>{t('MP4 ya da WebM, en çok {n} MB. Yazının başında görünür; görsel, video başlamadan önceki kapağı olur.', { n: VIDEO_MB })}</FormHelperText>}
    </Stack>
  );
}
