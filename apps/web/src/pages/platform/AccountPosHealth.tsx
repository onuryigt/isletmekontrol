import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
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
  queue?: { pending: number; payments: number; reportedAt: string; oldestAt: string | null } | null;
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

interface ChannelLab {
  platform: string;
  total: number;
  passed: number;
  localAt: string | null;
  stage: 'pending' | 'passed' | 'failed';
  stageAt: string | null;
}

interface Branch {
  channelLabs?: ChannelLab[];
  field?: Observation[];
  refundPending: number;
  branchId: string;
  businessName: string;
  name: string;
  terminals: Terminal[];
  revokedQueueReports?: { revokedAt: string; reportedAt: string; pending: number; payments: number }[];
  printBacklog: number;
  printFailed: number;
  printers: { id: string; lastPrintedAt: string | null; lastErrorAt: string | null; backlog: number; failed: number }[];
  paymentPending: number;
  voidPending: number;
  posEnabled?: boolean;
  callerPaused?: boolean;
  callerEnabled?: boolean;
  qrPaused?: boolean;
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

const freshness = 15 * 60_000;

// Use the server's snapshot time. A disconnected terminal can have new sales
// that aren't reflected even in its most recent report.
function readQueue(t: Terminal, checkedAt: string) {
  const q = t.queue;
  if (!q || !Number.isSafeInteger(q.pending) || !Number.isSafeInteger(q.payments)
    || q.pending < 0 || q.payments < 0 || q.payments > q.pending) return null;
  const reported = Date.parse(q.reportedAt);
  const age = Date.parse(checkedAt) - reported;
  if (!Number.isFinite(age) || age < 0 || reported < Date.parse(t.pairedAt)) return null;
  return { ...q, stale: age > freshness };
}

function QueueReport({ queue }: { queue: ReturnType<typeof readQueue> }) {
  if (!queue) return <Typography variant="body2" color="warning.main">Cihaz kuyruğu bilinmiyor.</Typography>;
  const { pending, payments, reportedAt, oldestAt, stale } = queue;
  return <Box sx={{ mt: 1 }}>
    <Typography variant="body2" color={stale ? 'warning.main' : 'text.secondary'}>
      {stale ? 'Eski kuyruk raporu' : 'Cihaz kuyruğu'} · {stamp(reportedAt)}
    </Typography>
    {pending > 0 ? <>
      <Typography variant="body2" fontWeight={600}>
        {stale ? 'Son bildirilen ' + pending + ' işlem' : pending + ' işlem bekliyor'} · {payments} ödeme dahil
      </Typography>
      {oldestAt && Date.parse(oldestAt) <= Date.parse(reportedAt) &&
        <Typography variant="body2">En eski işlem · {stamp(oldestAt)}</Typography>}
    </> : <Typography variant="body2">
      {stale ? 'Bekleyen işlem sayısı doğrulanamadı.' : 'Son bildirimde bekleyen işlem yok.'}
    </Typography>}
  </Box>;
}

function TerminalReport({ terminal: t, index, checkedAt }: { terminal: Terminal; index: number; checkedAt: string }) {
  const age = t.releaseSeenAt ? Date.parse(checkedAt) - Date.parse(t.releaseSeenAt) : NaN;
  const current = age >= 0 && age <= freshness;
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
      <QueueReport queue={readQueue(t, checkedAt)} />
      {(!current || !reported) && <Typography variant="body2" sx={{ mt: 1 }}>
        Kasada uygulamanın açık olduğunu ve ağ bağlantısını kontrol ettirin. Ardından raporu yenileyin.
      </Typography>}
      {t.releaseHealth === 'error' && <Typography variant="body2" sx={{ mt: 1 }}>
        Son sürüm raporunda hata var. Bekleyen işlemleri ve kasa bağlantısını inceleyin. Cihaz verilerini silmeyin.
      </Typography>}
    </Box>
  );
}

const needsCheck = (item: Observation) => item.required && item.status === 'pending' && item.revision > 0;

const needsFirstCheck = (item: Observation) => item.required && item.status === 'pending' && item.revision === 0;

