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

import type { CreatedInvitation, Invitation, Member, ResentInvitation, Role, Unit } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { UnitPicker } from '../../components/UnitPicker';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { InvitePinField, invitePinInvalid, useInvitePinAllowed } from './pos/PosPinExtras';

export function inviteLink(token: string, origin = window.location.origin) {
  return `${origin}/davet#${token}`;
}

/** Davetin gönderim özeti: "2 kez gönderildi, son 12.03.2027". */
export function sendText(inv: Invitation): string {
  const count = inv.sendCount ?? 1;
  const last = new Date(inv.lastSentAt ?? inv.createdAt).toLocaleDateString('tr-TR');
  return count > 1 ? `${count} kez gönderildi, son ${last}` : `Gönderildi ${last}`;
}

/** Davet bağlantısının açılma durumu: "Görüldü 12.03 14:20 (2 kez)" ya da "Henüz açılmadı". */
export function seenText(inv: Invitation): string {
  if (!inv.lastOpenedAt) return 'Henüz açılmadı';
  const at = new Date(inv.lastOpenedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const n = inv.openCount ?? 1;
  return n > 1 ? `Görüldü ${at} (${n} kez açıldı)` : `Görüldü ${at}`;
}

export function PendingInvitations({ invitations, loading, roles, label }: { invitations?: Invitation[]; loading: boolean; roles: Role[]; label(u: Unit): string }) {
  const revoke = useAccountMutation<string>((api, id) => api.delete(`/invitations/${id}`), ['invitations']);
  const resend = useAccountMutation<string, ResentInvitation>((api, id) => api.post(`/invitations/${id}/resend`, {}), ['invitations']);
  const [resent, setResent] = useState<ResentInvitation | null>(null);
  if (loading) return <Loading />;
  if (!invitations?.length) return <EmptyState title="Bekleyen davet yok" />;
  const expired = invitations.filter((i) => i.expired).length;
  return (
    <Card>
      <ErrorAlert error={revoke.error ?? resend.error} />
      {expired > 0 && (
        <Alert severity="warning" sx={{ m: 1 }}>
          {expired} davetin süresi doldu. "Yeniden gönder" yeni bir bağlantı gönderir ve süreyi 7 gün uzatır.
        </Alert>
      )}
      {resent && (
        <Alert severity="success" sx={{ m: 1 }} onClose={() => setResent(null)}>
          <Typography sx={{ fontSize: 14, mb: 1 }}>
            {resent.emailed ? `Davet ${resent.email} adresine yeniden gönderildi.` : `${resent.email} için yeni bağlantı hazır; kişiye siz iletin.`} Eski bağlantı artık çalışmaz.
          </Typography>
          <TextField size="small" fullWidth label="Yeni davet bağlantısı" value={inviteLink(resent.token)} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
        </Alert>
      )}
      <List disablePadding>
        {invitations.map((inv, i) => (
          <ListItem
            key={inv.id}
            divider={i < invitations.length - 1}
            secondaryAction={
              <Stack direction="row" spacing={0.5}>
                <Button onClick={() => resend.mutate(inv.id, { onSuccess: setResent })} disabled={resend.isPending} aria-label={`${inv.email} davetini yeniden gönder`}>
                  Yeniden gönder
                </Button>
                <Button color="error" onClick={() => revoke.mutate(inv.id)} disabled={revoke.isPending}>
                  İptal et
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
                      Süresi doldu
                    </Typography>
                  )}
                  <Typography component="span" color={inv.lastOpenedAt ? 'success.main' : 'text.secondary'} sx={{ fontSize: 13, ml: 1 }}>
                    {seenText(inv)}
                  </Typography>
                </>
              }
              secondary={`${roles.find((r) => r.id === inv.roleId)?.name ?? 'Rol'} · ${inv.units.map(label).join(', ')} · Son gün ${new Date(inv.expiresAt).toLocaleDateString('tr-TR')} · ${sendText(inv)}${inv.hasPosPin ? " · satış ekranı PIN'i hazır" : ''}`}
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
    invite.mutate(undefined, { onSuccess: setCreated });
  }

  if (created) {
    const link = inviteLink(created.token);
    const share = typeof navigator !== 'undefined' && 'share' in navigator;
    return (
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>Davet hazır</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>
            {created.emailed ? (
              <>
                Davet e-postası <strong>{created.email}</strong> adresine gönderildi. İsterseniz bağlantıyı kendiniz de iletebilirsiniz. Bağlantı 7 gün geçerli ve bir kez
                kullanılabilir.
              </>
            ) : (
              <>
                Bu bağlantıyı <strong>{created.email}</strong> adresinin sahibine gönderin. Bağlantı 7 gün geçerli ve bir kez kullanılabilir.
              </>
            )}
          </Typography>
          <TextField label="Davet bağlantısı" value={link} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
          <Alert severity="info" variant="outlined" sx={{ mt: 2 }}>
            Bağlantı yalnızca şimdi gösterilir. Kaybolursa bekleyen davetlerde "Yeniden gönder" ile yeni bağlantı alın.
          </Alert>
        </DialogContent>
        <DialogActions>
          {share && (
            <Button startIcon={<ShareIcon />} onClick={() => navigator.share({ title: 'Ekibe katılın', url: link }).catch(() => undefined)}>
              Paylaş
            </Button>
          )}
          <Button
            startIcon={<ContentCopyIcon />}
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? 'Kopyalandı' : 'Kopyala'}
          </Button>
          <Button variant="contained" onClick={onClose}>
            Tamam
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Kişi davet et</DialogTitle>
        <DialogContent>
          <ErrorAlert error={invite.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="E-posta" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            <TextField select label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} helperText={choosable.find((r) => r.id === roleId)?.description ?? undefined}>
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
              helperText={unitsMissing ? 'En az bir işletme veya şube seçin.' : 'Kişi yalnızca seçtiğiniz yerlerin bilgilerini görür.'}
              error={unitsMissing && invite.isError}
            />
            {pinAllowed && <InvitePinField value={posPin} onChange={setPosPin} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={invite.isPending || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !roleId || unitsMissing || (pinAllowed && invitePinInvalid(posPin))}>
            Davet oluştur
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
            <TextField select label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={choosable.length === 0}>
              {(choosable.some((r) => r.id === member.role.id) ? choosable : [...choosable, { ...member.role, description: null, templateKey: null, permissions: [] }]).map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            <UnitPicker value={units} onChange={setUnits} businesses={businesses.data ?? []} branches={branches.data ?? []} />
            <FormControlLabel
              control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />}
              label={active ? 'Etkin: hesaba girebilir' : 'Pasif: hesaba giremez'}
            />
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
