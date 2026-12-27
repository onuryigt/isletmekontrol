/**
 * Kişiler sayfasının pencereleri: davet, bekleyen davetler ve üyenin rolü,
 * birimleri ve giriş durumu. Personel kartı da aynı pencereyi kullanır.
 */
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ShareIcon from '@mui/icons-material/Share';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useState } from 'react';

import { ApiError } from '../../api/client';
import type { CreatedInvitation, Invitation, Member, PersonRights, ResentInvitation, Role, Unit } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { UnitPicker } from '../../components/UnitPicker';
import { can } from '../../lib/permissions';
import { POS_PIN_STATUS_INVALIDATE } from '../../lib/posD1b';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { pinRemovedText, retryIfBusy } from '../../lib/pinBusy';
import { OpenWork, useDepartureCheck } from './person/OpenWork';
import { usePersonConflict } from './usePersonConflict';
import { EditTillStaff } from './TillStaff';
import { InvitePinField, invitePinInvalid, useInvitePin } from './pos/PosPinExtras';
import { dateFormat, t } from '../../i18n';
import { rich, slot } from './richText';

export function inviteLink(token: string, origin = window.location.origin) {
  return `${origin}/davet#${token}`;
}

/** Davetin gönderim özeti: "2 kez gönderildi, son 12.03.2027". */
export function sendText(inv: Invitation): string {
  const count = inv.sendCount ?? 1;
  const last = dateFormat().format(new Date(inv.lastSentAt ?? inv.createdAt));
  return count > 1 ? t('{n} kez gönderildi, son {tarih}', { n: count, tarih: last }) : t('Gönderildi {tarih}', { tarih: last });
}

