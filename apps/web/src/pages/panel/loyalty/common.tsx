/**
 * Sadakat ekranlarının ortak parçaları (55. aşama): işletme ve şube seçimi,
 * üye kaydı (açık rıza zorunlu), puan verme ve ödül kullanma paneli. Panel
 * ve personel ekranı (`/m/sadakat`) aynı paneli kullanır.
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
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { type ReactNode, useMemo, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { Meter } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import {
  balanceLabel,
  discountPreview,
  earnPreview,
  LOYALTY_INVALIDATE,
  type LoyaltyMember,
  type LoyaltyProgram,
  type LoyaltyTx,
  stampProgress,
  useLoyaltyScope,
} from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { useSharedBranch } from '../../../lib/sharedBranch';

/** Kişinin sadakat ekranlarında seçebildiği işletme ve şube; seçim ekranlar arasında korunur. */
export function useLoyaltyUnits() {
  const scope = useLoyaltyScope();
  const branches = useMemo(() => (scope.data?.items ?? []).map((b) => ({ id: b.branchId, name: b.branchName, businessId: b.businessId, businessName: b.businessName, canManage: b.canManage })), [scope.data]);
  const [branchId, setBranchId] = useSharedBranch(scope.data ? branches : undefined);
  const businesses = scope.data?.businesses ?? [];
  const [picked, setPicked] = useState('');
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
        <TextField select size="small" label="İşletme" value={units.businessId ?? ''} onChange={(e) => units.setBusinessId(e.target.value)} sx={{ minWidth: 200 }}>
          {units.businesses.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {showBranch && units.businessBranches.length > 1 && (
        <TextField select size="small" label="Şube" value={units.branch?.id ?? ''} onChange={(e) => units.setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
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
  if (program.type === 'STAMP') {
    const p = stampProgress(member.balance, program.stampThreshold);
    return (
      <Box>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {p.filled} / {p.threshold} damga{p.rewards ? ` · ${p.rewards} ödül hazır (${program.stampReward})` : ''}
        </Typography>
        <Box sx={{ mt: 0.75 }}>
          <Meter value={p.filled} max={p.threshold} label="Damga kartı" />
        </Box>
      </Box>
    );
  }
  if (program.type === 'POINTS') {
    return (
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        Kullanılabilir puan: {fmtMoney(member.balance)}
      </Typography>
    );
  }
  return (
    <Typography variant="body2" color="text.secondary">
      Yüzde indirim programı: bakiye tutulmaz.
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
    if (!name.trim()) return setError('Üyenin adını yazın.');
    if (!consent) return setError('Üyenin açık rızası alınmadan kayıt yapılamaz.');
    setError(null);
    create.mutate({ businessId, ...(branchId ? { branchId } : {}), name: name.trim(), phone: phone.trim() || null, consent: true }, { onSuccess: (m) => (onCreated ? onCreated(m) : onClose()) });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="member-create-title">
      <DialogTitle id="member-create-title">Üye kaydet</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Ad soyad" value={name} onChange={(e) => setName(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField
            size="small"
            label="Cep telefonu"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            helperText="İsteğe bağlı. Ödül kodu ve bakiye bilgisi için kullanılır; pazarlama mesajı gönderilmez."
            slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }}
          />
          {extra}
          <FormControlLabel
            control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />}
            label="Üye, adının ve telefonunun sadakat programı için işlenmesine açık rıza verdi."
          />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending}>
          Üyeyi kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

type OpResult = { member: LoyaltyMember; transaction: LoyaltyTx; discount?: number | null };

/**
 * Puan ver ve ödül kullan. Ödül, müşteriye giden SMS koduyla ya da üye
 * kartındaki kodla doğrulanır; SMS kapalıysa yalnızca kart kodu.
 */
export function OperatePanel({ member, program, branchId, smsEnabled, onDone }: { member: LoyaltyMember; program: LoyaltyProgram; branchId: string; smsEnabled: boolean; onDone?(r: OpResult): void }) {
  const [mode, setMode] = useState<'earn' | 'redeem'>('earn');
  const [amount, setAmount] = useState('');
  const [points, setPoints] = useState('');
  const [method, setMethod] = useState<'SMS' | 'CARD'>(smsEnabled && member.hasPhone ? 'SMS' : 'CARD');
  const [code, setCode] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const earn = useAccountMutation((api, body: object) => api.post<OpResult>(`/loyalty/members/${member.id}/earn`, body), LOYALTY_INVALIDATE);
  const redeem = useAccountMutation((api, body: object) => api.post<OpResult>(`/loyalty/members/${member.id}/redeem`, body), LOYALTY_INVALIDATE);
  const sendCode = useAccountMutation((api, body: object) => api.post<{ sent: boolean; expiresInSeconds: number }>(`/loyalty/members/${member.id}/send-code`, body), []);
  const amountK = kurusOf(amount);
  const busy = earn.isPending || redeem.isPending;
  const reset = () => {
    setAmount('');
    setPoints('');
    setCode('');
    sendCode.reset();
  };

  if (!program.active) return <Alert severity="info">Sadakat programı etkin değil. Program ekranından etkinleştirilince puan verilebilir.</Alert>;

  const doEarn = () => {
    if (!amountK) return setError('Alışveriş tutarını girin.');
    setError(null);
    earn.mutate(
      { branchId, amount: amountK },
      {
        onSuccess: (r) => {
          setResult(r.transaction.points ? `${program.type === 'STAMP' ? `${r.transaction.points} damga` : `${fmtMoney(r.transaction.points)} puan`} eklendi. Yeni bakiye: ${balanceLabel(program.type, r.member.balance)}.` : 'Ziyaret kaydedildi.');
          reset();
          onDone?.(r);
        },
      },
    );
  };
  const doRedeem = () => {
    if (!code.trim()) return setError(method === 'SMS' ? 'Müşteriye gelen kodu yazın.' : 'Üye kartındaki kodu yazın.');
    const body: Record<string, unknown> = { branchId, verification: { method, code: code.trim() } };
    if (program.type === 'POINTS') {
      const p = points.trim() ? kurusOf(points) : member.balance;
      if (!p) return setError('Kullanılacak puanı girin.');
      body.points = p;
    }
    if (program.type === 'DISCOUNT') {
      if (!amountK) return setError('Alışveriş tutarını girin.');
      body.amount = amountK;
    }
    setError(null);
    redeem.mutate(body, {
      onSuccess: (r) => {
        setResult(
          program.type === 'DISCOUNT'
            ? `İndirim uygulandı: ${fmtMoney(r.discount ?? 0)}.`
            : program.type === 'POINTS'
              ? `${fmtMoney(r.transaction.amount ?? 0)} puan kullanıldı. Kalan: ${fmtMoney(r.member.balance)}.`
              : `Ödül verildi: ${r.transaction.note ?? program.stampReward}. Kalan: ${r.member.balance} damga.`,
        );
        reset();
        onDone?.(r);
      },
    });
  };
  const canRedeem = program.type === 'DISCOUNT' || member.available > 0;

  return (
    <Stack spacing={2} role="region" aria-label="Puan ver ya da ödül kullan">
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
        aria-label="İşlem"
      >
        <ToggleButton value="earn">{program.type === 'DISCOUNT' ? 'Ziyaret kaydet' : 'Puan ver'}</ToggleButton>
        <ToggleButton value="redeem">{program.type === 'DISCOUNT' ? 'İndirim uygula' : 'Ödül kullan'}</ToggleButton>
      </ToggleButtonGroup>

      {mode === 'earn' ? (
        <>
          <TextField
            size="small"
            label="Alışveriş tutarı (TL)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            helperText={amountK ? (program.type === 'DISCOUNT' ? 'Ziyaret olarak sayılır.' : `Kazanılacak: ${program.type === 'STAMP' ? `${earnPreview(program, amountK)} damga` : fmtMoney(earnPreview(program, amountK))}`) : program.minSpend ? `En az ${fmtMoney(program.minSpend)} harcamada geçerli.` : undefined}
            slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
          />
          <Button variant="contained" onClick={doEarn} disabled={busy}>
            {program.type === 'DISCOUNT' ? 'Ziyareti kaydet' : 'Puanı ver'}
          </Button>
        </>
      ) : !canRedeem ? (
        <Alert severity="info">{program.type === 'STAMP' ? `Ödül için ${program.stampThreshold} damga gerekir.` : 'Kullanılabilir puan yok.'}</Alert>
      ) : (
        <>
          {program.type === 'POINTS' && (
            <TextField
              size="small"
              label="Kullanılacak puan (TL)"
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              placeholder={tlInput(member.balance)}
              helperText={`Boş bırakılırsa bütün puan (${fmtMoney(member.balance)}) kullanılır.`}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
            />
          )}
          {program.type === 'DISCOUNT' && (
            <TextField
              size="small"
              label="Alışveriş tutarı (TL)"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              helperText={amountK ? `İndirim: ${fmtMoney(discountPreview(program, amountK))}` : `%${program.discountRateBp / 100} indirim${program.discountCap ? `, en çok ${fmtMoney(program.discountCap)}` : ''}`}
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
            aria-label="Doğrulama"
          >
            <ToggleButton value="SMS" disabled={!smsEnabled || !member.hasPhone}>
              SMS kodu
            </ToggleButton>
            <ToggleButton value="CARD">Kart kodu</ToggleButton>
          </ToggleButtonGroup>
          {!smsEnabled && (
            <Typography variant="caption" color="text.secondary">
              SMS gönderimi kapalı: müşterinin üye kartındaki kodu yazın.
            </Typography>
          )}
          {method === 'SMS' && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Button size="small" variant="outlined" onClick={() => sendCode.mutate({ branchId })} disabled={sendCode.isPending}>
                {sendCode.data ? 'Kodu yeniden gönder' : 'Kodu gönder'}
              </Button>
              {sendCode.data && (
                <Typography variant="caption" color="text.secondary">
                  Kod gönderildi; {Math.round(sendCode.data.expiresInSeconds / 60)} dakika geçerli.
                </Typography>
              )}
            </Stack>
          )}
          <TextField
            size="small"
            label={method === 'SMS' ? 'Müşteriye gelen kod' : 'Üye kart kodu'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 30 } }}
          />
          <Button variant="contained" onClick={doRedeem} disabled={busy}>
            {program.type === 'DISCOUNT' ? 'İndirimi uygula' : 'Ödülü kullan'}
          </Button>
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {result && <Alert severity="success">{result}</Alert>}
      <ErrorAlert error={earn.error ?? redeem.error ?? sendCode.error} />
    </Stack>
  );
}
