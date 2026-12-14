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
import { MemberDialog } from '../PeopleDialogs';
import { WageDialog } from '../WageDialog';
import { PosPinSection } from '../pos/PosPinSection';
import { Fact, FactGrid, type PersonTabProps } from './parts';

export function AccountTab({ id, card }: PersonTabProps) {
  const { data: access } = useAccess();
  const p = card.person;
  const roles = useRoles(can(access, 'ROLE_VIEW') && card.can.manageAccount);
  const [dialog, setDialog] = useState<'member' | 'wage' | 'depart' | 'rehire' | 'transfer' | null>(null);
  const member: Member = { id: p.id, status: p.status, user: p.user, role: p.role, units: p.units, hiredOn: p.hiredOn, shiftEnabled: p.shiftEnabled, leftOn: p.leftOn, leaveReason: p.leaveReason };

  return (
    <Stack spacing={2}>
      <SectionCard
        title="Hesap ve rol"
        subtitle="Rol, kişinin ne görebileceğini; birimler hangi işletme ve şubelerde çalıştığını belirler."
        action={
          card.can.manageAccount && (
            <Button onClick={() => setDialog('member')}>Rol ve birimleri düzenle</Button>
          )
        }
      >
        <FactGrid>
          <Fact label="Durum">
            <StatusBadge status={PERSON_STATE[p.state].status} label={PERSON_STATE[p.state].label} />
          </Fact>
          <Fact label="Rol">{p.role.name}</Fact>
          <Fact label="Çalıştığı yerler">{p.allBranches ? 'Bütün hesap' : p.branches.map((b) => `${b.businessName} › ${b.name}`).join(', ')}</Fact>
          <Fact label="Hesaba katılma">{fmtDay(p.joinedAt)}</Fact>
          <Fact label="E-posta">{p.user.email}</Fact>
          <Fact label="Telefon">{p.user.phone}</Fact>
        </FactGrid>
      </SectionCard>

      <Employment id={id} person={p} canManage={card.can.manageAccount} />

      {/* D1-9: satış ekranı PIN'i (yalnız durum; PIN gösterilmez). */}
      <PosPinSection membershipId={id} name={p.user.fullName} self={!!p.self} active={p.state !== 'DEPARTED'} />

      {can(access, 'PAYROLL_VIEW') && p.state !== 'DEPARTED' && (
        <SectionCard title="Ücret" subtitle="Saatlik ya da aylık ücret ve geçerlilik tarihleri." action={<Button onClick={() => setDialog('wage')}>Ücreti aç</Button>}>
          <Typography variant="body2" color="text.secondary">
            Ücret bilgisi personel maliyeti hesaplarında kullanılır; yalnızca ücret yetkisi olanlar görür.
          </Typography>
        </SectionCard>
      )}

      <SectionCard title="İşten ayrılış" subtitle="Ayrılan kişi hesaba giremez; kartı, vardiya ve puantaj geçmişi arşivde kalır.">
        {p.state === 'DEPARTED' ? (
          <>
            <FactGrid>
              <Fact label="Ayrılış tarihi">{p.leftOn ? fmtDate(p.leftOn) : ''}</Fact>
              <Fact label="Neden">{p.leaveReason ? DEPARTURE_REASON_LABEL[p.leaveReason] : ''}</Fact>
              <Fact label="Kaydeden">{[p.departedByName, p.departedAt ? fmtDay(p.departedAt) : ''].filter(Boolean).join(' · ')}</Fact>
              {p.leaveNote && <Fact label="Not">{p.leaveNote}</Fact>}
            </FactGrid>
            {card.can.depart && (
              <Button variant="outlined" sx={{ mt: 2 }} onClick={() => setDialog('rehire')}>
                Ayrılışı geri al (yeniden işe al)
              </Button>
            )}
          </>
        ) : card.can.depart ? (
          <Button variant="outlined" color="error" onClick={() => setDialog('depart')}>
            İşten ayrılışı kaydet
          </Button>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {p.self ? 'Kendi ayrılışınızı kaydedemezsiniz.' : 'Bu kişinin ayrılışını kaydetme yetkiniz yok.'}
          </Typography>
        )}
      </SectionCard>

      {card.can.transferOwnership && (
        <SectionCard title="Hesap sahipliği" subtitle="Hesabın sahibi olmayı bu kişiye devredebilirsiniz. Abonelik ve hesabı kapatma yetkisi yeni sahibe geçer.">
          <Button variant="outlined" color="error" onClick={() => setDialog('transfer')}>
            Sahipliği {p.user.fullName} adlı kişiye devret
          </Button>
        </SectionCard>
      )}

      {dialog === 'member' && <MemberDialog member={member} roles={roles.data ?? []} onClose={() => setDialog(null)} />}
      {dialog === 'wage' && <WageDialog membershipId={id} personName={p.user.fullName} onClose={() => setDialog(null)} />}
      {dialog === 'depart' && <DepartDialog id={id} name={p.user.fullName} hiredOn={p.hiredOn} onClose={() => setDialog(null)} />}
      {dialog === 'rehire' && <RehireDialog id={id} name={p.user.fullName} hiredOn={p.hiredOn} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && <TransferDialog id={id} name={p.user.fullName} onClose={() => setDialog(null)} />}
    </Stack>
  );
}

