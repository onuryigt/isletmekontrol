/**
 * Gelmeyenin yerine: vardiyası başladığı hâlde giriş yapmayan kişinin kalan
 * saatlerine o anda uygun olanlar; seçilen kişiye vardiya yazılır
 * (docs/sozlesme/gelmeyenin-yerine.md).
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { MissedShift, ShiftAlternative, ShiftCover } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { ShiftIssueBox, StaffingGaps } from '../../components/ShiftIssues';
import { t } from '../../i18n';
import { timeOf } from '../../lib/format';
import type { LeaveGap } from '../../lib/leaveTerms';
import { useAccountMutation, useOnce } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { hoursText, shiftBlockConflict, shiftWarningConflict } from '../../lib/shiftIssues';

type Candidate = ShiftAlternative & { presence: 'HERE' | 'ELSEWHERE' | 'OUT'; phone: string | null };
interface CoverOptions {
  shiftId: string;
  personName: string;
  branchId: string;
  branchName: string;
  stationId: string | null;
  earliestStart: string;
  startsAt: string;
  endsAt: string;
  short: boolean;
  candidates: Candidate[];
  gaps: LeaveGap[];
}
export type CoverTarget = Pick<MissedShift, 'shiftId' | 'personName'>;

const FIRST = 5;
const span = (s: { startsAt: string; endsAt: string }) => `${timeOf(s.startsAt)}–${timeOf(s.endsAt)}`;

export function CoverNote({ cover }: { cover: ShiftCover }) {
  return <>{t('Yerine {kisi} yazıldı, {saat}', { kisi: cover.personName, saat: span(cover) })}</>;
}

/** Vardiyası başlayıp giriş yapmayanlar. Yerine yazma yoksa bugünkü gibi tek cümledir. */
export function WaitingShifts({ rows, canPlan, onDone }: { rows: MissedShift[]; canPlan: boolean; onDone(text: string): void }) {
  const [all, setAll] = useState(false);
  const [target, setTarget] = useState<CoverTarget | null>(null);
  if (!rows.length) return null;
  // Eski sunucu `cover` göndermez.
  const plans = canPlan && rows.some((r) => r.cover !== undefined);
  const text = (w: MissedShift) => `${w.personName} (${timeOf(w.startsAt)}, ${w.branchName})`;
  return (
    <Alert severity="warning" sx={{ mb: 2, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }} role="status" aria-label={t('Vardiyası başladı, giriş yok')}>
      <strong>{t('Vardiyası başladı, giriş yapmadı:')}</strong>{' '}
      {!plans && !rows.some((r) => r.cover) ? (
        rows.map(text).join(', ')
      ) : (
        <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>
          {(all ? rows : rows.slice(0, FIRST)).map((w) => (
            <Stack component="li" key={w.shiftId} direction="row" useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', columnGap: 2 }}>
              <Box sx={{ overflowWrap: 'anywhere' }}>
                <bdi>{text(w)}</bdi>
              </Box>
              {w.cover ? (
                <Typography variant="body2"><CoverNote cover={w.cover} /></Typography>
              ) : (
                plans && w.cover === null && (
                  <Button size="small" color="inherit" variant="outlined" sx={{ minHeight: 44 }} aria-label={t('{kisi} yerine kim gelebilir', { kisi: w.personName })} onClick={() => setTarget(w)}>
                    {t('Yerine kim gelebilir')}
                  </Button>
                )
              )}
            </Stack>
          ))}
          {rows.length > FIRST && !all && (
            <Box component="li">
              <Button color="inherit" sx={{ minHeight: 44 }} onClick={() => setAll(true)}>{t('{n} kişi daha', { n: rows.length - FIRST })}</Button>
            </Box>
          )}
        </Stack>
      )}
      {target && <CoverDialog target={target} onClose={() => setTarget(null)} onDone={onDone} />}
    </Alert>
  );
}

/** Dışarıdan gelecek kişi için seçilebilen başlangıçlar: çeyrek saat arayla en çok iki saat sonrası, bitişe yarım saat kalana dek. */
const STEP = 15 * 60_000;
const startChoices = (o: CoverOptions) => {
  const first = Date.parse(o.earliestStart);
  const last = Math.min(first + 8 * STEP, Date.parse(o.endsAt) - 2 * STEP);
  const out = [];
  for (let at = first; at <= last; at += STEP) out.push(new Date(at).toISOString());
  return out;
};

const PRESENCE = { HERE: () => t('Şu an bu şubede'), ELSEWHERE: () => t('Şu an başka şubede'), OUT: () => null };

