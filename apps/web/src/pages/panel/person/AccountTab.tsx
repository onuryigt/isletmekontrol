/**
 * Hesap sekmesi (39. aşama): rol ve birimler, işe giriş tarihi ve kıdem,
 * "mesai aktif" anahtarı, ücret, işten ayrılış ve geri alma, hesap
 * sahipliğinin devri.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { DepartureReason, Member, PersonView } from '../../../api/types';
import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDay } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { DEPARTURE_REASON_LABEL, DEPARTURE_REASONS, PERSON_INVALIDATE, PERSON_STATE, todayKey, useOwnershipOptions } from '../../../lib/personnel';
import { useAccountMutation, useRoles } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { usePersonConflict } from '../usePersonConflict';
import { retryIfBusy } from '../../../lib/pinBusy';
import { MemberDialog } from '../PeopleDialogs';
import { WageDialog } from '../WageDialog';
import { PosPinSection } from '../pos/PosPinSection';
import { MemberAppAccess, MemberPhoneLink, MemberSessions, MemberViewAs } from './MemberSignIn';
import { OpenWork, useDepartureCheck } from './OpenWork';
import { Fact, FactGrid, type PersonTabProps } from './parts';
import { t } from '../../../i18n';
import { rich, slot } from '../richText';

export function AccountTab({ id, card }: PersonTabProps) {
  const { data: access } = useAccess();
  const p = card.person;
  const roles = useRoles(can(access, 'ROLE_VIEW') && card.can.manageAccount);
  // Rol ve birimler: kişinin bütün birimleri kapsanmalı. Kasa personelinin penceresinde ad da düzeltilir; ad yetki değişikliği değildir.
  const editMember = card.can.editMember ?? card.can.manageAccount;
  const changeRole = editMember && (card.can.changeRole !== false || p.loginType === 'TILL');
  // Kapatılmış şubesi kapsam dışında kalan kişi yalnız pasife alınabilir.
  const changeStatus = card.can.depart && (editMember || (p.loginType !== 'TILL' && p.status === 'ACTIVE'));
  const [dialog, setDialog] = useState<'member' | 'wage' | 'depart' | 'rehire' | 'transfer' | null>(null);
  const member: Member = { id: p.id, version: p.version, loginType: p.loginType, status: p.status, user: p.user, role: p.role, units: p.units, hiredOn: p.hiredOn, shiftEnabled: p.shiftEnabled, leftOn: p.leftOn, leaveReason: p.leaveReason };

  return (
    <Stack spacing={2}>
      <SectionCard
        title={t('Hesap ve rol')}
        subtitle={t('Rol, kişinin ne görebileceğini; birimler hangi işletme ve şubelerde çalıştığını belirler.')}
        action={
          card.can.manageAccount && (changeRole || changeStatus) && (
            <Button onClick={() => setDialog('member')} sx={{ minHeight: 48 }}>{changeRole ? t('Rol ve birimleri düzenle') : t('Durumu düzenle')}</Button>
          )
        }
      >
        <FactGrid>
          <Fact label={t('Durum')}>
            <StatusBadge status={PERSON_STATE[p.state].status} label={t(PERSON_STATE[p.state].label)} />
          </Fact>
          <Fact label={t('Rol')}>{p.role.name}</Fact>
          <Fact label={t('Çalıştığı yerler')}>{p.allBranches ? t('Bütün hesap') : p.branches.map((b) => `${b.businessName} › ${b.name}`).join(', ')}</Fact>
          <Fact label={t('Hesaba katılma')}>{fmtDay(p.joinedAt)}</Fact>
          {p.loginType === 'TILL'
            ? <Fact label={t('Giriş')}>{t('Yalnızca kasada PIN ile')}</Fact>
            : <Fact label={t('E-posta')}>{p.user.email || '—'}</Fact>}
          <Fact label={t('Telefon')}>{p.user.phone}</Fact>
        </FactGrid>
      </SectionCard>

      <Employment key={'Employment-' + id} id={id} person={p} canManage={card.can.manageAccount} />

      {/* D1-9: satış ekranı PIN'i (yalnız durum; PIN gösterilmez). */}
      <PosPinSection key={'PosPinSection-' + id} membershipId={id} name={p.user.fullName} self={!!p.self} active={p.state !== 'DEPARTED'} till={p.loginType === 'TILL'} />

      {/* Oturumlar ve telefona bağlama; yönetilemeyen kişide ve eski sunucuda bölüm çizilmez. */}
      {can(access, 'MEMBER_MANAGE') && !p.self && p.loginType !== 'TILL' && p.state !== 'DEPARTED' && <MemberAppAccess key={'MemberAppAccess-' + id} id={id} name={p.user.fullName} />}
      {can(access, 'MEMBER_MANAGE') && !p.self && p.state === 'ACTIVE' && <MemberPhoneLink key={'MemberPhoneLink-' + id} id={id} name={p.user.fullName} />}
      {can(access, 'MEMBER_MANAGE') && !p.self && p.loginType !== 'TILL' && p.state !== 'DEPARTED' && <MemberSessions key={'MemberSessions-' + id} id={id} name={p.user.fullName} />}
      {can(access, 'MEMBER_MANAGE') && !p.self && p.loginType !== 'TILL' && p.state === 'ACTIVE' && <MemberViewAs key={'MemberViewAs-' + id} id={id} name={p.user.fullName} />}

      {can(access, 'PAYROLL_VIEW') && p.state !== 'DEPARTED' && (
        <SectionCard title={t('Ücret')} subtitle={t('Saatlik ya da aylık ücret ve geçerlilik tarihleri.')} action={<Button onClick={() => setDialog('wage')}>{t('Ücreti aç')}</Button>}>
          <Typography variant="body2" color="text.secondary">
            {t('Ücret bilgisi personel maliyeti hesaplarında kullanılır; yalnızca ücret yetkisi olanlar görür.')}
          </Typography>
        </SectionCard>
      )}

      <SectionCard title={t('İşten ayrılış')} subtitle={t('Ayrılan kişi hesaba giremez; kartı, vardiya ve puantaj geçmişi arşivde kalır.')}>
        {p.state === 'DEPARTED' ? (
          <>
            <FactGrid>
              <Fact label={t('Ayrılış tarihi')}>{p.leftOn ? fmtDate(p.leftOn) : ''}</Fact>
              <Fact label={t('Neden')}>{p.leaveReason ? t(DEPARTURE_REASON_LABEL[p.leaveReason]) : ''}</Fact>
              <Fact label={t('Kaydeden')}>{[p.departedByName, p.departedAt ? fmtDay(p.departedAt) : ''].filter(Boolean).join(' · ')}</Fact>
              {p.leaveNote && <Fact label={t('Not')}>{p.leaveNote}</Fact>}
            </FactGrid>
            {card.can.depart && (
              <Button variant="outlined" sx={{ mt: 2 }} onClick={() => setDialog('rehire')}>
                {t('Ayrılışı geri al (yeniden işe al)')}
              </Button>
            )}
          </>
        ) : card.can.depart ? (
          <Button variant="outlined" color="error" onClick={() => setDialog('depart')}>
            {t('İşten ayrılışı kaydet')}
          </Button>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {p.self ? t('Kendi ayrılışınızı kaydedemezsiniz.') : t('Bu kişinin ayrılışını kaydetme yetkiniz yok.')}
          </Typography>
        )}
      </SectionCard>

      {p.loginType !== 'TILL' && card.can.transferOwnership && (
        <SectionCard title={t('Hesap sahipliği')} subtitle={t('Hesabın sahibi olmayı bu kişiye devredebilirsiniz. Abonelik ve hesabı kapatma yetkisi yeni sahibe geçer.')}>
          <Button variant="outlined" color="error" onClick={() => setDialog('transfer')}>
            {t('Sahipliği {kisi} adlı kişiye devret', { kisi: p.user.fullName })}
          </Button>
        </SectionCard>
      )}

      {dialog === 'member' && <MemberDialog key={'MemberDialog-' + id} member={member} roles={roles.data ?? []} changeRole={changeRole} onClose={() => setDialog(null)} />}
      {dialog === 'wage' && <WageDialog membershipId={id} personName={p.user.fullName} onClose={() => setDialog(null)} />}
      {dialog === 'depart' && <DepartDialog version={p.version} key={'DepartDialog-' + id} id={id} name={p.user.fullName} hiredOn={p.hiredOn} onClose={() => setDialog(null)} />}
      {dialog === 'rehire' && <RehireDialog key={'RehireDialog-' + id} version={p.version} id={id} name={p.user.fullName} hiredOn={p.hiredOn} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && <TransferDialog id={id} name={p.user.fullName} onClose={() => setDialog(null)} />}
    </Stack>
  );
}

