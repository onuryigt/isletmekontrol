import { Alert, Button, Checkbox, FormControlLabel, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';

import type { CreatedInvitation, Role } from '../../api/types';
import { ConfirmDialog, errorText } from '../../components/common';
import { t } from '../../i18n';
import { can } from '../../lib/permissions';
import { useInvitations, useMembers, useOnboarding, useRoles } from '../../lib/queries';
import { linkLost } from '../../lib/safePost';
import { useAccess, useSession } from '../../lib/session';
import { inviteLink, isPendingInvitation, PendingInviteAction } from './PeopleDialogs';
import { address, draftProblem, isTeamRole, parseTeam, TEAM_LIMIT, type TeamDraft } from './teamDraft';

type IntakeProps = { disabled?: boolean; onSendingChange?(sending: boolean): void; onDirtyChange?(dirty: boolean): void };

export function teamLeaveWarning() {
  return t('Ekip adımında gönderilmemiş davetler veya kopyalanmamış bağlantılar var. Ayrılırsanız bunlar kaybolur. Oluşturulan davetler geçerli kalır.');
}

// Tekli ve toplu davette her bağlantının kopyalanma sonucunu ayrı tut.
// Üst bileşene taslak metin veya bağlantı yerine yalnızca uyarı bilgisi gider.
export function useInvitationCopies() {
  const [copied, setCopied] = useState<Set<string>>(() => new Set());
  const [copyFailed, setCopyFailed] = useState('');
  async function copy(inv: CreatedInvitation) {
    try {
      await navigator.clipboard.writeText(inviteLink(inv.token));
      setCopied(ids => new Set(ids).add(inv.id));
      setCopyFailed('');
    } catch {
      setCopyFailed(inv.id);
    }
  }
  const needsCopy = (inv: CreatedInvitation) => !inv.emailed && !copied.has(inv.id);
  return { copied, copyFailed, copy, needsCopy };
}

export function TeamIntake(props: IntakeProps) {
  const { accountId, user, view } = useSession();
  const { data: access } = useAccess();
  const allowed = !view && !!access?.role.isOwner && can(access, 'MEMBER_MANAGE') && user?.emailVerified !== false;
  const { data: setup } = useOnboarding(allowed);
  const roles = useRoles(allowed);
  if (!allowed || !accountId || !user || !setup?.emailVerified || !setup.branch || !roles.data) return null;
  return (
    <TeamEditor {...props} key={[accountId, user.id, setup.branch.id].join('/')} branch={setup.branch}
      roles={roles.data.filter(isTeamRole)} />
  );
}

interface Entry extends TeamDraft {
  invitation?: CreatedInvitation;
  error?: string;
  pendingConflict?: boolean;
}

function TeamEditor({ branch, roles, disabled, onSendingChange, onDirtyChange }: IntakeProps & { branch: { id: string; name: string }; roles: Role[] }) {
  const { api, accountId, user } = useSession();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Entry[]>([]);
  const [issue, setIssue] = useState('');
  const [approved, setApproved] = useState('');
  const [sending, setSending] = useState(false);
  const locked = sending || disabled;
  const { copied, copyFailed, copy, needsCopy } = useInvitationCopies();
  const [resetting, setResetting] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  // Çıkışta, hesap değişiminde ve sihirbaz kapanınca kalan istekleri başlatma.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (busy.current) onSendingChange?.(false);
    };
  }, [onSendingChange]);
  const pending = rows.filter((r) => !r.invitation);
  const dirty = rows.length ? rows.some(row => !row.invitation || needsCopy(row.invitation)) : !!text.trim();
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const invitations = useInvitations(pending.length > 0);
  const members = useMembers(pending.length > 0);
  const taken = new Set([
    user?.email ?? '', ...(members.data ?? []).map((m) => m.user.email),
    ...(invitations.data ?? []).filter((i) => !i.expired).map((i) => i.email),
  ].map(address));
  const loaded = members.isSuccess && invitations.isSuccess && !members.isFetching && !invitations.isFetching;
  const queryError = members.error ?? invitations.error;
  const ready = loaded && pending.length > 0 && pending.every((r) =>
    !r.pendingConflict && !draftProblem(r, rows, taken) && roles.some((role) => role.id === r.roleId));
  const review = JSON.stringify([branch, pending, roles]);
  const confirmed = ready && approved === review;
  // Hatası olmayan satır hiç denenmedi: bağlantı koptuğunda sırada kalır.
  const failedCount = pending.filter((r) => r.error).length;
  const hasResults = pending.length < rows.length;

  function preview() {
    const draft = text.length > 12000 ? [] : parseTeam(text, roles);
    if (!draft.length || draft.length > TEAM_LIMIT) {
      setIssue(t('Tek seferde 1 ile {n} kişi arasında bir liste yazın.', { n: TEAM_LIMIT }));
      return;
    }
    setRows(draft);
    setApproved('');
    setIssue('');
  }

  function change(id: number, patch?: Partial<TeamDraft>) {
    setApproved('');
    setRows((old) => patch ? old.map((r) => r.id === id ? { ...r, ...patch, error: undefined, pendingConflict: false } : r) : old.filter((r) => r.id !== id));
  }

  async function send() {
    if (!confirmed || locked || busy.current) return;
    busy.current = true;
    onSendingChange?.(true);
    setSending(true);
    setApproved('');
    try {
      for (const row of pending) {
        if (!mounted.current) break;
        let result: Partial<Entry>;
        let stop = false;
        try {
          const invitation = await api.post<CreatedInvitation>('/invitations', {
            email: address(row.email), roleId: row.roleId, units: [{ branchId: branch.id }], onboardingStaffOnly: true,
          });
          result = { invitation, error: undefined };
        } catch (error) {
          result = { error: errorText(error), pendingConflict: isPendingInvitation(error) };
          stop = linkLost(error);
        }
        if (mounted.current) setRows((old) => old.map((r) => r.id === row.id ? { ...r, ...result } : r));
        // Kalanlar listede bekler; kişi bağlantı gelince yeniden onaylar.
        if (stop) break;
      }
    } finally {
      // Bağlantı kesilmiş olsa bile davet kayda geçmiş olabilir. Yeniden
      // deneme öncesi bekleyenleri tekrar al, başarılıları asla tekrar gönderme.
      await Promise.allSettled(['invitations', 'onboarding'].map((name) => qc.invalidateQueries({ queryKey: [name, accountId] })));
      busy.current = false;
      if (mounted.current) {
        setSending(false);
        onSendingChange?.(false);
      }
    }
  }

  function resetList() {
    setResetting(false);
    if (hasResults) setText('');
    setRows([]);
    setApproved('');
  }

  return (
    <Stack spacing={1.5} sx={{ my: 2, p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
      <Typography variant="subtitle1">{t('Ekibinizi anlatın')}</Typography>
      <ConfirmDialog open={resetting} title={t('Kaydedilmemiş değişiklikler')} text={teamLeaveWarning()}
        confirmLabel={t('Değişiklikleri at')} danger blocked={locked} onClose={() => setResetting(false)} onConfirm={resetList} />
      {roles.length === 0 ? <Alert severity="info">{t('Toplu davet için uygun personel rolü bulunamadı.')}</Alert>
        : !rows.length ? (
          <>
            <TextField disabled={locked} multiline minRows={2} maxRows={6} label={t('Çalışan listesi')}
              placeholder={t('Ali garson ali@example.com ve Ece kasiyer ece@example.com')}
              helperText={t('Bir cümle yazın veya liste yapıştırın. Eksik adresleri önizlemede tamamlayabilirsiniz.')}
              value={text} onChange={(e) => { setText(e.target.value); setIssue(''); }} />
            {issue && <Alert severity="warning">{issue}</Alert>}
            <Button onClick={preview} disabled={locked || !text.trim()} variant="outlined">{t('Önizle')}</Button>
          </>
        ) : (
          <>
            <Typography variant="body2" color="text.secondary">
              {t('Ad ve görev yalnızca taslaktadır. Davet, seçtiğiniz rol ve şubeyle e-posta adresine gider.')}
            </Typography>
            {pending.length > 0 && queryError && (
              <Alert severity="error" action={<Button onClick={() => { void members.refetch(); void invitations.refetch(); }}>{t('Tekrar dene')}</Button>}>
                {errorText(queryError)}
              </Alert>
            )}
            {rows.map((row, i) => {
              const inv = row.invitation;
              const role = roles.find((r) => r.id === row.roleId);
              const problem = draftProblem(row, rows, taken);
              return (
                <Stack spacing={1} key={row.id} sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
                  <Typography variant="subtitle2">{i + 1}. {row.label || row.email}</Typography>
                  {inv ? (
                    <>
                      <Typography variant="body2">{inv.email} · {role?.name} · {branch.name}</Typography>
                      <Alert severity={inv.emailed ? 'success' : 'info'}>
                        {inv.emailed ? t('Davet e-posta gönderimi için hazırlandı.') : t('Bağlantıyı kendiniz iletin (7 gün geçerli)')}
                      </Alert>
                      <Button onClick={() => void copy(inv)}>{copied.has(inv.id) ? t('Kopyalandı') : t('Bağlantıyı kopyala')}</Button>
                      {copyFailed === inv.id && (
                        <TextField label={t('Yeni davet bağlantısı')} value={inviteLink(inv.token)} InputProps={{ readOnly: true }}
                          onFocus={(e) => e.target.select()} helperText={t('Kopyalanamadı; metni seçip elle kopyalayın.')} />
                      )}
                    </>
                  ) : (
                    <>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="flex-start">
                        <TextField fullWidth type="email" size="small" label={t('E-posta')} value={row.email}
                          onChange={(e) => change(row.id, { email: e.target.value })} disabled={locked} error={!!problem}
                          helperText={problem === 'duplicate' ? t('Yinelenen') : problem === 'existing' ? t('Bu adres zaten üye veya davetli.')
                            : problem === 'invalid' ? t('Geçerli bir e-posta adresi yazın.') : undefined} />
                        <TextField select label={t('Rol')} value={role?.id ?? ''} size="small" sx={{ minWidth: { sm: 140 }, width: { xs: '100%', sm: 'auto' } }}
                          disabled={locked} error={!role} onChange={(e) => change(row.id, { roleId: e.target.value })}>
                          {roles.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
                        </TextField>
                      </Stack>
                      {row.error && <Alert severity="error">{row.error}</Alert>}
                      {(row.pendingConflict || invitations.data?.some(i => !i.expired && address(i.email) === address(row.email))) && (
                        <PendingInviteAction sharedList key={row.email} email={row.email} disabled={locked} onResolved={() => change(row.id, {})} />
                      )}
                      <Button size="small" sx={{ alignSelf: 'end' }} disabled={locked} onClick={() => change(row.id)}>{t('Kaldır')}</Button>
                    </>
                  )}
                </Stack>
              );
            })}
            {sending && <LinearProgress aria-label={t('Yükleniyor')} />}
            {!sending && (hasResults || pending.some(row => row.error)) && (
              <Typography role="status" variant="body2">
                {t('Tamamlandı')} · {rows.length - pending.length} / {rows.length}
                {failedCount > 0 && <> · {t('Başarısız')} · {failedCount}</>}
                {pending.length > failedCount && <> · {t('Bekliyor')} · {pending.length - failedCount}</>}
              </Typography>
            )}
            {pending.length > 0 && (
              <>
                <FormControlLabel control={<Checkbox checked={confirmed} disabled={!ready || locked}
                  onChange={(e) => setApproved(e.target.checked ? review : '')} />}
                  label={t('{sube} şubesi için adresleri ve rolleri kontrol ettim.', { sube: branch.name })} />
                <Button disabled={!confirmed || locked} variant="contained" onClick={() => void send()}>
                  {t('{n} daveti gönder', { n: pending.length })}
                </Button>
              </>
            )}
            {(!hasResults || pending.length === 0) && (
              <Button disabled={locked} onClick={() => dirty ? setResetting(true) : resetList()}>
                {hasResults ? t('Yeni liste') : t('Düzenle')}
              </Button>
            )}
          </>
        )}
    </Stack>
  );
}
