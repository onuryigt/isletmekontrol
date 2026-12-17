import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState, type FormEvent } from 'react';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';

type Props = { branchId: string; platform: string; revision: number; configured: boolean };
const payments = { ONLINE: 'Çevrimiçi ödeme', CASH: 'Nakit', CARD: 'Kart' };
const deliveries = { OWN: 'İşletme kuryesi', PLATFORM: 'Platform kuryesi', PICKUP: 'Gel al' };
const statuses = {
  Created: 'Yeni sipariş', Picking: 'Hazırlanıyor', Invoiced: 'Hazır', Shipped: 'Yolda',
  Delivered: 'Teslim edildi', Cancelled: 'İptal edildi', UnSupplied: 'Tedarik edilemedi',
};
type Summary = {
  status: keyof typeof statuses;
  units: number;
  total: number;
  payment: keyof typeof payments;
  courier: keyof typeof deliveries;
};

// Only retain display fields. Never render raw provider text, identifiers or errors.
function summary(data: unknown, scope: Props): Summary | null {
  if (!data || typeof data !== 'object') return null;
  const { branchId, platform, revision, status, units, total, payment, courier } = data as Summary & Props;
  if (branchId !== scope.branchId || platform !== scope.platform || revision !== scope.revision ||
      !Number.isSafeInteger(units) || units <= 0 || !Number.isSafeInteger(total) || total < 0 ||
      typeof status !== 'string' || !Object.hasOwn(statuses, status) ||
      typeof payment !== 'string' || !Object.hasOwn(payments, payment) ||
      typeof courier !== 'string' || !Object.hasOwn(deliveries, courier)) return null;
  return { status, units, total, payment, courier };
}

export function TgoStage(props: Props) {
  const { view, user, accountId } = useSession();
  const { branchId, platform, revision, configured } = props;
  if (!['GETIR', 'TRENDYOL'].includes(platform)) return null;
  if (configured !== true) return <Box>
    <Typography variant="body2" fontWeight={600}>Test mağazası bağlantısı tanımlanmadı.</Typography>
    <Typography variant="body2" color="text.secondary">
      Teknik destekten bu şube ve kanal için test mağazası erişimini tanımlamasını isteyin.
    </Typography>
  </Box>;
  if (view) return <Typography variant="body2">Görüntüleme modunda test paketi sorgulanamaz.</Typography>;
  if (!branchId || !Number.isSafeInteger(revision) || revision < 1 || revision > 2147483646)
    return <Typography variant="body2">Test paketini okumadan önce yerel kontrolleri çalıştırın.</Typography>;
  return <ReadForm key={JSON.stringify([accountId, user?.id, branchId, platform, revision])} {...props} />;
}

function ReadForm(props: Props) {
  const { api, view } = useSession();
  const { branchId, platform, revision } = props;
  const [packageId, setPackageId] = useState('');
  const [result, setResult] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const valid = /^[a-zA-Z0-9]{64}$/.test(packageId);

  async function read(event: FormEvent) {
    event.preventDefault();
    if (lock.current || view || !valid) return;
    lock.current = true;
    setBusy(true);
    setPackageId('');
    setResult(null);
    setFailed(false);
    try {
      const response = await api.post<unknown>('/pos/onboarding/' + encodeURIComponent(branchId) + '/channel-lab/tgo-read',
        { platform, revision, packageId });
      const parsed = summary(response, props);
      if (parsed) setResult(parsed);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <Stack spacing={1}>
    <Typography component="h4" fontWeight={700}>Test mağazasından paket oku</Typography>
    <Typography variant="body2" color="text.secondary">
      Yalnızca test mağazası sorgulanır. Canlı sisteme istek gönderilmez. Bu okuma resmî onay yerine geçmez.
    </Typography>
    <Stack component="form" onSubmit={read} autoComplete="off" direction={{ xs: 'column', sm: 'row' }}
      alignItems={{ sm: 'flex-start' }} gap={1}>
      <TextField fullWidth label="Test paket kimliği" value={packageId} disabled={busy}
        slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' } }}
        error={!!packageId && !valid} helperText="Test mağazasındaki 64 karakterlik kimliği girin. Yalnızca A–Z, a–z ve 0–9 kullanın."
        onChange={e => { setPackageId(e.target.value); setResult(null); setFailed(false); }} />
      <Button type="submit" variant="outlined" disabled={!valid || busy} sx={{ flexShrink: 0, minHeight: 48 }}>
        {busy ? 'Okunuyor…' : 'Test paketini oku'}
      </Button>
    </Stack>
    {failed && <Alert severity="warning">Test paketi doğrulanamadı. Kanalı ve paket kimliğini kontrol edip kanal listesini yenileyin.</Alert>}
    {result && <Box role="status" sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }}>
      <Typography fontWeight={700}>Test paketi · {statuses[result.status]}</Typography>
      <Typography variant="body2">{result.units} adet · {fmtMoney(result.total)}</Typography>
      <Typography variant="body2">{payments[result.payment]} · {deliveries[result.courier]}</Typography>
    </Box>}
  </Stack>;
}
