/**
 * Kişi kartında "İzin istisnaları" (54. aşama): rolden bağımsız olarak bu
 * kişiye bir izin vermek ya da rolündeki bir izni geri almak; kapsam ve
 * isteğe bağlı bitiş tarihiyle. Yalnız kişinin kendisi için olan izinler
 * istisnaya konmaz; hassas izinler ayrıca onay ister. Modülü kapalı izinde
 * istisna da etkisizdir.
 */
import AddIcon from '@mui/icons-material/Add';
import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';

import type { MemberOverrides, PermissionOverride } from '../../../api/phase54';
import type { PermissionDef, Scope } from '../../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { OVERRIDE_KEYS, useMemberOverrides } from '../../../lib/phase54';
import { SCOPE_LABEL, SCOPE_ORDER } from '../../../lib/permissions';
import { useAccountMutation, usePermissionCatalog } from '../../../lib/queries';
import type { PersonTabProps } from './parts';

/** İstisnaya konabilen izinler: yalnız "kendisi" kapsamı olanlar hariç. */
export function overridablePermissions(catalog: PermissionDef[]): PermissionDef[] {
  return catalog.filter((p) => p.scopes.some((s) => s !== 'OWN'));
}

/** Rol kapsamından geniş, verilebilecek kapsamlar. */
export function grantScopes(def: PermissionDef, roleScope: Scope | undefined): Scope[] {
  const rank = (s: Scope) => SCOPE_ORDER.length - SCOPE_ORDER.indexOf(s);
  return SCOPE_ORDER.filter((s) => def.scopes.includes(s) && (!roleScope || rank(s) > rank(roleScope)));
}

export function overrideText(o: Pick<PermissionOverride, 'effect' | 'scope' | 'expiresAt' | 'expired'>): string {
  const what = o.effect === 'GRANT' ? `Verildi: ${o.scope ? SCOPE_LABEL[o.scope] : ''}` : 'Geri alındı';
  const until = o.expiresAt ? (o.expired ? ` (süresi ${fmtDate(o.expiresAt.slice(0, 10))} tarihinde doldu)` : ` (${fmtDate(o.expiresAt.slice(0, 10))} tarihine kadar)`) : '';
  return `${what}${until}`;
}

