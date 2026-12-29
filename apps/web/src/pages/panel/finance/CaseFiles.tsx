/** İtiraza ya da ekstre yanıtına eklenen kanıt dosyaları: indir, ekle, kendi yüklediğini kaldır. */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { Box, Button, Chip, Stack } from '@mui/material';
import { useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { saveBlob } from '../../../lib/download';
import type { CaseFile } from '../../../lib/partyRelations';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';

const MAX_FILES = 10;

export function CaseFiles({ files, base, uploadQuery = '', canAdd, canRemove, invalidate }: { files: CaseFile[]; base: string; uploadQuery?: string; canAdd: boolean; canRemove: boolean; invalidate: string[] }) {
  const { api } = useSession();
  const me = useAccess().data?.membershipId;
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  const upload = useAccountMutation((a, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return a.upload(`${base}${uploadQuery}`, form);
  }, invalidate);
  const remove = useAccountMutation((a, id: string) => a.delete(`${base}/${id}`), invalidate);
  const open = async (f: CaseFile) => {
    setError(null);
    try {
      const file = await api.download(`${base}/${f.id}`, f.fileName);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {files.map((f) => (
          <Chip
            key={f.id}
            icon={<AttachFileIcon />}
            label={f.fileName}
            title={f.uploadedByName}
            sx={{ maxWidth: '100%' }}
            onClick={() => void open(f)}
            onDelete={canRemove && f.uploadedById === me ? () => remove.mutate(f.id) : undefined}
            aria-label={t('{ad} dosyasını indir', { ad: f.fileName })}
          />
        ))}
        {canAdd && files.length < MAX_FILES && (
          <>
            <Button size="small" startIcon={<AttachFileIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
              {t('Dosya ekle')}
            </Button>
            <input
              ref={input}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,application/pdf"
              aria-label={t('Kanıt dosyası')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) upload.mutate(file);
              }}
            />
          </>
        )}
      </Stack>
      <ErrorAlert error={error ?? upload.error ?? remove.error} />
    </Box>
  );
}
