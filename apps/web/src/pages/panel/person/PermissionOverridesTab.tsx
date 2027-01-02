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
import { POS_PIN_STATUS_INVALIDATE } from '../../../lib/posD1b';
import { useAccountMutation, usePermissionCatalog } from '../../../lib/queries';
import type { PersonTabProps } from './parts';
import { t } from '../../../i18n';
import { pinRemovedText, retryIfBusy } from '../../../lib/pinBusy';
import { rich, slot } from '../richText';
import { groupKeyOf } from '../roleInsights';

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
  const what = o.effect === 'GRANT' ? t('Verildi: {kapsam}', { kapsam: o.scope ? t(SCOPE_LABEL[o.scope]) : '' }) : t('Geri alındı');
  const until = o.expiresAt ? ' ' + (o.expired ? t('(süresi {tarih} tarihinde doldu)', { tarih: fmtDate(o.expiresAt.slice(0, 10)) }) : t('({tarih} tarihine kadar)', { tarih: fmtDate(o.expiresAt.slice(0, 10)) })) : '';
  return `${what}${until}`;
}

// Kasa ekranının seçimlerini sunucudaki TILL_PERMISSIONS ile sınırla.
// Kayıt sırasında yetki denetimini sunucu ayrıca yapar.
export const tillPermissions: ReadonlySet<string> = new Set([
  'POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_TAKE_PAYMENT', 'POS_REPRINT', 'POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER',
  'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MERGE_AREAS', 'POS_MOVE_LINES', 'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE',
  'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND',
  'POS_UNPAID', 'POS_LOYALTY', 'POS_REOPEN', 'POS_CASH_DRAWER', 'POS_RESERVATION', 'LOYALTY_OPERATE',
  'BUSINESS_VIEW', 'BRANCH_VIEW', 'SHIFT_VIEW', 'ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'LEAVE_REQUEST', 'TASK_VIEW',
  'COUNT_SUBMIT', 'BONUS_SELF',
]);

const INVALIDATE = [...OVERRIDE_KEYS, ...POS_PIN_STATUS_INVALIDATE];
type Saved = { pinRemoved?: boolean } | undefined;

