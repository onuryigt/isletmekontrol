/**
 * İlk kurulum sihirbazı ve paneldeki kurulum kartı (yalnızca hesap sahibi).
 *
 * Adımlar: işletme bilgileri ve ekip daveti. Şube sorulmaz: kayıtta
 * işletmenin adıyla tek şube açılır, ek şubeler Şubeler sayfasından eklenir.
 * İşletme ve ekip adımları sunucuda saklanır. İsteğe bağlı kasa adımları
 * için aynı şubenin güncel ayarları okunur. Rehberden geçiş yapılması
 * tek başına bir adımı tamamlamaz.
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
  StepButton,
  StepLabel,
  Stepper,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, FormEvent, ReactElement, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { CreatedInvitation, OnboardingSavedStep, OnboardingState } from '../../api/types';
import { EmailVerifyDialog, EmailVerifyForm } from '../../components/EmailVerification';
import { errorText } from '../../components/common';
import { CountrySelect } from '../../components/CountrySelect';
import { foreignTaxProblem, useCountries } from '../../lib/countries';
import { COMPANY_TYPE_LABEL } from '../../lib/companyTypes';
import { useOnboarding, useRoles } from '../../lib/queries';
import { useSearchParams } from 'react-router-dom';
import { can, isOwner } from '../../lib/permissions';
import { AiChoice } from './AiChoice';
import { BusinessIntake } from './BusinessIntake';
import { FirstSteps } from './FirstSteps';
import { ServicePicker, useOpeningServices } from './OpeningServices';
import { OpeningGuide } from './OpeningGuide';
import { TeamIntake, teamLeaveWarning, useInvitationCopies } from './TeamIntake';
import { isTeamRole } from './teamDraft';
import { useAccess, useSession } from '../../lib/session';
import { inviteLink, isPendingInvitation, PendingInviteAction } from './PeopleDialogs';
import { useLeaveGuard } from './pos/leaveGuard';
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
      void qc.invalidateQueries({ predicate: (q) => ['businesses', 'branches', 'invitations', 'sales-sources', 'access', 'me'].includes(String(q.queryKey[0])) });
    },
  });
}

const idle = { busy: false, dirty: false };
const StepActivity = createContext({ skipping: false, update: (_state: typeof idle) => {} });

// Kapatma ve adım geçişlerinin kilidi formun ömrüyle sınırlı kalır.
function useStepActivity(busy: boolean, dirty = false) {
  const { skipping, update } = useContext(StepActivity);
  useLayoutEffect(() => {
    update({ busy, dirty });
    return () => update(idle);
  }, [busy, dirty, update]);
  return skipping || busy;
}

interface StepProps {
  state: OnboardingState;
  onNext(state: OnboardingState): void;
  actions(submit: { label: string; disabled?: boolean; type?: 'submit' | 'button'; onClick?(): void }): ReactElement;
}

function BusinessStep({ state, onNext, actions }: StepProps) {
  const { data: access } = useAccess();
  const b = state.business;
  const plan = useOpeningServices(b?.id, state.branch?.id);
  // Eski sunucu bu alanları tanımaz: yanıtta yoksa sorulmaz ve gönderilmez.
  const contact = b?.phone !== undefined;
  const [f, setF] = useState({
    name: b?.name ?? '', sector: b?.sector ?? '', legalName: b?.legalName ?? '', taxNumber: b?.taxNumber ?? '', taxOffice: b?.taxOffice ?? '',
    companyType: b?.companyType ?? '', address: b?.address ?? '', city: b?.city ?? '', district: b?.district ?? '', phone: b?.phone ?? '', contactEmail: b?.contactEmail ?? '', country: b?.country ?? 'TR',
  });
  const countries = useCountries(b?.country !== undefined).data;
  const rules = countries?.find((c) => c.code === f.country);
  const abroad = !!rules && !rules.local;
  const save = useOnboardingSave((api) => {
    const { companyType, address, city, district, phone, contactEmail, country, ...fields } = f;
    const main = { ...fields, ...(abroad ? { taxOffice: '' } : {}), ...(countries ? { country } : {}) };
    return api.put<OnboardingState>('/onboarding/business', contact ? { ...main, companyType: abroad ? null : companyType || null, address, city, district, phone, contactEmail } : main);
  });
  const [original] = useState(f);
  const locked = useStepActivity(save.isPending, (Object.keys(f) as (keyof typeof f)[]).some(k => f[k] !== original[k]));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value }));
  const nameError = f.name.trim().length < 2;
  const [tried, setTried] = useState(false);
  const digits = f.phone.replace(/\D/g, '').length;
  const phoneError = contact && !!f.phone.trim() && digits < 10;
  const emailError = contact && !!f.contactEmail.trim() && !/^\S+@\S+\.\S+$/.test(f.contactEmail.trim());
  const allowSuggestion = access?.modules?.AI && access.modules.POS && can(access, 'POS_MANAGE') && (can(access, 'AI_USE') || can(access, 'AI_MANAGE'));
  // İşletme adını elle değiştiren kullanıcı önerilen adı ayrıca seçebilir.
  const nameEdited = plan.keepName;
  const [suggestedName, setSuggestedName] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!locked && !nameError && !phoneError && !emailError) save.mutate(undefined, { onSuccess: onNext });
  }
  return (
    <Box>
      {access?.modules?.POS && can(access, 'POS_MANAGE') && (
        <Typography variant="body2" sx={{ mb: 2 }}>
          {t('İşletme bilgilerinizi girin, ekibinizi ekleyin. Ardından menüyü hazırlayıp kasayı birlikte kontrol edelim.')}
        </Typography>
      )}
      <AiChoice />
      {state.branch && allowSuggestion && (
        <BusinessIntake key={state.branch.id} branchId={state.branch.id} onApply={(draft, services) => {
          setSuggestedName(nameEdited ? draft.name ?? '' : '');
          setF(cur => ({ ...cur, ...draft, name: nameEdited ? cur.name : draft.name ?? cur.name }));
          plan.suggest(services);
        }} />
      )}
      <Box component="form" onSubmit={submit} noValidate>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Raporlarda ve faturalarda görünecek bilgiler. Vergi bilgilerini sonra da girebilirsiniz.')}
        </Typography>
        <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
          {t('Şube açmanız gerekmez: işletmeniz bir şubeyle açıldı ve şube işletmenin adını taşır. Başka şubeniz varsa Şubeler sayfasından ekleyebilirsiniz.')}
        </Alert>
        <Stack spacing={2}>
          <TextField label={t('İşletme adı')} value={f.name} onChange={e => {
            plan.protectName(true);
            set('name')(e);
          }} required error={nameError} helperText={nameError ? t('İşletme adını yazın.') : undefined} />
          {state.branch && allowSuggestion && suggestedName && suggestedName !== f.name && (
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('Öneri')} · {suggestedName}</Typography>
              <Button type="button" sx={{ minHeight: 44 }} onClick={() => {
                setF(cur => ({ ...cur, name: suggestedName }));
                setSuggestedName('');
                plan.protectName(false);
              }}>{t('Uygula')}</Button>
            </Stack>
          )}
          <TextField label={t('Sektör')} value={f.sector} onChange={set('sector')} placeholder={t('Kafe, restoran, mağaza…')} />
          {b && state.branch && access?.modules?.POS && can(access, 'POS_MANAGE') && <ServicePicker plan={plan} />}
          {countries && <CountrySelect value={f.country} saved={b?.country} countries={countries} onChange={(country) => setF((cur) => ({ ...cur, country }))} />}
          <TextField label={t('Ticari unvan')} value={f.legalName} onChange={set('legalName')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {abroad ? (
              <TextField label={t('Vergi numarası ({ad})', { ad: rules.taxId })} value={f.taxNumber} onChange={set('taxNumber')} error={!!foreignTaxProblem(f.taxNumber, rules)}
                helperText={foreignTaxProblem(f.taxNumber, rules) ?? t('Örnek: {ornek}', { ornek: rules.taxExample })} inputProps={{ maxLength: 20 }} />
            ) : (
              <>
                <TextField label={t('Vergi numarası')} value={f.taxNumber} onChange={set('taxNumber')} inputProps={{ inputMode: 'numeric' }} />
                <TextField label={t('Vergi dairesi')} value={f.taxOffice} onChange={set('taxOffice')} />
              </>
            )}
          </Stack>
          {contact && (
            <>
              {!abroad && <TextField select label={t('Şirket türü')} value={f.companyType} onChange={set('companyType')}>
                <MenuItem value="">{t('Seçilmedi')}</MenuItem>
                {Object.entries(COMPANY_TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{t(v)}</MenuItem>)}
              </TextField>}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label={t('Telefon')} type="tel" value={f.phone} onChange={set('phone')} fullWidth error={tried && phoneError}
                  helperText={tried && phoneError ? t('Telefonu alan koduyla yazın (en az 10 rakam).') : undefined} inputProps={{ maxLength: 20 }} />
                <TextField label={t('İletişim e-postası')} type="email" value={f.contactEmail} onChange={set('contactEmail')} fullWidth error={tried && emailError}
                  helperText={tried && emailError ? t('Geçerli bir e-posta adresi yazın.') : undefined} inputProps={{ maxLength: 200 }} />
              </Stack>
              <TextField label={t('Adres')} value={f.address} onChange={set('address')} multiline minRows={2} inputProps={{ maxLength: 300 }} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label={t('İlçe')} value={f.district} onChange={set('district')} fullWidth inputProps={{ maxLength: 60 }} />
                <TextField label={t('İl')} value={f.city} onChange={set('city')} fullWidth inputProps={{ maxLength: 60 }} />
              </Stack>
            </>
          )}
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
        </Stack>
        {actions({ label: t('Kaydet ve devam et'), type: 'submit', disabled: save.isPending })}
      </Box>
    </Box>
  );
}

function TeamStep({ state, onNext, actions }: StepProps) {
  const { api, accountId, user } = useSession();
  const qc = useQueryClient();
  const { data: access } = useAccess();
  const manage = can(access, 'MEMBER_MANAGE') && !!state.branch;
  const roles = useRoles(manage);
  const choices = (roles.data ?? []).filter((r) => !r.isOwner);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [sent, setSent] = useState<CreatedInvitation[]>([]);
  const [sending, setSending] = useState(false);
  const [batchDirty, setBatchDirty] = useState(false);
  const { copied, copyFailed, copy, needsCopy } = useInvitationCopies();
  // Never silently pick the first role: a custom administrator may be first.
  const role = choices.find((r) => roleId ? r.id === roleId : r.templateKey === 'STAFF' && isTeamRole(r))?.id ?? '';
  const invite = useMutation({
    mutationFn: () =>
      api.post<CreatedInvitation>('/invitations', { email: email.trim(), roleId: role, units: state.branch ? [{ branchId: state.branch.id }] : [] }),
    onSuccess: async (inv) => {
      setSent((cur) => [...cur, inv]);
      setEmail('');
      await qc.invalidateQueries({ queryKey: ['invitations', accountId] });
    },
    onSettled: () => setSending(false),
  });
  const complete = useOnboardingSave((a) => a.post<OnboardingState>('/onboarding/team/complete'));
  const dirty = batchDirty || !!email.trim() || sent.some(needsCopy);
  const locked = useStepActivity(sending || invite.isPending || complete.isPending, dirty);
  useEffect(() => {
    if (!sending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [sending]);
  const unverified = !state.emailVerified || user?.emailVerified === false;
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const hasTeam = sent.length > 0 || state.team.invitations > 0 || state.team.members > 1;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked || !manage || unverified || !emailOk || !role || isPendingInvitation(invite.error)) return;
    setSending(true);
    invite.mutate();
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
      ) : !manage ? (
        <Alert severity="warning">{t('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}</Alert>
      ) : (
        <Stack spacing={2}>
          <TeamIntake disabled={locked} onSendingChange={setSending} onDirtyChange={setBatchDirty} />
          <Box component="form" onSubmit={submit} noValidate>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField disabled={locked} label={t('E-posta')} type="email" value={email} onChange={(e) => { invite.reset(); setEmail(e.target.value); }} />
              <TextField disabled={locked} select label={t('Rol')} value={role} onChange={(e) => setRoleId(e.target.value)} sx={{ minWidth: { sm: 180 } }}>
                {choices.map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <Button type="submit" variant="outlined" sx={{ mt: 2 }} disabled={!emailOk || !role || locked || isPendingInvitation(invite.error)}>
              {t('Davet et')}
            </Button>
            {isPendingInvitation(invite.error) && <PendingInviteAction key={email} email={email} disabled={locked} onResolved={invite.reset} />}
            {invite.isError && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {errorText(invite.error)}
              </Alert>
            )}
          </Box>
        </Stack>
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
                  onClick={() => void copy(inv)}
                >
                  {copied.has(inv.id) ? t('Kopyalandı') : t('Bağlantı')}
                </Button>
              }
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <CheckCircleIcon color="success" fontSize="small" />
              </ListItemIcon>
              <Box sx={{ flex: 1, minWidth: 0, pr: 12, overflowWrap: 'anywhere' }}>
                <ListItemText primary={inv.email} secondary={inv.emailed ? t('Davet e-postası gönderildi') : t('Bağlantıyı kendiniz iletin (7 gün geçerli)')} />
                {copyFailed === inv.id && (
                  <TextField fullWidth label={t('Yeni davet bağlantısı')} value={inviteLink(inv.token)} InputProps={{ readOnly: true }}
                    onFocus={e => e.target.select()} helperText={t('Kopyalanamadı; metni seçip elle kopyalayın.')} />
                )}
              </Box>
            </ListItem>
          ))}
        </List>
      )}
      {complete.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {errorText(complete.error)}
        </Alert>
      )}
      {actions({ label: t('Devam et'), disabled: !hasTeam || locked, onClick: () => complete.mutate(undefined, { onSuccess: onNext }) })}
    </Box>
  );
}

const STEP_COMPONENTS: Record<OnboardingSavedStep, (p: StepProps) => ReactElement> = {
  BUSINESS: BusinessStep,
  TEAM: TeamStep,
};

type StartStep = OnboardingSavedStep | 'GUIDE';

export function SetupWizard({ open, onClose, start }: { open: boolean; onClose(): void; start?: StartStep | null }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const { data: access } = useAccess();
  const { view } = useSession();
  const allowed = !view && isOwner(access) && (access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL');
  const onboarding = useOnboarding(open && allowed);
  const [step, setStep] = useState<StartStep | 'DONE'>(start ?? 'BUSINESS');
  useEffect(() => {
    if (open) setStep(start ?? onboarding.data?.nextStep ?? 'BUSINESS');
    // Yalnızca açılışta: kaldığı yerden başlar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const skip = useOnboardingSave<OnboardingSavedStep>((api, k) => api.post<OnboardingState>(`/onboarding/steps/${k}/skip`));
  const [activity, setActivity] = useState(idle);
  const locked = activity.busy || skip.isPending;
  const leave = useLeaveGuard(open && activity.dirty, step === 'TEAM' ? teamLeaveWarning() : t('İşletme ayarlarında kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.'));
  const requestClose = () => { if (!locked) leave.guard(onClose); };
  const state = onboarding.data;
  const summary = step === 'GUIDE' || step === 'DONE';
  const index = summary ? WIZARD_STEPS.length : WIZARD_STEPS.findIndex((s) => s.key === step);

  const go = (s: OnboardingState, from: OnboardingSavedStep) => setStep(stepAfter(s, from) ?? 'DONE');
  const actions =
    (current: OnboardingSavedStep): StepProps['actions'] =>
    ({ label, disabled, type = 'button', onClick }) => (
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1} sx={{ mt: 3 }} justifyContent="space-between">
        <Button disabled={locked} onClick={requestClose}>{t('Sonra devam ederim')}</Button>
        <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1}>
          <Button disabled={locked} onClick={() => leave.guard(() => skip.mutate(current, { onSuccess: (s) => go(s, current) }))}>
            {t('Bu adımı atla')}
          </Button>
          <Button variant="contained" type={type} disabled={disabled || locked} onClick={current === 'TEAM' && onClick ? () => leave.guard(onClick) : onClick}>
            {label}
          </Button>
        </Stack>
      </Stack>
    );

  if (!allowed || !access) return null;
  const Current = summary ? null : STEP_COMPONENTS[step];
  return (
    <Dialog open={open} onClose={requestClose} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby="setup-title">
      {leave.dialog}
      <DialogTitle id="setup-title">{start === 'GUIDE' ? t('Kurulum asistanı') : t('Kurulum|sihirbaz')}</DialogTitle>
      <StepActivity.Provider value={{ skipping: skip.isPending, update: setActivity }}>
      <DialogContent>
        <Stepper activeStep={index} nonLinear={summary} alternativeLabel sx={{ mb: 3 }}>
          {WIZARD_STEPS.map((s) => {
            const status = state?.steps.find((x) => x.key === s.key)?.status;
            const optional = status === 'SKIPPED' ? <Typography variant="caption">{t('Atlandı')}</Typography> : undefined;
            return (
              <Step key={s.key} completed={status === 'DONE'}>
                {summary
                  ? <StepButton optional={optional} onClick={() => setStep(s.key)} sx={{ minHeight: 44 }}>{t(s.label)}</StepButton>
                  : <StepLabel optional={optional}>{t(s.label)}</StepLabel>}
              </Step>
            );
          })}
        </Stepper>
        {skip.isError && <Alert severity="error" sx={{ mb: 2 }}>{errorText(skip.error)}</Alert>}
        {!state ? (
          onboarding.isError ? <Alert severity="error">{errorText(onboarding.error)}</Alert> : <LinearProgress aria-label={t('Yükleniyor')} />
        ) : Current && !summary ? (
          <Current key={JSON.stringify([step, access.account.id, access.membershipId, state.business?.id, state.branch?.id])} state={state} onNext={(s) => go(s, step)} actions={actions(step)} />
        ) : (
          <Stack spacing={2}>
            {step === 'DONE' && state.finished && (
              <Alert severity={state.complete ? 'success' : 'info'}>
                {state.steps.some((s) => s.status === 'SKIPPED')
                  ? t('Temel kurulum bitti. Atladığınız adımlara panelden istediğiniz zaman dönebilirsiniz.')
                  : state.complete && !access.modules?.POS
                    ? t('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')
                    : t('{bitti}/{toplam} adım', { bitti: state.doneCount, toplam: state.total })}
              </Alert>
            )}
            {!state.emailVerified && (
              <Alert severity="info">
                <Typography variant="body2">{t('E-posta adresinizi doğrulayın')}</Typography>
                <EmailVerifyForm onVerified={() => void onboarding.refetch()} />
              </Alert>
            )}
            {open && <OpeningGuide state={state} access={access} />}
          </Stack>
        )}
      </DialogContent>
      </StepActivity.Provider>
      {summary && (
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
  const { accountId, api } = useSession();
  const { data: access } = useAccess();
  const [params, setParams] = useSearchParams();
  const guide = params.get('kurulum') === '1';
  const onboarding = useOnboarding();
  const qc = useQueryClient();
  const [wizard, setWizard] = useState<{ open: boolean; start: OnboardingSavedStep | null }>({ open: false, start: null });
  const [emailOpen, setEmailOpen] = useState(false);
  const autoOpened = useRef(false);
  const dismiss = useMutation({
    mutationFn: () => api.post<OnboardingState>('/onboarding/dismiss'),
    onSuccess: (s) => qc.setQueryData(['onboarding', accountId], s),
  });
  const state = onboarding.data;

  useEffect(() => {
    if (guide) {
      autoOpened.current = true;
    } else if (state?.autoOpen && !autoOpened.current) {
      autoOpened.current = true;
      setWizard({ open: true, start: state.nextStep });
    }
  }, [state, guide]);

  const setGuide = (show: boolean) => {
    const next = new URLSearchParams(params);
    if (show) next.set('kurulum', '1');
    else next.delete('kurulum');
    setParams(next, { replace: true });
  };
  const close = () => {
    if (guide) setGuide(false);
    setWizard({ open: false, start: null });
  };
  if (!state) return guide ? (
    onboarding.isError
      ? <Alert severity="error" action={<Button onClick={() => void onboarding.refetch()}>{t('Yeniden kontrol et')}</Button>}>{errorText(onboarding.error)}</Alert>
      : <LinearProgress aria-label={t('Yükleniyor')} />
  ) : null;
  const show = !state.dismissed && !state.complete;
  const open = (start: OnboardingSavedStep | null) => setWizard({ open: true, start });
  const launcher = <Button variant="outlined" onClick={() => setGuide(true)} sx={{ minHeight: 44 }}>{t('Kurulum asistanı')}</Button>;
  return (
    <>
      <FirstSteps state={state} access={access} />
      {!show && <Box sx={{ mb: 2 }}>{launcher}</Box>}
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
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
              {state.nextStep && (
                <Button variant="contained" onClick={() => open(state.nextStep)}>
                  {state.doneCount > (state.emailVerified ? 1 : 0) ? t('Kuruluma devam et') : t('Kuruluma başla')}
                </Button>
              )}
              {launcher}
              <Button onClick={() => dismiss.mutate()} disabled={dismiss.isPending}>
                {t('Kartı gizle')}
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}
      <SetupWizard key={guide ? 'guide' : 'wizard'} open={guide || wizard.open} start={guide ? 'GUIDE' : wizard.start} onClose={close} />
      <EmailVerifyDialog open={emailOpen} onClose={() => setEmailOpen(false)} />
    </>
  );
}
