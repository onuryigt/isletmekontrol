import {
  Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Radio, RadioGroup, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { Member } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { t } from '../../i18n';
import { pinProblem } from '../../lib/posPanel';
import { POS_PIN_STATUS_INVALIDATE } from '../../lib/posD1b';
import { useAccountQuery } from '../../lib/queries';
import { useSession } from '../../lib/session';

type Branch = { id: string; name: string; businessName: string; activeTillStaff: number; limit: number };
type Role = {
  id: string; name: string; allowed: boolean; description: string | null;
  blockedReason: 'NO_SELL' | 'NOT_TILL_PERMISSION' | 'ABOVE_YOUR_RIGHTS' | null;
  blockedPermissions: { label: string }[];
};
type Options = { roles: Role[]; branches: Branch[]; /** Eski sunucu telefon ve kurye alanlarını tanımaz. */ accepts?: string[] };
type Created = { member: Member; pin: string | null; replayed: boolean };
const optionsKey = 'members-till-options';
const branchLabel = (b: Branch) => [b.businessName, b.name].filter(Boolean).join(' › ');
const full = (b: Branch) => b.activeTillStaff >= b.limit;
const needsReload = new Set(['TILL_ROLE_NOT_ALLOWED', 'TILL_BRANCH_INVALID', 'TILL_BRANCH_FORBIDDEN', 'MEMBER_CHANGED', 'TILL_STAFF_LIMIT']);

function blockedReason(r: Role) {
  if (r.blockedReason === 'NO_SELL') return t('Satış yetkisi yok');
  if (r.blockedReason === 'ABOVE_YOUR_RIGHTS') return t('Bu rolü atayamazsınız.');
  const blocked = r.blockedPermissions ?? [];
  if (!blocked.length) return t('Bu rol kasada kullanılamaz.');
  const first = blocked.slice(0, 2).map(p => p.label).join(', ');
  return blocked.length > 2 ? first + ' · +' + (blocked.length - 2) : first;
}

function useOptions() {
  const { user } = useSession();
  return useAccountQuery<Options>(optionsKey, '/members/till/options', true, [user?.id]);
}

export function TillStaffEntry() {
  const q = useOptions();
  const [open, setOpen] = useState(false);
  if (q.error instanceof ApiError && [403, 404].includes(q.error.status)) return null;
  if (q.isError && !open) return <Button onClick={() => void q.refetch()}>{t('Kasa personeli')} · {t('Tekrar dene')}</Button>;
  if (!q.data) return null;
  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>{t('Kasa personeli ekle')}</Button>
      {open && <TillStaffDialog options={q.data} onClose={() => setOpen(false)} />}
    </>
  );
}

export function EditTillStaff({ member, onClose }: { member: Member; onClose(): void }) {
  const { accountId, user } = useSession();
  const q = useOptions();
  // Üyeyi düzenleme yetkisi ile kasa rolü ve PIN yönetme yetkileri ayrıdır.
  if (q.error instanceof ApiError && (q.error.status === 403 || q.error.code === 'MODULE_DISABLED')) {
    return <TillStaffDialog key={JSON.stringify([accountId, user?.id, member.id])}
      options={{ branches: [], roles: [] }} member={member} onClose={onClose} limited />;
  }
  if (q.isError || !q.data) return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{member.user.fullName}</DialogTitle>
      <DialogContent>{q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</DialogContent>
      <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
    </Dialog>
  );
  return <TillStaffDialog key={JSON.stringify([accountId, user?.id, member.id])} options={q.data} member={member} onClose={onClose} />;
}

