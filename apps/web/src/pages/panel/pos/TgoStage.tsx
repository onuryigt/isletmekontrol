import { Alert, Box, Button, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState, type FormEvent } from 'react';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';

const accessHints = {
  LOCAL_ONLY: 'Bu ortamda yalnızca yerel kontroller çalışır. Test mağazasına bağlanmak için teknik destekten ayrı bir test ortamı isteyin.',
  DISABLED: 'Test mağazasından okuma kapalı. Teknik destekten test ortamında paket okuma özelliğini açmasını isteyin.',
  INVALID: 'Test bağlantısı ayarları geçersiz. Teknik destekten mağaza ve yetki bilgilerini düzeltmesini isteyin.',
  UNBOUND: 'Bu şubeye test mağazası bağlanmamış. Teknik destekten doğru test mağazasını bu şubeye bağlamasını isteyin.',
  CONFLICT: 'Test mağazası eşleştirmeleri çakışıyor. Teknik destekten yinelenen eşleştirmeleri kaldırmasını isteyin.',
  READY: 'Test bağlantısı yapılandırıldı. Mağaza erişimi henüz doğrulanmadı.',
};
export type TgoAccess = keyof typeof accessHints;
type Props = {
  branchId: string; platform: string; revision: number; configured: boolean;
  access?: TgoAccess; localPassed?: boolean;
};
const readErrors = {
  TGO_WINDOW: 'Son 15 dakikanın sonuçları eksik veya 50 kayıt sınırı aşıldı. Paket kimliğiyle tekrar deneyin.',
  TGO_STAGE_IP: 'Trendyol Go test servisi 503 yanıtı verdi. Teknik destekten test sunucusunun ağ çıkış IP adresi için sağlayıcı yetkisini doğrulamasını isteyin.',
  TGO_AUTH: 'Test mağazası erişimi reddedildi. Teknik destekten test hesabının yetkilerini ve IP iznini kontrol etmesini isteyin.',
  TGO_NOT_FOUND: 'Test paketi bulunamadı. Seçili mağazayı, kanalı ve girdiğiniz bilgiyi kontrol edin.',
  TGO_LIMIT: 'Sorgu sınırına ulaşıldı. Bir süre bekleyip yeniden deneyin.',
  TGO_UNAVAILABLE: 'Test hizmetine ulaşılamadı. Biraz sonra yeniden deneyin.',
  TGO_MISMATCH: 'Paket bilgileri beklenen kayıtla uyuşmuyor. Şubeyi, kanalı ve girdiğiniz bilgiyi kontrol edin.',
};
const fallback = 'Test paketi doğrulanamadı. Kanalı ve girdiğiniz bilgiyi kontrol edip kanal listesini yenileyin.';
function readError(response: unknown) {
  const code = response && typeof response === 'object' && 'code' in response ? response.code : undefined;
  return typeof code === 'string' && Object.hasOwn(readErrors, code) ? readErrors[code as keyof typeof readErrors] : fallback;
}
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
  if (props.access !== undefined && props.access !== 'READY') {
    const known = typeof props.access === 'string' && Object.hasOwn(accessHints, props.access);
    return <Typography variant="body2">{known ? accessHints[props.access] : 'Test bağlantısı durumu okunamadı. Kanal listesini yenileyin.'}</Typography>;
  }
  if (configured !== true) return <Box>
    <Typography variant="body2" fontWeight={600}>Test mağazası bağlantısı tanımlanmadı.</Typography>
    <Typography variant="body2" color="text.secondary">
      Teknik destekten bu şube ve kanal için test mağazası erişimini tanımlamasını isteyin.
    </Typography>
  </Box>;
  if (view || props.localPassed === false || !branchId || !Number.isSafeInteger(revision) || revision < 1 || revision > 2147483646)
    return <Typography variant="body2">{accessHints.READY} {view ? 'Görüntüleme modunda test paketi sorgulanamaz.' :
      'Test paketini okumadan önce tüm yerel kontrolleri geçin.'}</Typography>;
  return <ReadForm key={JSON.stringify([accountId, user?.id, branchId, platform, revision])} {...props} />;
}

