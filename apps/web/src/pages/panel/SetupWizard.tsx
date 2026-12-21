/**
 * İlk kurulum sihirbazı ve paneldeki kurulum kartı (yalnızca hesap sahibi).
 *
 * Adımlar: işletme bilgileri ve ekip daveti. Şube sorulmaz: kayıtta
 * işletmenin adıyla tek şube açılır, ek şubeler Şubeler sayfasından eklenir.
 * Satış ve kasa bağlantısı isteğe bağlıdır, sihirbazda yoktur. Her adım
 * atlanabilir; sihirbaz kaldığı yerden açılır. E-posta doğrulaması kartta
 * ayrı bir satırdır.
 */
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, ReactElement, useEffect, useRef, useState } from 'react';

import type { CreatedInvitation, OnboardingSavedStep, OnboardingState } from '../../api/types';
import { EmailVerifyDialog, EmailVerifyForm } from '../../components/EmailVerification';
import { errorText } from '../../components/common';
import { useOnboarding, useRoles } from '../../lib/queries';
import { Link } from 'react-router-dom';
import { can } from '../../lib/permissions';
import { POS_PATHS } from '../../lib/posPanel';
import { useAccess, useSession } from '../../lib/session';
import { inviteLink } from './PeoplePage';
import { t, tx } from '../../i18n';

export const WIZARD_STEPS: { key: OnboardingSavedStep; label: string }[] = [
  { key: 'BUSINESS', label: tx('İşletme') },
  { key: 'TEAM', label: tx('Ekip') },
];

/**
 * Bir adım kaydedilince ya da atlanınca sıradaki adım: sonraki yapılmamış
 * adım, yoksa önceki yapılmamış adım. Kalmadıysa null (kurulum bitti ekranı).
 * Atlanmış adımlara geri dönülmez; onlar panelin kurulum kartından yapılır.
 * (Eskiden atlanan adım sıradaki sayılıyordu; son adımda "şimdilik geç"
 * seçilince sihirbaz aynı adımda kalıyordu.)
 */
export function stepAfter(state: OnboardingState, current: OnboardingSavedStep): OnboardingSavedStep | null {
  const order = WIZARD_STEPS.map((s) => s.key);
  const status = (k: OnboardingSavedStep) => state.steps.find((s) => s.key === k)?.status;
  const i = order.indexOf(current);
  const todo = (k: OnboardingSavedStep) => k !== current && status(k) === 'TODO';
  return order.slice(i + 1).find(todo) ?? order.slice(0, Math.max(i, 0)).find(todo) ?? null;
}

function useOnboardingSave<TVars>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<OnboardingState>) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => fn(api, vars),
    onSuccess: (state) => {
      qc.setQueryData(['onboarding', accountId], state);
      void qc.invalidateQueries({ predicate: (q) => ['businesses', 'branches', 'invitations', 'sales-sources'].includes(String(q.queryKey[0])) });
    },
  });
}

interface StepProps {
  state: OnboardingState;
  onNext(state: OnboardingState): void;
  actions(submit: { label: string; disabled?: boolean; type?: 'submit' | 'button'; onClick?(): void }): ReactElement;
}

