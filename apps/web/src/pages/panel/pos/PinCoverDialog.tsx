import PhotoIcon from '@mui/icons-material/PhotoOutlined';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { useSession } from '../../../lib/session';
import { LOGO_ACCEPT } from '../settings/BusinessLogo';

export function PinCoverButton({ branch }: { branch: { id: string; name: string } }) {
  const [open, setOpen] = useState(false);
  const { accountId } = useSession();
  return <>
    <Button startIcon={<PhotoIcon />} onClick={() => setOpen(true)}>{t('PIN ekranı fotoğrafı')}</Button>
    {open && <PinCoverDialog key={accountId + '/' + branch.id} branch={branch} close={() => setOpen(false)} />}
  </>;
}

function PinCoverDialog({ branch, close }: { branch: { id: string; name: string }; close(): void }) {
  const { api, accountId } = useSession();
  const path = `/pos/terminal/branches/${branch.id}/pin-cover`;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null | undefined>();
  const [problem, setProblem] = useState('');
  const [url, setUrl] = useState('');
  const current = useQuery({
    queryKey: ['pin-cover', accountId, branch.id],
    queryFn: async () => (await api.download(path, 'pin-cover')).blob,
    gcTime: 0,
  });
  const preview = file === undefined ? current.data : file;
  useEffect(() => {
    if (!preview?.size) { setUrl(''); return; }
    const src = URL.createObjectURL(preview);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [preview]);
  const save = useMutation({
    mutationFn: async (photo: File | null) => {
      if (!photo) return api.delete<void>(path);
      const form = new FormData();
      form.append('file', photo);
      return api.upload<void>(path, form);
    },
    onSuccess: close,
  });
  function select(photo: File | null) {
    save.reset();
    setProblem('');
    if (photo && (!LOGO_ACCEPT.split(',').includes(photo.type) || !photo.size || photo.size > 5 * 1024 * 1024)) {
      setProblem(t('PNG, JPEG veya WebP biçiminde en fazla 5 MB bir fotoğraf seçin.'));
      setFile(undefined);
      return;
    }
    setFile(photo);
  }
  return <Dialog open fullWidth maxWidth="sm" onClose={save.isPending ? undefined : close}>
    <DialogTitle>{t('PIN ekranı fotoğrafı')} · {branch.name}</DialogTitle>
    <DialogContent>
      <Stack spacing={2}>
        <Typography variant="body2">{t('Bu fotoğraf şubenin tüm eşleşmiş kasalarında, PIN girişinde görünür. İşletme logosunu İşletmeler sayfasından değiştirebilirsiniz.')}</Typography>
        <ErrorAlert error={current.error ?? save.error} />
        {problem && <Alert severity="error">{problem}</Alert>}
        <Box sx={{ aspectRatio: '16 / 9', display: 'grid', placeItems: 'center', bgcolor: 'action.hover', borderRadius: 2, overflow: 'hidden', position: 'relative' }}>
          {url ? <Box component="img" src={url} alt={t('PIN ekranı fotoğrafı')}
            sx={{ width: '100%', height: '100%', position: 'absolute', objectFit: 'cover' }}
            onError={() => setProblem(t('Fotoğraf okunamadı. Başka bir fotoğraf seçin.'))} />
            : <Typography color="text.secondary">{current.isPending ? t('Yükleniyor…') : t('Varsayılan görünüm')}</Typography>}
        </Box>
        <Typography variant="body2" color="text.secondary">{t('PNG, JPEG veya WebP · En fazla 5 MB ve 24 megapiksel')}</Typography>
        <Stack direction="row" spacing={1}>
          <input ref={input} type="file" accept={LOGO_ACCEPT} hidden onChange={e => {
            const photo = e.target.files?.[0];
            e.target.value = '';
            if (photo) select(photo);
          }} />
          <Button variant="outlined" onClick={() => input.current?.click()} disabled={save.isPending}>{t('Fotoğraf seç')}</Button>
          {!!current.data?.size && file !== null && <Button color="error" disabled={save.isPending} onClick={() => select(null)}>{t('Fotoğrafı kaldır')}</Button>}
        </Stack>
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={save.isPending}>{t('Vazgeç')}</Button>
      <Button variant="contained" disabled={file === undefined || !!problem || save.isPending} onClick={() => file !== undefined && save.mutate(file)}>{t('Kaydet')}</Button>
    </DialogActions>
  </Dialog>;
}
