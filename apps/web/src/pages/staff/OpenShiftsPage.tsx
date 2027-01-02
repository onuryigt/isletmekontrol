import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { StaffOpenShift } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { availabilityWarning, staffOpenShiftStatus } from '../../lib/availability';
import { fmtDateTime, fmtLongDay, fmtShiftRange, timeOf } from '../../lib/format';
import { OPEN_SHIFT_INVALIDATE, useAccountMutation, useAvailableOpenShifts } from '../../lib/queries';
import { openShiftSummary, summaryText, whenText } from './openShiftInsights';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

const title = (o: { startsAt: string; endsAt: string }) => `${fmtLongDay(o.startsAt)} ${timeOf(o.startsAt)}–${timeOf(o.endsAt)}`;

/** Bir açık vardiya: başvur, başvuruyu geri çek ya da sonucu. */
function OpenShiftCard({ item, highlighted, onApply }: { item: StaffOpenShift; highlighted: boolean; onApply(o: StaffOpenShift): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  const withdraw = useAccountMutation((api, _v: void) => api.post(`/open-shifts/${item.id}/withdraw`), OPEN_SHIFT_INVALIDATE);
  const status = staffOpenShiftStatus(item);
  const live = item.state === 'OPEN';
  const applied = item.myApplication?.status === 'APPLIED';
  const warning = live ? availabilityWarning(item.availability) : null;

  return (
    <Card
      ref={ref}
      component="section"
      aria-label={t('{title} açık vardiya', { title: title(item) })}
      sx={{ borderWidth: highlighted ? 2 : 1, borderStyle: 'solid', borderColor: highlighted ? 'primary.main' : 'divider' }}
    >
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {fmtLongDay(item.startsAt)}
          </Typography>
          {status && <Chip size="small" color={status.color} label={status.label} />}
        </Stack>
        <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>
          <Typography variant="h6" component="p">
            {timeOf(item.startsAt)} – {timeOf(item.endsAt)}
          </Typography>
          <Typography color="text.secondary" sx={{ alignSelf: 'center' }}>
            {item.branchName}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {whenText(item)}
        </Typography>
        {item.note && (
          <Typography variant="body2" color="text.secondary">
            {item.note}
          </Typography>
        )}
        {item.myApplication?.note && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {t('Notunuz: “{not}”', { not: item.myApplication.note ?? '' })}
          </Typography>
        )}
        {live && item.conflict && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {applied ? item.conflict : t('Başvuramazsınız: {conflict}', { conflict: item.conflict })}
          </Alert>
        )}
        {warning && (
          <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>
            {warning}
          </Typography>
        )}
        {status?.label === 'Size verildi' && (
          <Button size="small" component={RouterLink} to="/m/vardiya" sx={{ mt: 0.5, px: 0 }}>
            {t('Vardiyamda gör')}
          </Button>
        )}
        {item.myApplication?.decidedAt && !live && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {t('Sonuç:')}{' '}{fmtDateTime(item.myApplication.decidedAt)}
          </Typography>
        )}
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={withdraw.error} />
        </Box>
        {live && (applied || item.canApply || !!item.conflict) && (
          <Stack direction="row" justifyContent="flex-end">
            {applied ? (
              <Button onClick={() => withdraw.mutate()} disabled={withdraw.isPending}>
                {t('Başvuruyu geri çek')}
              </Button>
            ) : (
              <Button variant="contained" onClick={() => onApply(item)} disabled={!item.canApply}>
                {t('Başvur')}
              </Button>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

function ApplyDialog({ item, onClose }: { item: StaffOpenShift; onClose(): void }) {
  const [note, setNote] = useState('');
  const apply = useAccountMutation((api, body: { note?: string }) => api.post(`/open-shifts/${item.id}/apply`, body), OPEN_SHIFT_INVALIDATE);
  const warning = availabilityWarning(item.availability);
  return (
    <Dialog open onClose={apply.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Açık vardiyaya başvur')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {fmtShiftRange(item)} · {item.branchName}.{' '}{t('Yönetici başvuranlardan birini seçer; seçilirseniz vardiya planınıza yazılır ve size bildirim gelir.')}
        </DialogContentText>
        {warning && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {warning}
          </Alert>
        )}
        <ErrorAlert error={apply.error} />
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={2}
          label={t('Not (isteğe bağlı)')}
          placeholder={t('Ör. 18:00\'den sonra gelebilirim')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 200 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={apply.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={apply.isPending} onClick={() => apply.mutate(note.trim() ? { note: note.trim() } : {}, { onSuccess: onClose })}>
          {t('Başvur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Personel (V1, mobil web): çalıştığı şubelerdeki başvuruya açık vardiyalar
 * ve son 30 günde başvurduklarının sonucu. `?id=` (bildirimden) o vardiyayı
 * öne alır ve çerçeveler.
 */
export function OpenShiftsPage() {
  const [search] = useSearchParams();
  const focusId = search.get('id') ?? undefined;
  const list = useAvailableOpenShifts();
  const [applying, setApplying] = useState<StaffOpenShift | null>(null);
  const all = list.data ?? [];
  const focusFirst = (items: StaffOpenShift[]) => (focusId ? [...items.filter((o) => o.id === focusId), ...items.filter((o) => o.id !== focusId)] : items);
  const open = focusFirst(all.filter((o) => o.state === 'OPEN'));
  const done = focusFirst(all.filter((o) => o.state !== 'OPEN').sort((a, b) => b.startsAt.localeCompare(a.startsAt)));
  const focusMissing = !!focusId && list.isSuccess && !all.some((o) => o.id === focusId);
  const summary = list.isSuccess ? summaryText(openShiftSummary(all)) : null;

  return (
    <StaffShell title={t('Açık vardiyalar')}>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t('Yöneticinin yayınladığı, henüz kimseye verilmemiş vardiyalar. Başvurun; yönetici başvuranlardan birini seçer.')}
      </Typography>
      <ErrorAlert error={list.error} />
      {summary && (
        <Typography aria-label={t('Açık vardiya özeti')} fontWeight={600} sx={{ mb: 2 }}>
          {summary}
        </Typography>
      )}
      {focusMissing && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Bu açık vardiya artık listede yok.')}
        </Alert>
      )}
      {list.isPending ? (
        <Loading />
      ) : (
        <>
          {open.length === 0 ? (
            <EmptyState title={t('Başvuruya açık vardiya yok')} text={t('Yöneticiniz açık vardiya yayınlayınca burada görünür ve size bildirim gelir.')} />
          ) : (
            <Stack spacing={1.5}>
              {open.map((o) => (
                <OpenShiftCard key={o.id} item={o} highlighted={o.id === focusId} onApply={setApplying} />
              ))}
            </Stack>
          )}
          {done.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
                {t('Sonuçlananlar')}
              </Typography>
              <Stack spacing={1.5}>
                {done.map((o) => (
                  <OpenShiftCard key={o.id} item={o} highlighted={o.id === focusId} onApply={setApplying} />
                ))}
              </Stack>
            </Box>
          )}
          <Button component={RouterLink} to="/m/musaitlik" sx={{ mt: 2 }}>
            {t('Müsaitliğimi düzenle')}
          </Button>
        </>
      )}
      {applying && <ApplyDialog item={applying} onClose={() => setApplying(null)} />}
    </StaffShell>
  );
}
