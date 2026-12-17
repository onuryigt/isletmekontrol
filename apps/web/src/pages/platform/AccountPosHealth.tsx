import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { usePlatformQuery } from './platformApi';

interface Terminal {
  id: string;
  pairedAt: string;
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  releaseVersion: string | null;
  releaseSeenAt: string | null;
  releaseHealth: 'ok' | 'error' | null;
  bridgeSeenAt: string | null;
}

const statuses = { pending: 'Bekliyor', passed: 'Geçti', failed: 'Başarısız', unused: 'Kullanılmıyor' };
interface Observation {
  key: string;
  title: string;
  required: boolean;
  status: keyof typeof statuses;
  revision: number;
  checkedAt: string | null;
}

interface Branch {
  field?: Observation[];
  refundPending: number;
  branchId: string;
  businessName: string;
  name: string;
  terminals: Terminal[];
  printBacklog: number;
  printFailed: number;
  printers: { id: string; lastPrintedAt: string | null; lastErrorAt: string | null; backlog: number; failed: number }[];
  paymentPending: number;
  voidPending: number;
  phoneOrders: boolean;
  callers: { id: string; pairedAt: string; lastSeenAt: string | null }[];
  delivery: { platform: string; mode: 'bridge' | 'demo' | 'disabled' | 'unconfigured'; lastOrderAt: string | null }[];
}

interface Snapshot {
  checkedAt: string;
  branches: Branch[];
}

const providers = new Map([
  ['GETIR', 'Getir'], ['YEMEKSEPETI', 'Yemeksepeti'], ['MIGROS', 'Migros Yemek'], ['TRENDYOL', 'Trendyol Yemek'],
  ['DELIVERY_HERO', 'Delivery Hero'], ['FUUDY', 'Fuudy'], ['MOBILE', 'Mobil uygulama'],
  ['HESAP_KURYE', 'Hesap Kurye'], ['MAXIJETT', 'MaxiJett'],
]);
const modes = { bridge: 'Köprü seçili', demo: 'Deneme', disabled: 'Kapalı', unconfigured: 'Ayarlanmamış' };
const localTime = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
const stamp = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? localTime.format(new Date(value)) : 'Kayıt yok';

function TerminalReport({ terminal: t, index, checkedAt }: { terminal: Terminal; index: number; checkedAt: string }) {
  const age = t.releaseSeenAt ? Date.parse(checkedAt) - Date.parse(t.releaseSeenAt) : NaN;
  const current = age >= 0 && age <= 15 * 60_000;
  const reported = age >= 0 && !!t.releaseHealth;
  const label = !reported ? 'Sürüm raporu yok' : !current ? 'Eski sürüm raporu' :
    t.releaseHealth === 'error' ? 'Son raporda hata var' : 'Son raporda hata bildirilmedi';
  const version = t.releaseVersion && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(t.releaseVersion) ? t.releaseVersion : 'Bilinmiyor';
  return (
    <Box sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Typography fontWeight={600}>Kasa {index + 1} · {version}</Typography>
        <Chip size="small" label={label} color={!current || !reported || t.releaseHealth === 'error' ? 'warning' : 'default'} />
      </Stack>
      <Typography variant="body2" sx={{ mt: 1 }}>
        Eşleşme · {stamp(t.pairedAt)}<br />
        Son temas · {stamp(t.lastSeenAt)}<br />
        Son eşitleme · {stamp(t.lastSyncAt)}<br />
        Yazıcı köprüsü · {stamp(t.bridgeSeenAt)}<br />
        Sürüm raporu · {stamp(t.releaseSeenAt)}
      </Typography>
      {(!current || !reported) && <Typography variant="body2" sx={{ mt: 1 }}>
        Kasada uygulamanın açık olduğunu ve ağ bağlantısını kontrol ettirin. Ardından raporu yenileyin.
      </Typography>}
      {t.releaseHealth === 'error' && <Typography variant="body2" sx={{ mt: 1 }}>
        Son sürüm raporunda hata var. Bekleyen işlemleri ve kasa bağlantısını inceleyin. Cihaz verilerini silmeyin.
      </Typography>}
    </Box>
  );
}