function BusinessStep({ state, onNext, actions }: StepProps) {
  const b = state.business;
  const [f, setF] = useState({ name: b?.name ?? '', sector: b?.sector ?? '', legalName: b?.legalName ?? '', taxNumber: b?.taxNumber ?? '', taxOffice: b?.taxOffice ?? '' });
  const save = useOnboardingSave((api) => api.put<OnboardingState>('/onboarding/business', f));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value }));
  const nameError = f.name.trim().length < 2;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!nameError) save.mutate(undefined, { onSuccess: onNext });
  }
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('Raporlarda ve faturalarda görünecek bilgiler. Vergi bilgilerini sonra da girebilirsiniz.')}
      </Typography>
      <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
        {t('Şube açmanız gerekmez: işletmeniz bir şubeyle açıldı ve şube işletmenin adını taşır. Başka şubeniz varsa Şubeler sayfasından ekleyebilirsiniz.')}
      </Alert>
      <Stack spacing={2}>
        <TextField label={t('İşletme adı')} value={f.name} onChange={set('name')} required error={nameError} helperText={nameError ? t('İşletme adını yazın.') : undefined} />
        <TextField label={t('Sektör')} value={f.sector} onChange={set('sector')} placeholder={t('Kafe, restoran, mağaza…')} />
        <TextField label={t('Ticari unvan')} value={f.legalName} onChange={set('legalName')} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label={t('Vergi numarası')} value={f.taxNumber} onChange={set('taxNumber')} inputProps={{ inputMode: 'numeric' }} />
          <TextField label={t('Vergi dairesi')} value={f.taxOffice} onChange={set('taxOffice')} />
        </Stack>
        {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
      </Stack>
      {actions({ label: t('Kaydet ve devam et'), type: 'submit', disabled: save.isPending })}
    </Box>
  );
}

function TeamStep({ state, onNext, actions }: StepProps) {
  const { api, accountId, user } = useSession();
  const qc = useQueryClient();
  const roles = useRoles();
  const choices = (roles.data ?? []).filter((r) => !r.isOwner);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [sent, setSent] = useState<CreatedInvitation[]>([]);
  const [copied, setCopied] = useState('');
  const role = roleId || choices.find((r) => r.name === 'Personel')?.id || choices[0]?.id || '';
  const invite = useMutation({
    mutationFn: () =>
      api.post<CreatedInvitation>('/invitations', { email: email.trim(), roleId: role, units: state.branch ? [{ branchId: state.branch.id }] : [] }),
    onSuccess: (inv) => {
      setSent((cur) => [...cur, inv]);
      setEmail('');
      void qc.invalidateQueries({ queryKey: ['invitations'] });
    },
  });
  const complete = useOnboardingSave((a) => a.post<OnboardingState>('/onboarding/team/complete'));
  const unverified = user?.emailVerified === false;
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const hasTeam = sent.length > 0 || state.team.invitations > 0 || state.team.members > 1;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (emailOk && role) invite.mutate();
  }
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('Çalışanlarınızı davet edin; bağlantıyla telefonlarından katılırlar ve {sube} şubesine bağlanırlar.', { sube: state.branch?.name ?? t('şubeniz') })}
      </Typography>
      {unverified ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('Davet göndermek için önce e-posta adresinizi doğrulayın.')}
          </Typography>
          <EmailVerifyForm onVerified={() => void qc.invalidateQueries({ queryKey: ['onboarding', accountId] })} />
        </Alert>
      ) : (
        <Box component="form" onSubmit={submit} noValidate>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('E-posta')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <TextField select label={t('Rol')} value={role} onChange={(e) => setRoleId(e.target.value)} sx={{ minWidth: { sm: 180 } }}>
              {choices.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Button type="submit" variant="outlined" sx={{ mt: 2 }} disabled={!emailOk || !role || invite.isPending}>
            {t('Davet et')}
          </Button>
          {invite.isError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(invite.error)}
            </Alert>
          )}
        </Box>
      )}
      {sent.length > 0 && (
        <List dense sx={{ mt: 1 }}>
          {sent.map((inv) => (
            <ListItem
              key={inv.id}
              disableGutters
              secondaryAction={
                <Button
                  size="small"
                  startIcon={<ContentCopyIcon />}
                  onClick={() => void navigator.clipboard?.writeText(inviteLink(inv.token)).then(() => setCopied(inv.id))}
                >
                  {copied === inv.id ? t('Kopyalandı') : t('Bağlantı')}
                </Button>
              }
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <CheckCircleIcon color="success" fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={inv.email} secondary={inv.emailed ? t('Davet e-postası gönderildi') : t('Bağlantıyı kendiniz iletin (7 gün geçerli)')} sx={{ pr: 12 }} />
            </ListItem>
          ))}
        </List>
      )}
      {complete.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {errorText(complete.error)}
        </Alert>
      )}
      {actions({ label: t('Devam et'), disabled: !hasTeam || complete.isPending, onClick: () => complete.mutate(undefined, { onSuccess: onNext }) })}
    </Box>
  );
}