function TillStaffDialog({ options, member, onClose, limited = false }: { limited?: boolean; options: Options; member?: Member; onClose(): void }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const { roles, branches } = options;
  const allowed = roles.filter(r => r.allowed);
  const [id] = useState(() => member?.id ?? crypto.randomUUID());
  const [name, setName] = useState(member?.user.fullName ?? '');
  const [roleId, setRoleId] = useState(member?.role.id ?? (allowed.length === 1 ? allowed[0].id : ''));
  const [active, setActive] = useState(member?.status !== 'DISABLED');
  const oldBranches = member?.units.flatMap(u => u.branchId ? [u.branchId] : []) ?? [];
  const atLimit = (b: Branch) => active && full(b) && !(member?.status === 'ACTIVE' && oldBranches.includes(b.id));
  const free = branches.filter(b => !atLimit(b));
  const [branchIds, setBranchIds] = useState(() => member ? oldBranches : free.length === 1 ? [free[0].id] : []);
  const [hiredOn, setHiredOn] = useState('');
  const [shift, setShift] = useState(true);
  const [phone, setPhone] = useState('');
  const [courier, setCourier] = useState(false);
  const accepts = (field: string) => !member && !!options.accepts?.includes(field);
  const badPhone = !!phone.trim() && !/^\+?[0-9 ()-]{7,20}$/.test(phone.trim());
  const [manual, setManual] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const sending = useRef(false);
  const stale = error instanceof ApiError && error.code === 'MEMBER_CHANGED';
  const locked = pending || uncertain || stale;
  const fixed = limited || !!member?.units.some(u => u.locked);
  const role = roles.find(r => r.id === roleId);
  const selected = branches.filter(b => branchIds.includes(b.id));
  // Kapatılmış şube listede görünmez ama eksik sayılmaz; bağı yalnız şubeler değişince kalkar.
  const closed = oldBranches.filter(id => member?.units.some(u => u.branchId === id && u.archived) && !branches.some(b => b.id === id));
  const missing = selected.length !== branchIds.filter(id => !closed.includes(id)).length;
  const visibleOld = oldBranches.filter(id => branches.some(b => b.id === id));
  const sameVisible = visibleOld.length === selected.length && selected.every(b => visibleOld.includes(b.id));
  // Eski sunucuda kilit bilgisi yoksa görünür ve gizli atamaları birlikte değiştirme.
  const ambiguous = member?.units.some(u => u.branchId && u.archived !== true && !visibleOld.includes(u.branchId)) && visibleOld.length > 0;
  const branchesChanged = !fixed && !sameVisible;
  const nameChanged = member && member.user.fullName.trim() !== name.trim();
  const roleChanged = member && member.role.id !== roleId;
  const statusChanged = member && (member.status !== 'DISABLED') !== active;
  const simpleEdit = member && !roleChanged && !branchesChanged &&
    (nameChanged || statusChanged) && (!statusChanged || !active || limited);
  const problem = manual ? pinProblem(pin) : null;
  // Yalnız rol değişiyorsa kapalı şubedeki kişiye yeni şube seçtirilmez.
  const closedOnly = closed.length > 0 && !selected.length && !branchesChanged;
  const placed = selected.length > 0 || (closedOnly && !(statusChanged && active));
  const assignmentValid = role?.allowed && placed && !missing &&
    !selected.some(atLimit) && selected.length <= 20 && !(branchesChanged && ambiguous);
  const dirty = !member || nameChanged || statusChanged || roleChanged || branchesChanged;
  const valid = !stale && dirty && name.trim().length >= 2 && !problem && !badPhone && (simpleEdit || assignmentValid);

  function close() {
    if (uncertain || (error instanceof ApiError && error.status === 0)) invalidate();
    onClose();
  }

  function invalidate() {
    for (const key of ['members', 'personnel-people', 'personnel-card', 'branch-staff', optionsKey, ...POS_PIN_STATUS_INVALIDATE]) {
      void qc.invalidateQueries({ queryKey: [key, accountId] });
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current || created || (!valid && !uncertain)) return;
    sending.current = true;
    setPending(true);
    setError(null);
    try {
      if (member) {
        await api.patch('/members/' + id, {
          expectedVersion: member.version,
          ...(nameChanged && { fullName: name.trim() }),
          ...(roleChanged && { roleId }),
          ...(statusChanged && { status: active ? 'ACTIVE' : 'DISABLED' }),
          ...(branchesChanged && { units: branchIds.map(branchId => ({ branchId })) }),
        });
        invalidate();
        onClose();
      } else {
        // PIN ve yanıt yalnız bu pencerede kalır. Sorgu ve işlem önbelleğine yazılmaz.
        const result = await api.post<Created>('/members/till', {
          id, fullName: name.trim(), roleId, branchIds, ...(manual ? { pin } : {}),
          ...(hiredOn ? { hiredOn } : {}), shiftEnabled: shift,
          ...(phone.trim() ? { phone: phone.trim() } : {}), ...(courier ? { courier } : {}),
        });
        if (result?.member?.id !== id || result.member.loginType !== 'TILL') throw new Error();
        const issued = result.replayed === false && !manual && typeof result.pin === 'string' && /^\d{6}$/.test(result.pin);
        setCreated({ ...result, pin: issued ? result.pin : null });
        setPin('');
        invalidate();
      }
    } catch (err) {
      const known = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408;
      // Aynı kimlikte kayıt varsa sunucu PIN denetiminden önce o kaydı döndürür.
      setUncertain(!member && (!known || (uncertain && !['POS_PIN_TAKEN', 'TILL_ROLE_NOT_ALLOWED', 'TILL_STAFF_LIMIT'].includes(err.code ?? ''))));
      if (!known || err.code === 'MEMBER_CHANGED') invalidate();
      if (known) {
        setError(err);
        if (err.code && needsReload.has(err.code)) void qc.invalidateQueries({ queryKey: [optionsKey, accountId] });
      } else if (member) setError(new ApiError(0, t('Değişiklik doğrulanamadı. Listeyi yenileyin.')));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  if (created) return (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="till-added" onClose={onClose}>
      <DialogTitle id="till-added">{t('Kasa personeli eklendi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Box>
            <Typography variant="h6">{created.member.user.fullName}</Typography>
            <Typography color="text.secondary">{[created.member.role.name, ...selected.map(branchLabel)].join(' · ')}</Typography>
          </Box>
          {created.pin ? <OneTimePin value={created.pin} clear={() => setCreated({ ...created, pin: null })} />
            : manual && !created.replayed ? <Alert severity="success">{t('Belirlediğiniz PIN ile kasaya giriş yapabilir.')}</Alert>
            : <Alert severity="warning">{t('Kayıt var. PIN tekrar gösterilemez. Gerekirse kişi kartından yenileyin.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button component={RouterLink} to={'/panel/kisiler/' + id} onClick={onClose}>{t('Kişi kartı')}</Button>
        <Button variant="contained" onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );

  return (
    <Dialog open onClose={pending ? undefined : close} fullWidth maxWidth="sm" aria-labelledby="till-title"
      slotProps={{ paper: { sx: { m: { xs: 1.25, sm: 4 }, width: { xs: 'calc(100% - 20px)', sm: 'calc(100% - 64px)' },
        maxHeight: { xs: 'calc(100% - 20px)', sm: 'calc(100% - 64px)' } } } }}>
      <Box component="form" onSubmit={submit} autoComplete="off" sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <DialogTitle id="till-title">{member ? member.user.fullName : t('Kasa personeli ekle')}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.25}>
            <Typography variant="body2" color="text.secondary">{t('Yalnızca kasada PIN ile')} · {t('Panel erişimi yok')}</Typography>
            <TextField autoFocus required label={t('Ad soyad')} value={name} disabled={locked}
              onChange={e => setName(e.target.value)} slotProps={{ htmlInput: { minLength: 2, maxLength: 120 } }} />
            {fixed ? <Stack spacing={0.5}>
              <Typography>{t('Rol')} · {member?.role.name}</Typography>
              <Typography>{t('Şubeler')} · {t('Salt okunur')}</Typography>
              {oldBranches.map(id => <Typography key={id} variant="body2">
                {branches.find(b => b.id === id)?.name ?? t('Şube')}
              </Typography>)}
            </Stack> : <>
              <TextField select required={!member || !!roleChanged} label={t('Rol')} value={role?.id ?? ''} disabled={locked || !roles.length}
                onChange={e => setRoleId(e.target.value)} helperText={!allowed.length ? t('Satış yetkili bir kasa rolü gerekli.') : role?.allowed ? role.description : role && blockedReason(role)}>
                {[...allowed, ...roles.filter(r => !r.allowed)].map(r => <MenuItem key={r.id} value={r.id} disabled={!r.allowed} sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                  {r.name}{!r.allowed && ' · ' + blockedReason(r)}
                </MenuItem>)}
              </TextField>
              <Autocomplete multiple disableCloseOnSelect options={branches} value={selected} disabled={locked}
                sx={{ '& .MuiAutocomplete-tag': { height: 'auto', minHeight: 30, maxWidth: 'calc(100% - 4px)' },
                  '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 0.5 } }}
                onChange={(_, rows) => setBranchIds(rows.map(b => b.id))}
                getOptionLabel={branchLabel} getOptionKey={b => b.id} isOptionEqualToValue={(a, b) => a.id === b.id}
                getOptionDisabled={b => !branchIds.includes(b.id) && (atLimit(b) || selected.length >= 20)}
                renderOption={({ key, ...props }, b) => <li key={key} {...props}>
                  <Box>{branchLabel(b)}<Typography display="block" variant="caption">{b.activeTillStaff} / {b.limit} · {atLimit(b) ? t('Kontenjan dolu') : t('Kasa personeli')}</Typography></Box>
                </li>}
                renderInput={params => <TextField {...params} label={t('Şubeler')} error={missing || selected.some(atLimit)}
                  helperText={ambiguous ? t('Salt okunur') : missing || closedOnly ? t('Şube artık listede yok. Yeni bir şube seçin veya kişiyi pasife alın.') : !branches.length ? t('Yetkili olduğunuz şube yok.') :
                    !free.length || selected.some(atLimit) ? t('Kontenjan dolu') : branches.length > 20 ? t('En fazla 20 şube seçebilirsiniz.') : undefined} />} />
              {branchesChanged && closed.length > 0 && <Alert severity="warning">{t('Kapatılmış şubenin bağı kaydedince kaldırılacak.')}</Alert>}
            </>}
            {member ? <FormControlLabel control={<Switch checked={active} onChange={e => setActive(e.target.checked)} disabled={locked} />} label={t('Etkin')} /> : <>
              <Box>
                <Typography id="pin-mode" variant="subtitle2">{t('PIN seçenekleri')}</Typography>
                <RadioGroup row aria-labelledby="pin-mode" value={manual ? 'manual' : 'auto'}
                  onChange={e => { setPin(''); setManual(e.target.value === 'manual'); }}>
                  <FormControlLabel disabled={locked} value="auto" control={<Radio />} label={t('Sistem üretsin')} />
                  <FormControlLabel disabled={locked} value="manual" control={<Radio />} label={t('Kendim belirleyeceğim')} />
                </RadioGroup>
                {manual && <TextField type="password" label={t('PIN')} fullWidth required autoComplete="new-password"
                  disabled={locked} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  error={!!(pin && problem)} helperText={pin && problem || t('4–6 rakam')}
                  slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6 } }} />}
              </Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
                <TextField type="date" label={t('İşe giriş tarihi')} value={hiredOn} onChange={e => setHiredOn(e.target.value)}
                  sx={{ maxWidth: { sm: '55%' } }} disabled={locked} slotProps={{ inputLabel: { shrink: true } }} />
                <FormControlLabel control={<Switch checked={shift} onChange={e => setShift(e.target.checked)} disabled={locked} />} label={t('Mesai aktif')} />
              </Stack>
              {accepts('phone') && <TextField type="tel" label={t('Cep telefonu')} value={phone} onChange={e => setPhone(e.target.value)}
                disabled={locked} error={badPhone} helperText={badPhone ? t('Telefon numarası geçersiz.') : t('Özlük dosyasına yazılır, kasaya girişte kullanılmaz.')}
                slotProps={{ htmlInput: { inputMode: 'tel', maxLength: 20 } }} />}
              {accepts('courier') && <FormControlLabel control={<Switch checked={courier} onChange={e => setCourier(e.target.checked)} disabled={locked} />}
                label={t('Kurye olarak da çalışır')} />}
            </>}
            <ErrorAlert error={error} />
            {uncertain && <Alert severity="warning">{t('Yanıt alınamadı. Aynı kaydı tekrar deneyin veya kişi listesini kontrol edin.')}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={pending} onClick={close}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={pending || (!valid && !uncertain)}>
            {uncertain ? t('Tekrar dene') : member ? t('Kaydet') : t('Personeli ekle')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export function OneTimePin({ value, clear }: { value: string; clear(): void }) {
  const [show, setShow] = useState(false);
  const clearRef = useRef(clear);
  useEffect(() => { clearRef.current = clear; }, [clear]);
  useEffect(() => {
    const erase = () => clearRef.current();
    if (document.hidden) { erase(); return; }
    const timeout = window.setTimeout(erase, 60_000);
    const hide = () => { if (document.hidden) erase(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', erase);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', erase);
    };
  }, [value]);
  return (
    <Stack spacing={1.5} alignItems="center">
      <Alert severity="info">{t('PIN yalnızca burada gösterilir. Bir dakika içinde çalışana iletin.')}</Alert>
      {show ? <Typography component="output" dir="ltr" variant="h4" sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.2em' }}>{value}</Typography>
        : <Button variant="outlined" onClick={() => setShow(true)}>{t('PIN göster')}</Button>}
    </Stack>
  );
}