function FieldReport({ items }: { items?: Observation[] }) {
  const failures = items?.filter(item => item.status === 'failed') ?? [];
  return (
    <Box>
      <Typography variant="subtitle1" component="h3" fontWeight={700}>Saha testleri</Typography>
      <Typography variant="body2" color="text.secondary">Bu sonuçları şube ekibi elle bildirir. Otomatik cihaz doğrulaması yapılmaz.</Typography>
      {!items?.length ? <Typography variant="body2">Saha testi kaydı yok.</Typography> : (
        <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
          {(Object.keys(statuses) as (keyof typeof statuses)[]).map(status => {
            const count = items.filter(item => item.status === status).length;
            return <Chip key={status} label={statuses[status] + ' · ' + count}
              color={status === 'failed' && count ? 'warning' : 'default'} />;
          })}
        </Stack>
      )}
      {failures.length > 0 && <Alert severity="warning" sx={{ mt: 1 }}>
        Şube ekibiyle başarısız testleri tekrar kontrol edin.
        <Box component="ul" sx={{ my: 0.5, pl: 2 }}>
          {failures.map(item => <li key={item.key}>{item.title}{item.required ? ' (zorunlu)' : ''} · {stamp(item.checkedAt)}</li>)}
        </Box>
      </Alert>}
    </Box>
  );
}

function BranchReport({ branch: b, checkedAt }: { branch: Branch; checkedAt: string }) {
  const counts = [
    ['Bekleyen ödeme', b.paymentPending], ['Bekleyen iptal', b.voidPending], ['Bekleyen iade', b.refundPending],
    ['Baskı kuyruğu', b.printBacklog], ['Başarısız baskı', b.printFailed],
  ] as const;
  return (
    <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', md: 'repeat(5,minmax(0,1fr))' } }}>
        {counts.map(([label, count]) => (
          <Box key={label} sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }}>
            <Typography variant="body2">{label}</Typography>
            <Typography variant="h6" component="p" color={count > 0 ? 'warning.main' : 'text.primary'}>{count ?? '—'}</Typography>
          </Box>
        ))}
      </Box>
      {(b.paymentPending > 0 || b.voidPending > 0 || b.refundPending > 0) && (
        <Alert severity="warning">
          Kasada Bekleyen ödemeler ekranını ve ödeme cihazındaki işlem sonucunu karşılaştırın.
          Sonuç kesinleşmeden tekrar tahsilat, iptal veya iade başlatmayın.
        </Alert>
      )}
      {(b.printBacklog > 0 || b.printFailed > 0) && (
        <Alert severity="warning">
          Yazıcı köprüsünü, bağlantıyı ve kâğıdı kontrol ettirin. Çift baskıyı önlemek için yeniden göndermeden önce çıktıyı doğrulayın.
          Başarısız baskı sayısı geçmişten kalan işleri de içerir.
        </Alert>
      )}
      <FieldReport items={b.field} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2,minmax(0,1fr))' }, columnGap: 3, rowGap: 2 }}>
        <Box>
          <Typography variant="subtitle1" component="h3" fontWeight={700}>Kasalar</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Kontrol anında 15 dakikadan eski sürüm raporları eski olarak işaretlenir.
          </Typography>
          {!b.terminals.length && <Typography variant="body2">Eşleşmiş kasa kaydı yok. Şubeyi ve terminal eşleşmesini doğrulayın.</Typography>}
          {b.terminals.map((t, index) => <TerminalReport key={t.id} terminal={t} index={index} checkedAt={checkedAt} />)}
        </Box>
        <Stack spacing={1}>
          <Typography variant="subtitle1" component="h3" fontWeight={700}>Yazıcılar</Typography>
          {!b.printers.length && <Typography variant="body2">Yazıcı kaydı yok. Basılı çıktı gerekiyorsa şube yazıcı ayarlarını kontrol edin.</Typography>}
          {b.printers.map((printer, i) => (
            <Typography variant="body2" key={printer.id}>
              <strong>Yazıcı {i + 1}</strong> · {printer.backlog} kuyrukta · {printer.failed} başarısız<br />
              Son baskı · {stamp(printer.lastPrintedAt)}<br />
              Son başarısız deneme · {stamp(printer.lastErrorAt)}
            </Typography>
          ))}
          <Typography variant="subtitle1" component="h3" fontWeight={700}>Android arayan numara</Typography>
          <Typography variant="body2">
            {b.phoneOrders ? 'Telefon siparişi açık.' : 'Telefon siparişi kapalı.'}
            {b.phoneOrders && !b.callers.length && ' Eşleşmiş telefon yok. Numarayı kasada görmek için Android cihazı şubeyle eşleyin.'}
          </Typography>
          {b.callers.map((caller, i) => (
            <Typography variant="body2" key={caller.id}>
              <strong>Telefon {i + 1}</strong> · Eşleşme {stamp(caller.pairedAt)}<br />
              Son çağrı bildirimi · {stamp(caller.lastSeenAt)}
            </Typography>
          ))}
        </Stack>
      </Box>
      <Box>
        <Typography variant="subtitle1" component="h3" fontWeight={700}>Sipariş ve kurye bağlantıları</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Burada şube ayarları gösterilir. Sipariş gelmiyorsa sağlayıcı panelinde mağaza kodunu ve ürün eşlemelerini doğrulayın.
        </Typography>
        {!b.delivery.length && <Typography variant="body2">Kanal kaydı yok.</Typography>}
        {b.delivery.map((channel, index) => (
          <Stack key={index} direction={{ xs: 'column', sm: 'row' }} gap={0.5} justifyContent="space-between"
            sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="body2"><strong>{providers.get(channel.platform) ?? 'Diğer kanal'}</strong> · {modes[channel.mode] ?? 'Bilinmiyor'}</Typography>
            {!['MAXIJETT', 'HESAP_KURYE'].includes(channel.platform) && (
              <Typography variant="body2">Son sipariş · {stamp(channel.lastOrderAt)}</Typography>
            )}
          </Stack>
        ))}
      </Box>
    </Stack>
  );
}