function Employment({ id, person, canManage }: { id: string; person: PersonView; canManage: boolean }) {
  const [edit, setEdit] = useState<{ value: string; version?: string } | null>(null);
  const hiredOn = edit?.value ?? person.hiredOn ?? '';
  const [notice, setNotice] = useState<string | null>(null);
  const save = useAccountMutation<{ hiredOn?: string | null; shiftEnabled?: boolean }, PersonView & { futureShifts?: number }>(
    (api, body) => api.patch(`/personnel/people/${id}/employment`, { ...body, expectedVersion: edit ? edit.version : person.version }),
    [...PERSON_INVALIDATE, 'branch-staff'],
  );
  const stale = usePersonConflict(save.error);
  const dirty = !!edit && hiredOn !== (person.hiredOn ?? '');
  const future = hiredOn > todayKey();

  return (
    <SectionCard title={t('Çalışma bilgileri')} subtitle={t('İşe giriş tarihi kıdemi belirler; izin hakkı gibi hesaplar bu tarihe dayanır.')}>
      <ErrorAlert error={save.error} />
      {stale && <Button onClick={() => { setEdit(null); save.reset(); }}>{t('Vazgeç')}</Button>}
      {notice && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
        <TextField
          type="date"
          label={t('İşe giriş tarihi')}
          value={hiredOn}
          onChange={(e) => {
            if (stale) save.reset();
            setEdit(e.target.value === (person.hiredOn ?? '') ? null : {
              value: e.target.value, version: !edit || stale ? person.version : edit.version,
            });
          }}
          disabled={!canManage || save.isPending}
          error={future}
          helperText={future ? t('İşe giriş tarihi bugünden ileri olamaz.') : person.seniority ? t('Kıdem: {text}', { text: person.seniority.text }) : t('Girilmemiş')}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
          sx={{ minWidth: 220 }}
        />
        {canManage && (
          <Button variant="contained" disabled={!dirty || future || save.isPending || stale} onClick={() => save.mutate({ hiredOn: hiredOn || null }, { onSuccess: () => setEdit(null) })} sx={{ mt: { sm: 1 } }}>
            {t('Tarihi kaydet')}
          </Button>
        )}
      </Stack>
      <Box sx={{ mt: 2.5 }}>
        <FormControlLabel
          control={
            <Switch
              checked={person.shiftEnabled}
              disabled={!canManage || save.isPending || dirty || stale || person.state !== 'ACTIVE'}
              onChange={(e) => {
                // Değer burada alınır: yanıt geldiğinde denetimli anahtar eski hâline dönmüş olabilir.
                const next = e.target.checked;
                save.mutate(
                  { shiftEnabled: next },
                  {
                    onSuccess: (r) =>
                      setNotice(
                        next
                          ? t('Mesai açıldı: kişiye yeniden vardiya yazılabilir.')
                          : r?.futureShifts
                            ? t('Mesai kapatıldı. İleri tarihli {n} vardiyası duruyor; gerekirse Vardiya planından kaldırın.', { n: r.futureShifts })
                            : t('Mesai kapatıldı: yeni vardiya yazılamaz.'),
                      ),
                  },
                );
              }}
            />
          }
          label={person.shiftEnabled ? t('Mesai aktif') : t('Mesai kapalı')}
        />
        <Typography variant="body2" color="text.secondary">
          {t('Kapalıyken kişiye yeni vardiya yazılamaz, açık vardiyalara seçilemez, vardiya devri alamaz ve puantajda beklenen kişiler arasında sayılmaz. Hesaba girebilir; giriş-çıkış kaydı engellenmez. Muhasebeci ya da ortak gibi vardiyalı çalışmayan kişiler için kullanın.')}
        </Typography>
      </Box>
    </SectionCard>
  );
}

function DepartDialog({ version, id, name, hiredOn, onClose }: { version?: string; id: string; name: string; hiredOn: string | null; onClose(): void }) {
  const [expectedVersion] = useState(version);
  const check = useDepartureCheck(id);
  const [leftOn, setLeftOn] = useState(todayKey());
  const [reason, setReason] = useState<DepartureReason>('RESIGNED');
  const [note, setNote] = useState('');
  const [removeShifts, setRemoveShifts] = useState(true);
  const save = useAccountMutation<void>(
    (api) => api.post(`/personnel/people/${id}/departure`, { expectedVersion, leftOn, reason, note: note.trim() || null, removeFutureShifts: removeShifts }),
    [...PERSON_INVALIDATE, 'shifts', 'branch-staff', 'personnel-changes', 'members-till-options', 'pos-pin-status', 'pos-staff'],
  );
  const future = leftOn > todayKey();
  const beforeHire = !!hiredOn && !!leftOn && leftOn < hiredOn;
  const stale = usePersonConflict(save.error);
  const disabled = stale || save.isPending || !leftOn || future || beforeHire || check.isFetching;

  const send = () => save.mutate(undefined, { onSuccess: onClose });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!disabled) send();
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{name}{t(': işten ayrılış')}</DialogTitle>
        <DialogContent>
          <Box sx={{ mb: 2 }}>
            <OpenWork check={check} busy={save.isPending} leaving />
          </Box>
          <ErrorAlert error={save.error} onRetry={retryIfBusy(save.error, () => !disabled && send())} />
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('Kişi hesaba giremez ve Ayrılanlar listesine taşınır. Kartı ve geçmiş kayıtları silinmez; ayrılışı sonradan geri alabilirsiniz.')}
          </Typography>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                type="date"
                label={t('Ayrılış tarihi')}
                value={leftOn}
                onChange={(e) => setLeftOn(e.target.value)}
                error={future || beforeHire}
                helperText={future ? t('Ayrılış tarihi bugünden ileri olamaz.') : beforeHire ? t('Ayrılış tarihi işe girişten önce olamaz.') : undefined}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
                fullWidth
              />
              <TextField select label={t('Ayrılış nedeni')} value={reason} onChange={(e) => setReason(e.target.value as DepartureReason)} fullWidth>
                {DEPARTURE_REASONS.map((r) => (
                  <MenuItem key={r} value={r}>
                    {t(DEPARTURE_REASON_LABEL[r])}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} helperText={t('Yalnızca yetkili yöneticiler görür.')} />
            <FormControlLabel control={<Checkbox checked={removeShifts} onChange={(e) => setRemoveShifts(e.target.checked)} />} label={t('İleri tarihli vardiyalarını kaldır')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color="error" disabled={disabled}>
            {t('Ayrılışı kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function RehireDialog({ version, id, name, hiredOn, onClose }: { version?: string; id: string; name: string; hiredOn: string | null; onClose(): void }) {
  const [expectedVersion] = useState(version);
  const [mode, setMode] = useState<'keep' | 'new'>('keep');
  const [newHiredOn, setNewHiredOn] = useState(todayKey());
  const save = useAccountMutation<void>((api) => api.post(`/personnel/people/${id}/rehire`, { expectedVersion, ...(mode === 'new' ? { hiredOn: newHiredOn } : {}) }), [...PERSON_INVALIDATE, 'branch-staff']);
  const stale = usePersonConflict(save.error);
  const future = newHiredOn > todayKey();
  const disabled = stale || save.isPending || (mode === 'new' && (!newHiredOn || future));
  const send = () => save.mutate(undefined, { onSuccess: onClose });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{name}{t(': yeniden işe al')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} onRetry={retryIfBusy(save.error, () => !disabled && send())} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Ayrılış kaydı kaldırılır; kişi eski rolü ve birimleriyle hesaba yeniden girebilir.')}
        </Typography>
        <TextField select label={t('İşe giriş tarihi')} value={mode} onChange={(e) => setMode(e.target.value as 'keep' | 'new')} fullWidth>
          <MenuItem value="keep">{hiredOn ? t('Eski tarih kalsın ({tarih})', { tarih: fmtDate(hiredOn) }) : t('Değiştirme (girilmemiş)')}</MenuItem>
          <MenuItem value="new">{t('Yeni işe giriş tarihi gir')}</MenuItem>
        </TextField>
        {mode === 'new' && (
          <TextField
            type="date"
            label={t('Yeni işe giriş tarihi')}
            value={newHiredOn}
            onChange={(e) => setNewHiredOn(e.target.value)}
            error={future}
            helperText={future ? t('İşe giriş tarihi bugünden ileri olamaz.') : t('Kıdem bu tarihten yeniden başlar.')}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
            fullWidth
            sx={{ mt: 2 }}
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={disabled} onClick={send}>
          {t('Yeniden işe al')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Hesap sahipliğinin devri: parola yeniden istenir, eski sahibin yeni rolü seçilir. */
function TransferDialog({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const options = useOwnershipOptions();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [roleId, setRoleId] = useState('');
  const [password, setPassword] = useState('');
  const [sure, setSure] = useState(false);
  const transfer = useAccountMutation<void>((api) => api.post('/account/ownership-transfer', { membershipId: id, password, newRoleId: roleId }), PERSON_INVALIDATE);
  const eligible = options.data?.candidates.some((c) => c.membershipId === id) ?? false;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    transfer.mutate(undefined, {
      onSuccess: async () => {
        // Yetkiler değişti: her şey yeniden yüklensin.
        await qc.invalidateQueries();
        navigate('/panel', { replace: true });
      },
    });
  }
  return (
    <Dialog open onClose={transfer.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Hesap sahipliğini devret')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={transfer.error ?? options.error} onRetry={retryIfBusy(transfer.error, submit)} />
          {options.isPending ? (
            <Loading rows={2} />
          ) : !eligible ? (
            <Alert severity="warning">{t('Sahiplik yalnızca hesaba girebilen, etkin bir kişiye devredilebilir.')}</Alert>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Alert severity="warning">
                {rich(t('{kisi} hesabın sahibi olacak: aboneliği yönetir, rolleri değiştirir ve hesabı kapatabilir. Siz seçtiğiniz role geçersiniz ve bu işlemi kendiniz geri alamazsınız. İkinize de bildirim gider; işlem kayda yazılır.', { kisi: slot('kisi') }), { kisi: <strong>{name}</strong> })}
              </Alert>
              <TextField select label={t('Devirden sonraki rolünüz')} value={roleId} onChange={(e) => setRoleId(e.target.value)} helperText={t('Sahiplik dışındaki rollerden biri.')}>
                {(options.data?.roles ?? []).map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField label={t('Parolanız')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} helperText={t('Güvenlik için parolanızı yeniden girin.')} />
              <FormControlLabel control={<Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} />} label={t('Sahipliği devretmek istediğimi onaylıyorum')} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={transfer.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color="error" disabled={transfer.isPending || !eligible || !roleId || !password || !sure}>
            {t('Sahipliği devret')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