function FieldReport({ items }: { items?: Observation[] }) {
  const first = items?.filter(needsFirstCheck) ?? [];
  const pending = items?.filter(needsCheck) ?? [];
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
      {first.length > 0 && <Alert severity="info" sx={{ mt: 1 }}>
        Şube ekibi bu zorunlu kontrollerin sonucunu henüz bildirmedi.
        <Box component="ul" sx={{ my: 0.5, pl: 2 }}>
          {first.map(item => <li key={item.key}>{item.title}</li>)}
        </Box>
      </Alert>}
      {pending.length > 0 && <Alert severity="info" sx={{ mt: 1 }}>
        Şubeden güncel sonuç bekleniyor. Bu kontrolleri yeniden doğrulayın.
        <Box component="ul" sx={{ my: 0.5, pl: 2 }}>
          {pending.map(item => <li key={item.key}>{item.title}</li>)}
        </Box>
      </Alert>}
      {failures.length > 0 && <Alert severity="warning" sx={{ mt: 1 }}>
        Şube ekibiyle başarısız testleri tekrar kontrol edin.
        <Box component="ul" sx={{ my: 0.5, pl: 2 }}>
          {failures.map(item => <li key={item.key}>{item.title}{item.required ? ' (zorunlu)' : ''} · {stamp(item.checkedAt)}</li>)}
        </Box>
      </Alert>}
    </Box>
  );
}

const labFailed = (lab: ChannelLab) => lab.stage === 'failed' || (!!lab.localAt && lab.passed < lab.total);

function ChannelLabReport({ labs, field }: { labs?: ChannelLab[]; field?: Observation[] }) {
  if (!labs?.length) return null;
  return (
    <Box component="section" aria-label="Yemek kanalı testleri">
      <Typography variant="subtitle1" component="h3" fontWeight={700}>Yemek kanalı testleri</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Yerel kontroller örnek verilerle çalışır. Resmî test sonucunu şube ekibi elle bildirir. Bu kayıtlar canlı bağlantıyı doğrulamaz.
      </Typography>
      {labs.map(lab => {
        const name = lab.platform === 'GETIR' ? 'GetirYemek' : providers.get(lab.platform) ?? 'Diğer kanal';
        const onsite = field?.find(item => item.key === lab.platform);
        return <Box key={lab.platform} role="group" aria-label={name} sx={{
          display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1.6fr 1.6fr 1.3fr' }, gap: 0.5,
          borderTop: 1, borderColor: 'divider', py: 1,
        }}>
          <Typography variant="body2" fontWeight={700}>{name}</Typography>
          <Box>
            <Typography variant="body2" color={lab.localAt && lab.passed < lab.total ? 'warning.main' : 'text.primary'}>
              Yerel kontrol · {lab.localAt && lab.total > 0 ? lab.passed + '/' + lab.total + ' geçti' : 'Çalıştırılmadı'}
            </Typography>
            {lab.localAt && <Typography variant="caption" color="text.secondary">{stamp(lab.localAt)}</Typography>}
          </Box>
          <Box>
            <Typography variant="body2" color={lab.stage === 'failed' ? 'warning.main' : 'text.primary'}>
              Resmî test · {statuses[lab.stage]}
            </Typography>
            {lab.stageAt && <Typography variant="caption" color="text.secondary">{stamp(lab.stageAt)}</Typography>}
          </Box>
          <Box>
            <Typography variant="body2" color={onsite?.status === 'failed' ? 'warning.main' : 'text.primary'}>
              Saha · {onsite ? statuses[onsite.status] : 'Kayıt yok'}
            </Typography>
            {onsite?.checkedAt && <Typography variant="caption" color="text.secondary">{stamp(onsite.checkedAt)}</Typography>}
          </Box>
        </Box>;
      })}
    </Box>
  );
}