export function PermissionOverridesTab({ id, card }: PersonTabProps) {
  const data = useMemberOverrides(id);
  const catalog = usePermissionCatalog();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PermissionOverride | null>(null);
  const [pinRemoved, setPinRemoved] = useState(false);
  const remove = useAccountMutation<string, Saved>((api, permission) => api.delete(`/members/${id}/permission-overrides/${permission}`), INVALIDATE);

  if (data.isPending || catalog.isPending) return <Loading />;
  if (data.error) return <ErrorAlert error={data.error} />;
  const d = data.data!;
  const canManage = d.canManage && card.can.changeRole !== false;
  if (d.role.isOwner) return <Alert severity="info">{t('Hesap sahibinin bütün izinleri vardır; istisna tanımlanmaz.')}</Alert>;

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
        <Typography color="text.secondary">
          {rich(t('Rolü: {rol}. İstisnalar rolün izinlerinin üstüne yalnız bu kişi için uygulanır.', { rol: slot('rol') }), { rol: <b>{d.role.name}</b> })}
        </Typography>
        {canManage && (
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => {
              setPinRemoved(false);
              setAdding(true);
            }}
          >
            {t('İstisna ekle')}
          </Button>
        )}
      </Stack>
      {pinRemoved && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => setPinRemoved(false)}>
          {pinRemovedText(d.fullName)}
        </Alert>
      )}
      {d.overrides.length === 0 ? (
        <EmptyState title={t('İstisna yok')} text={t('Bu kişinin izinleri yalnızca rolünden geliyor.')} />
      ) : (
        <Box sx={{ overflowX: 'auto', maxWidth: '100%' }} role="region" tabIndex={0} aria-label={t('İzin istisnaları')}>
          <Table size="small" sx={{ '& td': { overflowWrap: 'anywhere', minWidth: 90 } }} aria-label={t('İzin istisnaları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('İzin|yetki')}</TableCell>
                <TableCell>{t('Rolde')}</TableCell>
                <TableCell>{t('İstisna')}</TableCell>
                <TableCell>{t('Ekleyen')}</TableCell>
                {canManage && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {d.overrides.map((o) => (
                <TableRow key={o.id} sx={{ opacity: o.expired ? 0.6 : 1 }}>
                  <TableCell>
                    {o.label}
                    {o.sensitive && <Chip size="small" color="warning" variant="outlined" label={t('Hassas')} sx={{ ml: 1 }} />}
                    {o.note && (
                      <Typography variant="body2" color="text.secondary">
                        {o.note}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{d.rolePermissions[o.permission] ? t(SCOPE_LABEL[d.rolePermissions[o.permission]!]) : t('Yok')}</TableCell>
                  <TableCell>
                    <Chip size="small" color={o.effect === 'GRANT' ? 'success' : 'error'} variant={o.expired ? 'outlined' : 'filled'} label={overrideText(o)} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{o.createdByName ?? '-'}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {fmtDateTime(o.createdAt)}
                    </Typography>
                  </TableCell>
                  {canManage && (
                    <TableCell align="right">
                      <Button
                        size="small"
                        color="error"
                        onClick={() => {
                          setPinRemoved(false);
                          setRemoving(o);
                        }}
                      >
                        {t('Kaldır')}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      {adding && <AddOverrideDialog till={card.person.loginType === 'TILL'} membershipId={id} data={d} catalog={catalog.data ?? []} onPinRemoved={() => setPinRemoved(true)} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('İstisna kaldırılsın mı?')}
        text={t('"{v}" için istisna kaldırılır; kişi bu izinde yeniden rolündeki gibi olur.', { v: removing?.label ?? '' })}
        confirmLabel={t('Kaldır')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => removing && remove.mutate(removing.permission, {
          onSuccess: (r) => {
            setPinRemoved(!!r?.pinRemoved);
            setRemoving(null);
          },
        })}
        onClose={() => setRemoving(null)}
      />
    </Box>
  );
}

function AddOverrideDialog({ till, membershipId, data, catalog, onPinRemoved, onClose }: { till: boolean; membershipId: string; data: MemberOverrides; catalog: PermissionDef[]; onPinRemoved(): void; onClose(): void }) {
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
  function availableScopes(item: PermissionDef) {
    const choices = grantScopes(item, data.rolePermissions[item.key]);
    if (!till) return choices;
    if (!tillPermissions.has(item.key)) return [];
    return choices.filter(s => s === 'BRANCH' || s === 'OWN');
  }
  const scopes = def ? availableScopes(def) : [];
  const sensitive = data.sensitivePermissions.includes(permission);
  const save = useAccountMutation<Record<string, unknown>, Saved>((api, body) => api.put(`/members/${membershipId}/permission-overrides/${permission}`, body), INVALIDATE);
  const groups = [...new Map(options.map((o) => [groupKeyOf(o), o.group]))];

  function send() {
    if (!def) return setProblem(t('İzin seçin.'));
    if (effect === 'GRANT' && (!scope || !scopes.includes(scope))) return setProblem(t('Kapsam seçin.'));
    if (effect === 'REVOKE' && !roleScope) return setProblem(t('Kişinin rolünde bu izin yok; geri alınacak bir şey yok.'));
    if (expires && new Date(`${expires}T23:59:59`).getTime() <= Date.now()) return setProblem(t('Bitiş tarihi gelecekte olmalı.'));
    if (effect === 'GRANT' && sensitive && !confirmSensitive) return setProblem(t('Hassas izni vermek için onay kutusunu işaretleyin.'));
    setProblem(null);
    save.mutate(
      {
        effect,
        scope: effect === 'GRANT' ? scope : undefined,
        expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
        note: note.trim() || undefined,
        confirmSensitive: effect === 'GRANT' && sensitive ? true : undefined,
      },
      {
        onSuccess: (r) => {
          if (r?.pinRemoved) onPinRemoved();
          onClose();
        },
      },
    );
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    send();
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('İzin istisnası: {kisi}', { kisi: data.fullName })}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} onRetry={retryIfBusy(save.error, send)} />
          {problem && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {problem}
            </Alert>
          )}
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={t('İzin|yetki')}
              value={permission}
              onChange={(e) => {
                const item = options.find(o => o.key === e.target.value);
                if (till && item) {
                  const grantable = availableScopes(item).length > 0;
                  if (!grantable && !data.rolePermissions[item.key]) return;
                  setEffect(grantable ? 'GRANT' : 'REVOKE');
                }
                setProblem(null);
                setPermission(e.target.value);
                setScope('');
                setConfirmSensitive(false);
              }}
            >
              {groups.flatMap(([key, group]) => [
                <MenuItem key={`g-${key}`} disabled sx={{ fontWeight: 600, opacity: '1 !important' }}>
                  {group}
                </MenuItem>,
                ...options
                  .filter((o) => groupKeyOf(o) === key)
                  .map((o) => (
                    <MenuItem key={o.key} value={o.key} sx={{ pl: 3 }}
                      disabled={till && !data.rolePermissions[o.key] && !availableScopes(o).length}>
                      {o.label}
                      {data.rolePermissions[o.key] ? ' ' + t('(rolde: {kapsam})', { kapsam: t(SCOPE_LABEL[data.rolePermissions[o.key]!]) }) : ''}
                    </MenuItem>
                  )),
              ])}
            </TextField>
            <TextField select label={t('İşlem|olay')} value={effect} onChange={(e) => setEffect(e.target.value as 'GRANT' | 'REVOKE')}>
              <MenuItem value="GRANT" disabled={till && !!def && !scopes.length}>{t('İzni ver (ya da kapsamını genişlet)')}</MenuItem>
              <MenuItem value="REVOKE" disabled={!!permission && !roleScope}>
                {t('Rolündeki izni geri al')}
              </MenuItem>
            </TextField>
            {effect === 'GRANT' && (
              <TextField
                select
                label={t('Kapsam')}
                value={scope}
                onChange={(e) => setScope(e.target.value as Scope)}
                disabled={!def}
                helperText={def && scopes.length === 0 ? t('Rol bu izni zaten en geniş kapsamda veriyor.') : undefined}
              >
                {scopes.map((s) => (
                  <MenuItem key={s} value={s}>
                    {t(SCOPE_LABEL[s])}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField
              type="date"
              label={t('Bitiş tarihi (isteğe bağlı)')}
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText={t('Boş bırakılırsa siz kaldırana kadar geçerli.')}
            />
            <TextField label={t('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
            {effect === 'GRANT' && sensitive && (
              <Alert severity="warning" icon={<WarningIcon />}>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  {t('Bu hassas bir izindir (kişisel veriler, ücretler ya da ödeme onayı). Yalnız gerçekten gereken kişiye verin.')}
                </Typography>
                <FormControlLabel
                  control={<Checkbox checked={confirmSensitive} onChange={(e) => setConfirmSensitive(e.target.checked)} />}
                  label={t('Bu kişinin bu izne ihtiyacı olduğunu onaylıyorum')}
                />
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
