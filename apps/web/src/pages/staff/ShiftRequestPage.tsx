import {
  Alert,
  Button,
  Card,
  CardContent,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { ShiftRequest, ShiftRequestType } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { fmtShiftRange, timeOf, upcomingRange } from '../../lib/format';
import { useAccountMutation, useShiftRequestOptions, useShifts } from '../../lib/queries';
import { changeTimes } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { changeEffect, swapNote } from './shiftRequestInsights';
import { hoursText, shiftMinutes } from './myShiftInsights';
import { StaffShell } from './StaffShell';
import { t as translate, tx } from '../../i18n';

const TYPES: { key: ShiftRequestType; label: string }[] = [
  { key: 'CHANGE', label: tx('Saat değişikliği') },
  { key: 'SWAP', label: tx('Takas') },
  { key: 'HANDOVER', label: tx('Devret') },
];

const HELP: Record<ShiftRequestType, string> = {
  CHANGE: tx('Yeni saatleri yazın; yönetici onaylarsa vardiyanız değişir.'),
  SWAP: tx('Bir iş arkadaşınızın vardiyasıyla yer değiştirin. Önce o kabul eder, sonra yönetici onaylar. Başka şubeden biriyle takasta iki şubenin yöneticisi de onaylar.'),
  HANDOVER: tx('Vardiyayı bir iş arkadaşınıza bırakın. Önce o kabul eder, sonra yönetici onaylar. Başka şubeden birine devirde iki şubenin yöneticisi de onaylar.'),
};

/**
 * Personel (V1, mobil web): kendi ileri bir vardiyası için saat değişikliği,
 * takas ya da devir talebi. Telefon uygulamasındaki "Değişiklik iste" ekranının
 * web karşılığı; gönderince Vardiyam'a talep öne alınmış olarak döner.
 */
export function ShiftRequestPage() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const shiftId = search.get('vardiya') ?? undefined;
  const params = useMemo(() => upcomingRange(), []);
  const shifts = useShifts(params, !!shiftId);
  const me = useAccess().data?.membershipId;
  const shift = (shifts.data ?? []).find((s) => s.id === shiftId && (!me || s.membershipId === me));
  const [type, setType] = useState<ShiftRequestType>('CHANGE');
  const options = useShiftRequestOptions(shift && type !== 'CHANGE' ? shift.id : undefined);
  // null: kişi dokunmadı, vardiyanın şimdiki saati geçerli.
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [candidateSearch, setSearch] = useState('');
  const [target, setTarget] = useState('');
  const [targetShift, setTargetShift] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const create = useAccountMutation((api, body: Record<string, unknown>) => api.post<ShiftRequest>('/shift-requests', body), ['shift-requests-mine', 'shifts']);

  if (!shiftId) {
    return (
      <StaffShell title={translate('Değişiklik iste')} back="/m/vardiya">
        <EmptyState title={translate('Vardiya seçilmedi')} text={translate('Vardiyam ekranında bir vardiyanın altındaki Değişiklik iste düğmesine dokunun.')} />
      </StaffShell>
    );
  }
  if (shifts.isPending) return <Loading />;
  if (!shift) {
    return (
      <StaffShell title={translate('Değişiklik iste')} back="/m/vardiya">
        <ErrorAlert error={shifts.error} />
        <EmptyState title={translate('Vardiya bulunamadı')} text={translate('Bu vardiya silinmiş ya da size ait değil.')} />
      </StaffShell>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!shift) return;
    setFormError(null);
    const body: Record<string, unknown> = { shiftId: shift.id, type, note: note.trim() || undefined };
    if (type === 'CHANGE') {
      const t = changeTimes(shift, start ?? timeOf(shift.startsAt), end ?? timeOf(shift.endsAt));
      if (t.error) return setFormError(t.error);
      body.startsAt = t.startsAt;
      body.endsAt = t.endsAt;
    } else if (type === 'SWAP') {
      if (!swaps.some(s => s.id === targetShift)) return setFormError(translate('Takas edeceğiniz vardiyayı seçin.'));
      body.targetShiftId = targetShift;
    } else {
      if (!colleagues.some(c => c.membershipId === target)) return setFormError(translate('Vardiyayı kime devredeceğinizi seçin.'));
      body.targetMembershipId = target;
    }
    create.mutate(body, { onSuccess: (r) => navigate(`/m/vardiya?talep=${encodeURIComponent(r.id)}`, { replace: true }) });
  }

  const preview = type === 'CHANGE' && (start !== null || end !== null) ? changeTimes(shift, start ?? timeOf(shift.startsAt), end ?? timeOf(shift.endsAt)) : null;
  const effect = preview?.startsAt && preview.endsAt ? changeEffect(shift, { startsAt: preview.startsAt, endsAt: preview.endsAt }) : null;
  const query = candidateSearch.trim().toLocaleLowerCase('tr');
  const match = (name: string, branch?: string | null) => `${name} ${branch ?? shift.branchName}`.toLocaleLowerCase('tr').includes(query);
  const colleagues = (options.data?.colleagues ?? []).filter(c => match(c.fullName, c.branchName));
  const swaps = (options.data?.shifts ?? []).filter(s => match(s.personName, s.branchName));
  const optionCount = type === 'SWAP' ? options.data?.shifts.length : options.data?.colleagues.length;
  const noMatch = query && !(type === 'SWAP' ? swaps : colleagues).length;
  const crossPicked =
    (type === 'SWAP' && swaps.find((s) => s.id === targetShift)?.otherBranch) ||
    (type === 'HANDOVER' && colleagues.find((c) => c.membershipId === target)?.otherBranch);

  return (
    <StaffShell title={translate('Değişiklik iste')} back="/m/vardiya">
      <form onSubmit={submit} noValidate>
        <Card sx={{ mb: 2 }}>
          <CardContent>
            <Typography color="text.secondary">{translate('Vardiyanız')}</Typography>
            <Typography variant="h6" component="p" fontWeight={700}>
              {fmtShiftRange(shift)}
            </Typography>
            <Typography color="text.secondary">
              {shift.branchName} · {hoursText(shiftMinutes(shift))}
            </Typography>
          </CardContent>
        </Card>

        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          color="primary"
          value={type}
          aria-label={translate('Talep türü')}
          onChange={(_, v: ShiftRequestType | null) => {
            if (v) {
              setType(v);
              setSearch('');
              setFormError(null);
            }
          }}
          sx={{ mb: 1 }}
        >
          {TYPES.map((t) => (
            <ToggleButton key={t.key} value={t.key}>
              {translate(t.label)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {translate(HELP[type])}
        </Typography>

        {type === 'CHANGE' ? (
          <>
            <Stack direction="row" spacing={2} sx={{ mb: effect ? 1 : 2 }}>
              <TextField
                fullWidth
                type="time"
                label={translate('Yeni başlangıç')}
                value={start ?? timeOf(shift.startsAt)}
                onChange={(e) => setStart(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <TextField
                fullWidth
                type="time"
                label={translate('Yeni bitiş')}
                value={end ?? timeOf(shift.endsAt)}
                onChange={(e) => setEnd(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            {effect && (
              <Typography aria-label={translate('Değişikliğin etkisi')} fontWeight={600} sx={{ mb: 2 }}>
                {effect}
              </Typography>
            )}
          </>
        ) : options.isPending ? (
          <Loading />
        ) : (
          <>
            <ErrorAlert error={options.error} />
            {(candidateSearch || (optionCount ?? 0) > 6) && (
              <TextField type="search" fullWidth label={translate('İsim veya şube ara')} value={candidateSearch} sx={{ mb: 2 }}
                onChange={e => {
                  setSearch(e.target.value);
                  setTarget('');
                  setTargetShift('');
                  setFormError(null);
                }} />
            )}
            {noMatch ? <Alert severity="info" sx={{ mb: 2 }}>{translate('Aramanızla eşleşen kayıt yok.')}</Alert> : type === 'SWAP' ? (
              swaps.length === 0 ? (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {translate('Bu işletmenin şubelerinde önümüzdeki günlerde takas edilebilecek başka vardiya yok.')}
                </Alert>
              ) : (
                <RadioGroup aria-label={translate('Takas edilecek vardiya')} value={targetShift} onChange={(e) => setTargetShift(e.target.value)} sx={{ mb: 2 }}>
                  <Typography fontWeight={600}>{translate('Takas edilecek vardiya')}</Typography>
                  {swaps.map((s) => (
                    <FormControlLabel key={s.id} value={s.id} control={<Radio />} label={`${s.personName} · ${fmtShiftRange(s)}${s.otherBranch && s.branchName ? ` · ${s.branchName}` : ''} · ${swapNote(shift, s)}`} />
                  ))}
                </RadioGroup>
              )
            ) : colleagues.length === 0 ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                {translate('Bu işletmenin şubelerinde vardiyayı devredebileceğiniz başka çalışan yok.')}
              </Alert>
            ) : (
              <RadioGroup aria-label={translate('Kime devredilsin')} value={target} onChange={(e) => setTarget(e.target.value)} sx={{ mb: 2 }}>
                <Typography fontWeight={600}>{translate('Kime devredilsin')}</Typography>
                {colleagues.map((c) => (
                  <FormControlLabel key={c.membershipId} value={c.membershipId} control={<Radio />} label={c.otherBranch && c.branchName ? `${c.fullName} · ${c.branchName}` : c.fullName} />
                ))}
              </RadioGroup>
            )}
          </>
        )}

        {crossPicked && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {translate('Başka şubeden biri seçtiniz. İş arkadaşınız kabul ettikten sonra iki şubenin yöneticisi de onaylamalı.')}
          </Alert>
        )}
        <TextField
          fullWidth
          multiline
          minRows={2}
          label={translate('Not (isteğe bağlı)')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={translate('Ör. O gün sınavım var')}
          slotProps={{ htmlInput: { maxLength: 300 } }}
          sx={{ mb: 2 }}
        />
        {formError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {formError}
          </Alert>
        )}
        <ErrorAlert error={create.error} />
        <Button type="submit" variant="contained" size="large" fullWidth disabled={create.isPending || (type !== 'CHANGE' && (options.isPending || !!options.error || !optionCount || !!noMatch))}>
          {translate('Talebi gönder')}
        </Button>
      </form>
    </StaffShell>
  );
}
