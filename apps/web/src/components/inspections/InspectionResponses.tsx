/**
 * Şubenin denetime yanıtı ve sonucun imzası (docs/sozlesme/denetim-yaniti.md):
 * şube tamamlanan denetimin maddesine not ve fotoğraf ekler, sonucu şube ve
 * denetimi yapan ayrı ayrı imzalar. Puan değişmez. Panelde ve telefonda aynı.
 */
import AddAPhotoIcon from '@mui/icons-material/AddAPhotoOutlined';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { INSPECTION_INVALIDATE, type InspectionAnswer, type InspectionDetail, type InspectionSignature, pctText, useInspectionMeta } from '../../lib/inspections';
import { useAccountMutation } from '../../lib/queries';
import { shrinkPhoto } from '../../pages/staff/TaskPhotos';
import { ErrorAlert } from '../common';
import { SectionCard } from '../ui';
import { PhotoThumb } from './InspectionFill';
import { SignaturePad, SignatureView } from './SignaturePad';

const tall = { minHeight: 44 };
const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
const MAX_PHOTOS = 10;

/** 409: denetim ya da not bu arada değişti; ekran yenilenir, neden pencerede kalır. */
function useRefreshOnConflict() {
  const qc = useQueryClient();
  return (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: ['inspection'] });
  };
}

