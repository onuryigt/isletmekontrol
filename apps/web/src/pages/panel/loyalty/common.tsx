/**
 * Sadakat ekranlarının ortak parçaları (55. aşama): işletme ve şube seçimi,
 * üye kaydı (açık rıza zorunlu), puan verme ve ödül kullanma paneli. Panel
 * ve personel ekranı (`/m/sadakat`) aynı paneli kullanır.
 */
import { useSafePost } from '../../../lib/safePost';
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
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { type ReactNode, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { Meter } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import {
  balanceLabel,
  discountPreview,
  earnPreview,
  LOYALTY_INVALIDATE,
  pctOfBp,
  type LoyaltyMember,
  type LoyaltyProgram,
  type LoyaltyTx,
  type MemberTier,
  stampProgress,
  useLoyaltyMembers,
  useLoyaltyScope,
} from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { useSharedBranch } from '../../../lib/sharedBranch';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { t } from '../../../i18n';

/** Kişinin sadakat ekranlarında seçebildiği işletme ve şube; seçim ekranlar arasında korunur. `app`: müşteri uygulaması sayfası. */
export function useLoyaltyUnits(app = false) {
  const scope = useLoyaltyScope(true, app);
  const branches = useMemo(() => (scope.data?.items ?? []).map((b) => ({ id: b.branchId, name: b.branchName, businessId: b.businessId, businessName: b.businessName, canManage: b.canManage, ownProgram: b.ownProgram ?? null })), [scope.data]);
  const [branchId, setBranchId] = useSharedBranch(scope.data ? branches : undefined);
  const businesses = scope.data?.businesses ?? [];
  // Bağlantı işletmeyi söyleyebilir (`?isletme=`); listede yoksa sayılmaz.
  const [params] = useSearchParams();
  const [picked, setPicked] = useState(() => params.get('isletme') ?? '');
  const ofBranch = branches.find((b) => b.id === branchId)?.businessId;
  const businessId = businesses.some((b) => b.id === picked) ? picked : (ofBranch ?? businesses[0]?.id);
  const business = businesses.find((b) => b.id === businessId);
  const businessBranches = branches.filter((b) => b.businessId === businessId);
  const branch = businessBranches.find((b) => b.id === branchId) ?? businessBranches[0];
  return { scope, branches, businessBranches, branch, setBranchId, businesses, business, businessId, setBusinessId: setPicked, smsEnabled: !!scope.data?.smsEnabled };
}

export function UnitSelects({ units, showBranch = true }: { units: ReturnType<typeof useLoyaltyUnits>; showBranch?: boolean }) {
  return (
    <>
      {units.businesses.length > 1 && (
        <TextField select size="small" label={t('İşletme')} value={units.businessId ?? ''} onChange={(e) => units.setBusinessId(e.target.value)} sx={{ minWidth: 200 }}>
          {units.businesses.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {showBranch && units.businessBranches.length > 1 && (
        <TextField select size="small" label={t('Şube')} value={units.branch?.id ?? ''} onChange={(e) => units.setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
          {units.businessBranches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
    </>
  );
}

/** Damga kartı ya da puan bakiyesinin özeti. */
export function BalanceView({ program, member }: { program: Pick<LoyaltyProgram, 'type' | 'stampThreshold' | 'stampReward'>; member: Pick<LoyaltyMember, 'balance' | 'available' | 'expiresAt'> }) {
  const currency = useLoyaltyCurrency();
  if (program.type === 'STAMP') {
    const p = stampProgress(member.balance, program.stampThreshold);
    return (
      <Box>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {t('{dolu} / {esik} damga', { dolu: p.filled, esik: p.threshold })}{p.rewards ? t(' · {n} ödül hazır ({odul})', { n: p.rewards, odul: program.stampReward }) : ''}
        </Typography>
        <Box sx={{ mt: 0.75 }}>
          <Meter value={p.filled} max={p.threshold} label={t('Damga kartı')} />
        </Box>
      </Box>
    );
  }
  if (program.type === 'POINTS') {
    return (
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {t('Kullanılabilir puan: {tutar}', { tutar: fmtMoney(member.balance, currency) })}
      </Typography>
    );
  }
  return (
    <Typography variant="body2" color="text.secondary">
      {t('Yüzde indirim programı: bakiye tutulmaz.')}
    </Typography>
  );
}

/**
 * Yeni üye: ad, isteğe bağlı cep telefonu ve zorunlu açık rıza. `branchId`
 * seçili şubedir; üyeliğin açıldığı şube olarak kaydedilir (prim hedefinde
 * şube toplamı için).
 */
export function MemberCreateDialog({
  businessId,
  branchId,
  onClose,
  onCreated,
  extra,
}: {
  businessId: string;
  branchId?: string | null;
  onClose(): void;
  onCreated?(m: LoyaltyMember): void;
  extra?: ReactNode;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useAccountMutation((api, body: object) => api.post<LoyaltyMember>('/loyalty/members', body), LOYALTY_INVALIDATE);
  const submit = () => {
    if (!name.trim()) return setError(t('Üyenin adını yazın.'));
    if (!consent) return setError(t('Üyenin açık rızası alınmadan kayıt yapılamaz.'));
    setError(null);
    create.mutate({ businessId, ...(branchId ? { branchId } : {}), name: name.trim(), phone: phone.trim() || null, consent: true }, { onSuccess: (m) => (onCreated ? onCreated(m) : onClose()) });
  };
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="member-create-title">
      <DialogTitle id="member-create-title">{t('Üye kaydet')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={t('Ad soyad')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField
            size="small"
            label={t('Cep telefonu')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            helperText={t('İsteğe bağlı. Ödül kodu ve bakiye bilgisi için kullanılır; pazarlama mesajı gönderilmez.')}
            slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }}
          />
          {extra}
          <FormControlLabel
            control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />}
            label={t('Üye, adının ve telefonunun sadakat programı için işlenmesine açık rıza verdi.')}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending}>
          {t('Üyeyi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Üyenin seçili şubede geçerli bakiyesi. Şube ortak programdan ayrılmışsa
 * bakiye o şubenindir; ortak bakiyeyle işlem yaptırmak yanlış olur, bu yüzden
 * şubeninki gelene kadar `undefined` döner.
 */
export function useMemberAt<T extends LoyaltyMember>(member: T | undefined, branch: { id: string; ownProgram: { name: string; active: boolean } | null } | undefined) {
  const own = branch?.ownProgram ?? null;
  const q = useLoyaltyMembers({ businessId: member?.businessId, q: member?.code, branchId: branch?.id, limit: 10 }, !!member && !!own);
  if (!member || !own) return { member, own, error: null };
  const at = q.isPlaceholderData ? undefined : q.data?.items.find((x) => x.id === member.id);
  return { member: at && { ...member, balance: at.balance, available: at.available, expiresAt: at.expiresAt }, own, error: q.error };
}

/** "Kademe: Dost (%3)…" satırı. */
export function TierLine({ tier }: { tier: MemberTier | null | undefined }) {
  const currency = useLoyaltyCurrency();
  if (!tier) return null;
  return (
    <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
      {t('Kademe: {ad} ({oran})', { ad: tier.name, oran: pctOfBp(tier.rateBp) })}
      {tier.next && ` · ${t('{ad} kademesine {tutar} kaldı', { ad: tier.next.name, tutar: fmtMoney(tier.next.left, currency) })}`}
    </Typography>
  );
}

type OpResult = { member: LoyaltyMember; transaction: LoyaltyTx; discount?: number | null };

/**
 * Puan ver ve ödül kullan. Ödül, müşteriye giden SMS koduyla ya da üye
 * kartındaki kodla doğrulanır; SMS kapalıysa yalnızca kart kodu.
 */
export function OperatePanel({ member, program, branchId, smsEnabled, ownRules = false, onDone }: { member: LoyaltyMember; program: LoyaltyProgram; branchId: string; smsEnabled: boolean; /** Oran kademeden ya da şubenin kendi programından gelir: ortak programın oranıyla tahmin gösterilmez. */ ownRules?: boolean; onDone?(r: OpResult): void }) {
  const currency = useLoyaltyCurrency();
  const [mode, setMode] = useState<'earn' | 'redeem'>('earn');
  const [amount, setAmount] = useState('');
  const [points, setPoints] = useState('');
  const [method, setMethod] = useState<'SMS' | 'CARD'>(smsEnabled && member.hasPhone ? 'SMS' : 'CARD');
  const [code, setCode] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const safeEarn = useSafePost();
  const safeRedeem = useSafePost();
  const earn = useAccountMutation((api, body: object) => safeEarn.post<OpResult>(api, `/loyalty/members/${member.id}/earn`, body), LOYALTY_INVALIDATE);
  const redeem = useAccountMutation((api, body: object) => safeRedeem.post<OpResult>(api, `/loyalty/members/${member.id}/redeem`, body), LOYALTY_INVALIDATE);
  const sendCode = useAccountMutation((api, body: object) => api.post<{ sent: boolean; expiresInSeconds: number }>(`/loyalty/members/${member.id}/send-code`, body), []);
  const amountK = kurusOf(amount);
  const busy = earn.isPending || redeem.isPending;
  const reset = () => {
    setAmount('');
    setPoints('');
    setCode('');
    sendCode.reset();
  };

  if (!program.active) return <Alert severity="info">{t('Sadakat programı etkin değil. Program ekranından etkinleştirilince puan verilebilir.')}</Alert>;

  const doEarn = () => {
    if (!amountK) return setError(t('Alışveriş tutarını girin.'));
    setError(null);
    earn.mutate(
      { branchId, amount: amountK },
      {
        onSuccess: (r) => {
          setResult(r.transaction.points ? (program.type === 'STAMP' ? t('{n} damga eklendi. Yeni bakiye: {bakiye}.', { n: r.transaction.points, bakiye: balanceLabel(program.type, r.member.balance, currency) }) : t('{tutar} puan eklendi. Yeni bakiye: {bakiye}.', { tutar: fmtMoney(r.transaction.points, currency), bakiye: balanceLabel(program.type, r.member.balance, currency) })) : t('Ziyaret kaydedildi.'));
          reset();
          onDone?.(r);
        },
      },
    );
  };
  const doRedeem = () => {
    if (!code.trim()) return setError(method === 'SMS' ? t('Müşteriye gelen kodu yazın.') : t('Üye kartındaki kodu yazın.'));
    const body: Record<string, unknown> = { branchId, verification: { method, code: code.trim() } };
    if (program.type === 'POINTS') {
      const p = points.trim() ? kurusOf(points) : member.balance;
      if (!p) return setError(t('Kullanılacak puanı girin.'));
      // Yanıt kaybolduğunda "tümü" yeni bakiye üzerinden tekrar hesaplanmasın.
      if (!points.trim()) setPoints(tlInput(p));
      body.points = p;
    }
    if (program.type === 'DISCOUNT') {
      if (!amountK) return setError(t('Alışveriş tutarını girin.'));
      body.amount = amountK;
    }
    setError(null);
    redeem.mutate(body, {
      onSuccess: (r) => {
        setResult(
          program.type === 'DISCOUNT'
            ? t('İndirim uygulandı: {fmtMoney}.', { fmtMoney: fmtMoney(r.discount ?? 0, currency) })
            : program.type === 'POINTS'
              ? t('{tutar} puan kullanıldı. Kalan: {kalan}.', { tutar: fmtMoney(r.transaction.amount ?? 0, currency), kalan: fmtMoney(r.member.balance, currency) })
              : t('Ödül verildi: {odul}. Kalan: {n} damga.', { odul: r.transaction.note ?? program.stampReward, n: r.member.balance }),
        );
        reset();
        onDone?.(r);
      },
    });
  };
  const canRedeem = program.type === 'DISCOUNT' || member.available > 0;

  return (
    <Stack spacing={2} role="region" aria-label={t('Puan ver ya da ödül kullan')}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={mode}
        onChange={(_, v) => {
          if (v) {
            setMode(v);
            setError(null);
            setResult(null);
          }
        }}
        aria-label={t('İşlem')}
      >
        <ToggleButton value="earn">{program.type === 'DISCOUNT' ? t('Ziyaret kaydet') : t('Puan ver')}</ToggleButton>
        <ToggleButton value="redeem">{program.type === 'DISCOUNT' ? t('İndirim uygula') : t('Ödül kullan')}</ToggleButton>
      </ToggleButtonGroup>

      {mode === 'earn' ? (
        <>
          <TextField
            size="small"
            label={unitLabel(t('Alışveriş tutarı (TL)'), currency)}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            helperText={ownRules && program.type !== 'DISCOUNT' ? t('Miktar kaydedince, bu şubede geçerli kurala göre hesaplanır.') : amountK ? (program.type === 'DISCOUNT' ? t('Ziyaret olarak sayılır.') : t('Kazanılacak: {miktar}', { miktar: program.type === 'STAMP' ? t('{n} damga', { n: earnPreview(program, amountK) }) : fmtMoney(earnPreview(program, amountK), currency) })) : program.minSpend ? t('En az {fmtMoney} harcamada geçerli.', { fmtMoney: fmtMoney(program.minSpend, currency) }) : undefined}
            slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
          />
          <Button variant="contained" onClick={doEarn} disabled={busy}>
            {program.type === 'DISCOUNT' ? t('Ziyareti kaydet') : t('Puanı ver')}
          </Button>
        </>
      ) : !canRedeem ? (
        <Alert severity="info">{program.type === 'STAMP' && ownRules ? t('Ödül için damga yetmiyor.') : program.type === 'STAMP' ? t('Ödül için {n} damga gerekir.', { n: program.stampThreshold }) : t('Kullanılabilir puan yok.')}</Alert>
      ) : (
        <>
          {program.type === 'POINTS' && (
            <TextField
              size="small"
              label={unitLabel(t('Kullanılacak puan (TL)'), currency)}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              placeholder={tlInput(member.balance)}
              helperText={t('Boş bırakılırsa bütün puan ({tutar}) kullanılır.', { tutar: fmtMoney(member.balance, currency) })}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
            />
          )}
          {program.type === 'DISCOUNT' && (
            <TextField
              size="small"
              label={unitLabel(t('Alışveriş tutarı (TL)'), currency)}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              helperText={ownRules ? t('Miktar kaydedince, bu şubede geçerli kurala göre hesaplanır.') : amountK ? t('İndirim: {fmtMoney}', { fmtMoney: fmtMoney(discountPreview(program, amountK), currency) }) : t('%{v} indirim{v2}', { v: program.discountRateBp / 100, v2: program.discountCap ? `, en çok ${fmtMoney(program.discountCap, currency)}` : '' })}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
            />
          )}
          <ToggleButtonGroup
            exclusive
            size="small"
            value={method}
            onChange={(_, v) => {
              if (v) {
                setMethod(v);
                setCode('');
              }
            }}
            aria-label={t('Doğrulama')}
          >
            <ToggleButton value="SMS" disabled={!smsEnabled || !member.hasPhone}>
              {t('SMS kodu')}
            </ToggleButton>
            <ToggleButton value="CARD">{t('Kart kodu')}</ToggleButton>
          </ToggleButtonGroup>
          {!smsEnabled && (
            <Typography variant="caption" color="text.secondary">
              {t('SMS gönderimi kapalı: müşterinin üye kartındaki kodu yazın.')}
            </Typography>
          )}
          {method === 'SMS' && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Button size="small" variant="outlined" onClick={() => sendCode.mutate({ branchId })} disabled={sendCode.isPending}>
                {sendCode.data ? t('Kodu yeniden gönder') : t('Kodu gönder')}
              </Button>
              {sendCode.data && (
                <Typography variant="caption" color="text.secondary">
                  {t('Kod gönderildi; {n} dakika geçerli.', { n: Math.round(sendCode.data.expiresInSeconds / 60) })}
                </Typography>
              )}
            </Stack>
          )}
          <TextField
            size="small"
            label={method === 'SMS' ? t('Müşteriye gelen kod') : t('Üye kart kodu')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 30 } }}
          />
          <Button variant="contained" onClick={doRedeem} disabled={busy}>
            {program.type === 'DISCOUNT' ? t('İndirimi uygula') : t('Ödülü kullan')}
          </Button>
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {result && <Alert severity="success">{result}</Alert>}
      <ErrorAlert error={earn.error ?? redeem.error ?? sendCode.error} />
    </Stack>
  );
}
