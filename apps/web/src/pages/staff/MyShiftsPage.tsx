import { Alert, Box, Button, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { useEffect, useMemo, useRef } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { Shift, ShiftRequest } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { addDays, dayKey, fmtDateTime, fmtLongDay, startOfWeek, SHIFT_REQUEST_STATUS, SHIFT_REQUEST_TYPE_LABEL, timeOf, upcomingRange } from '../../lib/format';
import { can } from '../../lib/permissions';
import { openShiftCount } from '../../lib/availability';
import { SHIFT_REQUEST_INVALIDATE, useAccountMutation, useAvailableOpenShifts, useMyShiftRequests, useShifts } from '../../lib/queries';
import { crossBranchText, expiryText, isOpen, requestSummary } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { hoursText, nextShift, shiftMinutes, untilText, weekTotals } from './myShiftInsights';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

/**
 * Vardiyayı onaylama (42. aşama): kişi vardiyasını gördüğünü bildirir.
 * Saat ya da şube değişirse onay kendiliğinden kalkar ve yeniden istenir.
 */
function ConfirmShift({ shift }: { shift: Shift }) {
  const confirm = useAccountMutation((x, id: string) => x.post(`/shifts/${id}/confirm`), ['shifts', 'attendance-me']);
  const label = `${fmtLongDay(shift.startsAt)} ${timeOf(shift.startsAt)}`;
  if (shift.confirmedAt) {
    return <Chip size="small" color="success" variant="outlined" label={t('Onayladınız')} aria-label={t('{label} vardiyasını onayladınız', { label })} sx={{ mt: 0.5, mr: 1 }} />;
  }
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', mr: 1 }}>
      <Button size="small" variant="outlined" onClick={() => confirm.mutate(shift.id)} disabled={confirm.isPending} aria-label={t('{label} vardiyasını onayla', { label })} sx={{ mt: 0.5 }}>
        {t('Vardiyayı onayla')}
      </Button>
      <ErrorAlert error={confirm.error} />
    </Box>
  );
}

/** Bildirimden gelinen talebin kartı görünür olsun. */
function useScrollIntoView(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [active]);
  return ref;
}

const frame = (highlighted: boolean) => ({ borderWidth: highlighted ? 2 : 1, borderStyle: 'solid', borderColor: highlighted ? 'primary.main' : 'divider' });