function ReadForm(props: Props) {
  const { api, view } = useSession();
  const { branchId, platform, revision } = props;
  const [byOrder, setByOrder] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [result, setResult] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const valid = byOrder ? /^[0-9]{1,20}$/.test(identifier) : /^[a-zA-Z0-9]{64}$/.test(identifier);

  function edit(value: string) {
    setIdentifier(value);
    setResult(null);
    setError('');
  }

  async function read(event: FormEvent) {
    event.preventDefault();
    if (lock.current || view || !valid) return;
    lock.current = true;
    setBusy(true);
    edit('');
    try {
      const response = await api.post<unknown>('/pos/onboarding/' + encodeURIComponent(branchId) + '/channel-lab/tgo-read',
        { platform, revision, [byOrder ? 'orderNumber' : 'packageId']: identifier });
      const parsed = summary(response, props);
      if (parsed) setResult(parsed);
      else setError(readError(response));
    } catch (err) {
      setError(readError(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <Stack spacing={1}>
    <Typography component="h4" fontWeight={700}>Test mağazasından paket oku</Typography>
    {!result && <Typography variant="body2">{accessHints.READY} Erişimi sınamak için bir test paketi okuyun.</Typography>}
    <Typography variant="body2" color="text.secondary">
      Yalnızca test mağazası sorgulanır. Canlı sisteme istek gönderilmez. Bu okuma resmî onay yerine geçmez.
    </Typography>
    <RadioGroup row aria-label="Test paketi arama yöntemi" value={byOrder ? 'order' : 'package'}
      onChange={(_, value) => {
        if (lock.current) return;
        setByOrder(value === 'order');
        edit('');
      }}>
      <FormControlLabel value="package" control={<Radio />} disabled={busy} label="Paket kimliği" />
      <FormControlLabel value="order" control={<Radio />} disabled={busy} label="Sipariş numarası" />
    </RadioGroup>
    {byOrder && <Typography variant="body2">
      Yalnızca test mağazasında son 15 dakikada güncellenen siparişler aranır. En fazla 50 kayıt taranır.
      Daha eski siparişler için veya bu sınır aşılırsa paket kimliğini kullanın.
    </Typography>}
    <Stack component="form" onSubmit={read} autoComplete="off" direction={{ xs: 'column', sm: 'row' }}
      alignItems={{ sm: 'flex-start' }} gap={1}>
      <TextField fullWidth label={byOrder ? 'Test sipariş numarası' : 'Test paket kimliği'} value={identifier} disabled={busy}
        slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off', inputMode: byOrder ? 'numeric' : 'text' } }}
        error={!!identifier && !valid} helperText={byOrder ? '1–20 rakam girin (0–9). Baştaki sıfırları koruyun, boşluk eklemeyin.' :
          'Test mağazasındaki 64 karakterlik kimliği girin. Yalnızca A–Z, a–z ve 0–9 kullanın.'}
        onPaste={e => {
          // A single-line input silently removes newlines, potentially changing the order number.
          if (byOrder && /[\r\n]/.test(e.clipboardData.getData('text'))) {
            e.preventDefault();
            edit('');
            setError('Tek bir sipariş numarası yapıştırın. Satır sonlarını kaldırın.');
          }
        }}
        onChange={e => edit(e.target.value)} />
      <Button type="submit" variant="outlined" disabled={!valid || busy} sx={{ flexShrink: 0, minHeight: 48 }}>
        {busy ? 'Okunuyor…' : 'Test paketini oku'}
      </Button>
    </Stack>
    {error && <Alert severity="warning">{error}</Alert>}
    {result && <Box role="status" sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }}>
      <Typography fontWeight={700}>Test paketi · {statuses[result.status]}</Typography>
      <Typography variant="body2">{result.units} adet · {fmtMoney(result.total)}</Typography>
      <Typography variant="body2">{payments[result.payment]} · {deliveries[result.courier]}</Typography>
    </Box>}
  </Stack>;
}