function QueueGuidance({ uncertain, payments }: { uncertain: boolean; payments: boolean }) {
  return (
    <Alert severity="warning">
      <Typography variant="body2" fontWeight={700}>
        {uncertain ? 'Bazı kasalarda güncel kuyruk bilgisi yok.' : 'Son raporda kasada bekleyen işlem var.'}
      </Typography>
      Güncelleme başlatmayın ve kasa verilerini silmeyin. Uygulamayı açık tutun, eşleşmeyi kaldırmayın.
      {(payments || uncertain) && <Typography variant="body2" fontWeight={600}>
        {payments ? 'Cihazda ödeme bildirildi.' : 'Bildirilmemiş ödeme olabilir.'} Adisyonu, kasa kaydını ve varsa kart cihazındaki sonucu doğrulamadan yeniden ödeme almayın.
      </Typography>}
      <Box component="ol" sx={{ my: 0.5, pl: 2 }}>
        <li>Şubeden satış ekranındaki bağlantı göstergesine dokunmasını isteyin. Bağlantı panelinde Bulut ve Kuyruk durumunu kontrol edin.</li>
        <li>Bağlantı gelince eşitlemeyi bekleyin. “PIN bekliyor” görünürse ilgili personel PIN’ini yalnız kasada girsin. PIN istemeyin.</li>
        <li>Çakışma varsa “Çakışmaları aç” ile bekleyen işlemleri inceleyin. Şube sorumlusu kayıtları karşılaştırmadan işlemden vazgeçmeyin.</li>
        <li>Kuyruğun boşaldığını kasada doğrulayın. Raporu yenileyip yeni bildirim saatini kontrol edin.</li>
      </Box>
    </Alert>
  );
}

