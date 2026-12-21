/**
 * Profil fotoğrafı (53. aşama): kişinin kendi fotoğrafı. Fotoğraf kişiye aittir
 * (hesaptan bağımsız; bütün işyerlerinde aynı), `/me/avatar` ile yüklenir,
 * değiştirilir ya da kaldırılır. Tarayıcıda ortadan kare kırpılıp küçültülür;
 * sunucu yeniden boyutlandırmaz, en fazla 2 MB JPEG, PNG ya da WebP kabul eder.
 * Personel ekranındaki Profilim (`/m/profil`) ve Hesabım (`/panel/hesabim`,
 * `/m/hesabim`) aynı bileşeni kullanır.
 */
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import { Alert, Avatar, Box, Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { ChangeEvent, useEffect, useRef, useState } from 'react';

import { dsOf } from '../design/ds';
import { initialsOf } from '../lib/personnel';
import { useSession } from '../lib/session';
import { ConfirmDialog, ErrorAlert } from './common';
import { t as translate } from '../i18n';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Seçilen dosya gönderilebilir mi (tür; boyut kırpmadan sonra ayrıca bakılır). */
export function avatarTypeProblem(file: { type: string }): string | null {
  return AVATAR_TYPES.includes(file.type) ? null : translate('Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.');
}

/** Ortadan kare kırpar ve `size` piksele küçültür (JPEG). Tarayıcı desteklemezse dosyanın kendisi. */
export async function squareCrop(file: File, size = 512, quality = 0.85): Promise<Blob> {
  try {
    if (typeof createImageBitmap !== 'function') return file;
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = Math.round((bitmap.width - side) / 2);
    const sy = Math.round((bitmap.height - side) / 2);
    const out = Math.min(size, side);
    const canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** Kişinin kendi fotoğrafı (yetkili indirme, geçici adres). */
export function useMyAvatarUrl(version: string | null | undefined) {
  const { api } = useSession();
  const blob = useQuery({
    queryKey: ['my-avatar', version],
    queryFn: async () => (await api.download('/me/avatar', 'profil.jpg')).blob,
    enabled: !!version,
    staleTime: Infinity,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  return version ? url : null;
}

/** Fotoğraf, açıklama ve yükle / değiştir / kaldır düğmeleri (kaldırma onay ister). */
export function ProfilePhotoEditor({ hint = translate('Yöneticileriniz ve ekip listesinde görünür.') }: { hint?: string }) {
  const { api, user, refreshMe } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const url = useMyAvatarUrl(user?.avatarUpdatedAt);
  const has = !!user?.avatarUpdatedAt;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshMe();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setProblem(null);
    if (!file) return;
    const p = avatarTypeProblem(file);
    if (p) return setProblem(p);
    void (async () => {
      const blob = await squareCrop(file);
      if (blob.size > MAX_AVATAR_BYTES) return setProblem(translate('Fotoğraf en fazla 2 MB olabilir. Daha küçük bir fotoğraf seçin.'));
      const form = new FormData();
      form.append('file', blob, blob === file ? file.name : 'profil.jpg');
      await run(() => api.upload('/me/avatar', form));
    })();
  }

  return (
    <Box component="section" aria-label={translate('Profil fotoğrafı')}>
      <Stack direction="row" spacing={2} alignItems="center">
        <Avatar
          src={url ?? undefined}
          alt={has ? translate('{v} fotoğrafı', { v: user?.fullName ?? '' }) : undefined}
          sx={(t) => ({ width: 88, height: 88, bgcolor: dsOf(t).accentSoft, color: dsOf(t).accent, fontSize: 28, fontWeight: 600 })}
        >
          {initialsOf(user?.fullName ?? '')}
        </Avatar>
        <Box>
          <Typography fontWeight={600}>{user?.fullName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('JPEG, PNG ya da WebP; en fazla 2 MB. Fotoğraf ortadan kare kırpılır.')}{' '}{hint}
          </Typography>
        </Box>
      </Stack>
      {problem && (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {problem}
        </Alert>
      )}
      <ErrorAlert error={confirmRemove ? null : error} />
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
        <Button variant="contained" startIcon={<PhotoCameraIcon />} onClick={() => input.current?.click()} disabled={busy}>
          {has ? translate('Fotoğrafı değiştir') : translate('Fotoğraf yükle')}
        </Button>
        {has && (
          <Button color="error" onClick={() => setConfirmRemove(true)} disabled={busy}>
            {translate('Fotoğrafı kaldır')}
          </Button>
        )}
        <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={pick} data-testid="profil-foto" />
      </Stack>
      <ConfirmDialog
        open={confirmRemove}
        title={translate('Fotoğraf kaldırılsın mı?')}
        text={translate('Profil fotoğrafınız bütün işyerlerinizden kaldırılır; yerine adınızın baş harfleri görünür. İstediğiniz zaman yeniden yükleyebilirsiniz.')}
        confirmLabel={translate('Kaldır')}
        danger
        busy={busy}
        error={error}
        onConfirm={() =>
          void run(() => api.delete('/me/avatar')).then((ok) => {
            if (ok) setConfirmRemove(false);
          })
        }
        onClose={() => {
          setConfirmRemove(false);
          setError(null);
        }}
      />
    </Box>
  );
}
