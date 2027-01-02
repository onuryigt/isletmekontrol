/**
 * Denetimi doldurma: telefonda ve panelde aynı ekran. Sorular bölümlere
 * göre gelir; her yanıt anında kaydedilir ve puan yeniden hesaplanır.
 * Fotoğraf ve not zorunluluğu sorunun yanında gösterilir; eksik varken
 * denetim tamamlanmaz, eksikler listelenir ve ilgili soruya gidilir.
 */
import AddAPhotoIcon from '@mui/icons-material/AddAPhotoOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import {
  type Gap,
  groupBySection,
  type InspectionAnswer,
  type InspectionDetail,
  type LiveScore,
  pctText,
  rangeText,
  useInspectionMeta,
} from '../../lib/inspections';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { shrinkPhoto } from '../../pages/staff/TaskPhotos';
import { readDecimal } from '../../lib/numberInput';
import { ErrorAlert } from '../common';
import { Meter, StatusBadge } from '../ui';
import { currentLocale, t as translate } from '../../i18n';

const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
/** Sınırı bildirmeyen eski sunucunun kabul ettiği fotoğraf. */
const OLD_MAX_PHOTOS = 4;
/** Yanıtlarken yalnızca denetimin kendisi ve listeler yenilenir. */
const FILL_INVALIDATE = ['inspection', 'inspections', 'inspection-my'];

interface GapRow {
  answerId: string;
  sortOrder: number;
  text: string;
  gap: Gap;
  gapText: string;
}

