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
import { useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';

import { ApiError } from '../../api/client';
import type { CreatedInvitation, Invitation, Member, ResentInvitation, Role, Unit } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { UnitPicker } from '../../components/UnitPicker';
import { can } from '../../lib/permissions';
import { unitLabel, useAccountMutation, useBranches, useBusinesses, useInvitations, useRoles } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { InvitePinField, invitePinInvalid, useInvitePinAllowed } from './pos/PosPinExtras';
import { dateFormat, t } from '../../i18n';
import { rich, slot } from './richText';

export function isPendingInvitation(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.code === 'INVITATION_PENDING';
}

/** 409 yanıtı davetin kimliğini vermez. Sadece yöneticinin görebildiği davetler kullanılır. */
type PendingActionProps = { email: string; disabled?: boolean; onResolved(): void };

export function PendingInviteAction(props: PendingActionProps) {
  const { data: access } = useAccess();
  const { view, accountId, user } = useSession();
  if (view || !accountId || !user || !can(access, 'MEMBER_MANAGE')) return null;
  return <PendingForAddress key={JSON.stringify([accountId, user.id, props.email])} {...props} />;
}

function PendingForAddress({ email, disabled, onResolved }: PendingActionProps) {
  const { data: access } = useAccess();
  const { accountId } = useSession();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const actions = useInvitationActions();
  const load = open && !disabled;
  const invitations = useInvitations(load);
  const roles = useRoles(load);
  const businesses = useBusinesses(load && can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(load && can(access, 'BRANCH_VIEW'));
  // 409: başka bir oturumda oluşturulmuş olabilir. Açık listeleri de güncelle.
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ['invitations', accountId] });
  }, [client, accountId, email]);

  const matches = invitations.data?.filter(inv => !inv.expired && inv.email.trim().toLowerCase() === email.trim().toLowerCase());
  const denied = invitations.error instanceof ApiError && [401, 403].includes(invitations.error.status);
  return (
    <Box sx={{ my: 1 }}>
      <Button type="button" disabled={disabled} aria-expanded={open} onClick={() => {
        if (!open) void invitations.refetch();
        setOpen(!open);
      }}>
        {open ? t('Kapat') : t('Bekleyen daveti yönet')}
      </Button>
      {open && !denied && actions.notice}
      {load && invitations.isError && <ErrorAlert error={invitations.error} onRetry={() => void invitations.refetch()} />}
      {load && !invitations.isError && (
        <InvitationList actions={actions} onRevoked={onResolved} invitations={matches}
          loading={invitations.isPending || (!matches?.length && invitations.isFetching)}
          roles={roles.data ?? []} label={unit => unitLabel(unit, businesses.data, branches.data)} />
      )}
    </Box>
  );
}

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

// Bir seferlik bağlantıyı liste yenilemesinden ve geçici form kilidinden ayrı tut.
function useInvitationActions() {
  const { accountId } = useSession();
  const client = useQueryClient();
  const [resent, setResent] = useState<ResentInvitation | null>(null);
  const revoke = useAccountMutation<string>((api, id) => api.delete(`/invitations/${id}`), []);
  const resend = useAccountMutation<string, ResentInvitation>((api, id) => api.post(`/invitations/${id}/resend`, {}), []);
  function refresh() {
    void client.invalidateQueries({ queryKey: ['invitations', accountId] });
  }
  function handleError(error: unknown, id: string) {
    if (!(error instanceof ApiError)) return;
    if (error.status === 404 || error.status === 403) {
      setResent(prev => prev?.id === id ? null : prev);
    }
    if (error.status === 404 || error.status === 409 || error.status === 403) refresh();
  }
  return {
    busy: resend.isPending || revoke.isPending,
    error: revoke.error ?? resend.error,
    send(id: string) {
      revoke.reset();
      resend.mutate(id, {
        onSuccess: result => {
          setResent(result);
          refresh();
        },
        onError: handleError,
      });
    },
    cancel(id: string, onRevoked?: () => void) {
      resend.reset();
      revoke.mutate(id, {
        onSuccess: () => {
          setResent(prev => prev?.id === id ? null : prev);
          refresh();
          onRevoked?.();
        },
        onError: handleError,
      });
    },
    notice: resent && (
      <Alert severity="success" sx={{ m: 1 }} onClose={() => setResent(null)}>
        <Typography sx={{ fontSize: 14, mb: 1 }}>
          {resent.emailed ? t('Davet {email} adresine yeniden gönderildi.', { email: resent.email }) : t('{email} için yeni bağlantı hazır; kişiye siz iletin.', { email: resent.email })} {t('Eski bağlantı artık çalışmaz.')}
        </Typography>
        <TextField size="small" fullWidth label={t('Yeni davet bağlantısı')} value={inviteLink(resent.token)} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
      </Alert>
    ),
  };
}

type InvitationListProps = { invitations?: Invitation[]; loading: boolean; roles: Role[]; label(u: Unit): string };