export function AccountPosHealth({ accountId }: { accountId: string }) {
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState('');
  const query = usePlatformQuery<Snapshot>(['pos-health', accountId], '/platform/accounts/' + accountId + '/pos-health', opened);
  const branches = query.data?.branches ?? [];
  const branch = branches.find(b => b.branchId === selected) ?? (branches.length === 1 ? branches[0] : undefined);
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Son kayıtları karşılaştırın. Bu rapor cihazlara komut göndermez ve canlı bağlantıyı doğrulamaz.
      </Typography>
      <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" disabled={query.isFetching}
        onClick={() => opened ? void query.refetch() : setOpened(true)}>
        {opened ? 'Raporu yenile' : 'Kasa raporunu getir'}
      </Button>
      {opened && query.isFetching && <Typography role="status">Kayıtlar okunuyor…</Typography>}
      {opened && query.isError && <Alert severity="warning">Kasa raporu alınamadı. Yetkinizi ve bağlantıyı kontrol edip tekrar deneyin.</Alert>}
      {opened && query.isSuccess && !query.isFetching && (
        <>
          <Typography variant="body2">Kontrol zamanı · {stamp(query.data.checkedAt)} (cihaz saati)</Typography>
          {branches.length === 0 ? <Typography>Raporlanacak şube yok.</Typography> : (
            <TextField select label="Tanılama şubesi" value={branch?.branchId ?? ''} onChange={e => setSelected(e.target.value)}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
              <option disabled value="">Şube seçin</option>
              {branches.map(b => <option key={b.branchId} value={b.branchId}>{b.businessName} · {b.name}</option>)}
            </TextField>
          )}
          {branch && <BranchReport branch={branch} checkedAt={query.data.checkedAt} />}
        </>
      )}
    </Stack>
  );
}