/** Davet bağlantısının açılma durumu: "Görüldü 12.03 14:20 (2 kez)" ya da "Henüz açılmadı". */
export function seenText(inv: Invitation): string {
  if (!inv.lastOpenedAt) return t('Henüz açılmadı');
  const at = dateFormat({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(inv.lastOpenedAt));
  const n = inv.openCount ?? 1;
  return n > 1 ? t('Görüldü {zaman} ({n} kez açıldı)', { zaman: at, n }) : t('Görüldü {zaman}', { zaman: at });
}

export function PendingInvitations({ invitations, loading, roles, label }: { invitations?: Invitation[]; loading: boolean; roles: Role[]; label(u: Unit): string }) {
  const revoke = useAccountMutation<string>((api, id) => api.delete(`/invitations/${id}`), ['invitations']);
  const resend = useAccountMutation<string, ResentInvitation>((api, id) => api.post(`/invitations/${id}/resend`, {}), ['invitations']);
  const [resent, setResent] = useState<ResentInvitation | null>(null);
  if (loading) return <Loading />;
  if (!invitations?.length) return <EmptyState title={t('Bekleyen davet yok')} />;
  const expired = invitations.filter((i) => i.expired).length;
  return (
    <Card>
      <ErrorAlert error={revoke.error ?? resend.error} />
      {expired > 0 && (
        <Alert severity="warning" sx={{ m: 1 }}>
          {t('{n} davetin süresi doldu. "Yeniden gönder" yeni bir bağlantı gönderir ve süreyi 7 gün uzatır.', { n: expired })}
        </Alert>
      )}
      {resent && (
        <Alert severity="success" sx={{ m: 1 }} onClose={() => setResent(null)}>
          <Typography sx={{ fontSize: 14, mb: 1 }}>
            {resent.emailed ? t('Davet {email} adresine yeniden gönderildi.', { email: resent.email }) : t('{email} için yeni bağlantı hazır; kişiye siz iletin.', { email: resent.email })} {t('Eski bağlantı artık çalışmaz.')}
          </Typography>
          <TextField size="small" fullWidth label={t('Yeni davet bağlantısı')} value={inviteLink(resent.token)} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
        </Alert>
      )}
      <List disablePadding>
        {invitations.map((inv, i) => (
          <ListItem
            key={inv.id}
            divider={i < invitations.length - 1}
            secondaryAction={
              <Stack direction="row" spacing={0.5}>
                <Button onClick={() => resend.mutate(inv.id, { onSuccess: setResent })} disabled={resend.isPending} aria-label={t('{email} davetini yeniden gönder', { email: inv.email })}>
                  {t('Yeniden gönder')}
                </Button>
                <Button color="error" onClick={() => revoke.mutate(inv.id)} disabled={revoke.isPending}>
                  {t('İptal et')}
                </Button>
              </Stack>
            }
            sx={{ pr: 30 }}
          >
            <ListItemText
              primary={
                <>
                  {inv.email}
                  {inv.expired && (
                    <Typography component="span" color="error" sx={{ fontSize: 13, ml: 1 }}>
                      {t('Süresi doldu')}
                    </Typography>
                  )}
                  <Typography component="span" color={inv.lastOpenedAt ? 'success.main' : 'text.secondary'} sx={{ fontSize: 13, ml: 1 }}>
                    {seenText(inv)}
                  </Typography>
                </>
              }
              secondary={[roles.find((r) => r.id === inv.roleId)?.name ?? t('Rol'), inv.units.map(label).join(', '), t('Son gün {tarih}', { tarih: dateFormat().format(new Date(inv.expiresAt)) }), sendText(inv), ...(inv.hasPosPin ? [t("satış ekranı PIN'i hazır")] : [])].join(' · ')}
            />
          </ListItem>
        ))}
      </List>
    </Card>
  );
}

export function InviteDialog({ roles, onClose, pending }: {
  roles: Role[];
  onClose(): void;
  pending?: { count: number; refresh(): void; open(): void };
}) {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const choosable = roles.filter((r) => !r.isOwner);
  const defaultRole = choosable.find((r) => r.templateKey === 'STAFF') ?? choosable[0];
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState(defaultRole?.id ?? '');
  const [units, setUnits] = useState<Unit[]>(() =>
    access?.units.branchIds.length === 1 ? [{ branchId: access.units.branchIds[0] }] : branches.data?.length === 1 ? [{ branchId: branches.data[0].id }] : [],
  );
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  // D1b: isteğe bağlı satış ekranı PIN'i.
  const [posPin, setPosPin] = useState('');
  const pinMode = useInvitePin(choosable.find((r) => r.id === roleId));
  const pinAllowed = pinMode === 'field';
  const invite = useAccountMutation<void, CreatedInvitation>((api) => api.post('/invitations', { email: email.trim(), roleId, units, ...(pinAllowed && posPin ? { posPin } : {}) }), ['invitations']);
  const accountScope = access?.permissions.MEMBER_MANAGE === 'ACCOUNT';
  const unitsMissing = !accountScope && units.length === 0;

  const duplicate = (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === 'INVITATION_PENDING';
  const showPending = duplicate(invite.error);
  const disabled = showPending || invite.isPending || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !roleId || unitsMissing || (pinAllowed && invitePinInvalid(posPin));
  const send = () => {
    if (disabled) return;
    invite.mutate(undefined, {
      onSuccess: setCreated,
      onError: (error) => { if (duplicate(error)) pending?.refresh(); },
    });
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    send();
  }

  if (created) {
    const link = inviteLink(created.token);
    const share = typeof navigator !== 'undefined' && 'share' in navigator;
    return (
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>{t('Davet hazır')}</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>
            {created.emailed ? (
              <>
                {rich(t('Davet e-postası {email} adresine gönderildi. İsterseniz bağlantıyı kendiniz de iletebilirsiniz. Bağlantı 7 gün geçerli ve bir kez kullanılabilir.', { email: slot('email') }), { email: <strong>{created.email}</strong> })}
              </>
            ) : (
              <>
                {rich(t('Bu bağlantıyı {email} adresinin sahibine gönderin. Bağlantı 7 gün geçerli ve bir kez kullanılabilir.', { email: slot('email') }), { email: <strong>{created.email}</strong> })}
              </>
            )}
          </Typography>
          <TextField label={t('Davet bağlantısı')} value={link} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
          <Alert severity="info" variant="outlined" sx={{ mt: 2 }}>
            {t('Bağlantı yalnızca şimdi gösterilir. Kaybolursa bekleyen davetlerde "Yeniden gönder" ile yeni bağlantı alın.')}
          </Alert>
        </DialogContent>
        <DialogActions>
          {share && (
            <Button startIcon={<ShareIcon />} onClick={() => navigator.share({ title: t('Ekibe katılın'), url: link }).catch(() => undefined)}>
              {t('Paylaş')}
            </Button>
          )}
          <Button
            startIcon={<ContentCopyIcon />}
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? t('Kopyalandı') : t('Kopyala')}
          </Button>
          <Button variant="contained" onClick={onClose}>
            {t('Tamam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Kişi davet et')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={invite.error} onRetry={retryIfBusy(invite.error, send)} />
          {showPending && pending && (
            <Button type="button" onClick={pending.open}>{t('Bekleyen davetler ({n})', { n: pending.count })}</Button>
          )}
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label={t('E-posta')} type="email" value={email} disabled={invite.isPending} onChange={(e) => {
              if (invite.isError && email.trim().toLowerCase() !== e.target.value.trim().toLowerCase()) invite.reset();
              setEmail(e.target.value);
            }} autoFocus />
            <TextField select label={t('Rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)} helperText={choosable.find((r) => r.id === roleId)?.description ?? undefined}>
              {choosable.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            <UnitPicker
              value={units}
              onChange={setUnits}
              businesses={businesses.data ?? []}
              branches={branches.data ?? []}
              helperText={unitsMissing ? t('En az bir işletme veya şube seçin.') : t('Kişi yalnızca seçtiğiniz yerlerin bilgilerini görür.')}
              error={unitsMissing && invite.isError}
            />
            {pinAllowed && <InvitePinField value={posPin} onChange={setPosPin} />}
            {pinMode === 'own' && (
              <Typography variant="body2" color="text.secondary">
                {t("Bu roldeki kişi satış ekranı PIN'ini kendisi belirler (Hesabım sayfasından).")}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={disabled}>
            {t('Davet oluştur')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** `changeRole` false ise yalnız etkin/pasif durumu değişir: rol ve birimler gösterilmez. */
export function MemberDialog({ member: initial, roles, changeRole, onClose }: { member: Member; roles: Role[]; changeRole?: PersonRights['changeRole']; onClose(): void }) {
  const [member] = useState(initial);
  if (member.loginType === 'TILL') return <EditTillStaff member={member} onClose={onClose} />;
  return <PanelMemberDialog member={member} roles={roles} changeRole={changeRole} onClose={onClose} />;
}

function PanelMemberDialog({ member, roles, changeRole = true, onClose }: { member: Member; roles: Role[]; changeRole?: boolean; onClose(): void }) {
  const { data: access } = useAccess();
  const { user } = useSession();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [roleId, setRoleId] = useState(member.role.id);
  const [units, setUnits] = useState<Unit[]>(member.units);
  const fixed = member.units.some(u => u.locked);
  const keys = (rows: Unit[]) => rows.map(u => u.branchId ? 'b:' + u.branchId : 'i:' + u.businessId).sort();
  const changedUnits = !fixed && JSON.stringify(keys(units)) !== JSON.stringify(keys(member.units));
  const [active, setActive] = useState(member.status === 'ACTIVE');
  const choosable = roles.filter((r) => !r.isOwner || access?.role.isOwner);
  const save = useAccountMutation<void, { pinRemoved?: boolean } | undefined>(
    (api) =>
      api.patch(`/members/${member.id}`, {
        expectedVersion: member.version,
        roleId: roleId !== member.role.id ? roleId : undefined,
        units: !changedUnits ? undefined : units.map((u) => (u.branchId ? { branchId: u.branchId } : { businessId: u.businessId })),
        status: active === (member.status === 'ACTIVE') ? undefined : active ? 'ACTIVE' : 'DISABLED',
      }),
    ['members', 'personnel-people', 'personnel-card', ...POS_PIN_STATUS_INVALIDATE],
  );
  const disabling = member.status === 'ACTIVE' && !active && member.user.id !== user?.id;
  const check = useDepartureCheck(member.id, disabling);

  const stale = usePersonConflict(save.error);
  const changed = changedUnits || roleId !== member.role.id || active !== (member.status === 'ACTIVE');
  const checkingWork = disabling && (check.isPending || check.isFetching);
  const disabled = save.isPending || stale || !changed || checkingWork;
  const submit = () => {
    if (disabled) return;
    save.mutate(undefined, { onSuccess: (r) => !r?.pinRemoved && onClose() });
  };
  if (save.data?.pinRemoved) {
    return (
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>{member.user.fullName}</DialogTitle>
        <DialogContent>
          <Alert severity="info">{pinRemovedText(member.user.fullName)}</Alert>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onClose} sx={{ minHeight: 48 }}>
            {t('Tamam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{member.user.fullName}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} onRetry={disabled ? undefined : retryIfBusy(save.error, submit)} />
        <Box sx={{ pt: 1 }}>
          <Stack spacing={2}>
            {changeRole && (
              <>
                <TextField select label={t('Rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={choosable.length === 0}>
                  {(choosable.some((r) => r.id === member.role.id) ? choosable : [...choosable, { ...member.role, description: null, templateKey: null, permissions: [] }]).map((r) => (
                    <MenuItem key={r.id} value={r.id}>
                      {r.name}
                    </MenuItem>
                  ))}
                </TextField>
                <UnitPicker readOnly={fixed} value={units} onChange={setUnits} businesses={businesses.data ?? []} branches={branches.data ?? []} />
              </>
            )}
            <FormControlLabel
              control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />}
              label={active ? t('Etkin: hesaba girebilir') : t('Pasif: hesaba giremez')}
            />
            {disabling && <OpenWork check={check} busy={save.isPending} leaving={false} />}
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={disabled} onClick={submit}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