function usePhoto(inspectionId: string, photoId: string) {
  const { api, accountId } = useSession();
  const blob = useQuery({
    queryKey: ['inspection-photo', accountId, photoId],
    queryFn: async () => (await api.download(`/inspections/${inspectionId}/photos/${photoId}`, 'foto.jpg')).blob,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') return;
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  return { url, loading: blob.isPending };
}

export function PhotoThumb({ inspectionId, photoId, label, onRemove }: { inspectionId: string; photoId: string; label: string; onRemove?: () => void }) {
  const { url, loading } = usePhoto(inspectionId, photoId);
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ position: 'relative', width: 72, height: 72 }}>
      <ButtonBase onClick={() => setOpen(true)} aria-label={translate('{label}: büyüt', { label })} sx={{ width: 72, height: 72, borderRadius: 1.5, overflow: 'hidden', bgcolor: 'action.hover' }}>
        {loading ? <CircularProgress size={18} /> : url ? <img src={url} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Typography variant="caption">{translate('Fotoğraf')}</Typography>}
      </ButtonBase>
      {onRemove && (
        <IconButton size="small" aria-label={translate('{label}: kaldır', { label })} onClick={onRemove} sx={{ position: 'absolute', top: -10, right: -10, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md">
        <DialogContent sx={{ p: 1 }}>{url && <img src={url} alt={label} style={{ maxWidth: '100%', maxHeight: '80vh', display: 'block' }} />}</DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{translate('Kapat')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** Canlı puan: yüzde, yanıtlanan, kritik ve eşik. */
export function LiveScoreCard({ live, passPct }: { live: LiveScore; passPct: number }) {
  return (
    <Card component="section" aria-label={translate('Anlık puan')} sx={{ p: 2 }}>
      <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Box>
          <Typography variant="caption" color="text.secondary">
            {translate('Anlık puan')}
          </Typography>
          <Typography sx={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{pctText(live.pct)}</Typography>
          <Typography variant="caption" color="text.secondary">
            {translate('{alinan} / {olasi} puan · geçme eşiği %{esik}', { alinan: live.earned.toLocaleString(currentLocale(), { maximumFractionDigits: 2 }), olasi: live.possible.toLocaleString(currentLocale(), { maximumFractionDigits: 2 }), esik: passPct })}
          </Typography>
        </Box>
        <Stack spacing={0.75} alignItems="flex-end">
          {live.criticalFailed > 0 ? (
            <StatusBadge status="critical" label={translate('{criticalFailed} kritik uygunsuzluk', { criticalFailed: live.criticalFailed })} />
          ) : live.answered === 0 ? (
            <StatusBadge status="ontrack" label={translate('Henüz yanıt yok')} />
          ) : live.wouldPass ? (
            <StatusBadge status="ahead" label={translate('Şu an geçiyor')} />
          ) : (
            <StatusBadge status="behind" label={translate('Şu an eşiğin altında')} />
          )}
          <Typography variant="caption" color="text.secondary">
            {translate('{n} uygunsuz madde', { n: live.failedCount })}
          </Typography>
        </Stack>
      </Stack>
      <Box sx={{ mt: 1.5 }}>
        <Meter value={live.answered} max={live.total} label={translate('{answered} / {total} soru yanıtlandı', { answered: live.answered, total: live.total })} height={6} />
        <Typography variant="caption" color="text.secondary">
          {translate('{answered} / {total} soru yanıtlandı', { answered: live.answered, total: live.total })}
        </Typography>
      </Box>
    </Card>
  );
}

function QuestionCard({ inspectionId, a, highlight }: { inspectionId: string; a: InspectionAnswer; highlight: boolean }) {
  const label = translate('{n}. soru', { n: a.sortOrder });
  const [number, setNumber] = useState(a.number === null ? '' : String(a.number).replace('.', ','));
  const [text, setText] = useState(a.textValue ?? '');
  const [note, setNote] = useState(a.note ?? '');
  const [showNote, setShowNote] = useState(!!a.note || (a.noteOnFail && a.passed === false));
  const [numberError, setNumberError] = useState<string | null>(null);
  const maxPhotos = useInspectionMeta().data?.maxPhotosPerAnswer ?? OLD_MAX_PHOTOS;
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.patch(`/inspections/${inspectionId}/answers/${a.id}`, body), FILL_INVALIDATE);
  const upload = useAccountMutation(async (api, file: File) => {
    const form = new FormData();
    const blob = await shrinkPhoto(file);
    form.append('photo', blob, file.name.replace(/\.\w+$/, '') + (blob === file ? '' : '.jpg'));
    return api.upload(`/inspections/${inspectionId}/answers/${a.id}/photos`, form);
  }, FILL_INVALIDATE);
  const remove = useAccountMutation((api, photoId: string) => api.delete(`/inspections/${inspectionId}/photos/${photoId}`), FILL_INVALIDATE);

  useEffect(() => {
    if (a.noteOnFail && a.passed === false) setShowNote(true);
  }, [a.noteOnFail, a.passed]);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [highlight]);

  const busy = save.isPending;
  const choice = a.na ? 'na' : a.answerType === 'YES_NO' ? (a.yes === null ? null : a.yes ? 'yes' : 'no') : a.answerType === 'SCALE' ? (a.scale === null ? null : String(a.scale)) : null;
  const pick = (v: string | null) => {
    if (v === null) return;
    if (v === 'na') return save.mutate({ na: true });
    if (a.answerType === 'YES_NO') return save.mutate({ yes: v === 'yes' });
    return save.mutate({ scale: Number(v) });
  };
  const saveNumber = () => {
    if (!number.trim()) return;
    const n = readDecimal(number, 4);
    if (n === null) return setNumberError(translate('Sayı girin (ör. 3,5).'));
    setNumberError(null);
    if (n !== a.number || !a.answered || a.na) save.mutate({ number: n });
  };
  const saveText = () => {
    const t = text.trim();
    if (t && t !== (a.textValue ?? '')) save.mutate({ textValue: t });
  };
  const saveNote = () => {
    const t = note.trim();
    if (t !== (a.note ?? '')) save.mutate({ note: t || null });
  };
  const photoNeeded = a.photoRule === 'ALWAYS' || (a.photoRule === 'ON_FAIL' && a.passed === false);
  const tone = a.passed === false ? 'error.main' : highlight ? 'warning.main' : 'divider';

  return (
    <Card ref={ref} component="article" aria-label={label} variant="outlined" sx={{ p: 2, borderColor: tone, borderWidth: a.passed === false || highlight ? 2 : 1 }}>
      <Stack spacing={1.25}>
        <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
          <Box>
            <Typography sx={{ fontWeight: 600 }}>
              {a.sortOrder}. {a.text}
            </Typography>
            {a.guidance && (
              <Typography variant="body2" color="text.secondary">
                {a.guidance}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {a.answerType === 'TEXT' ? translate('Puansız') : translate('Ağırlık {weight}', { weight: a.weight })}
              {a.answerType === 'NUMBER' && translate(' · Uygun aralık: {rangeText}', { rangeText: rangeText(a.numberMin, a.numberMax, a.numberUnit) })}
              {a.photoRule === 'ALWAYS' && translate(' · Fotoğraf zorunlu')}
              {a.photoRule === 'ON_FAIL' && translate(' · Uygunsuzsa fotoğraf')}
              {a.noteOnFail && translate(' · Uygunsuzsa not')}
              {a.previousPassed === false && translate(' · Önceki denetimde uygunsuzdu')}
            </Typography>
          </Box>
          <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
            {a.critical && <StatusBadge status="critical" label={translate('Kritik')} />}
            {a.answered && a.passed === false && <StatusBadge status="behind" label={translate('Uygunsuz')} />}
            {a.answered && a.passed === true && <StatusBadge status="ahead" label={translate('Uygun')} />}
          </Stack>
        </Stack>

        {(a.answerType === 'YES_NO' || a.answerType === 'SCALE') && (
          <ToggleButtonGroup exclusive size="medium" value={choice} onChange={(_, v: string | null) => pick(v)} disabled={busy} aria-label={translate('{label} yanıtı', { label })} sx={{ flexWrap: 'wrap' }}>
            {a.answerType === 'YES_NO'
              ? [
                  <ToggleButton key="yes" value="yes" sx={{ minWidth: 88 }}>
                    {translate('Evet')}
                  </ToggleButton>,
                  <ToggleButton key="no" value="no" sx={{ minWidth: 88 }}>
                    {translate('Hayır')}
                  </ToggleButton>,
                ]
              : [1, 2, 3, 4, 5].map((n) => (
                  <ToggleButton key={n} value={String(n)} aria-label={translate('{n} puan', { n })} sx={{ minWidth: 48 }}>
                    {n}
                  </ToggleButton>
                ))}
            {a.allowNa && (
              <ToggleButton value="na" sx={{ minWidth: 110 }}>
                {translate('Uygulanmaz')}
              </ToggleButton>
            )}
          </ToggleButtonGroup>
        )}
        {a.answerType === 'SCALE' && (
          <Typography variant="caption" color="text.secondary">
            {translate('1 çok kötü, 5 çok iyi; 3 ve üstü uygun sayılır.')}
          </Typography>
        )}
        {a.answerType === 'NUMBER' && (
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <TextField
              size="small"
              label={translate('Ölçülen değer')}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              onBlur={saveNumber}
              onKeyDown={(e) => e.key === 'Enter' && saveNumber()}
              error={!!numberError}
              helperText={numberError ?? undefined}
              disabled={busy || a.na}
              slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('{label} değeri', { label }) }, input: { endAdornment: a.numberUnit ? <Typography variant="body2">{a.numberUnit}</Typography> : undefined } }}
              sx={{ maxWidth: 200 }}
            />
            {a.allowNa && (
              <Button size="small" aria-pressed={!!a.na} variant={a.na ? 'contained' : 'outlined'} onClick={() => save.mutate(a.na ? { clear: true } : { na: true })} disabled={busy} sx={{ mt: 0.5 }}>
                {translate('Uygulanmaz')}
              </Button>
            )}
          </Stack>
        )}
        {a.answerType === 'TEXT' && (
          <Stack spacing={1}>
            <TextField
              size="small"
              label={translate('Yanıt')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={saveText}
              disabled={busy || a.na}
              multiline
              minRows={2}
              fullWidth
              slotProps={{ htmlInput: { maxLength: 1000, 'aria-label': translate('{label} yanıtı', { label }) } }}
            />
            {a.allowNa && (
              <Box>
                <Button size="small" aria-pressed={!!a.na} variant={a.na ? 'contained' : 'outlined'} onClick={() => save.mutate(a.na ? { clear: true } : { na: true })} disabled={busy}>
                  {translate('Uygulanmaz')}
                </Button>
              </Box>
            )}
          </Stack>
        )}

        {showNote ? (
          <TextField
            size="small"
            label={a.noteOnFail && a.passed === false ? translate('Not (uygunsuz madde için zorunlu)') : translate('Not')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={saveNote}
            multiline
            minRows={2}
            fullWidth
            error={a.gap === 'NOTE'}
            slotProps={{ htmlInput: { maxLength: 1000, 'aria-label': translate('{label} notu', { label }) } }}
          />
        ) : (
          <Box>
            <Button size="small" onClick={() => setShowNote(true)}>
              {translate('Not ekle')}
            </Button>
          </Box>
        )}

        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          {a.photos.map((p, i) => (
            <PhotoThumb key={p.id} inspectionId={inspectionId} photoId={p.id} label={translate('{label} fotoğraf {v}', { label, v: i + 1 })} onRemove={() => remove.mutate(p.id)} />
          ))}
          {a.photos.length < maxPhotos && (
            <Button
              size="small"
              variant={photoNeeded && a.photos.length === 0 ? 'contained' : 'outlined'}
              color={photoNeeded && a.photos.length === 0 ? 'warning' : 'primary'}
              startIcon={upload.isPending ? <CircularProgress size={16} /> : <AddAPhotoIcon />}
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {photoNeeded && a.photos.length === 0 ? translate('Fotoğraf çek (zorunlu)') : translate('Fotoğraf ekle')}
            </Button>
          )}
          <input
            ref={input}
            type="file"
            hidden
            accept={PHOTO_TYPES}
            capture="environment"
            aria-label={translate('{label} fotoğrafı', { label })}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
          {a.answered && (
            <Button size="small" color="inherit" onClick={() => save.mutate({ clear: true })} disabled={busy} sx={{ ml: 'auto' }}>
              {translate('Yanıtı temizle')}
            </Button>
          )}
        </Stack>
        {a.gap && a.answered && (
          <Typography variant="caption" color="warning.main">
            {translate('Eksik:')}{' '}{a.gapText}
          </Typography>
        )}
        <ErrorAlert error={save.error ?? upload.error ?? remove.error} />
      </Stack>
    </Card>
  );
}

/**
 * Denetimi doldurma ekranı. `onCompleted` tamamlanınca çağrılır; panel
 * ayrıntıyı, telefon listeyi gösterir.
 */
export function InspectionFill({ inspection, onCompleted }: { inspection: InspectionDetail; onCompleted?: (r: { scorePct: number | null; passed: boolean; taskId: string | null }) => void }) {
  const [confirm, setConfirm] = useState(false);
  const [summary, setSummary] = useState(inspection.summary ?? '');
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const complete = useAccountMutation(
    (api, body: { summary: string | null }) => api.post<{ scorePct: number | null; passed: boolean; criticalFailed: number; failedCount: number; taskId: string | null }>(`/inspections/${inspection.id}/complete`, body),
    ['inspection', 'inspections', 'inspection-my', 'inspection-report', 'inspection-schedules', 'inspection-forms', 'tasks'],
  );
  const groups = groupBySection(inspection.answers);
  const missing = inspection.answers.filter((a) => a.gap);
  const live = inspection.live;

  const submit = () =>
    complete.mutate(
      { summary: summary.trim() || null },
      {
        onSuccess: (r) => {
          setConfirm(false);
          onCompleted?.(r);
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'INSPECTION_INCOMPLETE') {
            setConfirm(false);
            setGaps(((e.details as { gaps?: GapRow[] } | undefined)?.gaps ?? []) as GapRow[]);
          }
        },
      },
    );

  return (
    <Stack spacing={2}>
      <LiveScoreCard live={live} passPct={inspection.passPct} />
      {gaps.length > 0 && (
        <Alert severity="warning" role="alert">
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {translate('Denetim tamamlanamadı: {n} soruda eksik var.', { n: gaps.length })}
          </Typography>
          <Stack component="ul" sx={{ m: 0, pl: 2.5 }}>
            {gaps.map((g) => (
              <li key={g.answerId}>
                <Button size="small" onClick={() => setFocus(g.answerId)} sx={{ textAlign: 'left', p: 0, minWidth: 0 }}>
                  {translate('{n}. soru', { n: g.sortOrder })}{' '}{g.gapText}
                </Button>
              </li>
            ))}
          </Stack>
        </Alert>
      )}
      {groups.map((g) => {
        const sec = inspection.sections.find((s) => s.name === g.name);
        return (
          <Box key={g.name} component="section" aria-label={g.name}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>
                {g.name}
              </Typography>
              {sec && (
                <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {sec.answered} / {sec.total} · {pctText(sec.pct)}
                </Typography>
              )}
            </Stack>
            <Stack spacing={1.5}>
              {g.rows.map((a) => (
                <QuestionCard key={a.id} inspectionId={inspection.id} a={a} highlight={focus === a.id} />
              ))}
            </Stack>
          </Box>
        );
      })}
      <Card variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <TextField label={translate('Genel not (isteğe bağlı)')} value={summary} onChange={(e) => setSummary(e.target.value)} multiline minRows={2} fullWidth slotProps={{ htmlInput: { maxLength: 2000 } }} />
          {missing.length > 0 && (
            <Typography variant="body2" color="text.secondary">
              {translate('{n} soruda eksik var; tamamlamadan önce yanıtlayın.', { n: missing.length })}
            </Typography>
          )}
          <ErrorAlert error={complete.error instanceof ApiError && complete.error.code === 'INSPECTION_INCOMPLETE' ? null : complete.error} />
          <Box>
            <Button variant="contained" size="large" onClick={() => setConfirm(true)} disabled={complete.isPending}>
              {translate('Denetimi tamamla')}
            </Button>
          </Box>
        </Stack>
      </Card>
      <Dialog open={confirm} onClose={complete.isPending ? undefined : () => setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Denetim tamamlansın mı?')}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography variant="body2">
              {translate('Puan:')}{' '}<strong>{pctText(live.pct)}</strong>{' '}{translate('(eşik %{n})', { n: inspection.passPct })} · {live.criticalFailed > 0 ? translate('kritik uygunsuzluk var, denetim başarısız sayılacak') : live.wouldPass ? translate('denetim geçiyor') : translate('denetim eşiğin altında kalıyor')}.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {translate('Tamamlandıktan sonra yanıtlar değiştirilemez; yalnızca işletme ya da hesap düzeyindeki yönetici gerekçeyle yeniden açabilir.')}
              {live.failedCount > 0 && inspection.answers.length > 0 ? translate(' Uygunsuz maddeler için düzeltici görev açılabilir.') : ''}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)} disabled={complete.isPending}>{translate('Vazgeç')}</Button>
          <Button variant="contained" onClick={submit} disabled={complete.isPending}>
            {translate('Tamamla')}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