export function PendingInvitations(props: InvitationListProps) {
  const { user, accountId } = useSession();
  return <AccountInvitations key={JSON.stringify([accountId, user?.id])} {...props} />;
}

function AccountInvitations(props: InvitationListProps) {
  const actions = useInvitationActions();
  return <>{actions.notice}<InvitationList actions={actions} {...props} /></>;
}

function InvitationList({ invitations, loading, roles, label, onRevoked, actions }: InvitationListProps & {
  onRevoked?(): void;
  actions: ReturnType<typeof useInvitationActions>;
}) {
  if (loading) return <Loading />;
  if (!invitations?.length) return onRevoked ? (
    <>
      <Typography role="status">{t('Davet az önce kabul veya iptal edilmiş olabilir.')}</Typography>
      <Button type="button" onClick={onRevoked}>{t('Tekrar dene')}</Button>
    </>
  ) : <EmptyState title={t('Bekleyen davet yok')} />;
  const expired = invitations.filter((i) => i.expired).length;
  return (
    <Card>
      <ErrorAlert error={actions.error} />
      {expired > 0 && (
        <Alert severity="warning" sx={{ m: 1 }}>
          {t('{n} davetin süresi doldu. "Yeniden gönder" yeni bir bağlantı gönderir ve süreyi 7 gün uzatır.', { n: expired })}
        </Alert>
      )}
      <List disablePadding>
        {invitations.map((inv, i) => (
          <ListItem
            key={inv.id}
            divider={i < invitations.length - 1}
            secondaryAction={
              <Stack direction="row" spacing={0.5}>
                <Button onClick={() => actions.send(inv.id)} disabled={actions.busy} aria-label={t('{email} davetini yeniden gönder', { email: inv.email })}>
                  {t('Yeniden gönder')}
                </Button>
                <Button color="error" onClick={() => actions.cancel(inv.id, onRevoked)} disabled={actions.busy}>
                  {t('İptal et')}
                </Button>
              </Stack>
            }
            sx={{
              pr: { xs: 2, sm: 30 }, flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' },
              overflowWrap: 'anywhere',
              '& .MuiListItemSecondaryAction-root': { position: { xs: 'static', sm: 'absolute' }, transform: { xs: 'none', sm: 'translateY(-50%)' } },
            }}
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

export function InviteDialog({ roles, onClose }: { roles: Role[]; onClose(): void }) {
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
  const pinAllowed = useInvitePinAllowed(choosable.find((r) => r.id === roleId));
  const invite = useAccountMutation<void, CreatedInvitation>((api) => api.post('/invitations', { email: email.trim(), roleId, units, ...(pinAllowed && posPin ? { posPin } : {}) }), ['invitations']);
  const accountScope = access?.permissions.MEMBER_MANAGE === 'ACCOUNT';
  const unitsMissing = !accountScope && units.length === 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (invite.isPending || isPendingInvitation(invite.error)) return;
    invite.mutate(undefined, { onSuccess: setCreated });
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
          <ErrorAlert error={invite.error} />
          {isPendingInvitation(invite.error) && <PendingInviteAction key={email} email={email} disabled={invite.isPending} onResolved={invite.reset} />}
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label={t('E-posta')} type="email" value={email} disabled={invite.isPending} onChange={(e) => { invite.reset(); setEmail(e.target.value); }} autoFocus />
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
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={invite.isPending || isPendingInvitation(invite.error) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !roleId || unitsMissing || (pinAllowed && invitePinInvalid(posPin))}>
            {t('Davet oluştur')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function MemberDialog({ member, roles, onClose }: { member: Member; roles: Role[]; onClose(): void }) {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [roleId, setRoleId] = useState(member.role.id);
  const [units, setUnits] = useState<Unit[]>(member.units);
  const [active, setActive] = useState(member.status === 'ACTIVE');
  const choosable = roles.filter((r) => !r.isOwner || access?.role.isOwner);
  const save = useAccountMutation<void>(
    (api) =>
      api.patch(`/members/${member.id}`, {
        roleId: roleId !== member.role.id ? roleId : undefined,
        units: units.map((u) => (u.branchId ? { branchId: u.branchId } : { businessId: u.businessId })),
        status: active ? 'ACTIVE' : 'DISABLED',
      }),
    ['members', 'personnel-people', 'personnel-card'],
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{member.user.fullName}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Box sx={{ pt: 1 }}>
          <Stack spacing={2}>
            <TextField select label={t('Rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={choosable.length === 0}>
              {(choosable.some((r) => r.id === member.role.id) ? choosable : [...choosable, { ...member.role, description: null, templateKey: null, permissions: [] }]).map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            <UnitPicker value={units} onChange={setUnits} businesses={businesses.data ?? []} branches={branches.data ?? []} />
            <FormControlLabel
              control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />}
              label={active ? t('Etkin: hesaba girebilir') : t('Pasif: hesaba giremez')}
            />
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