export function PermissionOverridesTab({ id }: PersonTabProps) {
  const data = useMemberOverrides(id);
  const catalog = usePermissionCatalog();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PermissionOverride | null>(null);
  const remove = useAccountMutation<string>((api, permission) => api.delete(`/members/${id}/permission-overrides/${permission}`), OVERRIDE_KEYS);

  if (data.isPending || catalog.isPending) return <Loading />;
  if (data.error) return <ErrorAlert error={data.error} />;
  const d = data.data!;
  if (d.role.isOwner) return <Alert severity="info">Hesap sahibinin bütün izinleri vardır; istisna tanımlanmaz.</Alert>;

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
        <Typography color="text.secondary">
          Rolü: <b>{d.role.name}</b>. İstisnalar rolün izinlerinin üstüne yalnız bu kişi için uygulanır.
        </Typography>
        {d.canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            İstisna ekle
          </Button>
        )}
      </Stack>
      {d.overrides.length === 0 ? (
        <EmptyState title="İstisna yok" text="Bu kişinin izinleri yalnızca rolünden geliyor." />
      ) : (
        <Table size="small" aria-label="İzin istisnaları">
          <TableHead>
            <TableRow>
              <TableCell>İzin</TableCell>
              <TableCell>Rolde</TableCell>
              <TableCell>İstisna</TableCell>
              <TableCell>Ekleyen</TableCell>
              {d.canManage && <TableCell />}
            </TableRow>
          </TableHead>
          <TableBody>
            {d.overrides.map((o) => (
              <TableRow key={o.id} sx={{ opacity: o.expired ? 0.6 : 1 }}>
                <TableCell>
                  {o.label}
                  {o.sensitive && <Chip size="small" color="warning" variant="outlined" label="Hassas" sx={{ ml: 1 }} />}
                  {o.note && (
                    <Typography variant="body2" color="text.secondary">
                      {o.note}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>{d.rolePermissions[o.permission] ? SCOPE_LABEL[d.rolePermissions[o.permission]!] : 'Yok'}</TableCell>
                <TableCell>
                  <Chip size="small" color={o.effect === 'GRANT' ? 'success' : 'error'} variant={o.expired ? 'outlined' : 'filled'} label={overrideText(o)} />
                </TableCell>
                <TableCell>
                  <Typography variant="body2">{o.createdByName ?? '-'}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {fmtDateTime(o.createdAt)}
                  </Typography>
                </TableCell>
                {d.canManage && (
                  <TableCell align="right">
                    <Button size="small" color="error" onClick={() => setRemoving(o)}>
                      Kaldır
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {adding && <AddOverrideDialog membershipId={id} data={d} catalog={catalog.data ?? []} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title="İstisna kaldırılsın mı?"
        text={`"${removing?.label ?? ''}" için istisna kaldırılır; kişi bu izinde yeniden rolündeki gibi olur.`}
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => removing && remove.mutate(removing.permission, { onSuccess: () => setRemoving(null) })}
        onClose={() => setRemoving(null)}
      />
    </Box>
  );
}

function AddOverrideDialog({ membershipId, data, catalog, onClose }: { membershipId: string; data: MemberOverrides; catalog: PermissionDef[]; onClose(): void }) {
  const options = useMemo(() => overridablePermissions(catalog), [catalog]);
  const [permission, setPermission] = useState('');
  const [effect, setEffect] = useState<'GRANT' | 'REVOKE'>('GRANT');
  const [scope, setScope] = useState<Scope | ''>('');
  const [expires, setExpires] = useState('');
  const [note, setNote] = useState('');
  const [confirmSensitive, setConfirmSensitive] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const def = options.find((p) => p.key === permission);
  const roleScope = permission ? (data.rolePermissions[permission] as Scope | undefined) : undefined;
  const scopes = def ? grantScopes(def, roleScope) : [];
  const sensitive = data.sensitivePermissions.includes(permission);
  const save = useAccountMutation<Record<string, unknown>>((api, body) => api.put(`/members/${membershipId}/permission-overrides/${permission}`, body), OVERRIDE_KEYS);
  const groups = [...new Set(options.map((o) => o.group))];

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!def) return setProblem('İzin seçin.');
    if (effect === 'GRANT' && !scope) return setProblem('Kapsam seçin.');
    if (effect === 'REVOKE' && !roleScope) return setProblem('Kişinin rolünde bu izin yok; geri alınacak bir şey yok.');
    if (expires && new Date(`${expires}T23:59:59`).getTime() <= Date.now()) return setProblem('Bitiş tarihi gelecekte olmalı.');
    if (effect === 'GRANT' && sensitive && !confirmSensitive) return setProblem('Hassas izni vermek için onay kutusunu işaretleyin.');
    setProblem(null);
    save.mutate(
      {
        effect,
        scope: effect === 'GRANT' ? scope : undefined,
        expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
        note: note.trim() || undefined,
        confirmSensitive: effect === 'GRANT' && sensitive ? true : undefined,
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>İzin istisnası: {data.fullName}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {problem && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {problem}
            </Alert>
          )}
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label="İzin"
              value={permission}
              onChange={(e) => {
                setPermission(e.target.value);
                setScope('');
                setConfirmSensitive(false);
              }}
            >
              {groups.flatMap((g) => [
                <MenuItem key={`g-${g}`} disabled sx={{ fontWeight: 600, opacity: '1 !important' }}>
                  {g}
                </MenuItem>,
                ...options
                  .filter((o) => o.group === g)
                  .map((o) => (
                    <MenuItem key={o.key} value={o.key} sx={{ pl: 3 }}>
                      {o.label}
                      {data.rolePermissions[o.key] ? ` (rolde: ${SCOPE_LABEL[data.rolePermissions[o.key]!]})` : ''}
                    </MenuItem>
                  )),
              ])}
            </TextField>
            <TextField select label="İşlem" value={effect} onChange={(e) => setEffect(e.target.value as 'GRANT' | 'REVOKE')}>
              <MenuItem value="GRANT">İzni ver (ya da kapsamını genişlet)</MenuItem>
              <MenuItem value="REVOKE" disabled={!!permission && !roleScope}>
                Rolündeki izni geri al
              </MenuItem>
            </TextField>
            {effect === 'GRANT' && (
              <TextField
                select
                label="Kapsam"
                value={scope}
                onChange={(e) => setScope(e.target.value as Scope)}
                disabled={!def}
                helperText={def && scopes.length === 0 ? 'Rol bu izni zaten en geniş kapsamda veriyor.' : undefined}
              >
                {scopes.map((s) => (
                  <MenuItem key={s} value={s}>
                    {SCOPE_LABEL[s]}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField
              type="date"
              label="Bitiş tarihi (isteğe bağlı)"
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText="Boş bırakılırsa siz kaldırana kadar geçerli."
            />
            <TextField label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
            {effect === 'GRANT' && sensitive && (
              <Alert severity="warning" icon={<WarningIcon />}>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  Bu hassas bir izindir (kişisel veriler, ücretler ya da ödeme onayı). Yalnız gerçekten gereken kişiye verin.
                </Typography>
                <FormControlLabel
                  control={<Checkbox checked={confirmSensitive} onChange={(e) => setConfirmSensitive(e.target.checked)} />}
                  label="Bu kişinin bu izne ihtiyacı olduğunu onaylıyorum"
                />
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
