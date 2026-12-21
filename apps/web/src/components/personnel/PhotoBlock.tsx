/** Kişinin fotoğrafı: yetkili yönetici ya da kişinin kendisi yükler, değiştirir ya da kaldırır. */
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import { Avatar, Box, Button, Stack, Typography } from '@mui/material';
import { ChangeEvent, useRef } from 'react';

import { dsOf } from '../../design/ds';
import { initialsOf, PROFILE_INVALIDATE, usePersonPhoto } from '../../lib/personnel';
import { useAccountMutation } from '../../lib/queries';
import { shrinkPhoto } from '../../pages/staff/TaskPhotos';
import { ErrorAlert } from '../common';
import { t as translate } from '../../i18n';

export function PhotoBlock({ id, name, hasPhoto, canManage, version }: { id: string; name: string; hasPhoto: boolean; canManage: boolean; version: unknown }) {
  const url = usePersonPhoto(hasPhoto ? `/personnel/people/${id}/photo` : null, version);
  const input = useRef<HTMLInputElement>(null);
  const invalidate = [...PROFILE_INVALIDATE, 'personnel-photo'];
  const upload = useAccountMutation(async (api, file: File) => {
    const form = new FormData();
    const blob = await shrinkPhoto(file, 800, 0.85);
    form.append('file', blob, blob === file ? file.name : 'foto.jpg');
    return api.upload(`/personnel/people/${id}/photo`, form);
  }, invalidate);
  const remove = useAccountMutation<void>((api) => api.delete(`/personnel/people/${id}/photo`), invalidate);
  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) upload.mutate(file);
  }
  return (
    <Box>
      <Stack direction="row" spacing={2} alignItems="center">
        <Avatar
          src={url ?? undefined}
          alt={hasPhoto ? translate('{name} fotoğrafı', { name }) : undefined}
          sx={(t) => ({ width: 72, height: 72, bgcolor: dsOf(t).accentSoft, color: dsOf(t).accent, fontSize: 24, fontWeight: 600 })}
        >
          {initialsOf(name)}
        </Avatar>
        <Box>
          <Typography variant="body2" color="text.secondary">
            {hasPhoto ? translate('Fotoğraf yüklü.') : translate('Fotoğraf yok.')}
          </Typography>
          {canManage && (
            <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
              <Button size="small" startIcon={<PhotoCameraIcon />} onClick={() => input.current?.click()} disabled={upload.isPending}>
                {hasPhoto ? translate('Fotoğrafı değiştir') : translate('Fotoğraf yükle')}
              </Button>
              {hasPhoto && (
                <Button size="small" color="error" onClick={() => remove.mutate()} disabled={remove.isPending}>
                  {translate('Kaldır')}
                </Button>
              )}
              <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={pick} data-testid="ozluk-foto" />
            </Stack>
          )}
        </Box>
      </Stack>
      <ErrorAlert error={upload.error ?? remove.error} />
    </Box>
  );
}