function BranchReport({ branch: b, checkedAt }: { branch: Branch; checkedAt: string }) {
  const queues = b.terminals.map(t => readQueue(t, checkedAt));
  const uncertain = queues.some(q => !q || q.stale);
  const checkDevice = uncertain || queues.some(q => q && q.pending > 0);
  const counts = [
    ['Sunucuda bekleyen ödeme', b.paymentPending], ['Sunucuda bekleyen iptal', b.voidPending], ['Sunucuda bekleyen iade', b.refundPending],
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
      {checkDevice && <QueueGuidance uncertain={uncertain} payments={queues.some(q => q && q.payments > 0)} />}
      {!!b.revokedQueueReports?.length && (
        <Alert severity="warning">
          <Typography variant="body2" fontWeight={700}>Eşleşmesi kaldırılan kasalar · geçmiş kayıt</Typography>
          Bu kayıtlar canlı değildir ve aktif kasa sayılarına dahil edilmez. İşlemler sonradan sonuçlanmış olabilir.
          Eski cihazın verilerini koruyun. Şube sorumlusuyla adisyonları, kasa ve ödeme cihazı kayıtlarını karşılaştırmadan işlemleri tekrarlamayın.
          <Box component="ul" sx={{ my: 0.5, pl: 2 }}>
            {b.revokedQueueReports.map((r, index) => (
              <li key={index}>
                Eşleşme kaldırıldı · {stamp(r.revokedAt)} · Son bildirim · {stamp(r.reportedAt)}
                {' · '}{r.pending} işlem bekliyordu ({r.payments} ödeme dahil)
              </li>
            ))}
          </Box>
        </Alert>
      )}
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
      {(b.posEnabled === false || b.callerPaused || b.qrPaused) && <Alert severity="info">
        {b.posEnabled === false && <div>Bu şubede POS modülü kapalı. Hesap ve şube modül ayarlarını kontrol edin.</div>}
        {b.callerPaused && <div>Android çağrı bildirimleri Market üzerinden duraklatıldı.</div>}
        {b.qrPaused && <div>Müşterilerin QR menüye erişimi Market üzerinden duraklatıldı.</div>}
      </Alert>}
      <FieldReport items={b.field} />
      <ChannelLabReport labs={b.channelLabs} field={b.field} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2,minmax(0,1fr))' }, columnGap: 3, rowGap: 2 }}>
        <Box>
          <Typography variant="subtitle1" component="h3" fontWeight={700}>Kasalar</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            15 dakikadan eski kuyruk ve sürüm raporları işaretlenir. Çakışmalar ve PIN bekleyen işlemler yalnız kasada görünür.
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
            {b.callerEnabled && ' Android çağrı bildirimleri ayarlarda açık.'}
            {b.callerEnabled === false && !b.callerPaused && ' Android çağrı bildirimleri kapalı.'}
            {(b.callerEnabled ?? (b.phoneOrders && !b.callerPaused)) && !b.callers.length && ' Eşleşmiş telefon yok. Numarayı kasada görmek için Android cihazı şubeyle eşleyin.'}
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

const filters = {
  payment: 'Bekleyen ödeme, iptal veya iade',
  localPayment: 'Cihazda bekleyen ödeme · son bildirim',
  queue: 'Cihazda bekleyen işlem · son bildirim',
  revoked: 'Eşleşmesi kaldırılan kasa · geçmiş kuyruk',
  unconfirmed: 'Güncel kuyruk raporu yok',
  print: 'Başarısız baskı',
  field: 'Başarısız saha testi',
  channel: 'Başarısız yemek kanalı testi',
  initial: 'İlk sonucu beklenen zorunlu saha testi',
  retest: 'Yeniden doğrulanacak saha testi',
  backlog: 'Baskı kuyruğu',
  release: 'Sürüm raporunda hata',
};
type Filter = keyof typeof filters;
const keys = Object.keys(filters) as Filter[];
const normalize = (value: string) => value.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ı', 'i');

function summarize(branches: Branch[], checkedAt: string) {
  const rows = branches.map(branch => {
    const queues = branch.terminals.map(t => readQueue(t, checkedAt));
    const counts = {
      localPayment: queues.reduce((sum, q) => sum + (q?.payments ?? 0), 0),
      queue: queues.reduce((sum,q) => sum + (q?.pending ?? 0), 0),
      revoked: branch.revokedQueueReports?.length ?? 0,
      unconfirmed: queues.filter(q => !q || q.stale).length,
      payment: (branch.paymentPending ?? 0) + (branch.voidPending ?? 0) + (branch.refundPending ?? 0),
      print: branch.printFailed,
      channel: branch.channelLabs?.filter(labFailed).length ?? 0,
      field: branch.field?.filter(item => item.status === 'failed').length ?? 0,
      initial: branch.field?.filter(needsFirstCheck).length ?? 0,
      retest: branch.field?.filter(needsCheck).length ?? 0,
      backlog: branch.printBacklog,
      release: branch.terminals.filter(t => t.releaseHealth === 'error').length,
    };
    const issues = keys.filter(key => counts[key] > 0);
    const label = branch.businessName + ' · ' + branch.name;
    const option = [
      label,
      branch.posEnabled === false && 'POS kapalı',
      branch.callerPaused && 'Çağrı duraklatıldı',
      branch.qrPaused && 'QR duraklatıldı',
      ...issues.map(key => filters[key] + ' (' + counts[key] + ')'),
    ].filter(Boolean).join(' · ');
    return { branch, label, option, match: normalize(label), counts, issues };
  });
  const totals = keys.map(key => {
    const affected = rows.filter(row => row.counts[key] > 0);
    return { key, branches: affected.length, count: affected.reduce((sum, row) => sum + row.counts[key], 0) };
  });
  return { rows, totals, flagged: rows.filter(row => row.issues.length > 0).length };
}

export function AccountPosHealth({ accountId }: { accountId: string }) {
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState('');
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<Filter | 'all'>('all');
  const query = usePlatformQuery<Snapshot>(['pos-health', accountId], '/platform/accounts/' + accountId + '/pos-health', opened);
  // Only advance the server clock by the time this result spent in the browser.
  // Local wall time and the server's timestamps can be in different clock domains.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!opened || !query.dataUpdatedAt) return;
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [opened, query.dataUpdatedAt]);
  const elapsed = query.dataUpdatedAt ? Math.max(0, now - query.dataUpdatedAt) : 0;
  const serverTime = Date.parse(query.data?.checkedAt ?? '');
  const referenceTime = Number.isFinite(serverTime) ? new Date(serverTime + elapsed).toISOString() : '';
  // Keep account-wide counts independent of the visible list and never append
  // device IDs, provider fields or payment data to the searchable text.
  const { rows, totals, flagged } = useMemo(() => summarize(query.data?.branches ?? [], referenceTime), [query.data, referenceTime]);
  const words = normalize(term.trim()).split(/\s+/);
  const visible = rows.filter(row => (filter === 'all' || row.counts[filter] > 0) && words.every(word => row.match.includes(word)));
  const hidden = flagged - visible.filter(row => row.issues.length > 0).length;
  const selectedRow = visible.find(row => row.branch.branchId === selected) ?? (visible.length === 1 ? visible[0] : undefined);
  const reset = () => { setFilter('all'); setTerm(''); setSelected(''); };
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Son kayıtları karşılaştırın. Bu rapor cihazlara komut göndermez ve canlı bağlantıyı doğrulamaz.
      </Typography>
      <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" disabled={query.isFetching || (opened && query.isPaused)}
        onClick={() => opened ? void query.refetch() : setOpened(true)}>
        {opened ? 'Raporu yenile' : 'Kasa raporunu getir'}
      </Button>
      {opened && query.isFetching && <Typography role="status">Kayıtlar okunuyor…</Typography>}
      {opened && (query.isPaused || query.isError) && <Alert severity="warning">
        {query.isPaused ? 'Destek paneli bağlantı bekliyor. Bu durum kasanın çevrimdışı olduğunu göstermez.' : 'Kasa raporu alınamadı. Yetkinizi ve bağlantıyı kontrol edip tekrar deneyin.'}
        {' '}Kuyruk doğrulanamadı. Kasada Bağlantı panelini kontrol ettirin. Kasa verilerini silmeyin ve sonucu belirsiz ödemeyi tekrarlamayın.
      </Alert>}
      {opened && query.isSuccess && !query.isPaused && !query.isFetching && (
        <>
          <Typography variant="body2">Kontrol zamanı · {stamp(query.data.checkedAt)} (cihaz saati)</Typography>
          {(elapsed > freshness || !referenceTime) && <Alert severity="warning">
            Raporun güncelliği doğrulanamıyor. İşlem yapmadan önce raporu yenileyin.
          </Alert>}
          {!rows.length ? <Typography>Raporlanacak şube yok.</Typography> : <>
            <Typography variant="subtitle2" component="h3">
              Hesap genelinde {rows.length} şube · {flagged} şubede bekleyen işlem, hata veya doğrulama gereksinimi
            </Typography>
            <Box role="group" aria-label="Şube filtreleri" sx={{ display: 'grid', gap: 1,
              gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', md: 'repeat(3,minmax(0,1fr))' } }}>
              <Button variant={filter === 'all' ? 'contained' : 'outlined'} aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}>Tüm şubeler · {rows.length}</Button>
              {totals.map(({ key, branches, count }) => (
                <Button key={key} aria-pressed={filter === key} variant={filter === key ? 'contained' : 'outlined'}
                  color={count > 0 ? 'warning' : 'inherit'} sx={{ flexDirection: 'column', gap: 0.5, lineHeight: 1.35, px: 1 }}
                  onClick={() => setFilter(filter === key ? 'all' : key)}>
                  <span>{filters[key]}</span>
                  <Typography variant="caption" component="span">{branches} şube · {count} {key === 'unconfirmed' || key === 'revoked' ? 'kasa' : 'kayıt'}</Typography>
                </Button>
              ))}
            </Box>
            <Typography variant="caption" color="text.secondary">
              Sayılar tüm hesaba aittir. Aynı şube birkaç grupta yer alabilir. Cihaz kuyruğu son bildirimi gösterir.
              Cihaz ödemeleri kuyruk sayısına dahildir. Sunucuda bekleyen ödeme, iptal ve iadeler ayrı gösterilir. Bu sayıları toplamayın. Geçmiş baskı hataları ve eski raporlar dahildir.
            </Typography>
            <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5}>
              <TextField type="search" size="small" label="İşletme veya şube ara" value={term}
                onChange={e => setTerm(e.target.value)} sx={{ flex: 1, minWidth: 0 }} />
              <TextField select size="small" label="Tanılama şubesi" value={selectedRow?.branch.branchId ?? ''}
                disabled={!visible.length} onChange={e => setSelected(e.target.value)} sx={{ flex: 1.5, minWidth: 0 }}
                slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
                <option disabled value="">{visible.length ? 'Şube seçin' : 'Eşleşen şube yok'}</option>
                {visible.map(row => <option key={row.branch.branchId} value={row.branch.branchId}>{row.option}</option>)}
              </TextField>
            </Stack>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1}>
              <Typography role="status" variant="body2">
                {visible.length ? visible.length + ' şube listelendi.' : 'Arama ve filtreye uyan şube yok.'}
                {hidden > 0 && <Box component="span" sx={{ color: 'warning.main', fontWeight: 700 }}>
                  {' '}{hidden} şubedeki bekleyen işlem, hata veya doğrulama gereksinimi filtre dışında.
                </Box>}
              </Typography>
              {(filter !== 'all' || term) && <Button size="small" onClick={reset}>Filtreleri temizle</Button>}
            </Stack>
            {selectedRow && <>
              <Typography variant="subtitle1" component="h3" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>
                {selectedRow.label}
              </Typography>
              <BranchReport branch={selectedRow.branch} checkedAt={referenceTime} />
            </>}
          </>}
        </>
      )}
    </Stack>
  );
}