/** İş arkadaşından gelen takas/devir teklifi: kabul et ya da geri çevir. */
function IncomingOffer({ request, highlighted }: { request: ShiftRequest; highlighted: boolean }) {
  const ref = useScrollIntoView(highlighted);
  const respond = useAccountMutation((api, accept: boolean) => api.post(`/shift-requests/${request.id}/respond`, { accept }), SHIFT_REQUEST_INVALIDATE);
  return (
    <Card ref={ref} component="section" aria-label={t('{requesterName} teklifi', { requesterName: request.requesterName })} sx={frame(highlighted)}>
      <CardContent>
        <Typography fontWeight={700}>
          {request.requesterName} · {SHIFT_REQUEST_TYPE_LABEL[request.type]}
        </Typography>
        <Typography sx={{ mt: 0.5 }}>{requestSummary(request, 'IN')}</Typography>
        {request.note && (
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            “{request.note}”
          </Typography>
        )}
        {expiryText(request) && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {expiryText(request)}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {request.crossBranch
            ? t('Kabul ederseniz iki şubenin yöneticisinin onayına gider; ikisi de onaylayınca plan değişir.')
            : t('Kabul ederseniz yöneticinin onayına gider; onaylanınca plan değişir.')}
        </Typography>
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={respond.error} />
        </Box>
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={() => respond.mutate(false)} disabled={respond.isPending}>
            {t('Geri çevir')}
          </Button>
          <Button variant="contained" color="success" onClick={() => respond.mutate(true)} disabled={respond.isPending}>
            {t('Kabul et')}
          </Button>
        </Stack>
      </CardContent>
    </Card>
  );
}

/** Kişinin açtığı ya da ona gelmiş, artık yanıt beklemeyen talep. */
function RequestRow({ request, highlighted }: { request: ShiftRequest; highlighted: boolean }) {
  const ref = useScrollIntoView(highlighted);
  const cancel = useAccountMutation((api, _v: void) => api.post(`/shift-requests/${request.id}/cancel`), SHIFT_REQUEST_INVALIDATE);
  const s = SHIFT_REQUEST_STATUS[request.status];
  const viewer = request.direction === 'IN' ? 'IN' : 'OUT';
  return (
    <Card ref={ref} component="section" aria-label={t('{SHIFT_REQUEST_TYPE_LABEL} talebi', { SHIFT_REQUEST_TYPE_LABEL: SHIFT_REQUEST_TYPE_LABEL[request.type] })} sx={frame(highlighted)}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {SHIFT_REQUEST_TYPE_LABEL[request.type]}
            {viewer === 'IN' ? ` · ${request.requesterName}` : ''}
          </Typography>
          <Chip size="small" color={s.color} label={s.label} />
        </Stack>
        <Typography sx={{ mt: 0.5 }}>{requestSummary(request, viewer)}</Typography>
        {crossBranchText(request) && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {crossBranchText(request)}
          </Typography>
        )}
        {expiryText(request) && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {expiryText(request)}
          </Typography>
        )}
        {request.decisionNote && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {t('Yönetici notu:')}{' '}{request.decisionNote}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {t('Talep:')}{' '}{fmtDateTime(request.createdAt)}
        </Typography>
        <ErrorAlert error={cancel.error} />
        {request.canCancel && (
          <Stack direction="row" justifyContent="flex-end">
            <Button onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              {t('Geri çek')}
            </Button>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Personel (V1, mobil web): önümüzdeki iki haftanın vardiyaları, her ileri
 * vardiya için değişiklik/takas/devir talebi, gelen teklifler ve açılan
 * talepler. `?talep=` (bildirimden) o talebi öne alır ve çerçeveler.
 */
export function MyShiftsPage() {
  const [search] = useSearchParams();
  const focusId = search.get('talep') ?? undefined;
  const { data: access } = useAccess();
  const params = useMemo(() => upcomingRange(), []);
  const shifts = useShifts(params);
  const weekParams = useMemo(() => {
    const from = startOfWeek(new Date());
    return { from: from.toISOString(), to: addDays(from, 14).toISOString() };
  }, []);
  const weekShifts = useShifts(weekParams);
  const requests = useMyShiftRequests(can(access, 'SHIFT_VIEW'));
  const openShifts = useAvailableOpenShifts(can(access, 'SHIFT_VIEW'));
  const openCount = openShiftCount(openShifts.data);
  const me = access?.membershipId;
  const today = dayKey(new Date());

  const groups = new Map<string, Shift[]>();
  for (const s of shifts.data ?? []) {
    const k = dayKey(new Date(s.startsAt));
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const all = requests.data ?? [];
  const focusFirst = (list: ShiftRequest[]) => (focusId ? [...list.filter((r) => r.id === focusId), ...list.filter((r) => r.id !== focusId)] : list);
  const incoming = focusFirst(all.filter((r) => r.canRespond));
  const others = focusFirst(all.filter((r) => !r.canRespond));
  const openByShift = new Map(all.filter((r) => r.direction === 'OUT' && isOpen(r)).map((r) => [r.shift.id, r]));
  const now = Date.now();
  const focusMissing = !!focusId && requests.isSuccess && !all.some((r) => r.id === focusId);
  const next = nextShift(shifts.data ?? [], me);
  const totals = weekShifts.data ? weekTotals(weekShifts.data, me) : null;

  return (
    <StaffShell title={t('Vardiyam')}>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <Button variant="outlined" size="small" component={RouterLink} to="/m/acik-vardiyalar">
          {openCount > 0 ? t('Açık vardiyalar ({openCount})', { openCount }) : t('Açık vardiyalar')}
        </Button>
        <Button variant="outlined" size="small" component={RouterLink} to="/m/musaitlik">
          {t('Müsaitliğim')}
        </Button>
      </Stack>
      <ErrorAlert error={requests.error} />
      {focusMissing && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Bu talep artık listede yok; vardiya silinmiş olabilir.')}
        </Alert>
      )}
      {incoming.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
            {t('Size gelen teklifler')}
          </Typography>
          <Stack spacing={1.5}>
            {incoming.map((r) => (
              <IncomingOffer key={r.id} request={r} highlighted={r.id === focusId} />
            ))}
          </Stack>
        </Box>
      )}

      {(next || totals) && (
        <Card component="section" aria-label={t('Özet')} sx={{ mb: 3 }}>
          <CardContent>
            {next && (
              <Typography fontWeight={700}>
                {next.state === 'now'
                  ? t('Şu an vardiyadasınız; bitişe {untilText} var.', { untilText: untilText(next.minutesLeft) })
                  : t('Sıradaki vardiyanız {untilText} sonra başlıyor.', { untilText: untilText(next.minutesUntil) })}
              </Typography>
            )}
            {next && (
              <Typography variant="body2" color="text.secondary">
                {next.shift.branchName} · {hoursText(shiftMinutes(next.shift))}
              </Typography>
            )}
            {totals && (
              <Stack direction="row" spacing={3} sx={{ mt: next ? 1.5 : 0 }}>
                {totals.map((w) => (
                  <Box key={w.label} aria-label={t('{label} planlı', { label: w.label })} component="section">
                    <Typography variant="caption" color="text.secondary">
                      {w.label}
                    </Typography>
                    <Typography fontWeight={700}>{w.minutes ? hoursText(w.minutes) : t('Vardiya yok')}</Typography>
                    {w.days > 0 && (
                      <Typography variant="caption" color="text.secondary">
                        {t('{n} gün · {bos} gün boş', { n: w.days, bos: 7 - w.days })}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Stack>
            )}
          </CardContent>
        </Card>
      )}

      <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
        {t('Önümüzdeki iki hafta')}
      </Typography>
      <ErrorAlert error={shifts.error} />
      {shifts.isPending ? (
        <Loading />
      ) : groups.size === 0 ? (
        <EmptyState title={t('Planlanmış vardiya yok')} text={t('Yöneticiniz vardiya yazınca burada görünür.')} />
      ) : (
        <Stack spacing={1.5}>
          {[...groups.entries()].map(([day, list]) => (
            <Card key={day} component="section" aria-label={fmtLongDay(list[0].startsAt)}>
              <CardContent>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography fontWeight={700}>{fmtLongDay(list[0].startsAt)}</Typography>
                  {day === today && <Chip size="small" color="primary" label={t('Bugün')} />}
                </Stack>
                {list.map((s) => {
                  const open = openByShift.get(s.id);
                  const canAsk = !!me && s.membershipId === me && new Date(s.startsAt).getTime() > now;
                  return (
                    <Box key={s.id} sx={{ mt: 1 }}>
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="h6" component="p">
                          {timeOf(s.startsAt)} – {timeOf(s.endsAt)}
                          <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                            {hoursText(shiftMinutes(s))}
                          </Typography>
                        </Typography>
                        <Typography color="text.secondary" sx={{ alignSelf: 'center' }}>
                          {me && s.membershipId !== me ? `${s.personName} · ` : ''}
                          {s.branchName}
                        </Typography>
                      </Stack>
                      {s.note && (
                        <Typography variant="body2" color="text.secondary">
                          {s.note}
                        </Typography>
                      )}
                      {me && s.membershipId === me && new Date(s.endsAt).getTime() > now && <ConfirmShift shift={s} />}
                      {open ? (
                        <Chip size="small" color="warning" variant="outlined" label={t('{SHIFT_REQUEST_TYPE_LABEL} talebi açık', { SHIFT_REQUEST_TYPE_LABEL: SHIFT_REQUEST_TYPE_LABEL[open.type] })} sx={{ mt: 0.5 }} />
                      ) : canAsk ? (
                        <Button
                          size="small"
                          component={RouterLink}
                          to={`/m/vardiya/talep?vardiya=${encodeURIComponent(s.id)}`}
                          aria-label={t('{tarih} {saat} vardiyası için değişiklik iste', { tarih: fmtLongDay(s.startsAt), saat: timeOf(s.startsAt) })}
                          sx={{ mt: 0.5, px: 0 }}
                        >
                          {t('Değişiklik iste')}
                        </Button>
                      ) : null}
                    </Box>
                  );
                })}
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      {others.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
            {t('Talepler')}
          </Typography>
          <Stack spacing={1.5}>
            {others.map((r) => (
              <RequestRow key={r.id} request={r} highlighted={r.id === focusId} />
            ))}
          </Stack>
        </Box>
      )}
    </StaffShell>
  );
}