function Employment({ id, person, canManage }: { id: string; person: PersonView; canManage: boolean }) {
  const [hiredOn, setHiredOn] = useState(person.hiredOn ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  const save = useAccountMutation<{ hiredOn?: string | null; shiftEnabled?: boolean }, PersonView & { futureShifts?: number }>(
    (api, body) => api.patch(`/personnel/people/${id}/employment`, body),
    [...PERSON_INVALIDATE, 'branch-staff'],
  );
  const dirty = hiredOn !== (person.hiredOn ?? '');
  const future = hiredOn > todayKey();

  return (
    <SectionCard title="Çalışma bilgileri" subtitle="İşe giriş tarihi kıdemi belirler; izin hakkı gibi hesaplar bu tarihe dayanır.">
      <ErrorAlert error={save.error} />
      {notice && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
        <TextField
          type="date"
          label="İşe giriş tarihi"
          value={hiredOn}
          onChange={(e) => setHiredOn(e.target.value)}
          disabled={!canManage}
          error={future}
          helperText={future ? 'İşe giriş tarihi bugünden ileri olamaz.' : person.seniority ? `Kıdem: ${person.seniority.text}` : 'Girilmemiş'}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
          sx={{ minWidth: 220 }}
        />
        {canManage && (
          <Button variant="contained" disabled={!dirty || future || save.isPending} onClick={() => save.mutate({ hiredOn: hiredOn || null })} sx={{ mt: { sm: 1 } }}>
            Tarihi kaydet
          </Button>
        )}
      </Stack>
      <Box sx={{ mt: 2.5 }}>
        <FormControlLabel
          control={
            <Switch
              checked={person.shiftEnabled}
              disabled={!canManage || save.isPending || person.state !== 'ACTIVE'}
              onChange={(e) => {
                // Değer burada alınır: yanıt geldiğinde denetimli anahtar eski hâline dönmüş olabilir.
                const next = e.target.checked;
                save.mutate(
                  { shiftEnabled: next },
                  {
                    onSuccess: (r) =>
                      setNotice(
                        next
                          ? 'Mesai açıldı: kişiye yeniden vardiya yazılabilir.'
                          : r?.futureShifts
                            ? `Mesai kapatıldı. İleri tarihli ${r.futureShifts} vardiyası duruyor; gerekirse Vardiya planından kaldırın.`
                            : 'Mesai kapatıldı: yeni vardiya yazılamaz.',
                      ),
                  },
                );
              }}
            />
          }
          label={person.shiftEnabled ? 'Mesai aktif' : 'Mesai kapalı'}
        />
        <Typography variant="body2" color="text.secondary">
          Kapalıyken kişiye yeni vardiya yazılamaz, açık vardiyalara seçilemez, vardiya devri alamaz ve puantajda beklenen kişiler arasında sayılmaz. Hesaba girebilir; giriş-çıkış kaydı
          engellenmez. Muhasebeci ya da ortak gibi vardiyalı çalışmayan kişiler için kullanın.
        </Typography>
      </Box>
    </SectionCard>
  );
}

function DepartDialog({ id, name, hiredOn, onClose }: { id: string; name: string; hiredOn: string | null; onClose(): void }) {
  const [leftOn, setLeftOn] = useState(todayKey());
  const [reason, setReason] = useState<DepartureReason>('RESIGNED');
  const [note, setNote] = useState('');
  const [removeShifts, setRemoveShifts] = useState(true);
  const save = useAccountMutation<void>(
    (api) => api.post(`/personnel/people/${id}/departure`, { leftOn, reason, note: note.trim() || null, removeFutureShifts: removeShifts }),
    [...PERSON_INVALIDATE, 'shifts', 'branch-staff', 'personnel-changes'],
  );
  const future = leftOn > todayKey();
  const beforeHire = !!hiredOn && !!leftOn && leftOn < hiredOn;

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{name}: işten ayrılış</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Kişi hesaba giremez ve Ayrılanlar listesine taşınır. Kartı ve geçmiş kayıtları silinmez; ayrılışı sonradan geri alabilirsiniz.
          </Typography>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                type="date"
                label="Ayrılış tarihi"
                value={leftOn}
                onChange={(e) => setLeftOn(e.target.value)}
                error={future || beforeHire}
                helperText={future ? 'Ayrılış tarihi bugünden ileri olamaz.' : beforeHire ? 'Ayrılış tarihi işe girişten önce olamaz.' : undefined}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
                fullWidth
              />
              <TextField select label="Ayrılış nedeni" value={reason} onChange={(e) => setReason(e.target.value as DepartureReason)} fullWidth>
                {DEPARTURE_REASONS.map((r) => (
                  <MenuItem key={r} value={r}>
                    {DEPARTURE_REASON_LABEL[r]}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} helperText="Yalnızca yetkili yöneticiler görür." />
            <FormControlLabel control={<Checkbox checked={removeShifts} onChange={(e) => setRemoveShifts(e.target.checked)} />} label="İleri tarihli vardiyalarını kaldır" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" color="error" disabled={save.isPending || !leftOn || future || beforeHire}>
            Ayrılışı kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function RehireDialog({ id, name, hiredOn, onClose }: { id: string; name: string; hiredOn: string | null; onClose(): void }) {
  const [mode, setMode] = useState<'keep' | 'new'>('keep');
  const [newHiredOn, setNewHiredOn] = useState(todayKey());
  const save = useAccountMutation<void>((api) => api.post(`/personnel/people/${id}/rehire`, mode === 'new' ? { hiredOn: newHiredOn } : {}), [...PERSON_INVALIDATE, 'branch-staff']);
  const future = newHiredOn > todayKey();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{name}: yeniden işe al</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Ayrılış kaydı kaldırılır; kişi eski rolü ve birimleriyle hesaba yeniden girebilir.
        </Typography>
        <TextField select label="İşe giriş tarihi" value={mode} onChange={(e) => setMode(e.target.value as 'keep' | 'new')} fullWidth>
          <MenuItem value="keep">{hiredOn ? `Eski tarih kalsın (${fmtDate(hiredOn)})` : 'Değiştirme (girilmemiş)'}</MenuItem>
          <MenuItem value="new">Yeni işe giriş tarihi gir</MenuItem>
        </TextField>
        {mode === 'new' && (
          <TextField
            type="date"
            label="Yeni işe giriş tarihi"
            value={newHiredOn}
            onChange={(e) => setNewHiredOn(e.target.value)}
            error={future}
            helperText={future ? 'İşe giriş tarihi bugünden ileri olamaz.' : 'Kıdem bu tarihten yeniden başlar.'}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
            fullWidth
            sx={{ mt: 2 }}
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending || (mode === 'new' && (!newHiredOn || future))} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          Yeniden işe al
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

  function submit(e: FormEvent) {
    e.preventDefault();
    transfer.mutate(undefined, {
      onSuccess: async () => {
        // Yetkiler değişti: her şey yeniden yüklensin.
        await qc.invalidateQueries();
        navigate('/panel', { replace: true });
      },
    });
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Hesap sahipliğini devret</DialogTitle>
        <DialogContent>
          <ErrorAlert error={transfer.error ?? options.error} />
          {options.isPending ? (
            <Loading rows={2} />
          ) : !eligible ? (
            <Alert severity="warning">Sahiplik yalnızca hesaba girebilen, etkin bir kişiye devredilebilir.</Alert>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Alert severity="warning">
                <strong>{name}</strong> hesabın sahibi olacak: aboneliği yönetir, rolleri değiştirir ve hesabı kapatabilir. Siz seçtiğiniz role geçersiniz ve bu işlemi kendiniz geri alamazsınız.
                İkinize de bildirim gider; işlem kayda yazılır.
              </Alert>
              <TextField select label="Devirden sonraki rolünüz" value={roleId} onChange={(e) => setRoleId(e.target.value)} helperText="Sahiplik dışındaki rollerden biri.">
                {(options.data?.roles ?? []).map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField label="Parolanız" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} helperText="Güvenlik için parolanızı yeniden girin." />
              <FormControlLabel control={<Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} />} label="Sahipliği devretmek istediğimi onaylıyorum" />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" color="error" disabled={transfer.isPending || !eligible || !roleId || !password || !sure}>
            Sahipliği devret
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