function ResponseDialog({ d, a, onClose }: { d: InspectionDetail; a: InspectionAnswer; onClose(): void }) {
  const [opened] = useState(a.response?.updatedAt ?? null);
  const [note, setNote] = useState(a.response?.note ?? '');
  const input = useRef<HTMLInputElement>(null);
  const max = useInspectionMeta().data?.maxPhotosPerAnswer ?? MAX_PHOTOS;
  const onError = useRefreshOnConflict();
  const seen = a.response?.updatedAt ?? null;
  const save = useAccountMutation((api) => api.put(`/inspections/${d.id}/answers/${a.id}/response`, { note: note.trim() || null, expected: seen }), INSPECTION_INVALIDATE);
  const upload = useAccountMutation(async (api, file: File) => {
    const form = new FormData();
    const blob = await shrinkPhoto(file);
    form.append('photo', blob, file.name.replace(/\.\w+$/, '') + (blob === file ? '' : '.jpg'));
    return api.upload(`/inspections/${d.id}/answers/${a.id}/response/photos`, form);
  }, INSPECTION_INVALIDATE);
  const remove = useAccountMutation((api, photoId: string) => api.delete(`/inspections/${d.id}/photos/${photoId}`), INSPECTION_INVALIDATE);
  const photos = a.branchPhotos ?? [];
  const locked = !d.canRespond || (!!a.response && !a.response.canEdit);
  const busy = save.isPending || upload.isPending || remove.isPending;
  const changed = note.trim() !== (a.response?.note ?? '');
  // Kaydın yanıtı yolda kaybolduysa yeniden deneme 409 alır; kayıtlı not yazılanla aynıysa kayıt tamamdır.
  const landed = !changed && save.error instanceof ApiError && save.error.status === 409;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('{sira}. madde: şubenin yanıtı', { sira: a.sortOrder })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2">{a.text}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Yanıt puanı değiştirmez. Puanın yanlış olduğunu düşünüyorsanız denetime itiraz edin.')}
          </Typography>
          {landed && <Alert severity="success">{t('Kaydedildi.')}</Alert>}
          {seen !== opened && !save.isPending && !landed && (
            <Alert severity="warning">{a.response ? t('Bu not bu arada değişti. Şimdiki hâli: {not}', { not: a.response.note }) : t('Bu not bu arada kaldırıldı.')}</Alert>
          )}
          <TextField label={t('Şubenin notu')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={3} fullWidth autoFocus disabled={locked} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <Box role="group" aria-label={t('Şubenin fotoğrafları')}>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t('Fotoğraf seçilince hemen kaydedilir. En çok {n} fotoğraf.', { n: max })}
            </Typography>
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="flex-start">
              {photos.map((p, i) => {
                const label = t('{sira}. madde şube fotoğrafı {n}', { sira: a.sortOrder, n: i + 1 });
                return (
                  <Stack key={p.id} alignItems="center">
                    <PhotoThumb inspectionId={d.id} photoId={p.id} label={label} />
                    {p.canRemove && (
                      <Button size="small" color="error" onClick={() => remove.mutate(p.id, { onError })} disabled={busy} aria-label={t('{label}: kaldır', { label })} sx={tall}>
                        {t('Kaldır')}
                      </Button>
                    )}
                  </Stack>
                );
              })}
              {d.canRespond && photos.length < max && (
                <Button variant="outlined" startIcon={upload.isPending ? <CircularProgress size={16} /> : <AddAPhotoIcon />} disabled={busy} onClick={() => input.current?.click()} sx={tall}>
                  {t('Fotoğraf ekle')}
                </Button>
              )}
            </Stack>
            <input
              ref={input}
              type="file"
              hidden
              accept={PHOTO_TYPES}
              aria-label={t('Şubenin fotoğrafı')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) upload.mutate(file, { onError });
              }}
            />
          </Box>
          <ErrorAlert error={(landed ? null : save.error) ?? upload.error ?? remove.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={tall}>
          {changed ? t('Vazgeç') : t('Kapat')}
        </Button>
        <Button variant="contained" disabled={busy || locked || !changed} onClick={() => save.mutate(undefined, { onSuccess: onClose, onError })} sx={tall}>
          {t('Notu kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Şubenin notu ve fotoğrafları; yalnız gösterir. */
export function BranchResponseView({ d, a }: { d: InspectionDetail; a: InspectionAnswer }) {
  const photos = a.branchPhotos ?? [];
  if (!a.response && !photos.length) return null;
  return (
    <Box role="group" aria-label={t('{sira}. madde: şubenin yanıtı', { sira: a.sortOrder })}>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        <b>{t('Şube')}:</b> {a.response?.note ?? t('fotoğraf ekledi')}
      </Typography>
      {a.response && (
        <Typography variant="caption" color="text.secondary" display="block">
          {[a.response.byName, fmtDateTime(a.response.updatedAt)].join(' · ')}
        </Typography>
      )}
      {photos.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
          {photos.map((p, i) => (
            <PhotoThumb key={p.id} inspectionId={d.id} photoId={p.id} label={t('{sira}. madde şube fotoğrafı {n}', { sira: a.sortOrder, n: i + 1 })} />
          ))}
        </Stack>
      )}
    </Box>
  );
}

/** Şubenin yanıtı ve uygunsuz maddede yanıt düğmesi. */
export function BranchResponse({ d, a }: { d: InspectionDetail; a: InspectionAnswer }) {
  const [open, setOpen] = useState(false);
  const has = !!a.response || !!a.branchPhotos?.length;
  const canOpen = !!d.canRespond && (has || a.passed === false);
  if (!has && !canOpen && !open) return null;
  return (
    <Box sx={{ mt: 1 }}>
      <BranchResponseView d={d} a={a} />
      {canOpen && (
        <Button size="small" onClick={() => setOpen(true)} aria-label={has ? t('{sira}. maddenin yanıtını düzenle', { sira: a.sortOrder }) : t('{sira}. maddeye yanıt ekle', { sira: a.sortOrder })} sx={{ ...tall, ml: -0.5 }}>
          {has ? t('Yanıtı düzenle') : t('Not ya da fotoğraf ekle')}
        </Button>
      )}
      {open && <ResponseDialog d={d} a={a} onClose={() => setOpen(false)} />}
    </Box>
  );
}

export const signerText = (role: InspectionSignature['role']) => (role === 'BRANCH' ? t('Şube adına') : t('Denetimi yapan'));

export function SignatureEntry({ s, scorePct }: { s: InspectionSignature; scorePct: number | null }) {
  return (
    <Box sx={{ minWidth: 0, breakInside: 'avoid' }}>
      <Typography variant="body2" color="text.secondary">
        {signerText(s.role)}
      </Typography>
      {s.strokes.length > 0 && <SignatureView strokes={s.strokes} label={t('{ad} imzası', { ad: s.name })} />}
      <Typography variant="body2" fontWeight={600}>
        {s.name}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        {[fmtDateTime(s.signedAt), !s.strokes.length && t('adıyla onayladı'), s.scorePct !== scorePct && t('imza anındaki puan {puan}', { puan: pctText(s.scorePct) })].filter(Boolean).join(' · ')}
      </Typography>
    </Box>
  );
}

function SignDialog({ d, as, onClose }: { d: InspectionDetail; as: InspectionSignature['role']; onClose(): void }) {
  const [strokes, setStrokes] = useState<number[][]>([]);
  const onError = useRefreshOnConflict();
  const sign = useAccountMutation((api) => api.post(`/inspections/${d.id}/signatures`, strokes.length ? { strokes } : {}), INSPECTION_INVALIDATE);
  return (
    <Dialog open onClose={sign.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Denetim sonucunu imzala')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2">
            {t('{form}: {puan}, {n} uygunsuz madde.', { form: d.formName, puan: pctText(d.scorePct), n: d.failedCount })}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {as === 'BRANCH' ? t('İmza sonucu gördüğünüzü gösterir. İmzadan sonra şubenin notları ve fotoğrafları değiştirilemez.') : t('İmza bu sonucu sizin verdiğinizi gösterir ve geri alınamaz.')}
          </Typography>
          <SignaturePad strokes={strokes} onChange={setStrokes} disabled={sign.isPending} />
          <Typography variant="body2" color="text.secondary">
            {t('Parmağınızla ya da fareyle çizin. Çizmek istemezseniz adınızla onaylayabilirsiniz.')}
          </Typography>
          <ErrorAlert error={sign.error} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {strokes.length > 0 && (
          <Button onClick={() => setStrokes([])} disabled={sign.isPending} sx={{ ...tall, mr: 'auto' }}>
            {t('Temizle')}
          </Button>
        )}
        <Button onClick={onClose} disabled={sign.isPending} sx={tall}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={() => sign.mutate(undefined, { onSuccess: onClose, onError })} disabled={sign.isPending} sx={tall}>
          {strokes.length ? t('İmzala') : t('Çizmeden adımla onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** İmzalar ve imzalama. Eski sunucuda alanlar gelmez, bölüm çizilmez. */
export function InspectionSignatures({ d }: { d: InspectionDetail }) {
  const [signing, setSigning] = useState<InspectionSignature['role'] | null>(null);
  const signatures = d.signatures ?? [];
  if (!signatures.length && !d.canSignAs && !signing) return null;
  return (
    <SectionCard
      title={t('İmzalar')}
      action={
        d.canSignAs ? (
          <Button variant="outlined" onClick={() => setSigning(d.canSignAs!)} sx={tall}>
            {t('Sonucu imzala')}
          </Button>
        ) : undefined
      }
    >
      {signatures.length ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} useFlexGap flexWrap="wrap">
          {signatures.map((s) => (
            <SignatureEntry key={s.id} s={s} scorePct={d.scorePct} />
          ))}
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary">
          {d.canSignAs === 'BRANCH' ? t('Sonucu gördüğünüzü imzayla bildirin. Önce uygunsuz maddelere not ya da fotoğraf ekleyebilirsiniz.') : t('Bu sonuç henüz imzalanmadı.')}
        </Typography>
      )}
      {signing && <SignDialog d={d} as={signing} onClose={() => setSigning(null)} />}
    </SectionCard>
  );
}