const STEP_COMPONENTS: Record<OnboardingSavedStep, (p: StepProps) => ReactElement> = {
  BUSINESS: BusinessStep,
  TEAM: TeamStep,
};

export function SetupWizard({ open, onClose, start }: { open: boolean; onClose(): void; start?: OnboardingSavedStep | null }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const onboarding = useOnboarding(open);
  const { data: access } = useAccess();
  const [step, setStep] = useState<OnboardingSavedStep | 'DONE'>(start ?? 'BUSINESS');
  useEffect(() => {
    if (open) setStep(start ?? onboarding.data?.nextStep ?? 'BUSINESS');
    // Yalnızca açılışta: kaldığı yerden başlar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const skip = useOnboardingSave<OnboardingSavedStep>((api, k) => api.post<OnboardingState>(`/onboarding/steps/${k}/skip`));
  const state = onboarding.data;
  const index = step === 'DONE' ? WIZARD_STEPS.length : WIZARD_STEPS.findIndex((s) => s.key === step);

  const go = (s: OnboardingState, from: OnboardingSavedStep) => setStep(stepAfter(s, from) ?? 'DONE');
  const actions =
    (current: OnboardingSavedStep): StepProps['actions'] =>
    ({ label, disabled, type = 'button', onClick }) => (
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1} sx={{ mt: 3 }} justifyContent="space-between">
        <Button onClick={onClose}>{t('Sonra devam ederim')}</Button>
        <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1}>
          <Button disabled={skip.isPending} onClick={() => skip.mutate(current, { onSuccess: (s) => go(s, current) })}>
            {t('Bu adımı atla')}
          </Button>
          <Button variant="contained" type={type} disabled={disabled} onClick={onClick}>
            {label}
          </Button>
        </Stack>
      </Stack>
    );

  const Current = step !== 'DONE' ? STEP_COMPONENTS[step] : null;
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby="setup-title">
      <DialogTitle id="setup-title">{t('Kurulum|sihirbaz')}</DialogTitle>
      <DialogContent>
        <Stepper activeStep={index} alternativeLabel sx={{ mb: 3 }}>
          {WIZARD_STEPS.map((s) => {
            const status = state?.steps.find((x) => x.key === s.key)?.status;
            return (
              <Step key={s.key} completed={status === 'DONE'}>
                <StepLabel optional={status === 'SKIPPED' ? <Typography variant="caption">{t('Atlandı')}</Typography> : undefined}>{t(s.label)}</StepLabel>
              </Step>
            );
          })}
        </Stepper>
        {!state ? (
          onboarding.isError ? <Alert severity="error">{errorText(onboarding.error)}</Alert> : <LinearProgress aria-label={t('Yükleniyor')} />
        ) : Current && step !== 'DONE' ? (
          <Current key={step} state={state} onNext={(s) => go(s, step)} actions={actions(step)} />
        ) : (
          <Box>
            <Alert severity={state.finished ? 'success' : 'info'} sx={{ mb: 2 }}>
              {state.steps.some((s) => s.status === 'SKIPPED')
                ? t('Temel kurulum bitti. Atladığınız adımlara panelden istediğiniz zaman dönebilirsiniz.')
                : t('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')}
            </Alert>
            {access?.modules?.POS && can(access, 'POS_MANAGE') && (
              <Stack spacing={1} sx={{ mb: 2 }}>
                <Button variant="contained" component={Link} to={POS_PATHS.setup} onClick={onClose}>
                  {t('Kasa kurulumuna başla')}
                </Button>
                <Button component={Link} to={POS_PATHS.catalog + '?kurulum=1'} onClick={onClose}>
                  {t('Fotoğraf veya QR menüyle satış kataloğunu kur')}
                </Button>
              </Stack>
            )}
            {!state.emailVerified && (
              <Typography variant="body2" color="text.secondary">
                {t('E-posta adresinizi doğrulamayı unutmayın; panelin üstündeki uyarıdan kodu girebilirsiniz.')}
              </Typography>
            )}
          </Box>
        )}
      </DialogContent>
      {step === 'DONE' && (
        <DialogActions>
          <Button variant="contained" onClick={onClose}>
            {t('Panele geç')}
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

/** Panelde kurulum ilerlemesi. İlk girişte sihirbazı kendiliğinden açar. */
export function SetupCard() {
  const { accountId } = useSession();
  const onboarding = useOnboarding();
  const qc = useQueryClient();
  const { api } = useSession();
  const [wizard, setWizard] = useState<{ open: boolean; start: OnboardingSavedStep | null }>({ open: false, start: null });
  const [emailOpen, setEmailOpen] = useState(false);
  const autoOpened = useRef(false);
  const dismiss = useMutation({
    mutationFn: () => api.post<OnboardingState>('/onboarding/dismiss'),
    onSuccess: (s) => qc.setQueryData(['onboarding', accountId], s),
  });
  const state = onboarding.data;

  useEffect(() => {
    if (state?.autoOpen && !autoOpened.current) {
      autoOpened.current = true;
      setWizard({ open: true, start: state.nextStep });
    }
  }, [state]);

  if (!state) return null;
  const show = !state.dismissed && !state.complete;
  const open = (start: OnboardingSavedStep | null) => setWizard({ open: true, start });
  return (
    <>
      {show && (
        <Card sx={{ mb: 3 }} component="section" aria-label={t('Kurulum|sihirbaz')}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
              <Typography variant="h6">{t('Kurulum|sihirbaz')}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t('{bitti}/{toplam} adım', { bitti: state.doneCount, toplam: state.total })}
              </Typography>
            </Stack>
            <LinearProgress variant="determinate" value={(state.doneCount / state.total) * 100} sx={{ height: 8, borderRadius: 4, mb: 1 }} aria-label={t('Kurulum ilerlemesi')} />
            <List disablePadding>
              {state.steps.map((s) => (
                <ListItem
                  key={s.key}
                  disableGutters
                  secondaryAction={
                    s.status !== 'DONE' &&
                    (s.key === 'EMAIL' ? (
                      <Button size="small" onClick={() => setEmailOpen(true)}>
                        {t('Doğrula')}
                      </Button>
                    ) : (
                      <Button size="small" onClick={() => open(s.key as OnboardingSavedStep)}>
                        {s.status === 'SKIPPED' ? t('Şimdi yap') : t('Başla')}
                      </Button>
                    ))
                  }
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    {s.status === 'DONE' ? (
                      <CheckCircleIcon color="success" />
                    ) : s.status === 'SKIPPED' ? (
                      <RemoveCircleOutlineIcon color="disabled" />
                    ) : (
                      <RadioButtonUncheckedIcon color="disabled" />
                    )}
                  </ListItemIcon>
                  <ListItemText
                    primary={s.title}
                    secondary={s.status === 'SKIPPED' ? t('Atlandı') : s.key === 'EMAIL' && s.status !== 'DONE' ? state.email : undefined}
                    sx={{ pr: 10 }}
                  />
                </ListItem>
              ))}
            </List>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              {state.nextStep && (
                <Button variant="contained" onClick={() => open(state.nextStep)}>
                  {state.doneCount > (state.emailVerified ? 1 : 0) ? t('Kuruluma devam et') : t('Kuruluma başla')}
                </Button>
              )}
              <Button onClick={() => dismiss.mutate()} disabled={dismiss.isPending}>
                {t('Kartı gizle')}
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}
      <SetupWizard open={wizard.open} start={wizard.start} onClose={() => setWizard({ open: false, start: null })} />
      <EmailVerifyDialog open={emailOpen} onClose={() => setEmailOpen(false)} />
    </>
  );
}