export function CoverDialog({ target, onClose, onDone }: { target: CoverTarget; onClose(): void; onDone(text: string): void }) {
  // Pencere her açılışta yeniden hesaplanır: kimin içeride olduğu ve kalan saat değişir.
  const [openedAt] = useState(() => Date.now());
  const { api, accountId } = useSession();
  // Seçilmediyse her yenilemede sonraki çeyrek saat; seçilen saat geçince sunucu ileri çeker.
  const [start, setStart] = useState('');
  const q = useQuery({
    queryKey: ['shift-cover', accountId, target.shiftId, openedAt, start],
    queryFn: () => api.get<CoverOptions>(`/shifts/${target.shiftId}/cover${start ? `?start=${encodeURIComponent(start)}` : ''}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const [picked, setPicked] = useState('');
  const save = useAccountMutation(
    (api, v: { o: CoverOptions; membershipId: string; allowWarnings: boolean }) =>
      api.post('/shifts', { branchId: v.o.branchId, membershipId: v.membershipId, startsAt: v.o.startsAt, endsAt: v.o.endsAt, stationId: v.o.stationId ?? undefined, note: t('{kisi} yerine', { kisi: v.o.personName }).slice(0, 200), coversShiftId: v.o.shiftId, allowWarnings: v.allowWarnings }).catch((e: unknown) => {
        // Başlangıç saati geçmiş ya da kişi bu arada dolmuş olabilir.
        void q.refetch();
        throw e;
      }),
    ['shifts', 'attendance', 'attendance-me', 'late-list'],
  );
  const once = useOnce(save);
  const o = q.data;
  const chosen = o?.candidates.find((c) => c.membershipId === picked);
  const blocks = shiftBlockConflict(save.error);
  // Sunucu yazarken yeni bir uyarı bulursa o gösterilir; ikinci basış onu bilerek geçer.
  const late = shiftWarningConflict(save.error);
  const warnings = late ?? chosen?.warnings ?? [];
  const write = () => {
    if (!o || !chosen || q.isPlaceholderData) return;
    once({ o, membershipId: chosen.membershipId, allowWarnings: warnings.length > 0 }, () => {
      onDone(t('{kisi} için {saat} vardiyası yazıldı ve bildirim gönderildi.', { kisi: chosen.personName, saat: span(o) }));
      onClose();
    });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('{kisi} yerine kim gelebilir?', { kisi: target.personName })}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        {!blocks && !late && <ErrorAlert error={save.error} />}
        {o && (
          <Stack spacing={2}>
            <Typography color="text.secondary">
              <bdi>{o.branchName}</bdi> · {t('kalan saat {saat}', { saat: span(o) })}
            </Typography>
            <StaffingGaps gaps={o.gaps} />
            {!o.short && (
              <TextField
                select
                size="small"
                label={t('Başlangıç')}
                value={o.startsAt}
                onChange={(e) => {
                  save.reset();
                  setStart(e.target.value === o.earliestStart ? '' : e.target.value);
                }}
                helperText={t('Dışarıdan gelecekse yol süresini ekleyin.')}
                sx={{ maxWidth: 280 }}
              >
                {startChoices(o).map((at) => <MenuItem key={at} value={at} sx={{ minHeight: 44 }}>{timeOf(at)}</MenuItem>)}
              </TextField>
            )}
            {o.short ? (
              <Typography>{t('Vardiyanın bitmesine yarım saatten az kaldı; yerine kişi yazılmaz.')}</Typography>
            ) : !o.candidates.length ? (
              <Typography>{t('Bu saatte uygun kişi yok. İzinli, başka vardiyası olan ve dinlenmesi gereken kişiler önerilmez.')}</Typography>
            ) : (
              <RadioGroup
                aria-label={t('Yerine gelebilecekler')}
                value={picked}
                onChange={(e) => {
                  save.reset();
                  setPicked(e.target.value);
                }}
              >
                {o.candidates.map((c) => (
                  <Stack key={c.membershipId} direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1, borderBottom: 1, borderColor: 'divider', py: 0.5 }}>
                    <FormControlLabel
                      value={c.membershipId}
                      control={<Radio />}
                      sx={{ flex: 1, minWidth: 0, m: 0, minHeight: 44 }}
                      label={
                        <>
                          <Typography component="span" sx={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}><bdi>{c.personName}</bdi></Typography>
                          <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                            {[PRESENCE[c.presence]?.(), c.roleName, c.weekMinutes ? t('bu hafta {saat}', { saat: hoursText(c.weekMinutes) }) : t('bu hafta vardiyası yok'), c.warnings.length ? t('{length} uyarı', { length: c.warnings.length }) : null].filter(Boolean).join(' · ')}
                          </Typography>
                        </>
                      }
                    />
                    {c.phone && (
                      <Button href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} sx={{ minHeight: 44, flexShrink: 0 }} aria-label={t('{kisi} kişisini ara', { kisi: c.personName })}>
                        {t('Telefonla ara')}
                      </Button>
                    )}
                  </Stack>
                ))}
              </RadioGroup>
            )}
            {blocks ? <ShiftIssueBox tone="block" title={t('Bu vardiya yazılamaz')} issues={blocks} /> : <ShiftIssueBox tone="warn" title={t('Kaydetmeden önce bakın')} issues={warnings} />}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!chosen || !!blocks || save.isPending || q.isPlaceholderData} onClick={write}>
          {warnings.length ? t('Yine de kaydet') : t('Vardiyayı yaz')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
