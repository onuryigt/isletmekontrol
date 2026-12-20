import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import GroupsOutlined from '@mui/icons-material/GroupsOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import MonitorHeartOutlined from '@mui/icons-material/MonitorHeartOutlined';
import PointOfSaleOutlined from '@mui/icons-material/PointOfSaleOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import SendOutlined from '@mui/icons-material/SendOutlined';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import StoreMallDirectoryOutlined from '@mui/icons-material/StoreMallDirectoryOutlined';
import { Alert, Box, Button, Card, CardActionArea, Dialog, DialogActions, DialogContent, DialogTitle,
  InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { useDs } from '../../design/ds';
import { fmtDateTime } from '../../lib/format';
import { searchKey } from '../panel/market/catalog';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';
import { adminPath } from '../../lib/staffSite';

const directory = [
  ['market', 'Market ve fiyatlar', 'Ürünler, tarifeler, tahsilat ve satıcı bilgileri', StoreMallDirectoryOutlined],
  ['iletisim', 'SMS ve e-posta', 'Gönderici hesapları ve doğrulama mesajları', SendOutlined],
  ['yapay-zeka', 'Yapay zekâ', 'OpenAI bağlantısı, modeller ve kredi tutarları', AutoAwesomeOutlined],
  ['guncellemeler', 'Kasa güncellemeleri', 'Terminal sürümleri ve özellik dağıtımı', PointOfSaleOutlined],
  ['ekip', 'Ekip yetkileri', 'Operasyon ve teknik destek erişimi', GroupsOutlined],
  ['hesaplar', 'Müşteri hesapları', 'Şubeler, modüller ve müşteriye özel ayarlar', StorefrontOutlined],
  ['tanilama', 'Sistem ve hatalar', 'API performansı ve süreli hata ayıklama', MonitorHeartOutlined],
  ['kayit', 'İşlem kaydı', 'Değişiklik geçmişi ve gerekçeler', HistoryOutlined],
] as const;

function SettingsDirectory() {
  const [term, setTerm] = useState('');
  const ds = useDs();
  const matches = directory.filter(([, label, detail]) => searchKey(label + ' ' + detail).includes(searchKey(term.trim())));
  return <Card component="section" aria-label="Ayar dizini" variant="outlined" sx={{ minWidth: 0 }}>
    <Stack gap={2} p={2}>
      <Typography component="h2" variant="h6">Ayar dizini</Typography>
      <TextField type="search" label="Ayarlarda ara" size="small" value={term} onChange={e => setTerm(e.target.value)}
        slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchOutlined /></InputAdornment> } }} />
    </Stack>
    {matches.map(([path, label, detail, Icon]) =>
      <CardActionArea key={path} component={Link} to={adminPath('/') + path} sx={{ borderTop: 1, borderColor: 'divider', p: 1.75 }}>
        <Stack direction="row" alignItems="center" gap={1.5}>
          <Icon sx={{ color: ds.accent }} />
          <Box flex={1}>
            <Typography variant="body2" fontWeight={650}>{label}</Typography>
            <Typography variant="caption" color="text.secondary">{detail}</Typography>
          </Box>
          <ChevronRightRounded color="action" />
        </Stack>
      </CardActionArea>)}
    {!matches.length && <EmptyState title="Eşleşen ayar yok" action={<Button onClick={() => setTerm('')}>Aramayı temizle</Button>} />}
  </Card>;
}

const path = '/platform/settings';
interface Settings {
  revision: number; updatedAt: string | null;
  appName: string; issuer: string; sessionMinutes: number; apiPerMinute: number; supportFileMb: number; slideVideoMb: number;
}
type Field = Exclude<keyof Settings, 'revision' | 'updatedAt'>;
const groups = [
  { title: 'Marka ve kimlik', info: 'İsimler yeni mesajlarda ve yeni doğrulayıcı kurulumlarında kullanılır.',
    rows: [['appName', 'SMS ve e-postada ürün adı', 2, 60, ''], ['issuer', 'Doğrulayıcıda görünen ad', 2, 60, '']] },
  { title: 'Erişim sınırları', info: 'Oturum süresi bir sonraki yönetici girişinde geçerli olur. Dış API sınırı her anahtar için ayrı uygulanır.',
    rows: [['sessionMinutes', 'Yönetici oturumu', 5, 720, 'dk'], ['apiPerMinute', 'Dış API istekleri', 1, 10000, 'istek/dk']] },
  { title: 'Dosya yükleme', info: 'Boyut sınırları yeni yüklemeler için geçerlidir. Önceki dosyalar korunur.',
    rows: [['supportFileMb', 'Destek dosyası', 1, 10, 'MB'], ['slideVideoMb', 'Müşteri ekranı videosu', 1, 25, 'MB']] },
] as const;
type Row = typeof groups[number]['rows'][number];

function issue([, , min, max, unit]: Row, value: string) {
  if (unit) return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
    ? '' : min + '–' + max + ' arasında tam sayı girin.';
  if (value.trim().length < min || value.trim().length > max) return '2–60 karakter girin.';
  return /[:<>\p{Cc}\p{Cf}]/u.test(value) ? 'İki nokta, açı işareti veya kontrol karakteri kullanmayın.' : '';
}

export function PlatformSettingsPage() {
  const me = usePlatformMe();
  const admin = me.data?.isPlatformAdmin && me.data.role === 'ADMIN';
  const query = usePlatformQuery<Settings>(['settings'], path, !!admin);
  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorAlert error={me.error} />;
  if (!admin) return <Alert severity="warning">Bu sayfa için yetkiniz yok.</Alert>;
  const refresh = () => void query.refetch();
  return <>
    <PageHeader title="Platform ayarları" subtitle="Bu kurallar tüm müşteri hesaplarını kapsar."
      action={<Button startIcon={<RefreshOutlined />} disabled={query.isFetching} onClick={refresh}>Yenile</Button>} />
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.8fr) minmax(300px,1fr)' },
      alignItems: 'start', gap: 2.5 }}>
      <Box>
        <ErrorAlert error={query.error} />
        {query.isPending && <Loading />}
        {query.data && <SettingsForm current={query.data} refresh={refresh} />}
      </Box>
      <SettingsDirectory />
    </Box>
  </>;
}

function SettingsForm({ current, refresh }: { current: Settings; refresh(): void }) {
  const client = usePlatform();
  const cache = useQueryClient();
  const ds = useDs();
  const [draft, setDraft] = useState<{ source: Settings; edits: Partial<Record<Field, string>> } | null>(null);
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const source = draft?.source ?? current;
  const valueOf = (key: Field) => draft?.edits[key] ?? String(source[key]);
  const updates: Partial<Record<Field, string | number>> = {};
  const changes: { label: string; before: string; after: string }[] = [];
  let invalid = false;
  for (const group of groups) for (const row of group.rows) {
    const [key, label, , , unit] = row;
    const raw = valueOf(key);
    if (issue(row, raw)) invalid = true;
    const next = unit ? Number(raw) : raw.trim();
    updates[key] = next;
    if (source[key] !== next) changes.push({
      label, before: String(source[key]) + ' ' + unit, after: String(next) + ' ' + unit,
    });
  }
  function clear() {
    setDraft(null);
    setReview(false);
    setReason('');
  }
  const save = useMutation({
    retry: false,
    mutationFn: () => client.put<Settings>(path, { revision: source.revision, ...updates, reason: reason.trim() }),
    onSuccess: async data => {
      await cache.cancelQueries({ queryKey: ['platform', 'settings'] });
      cache.setQueryData(['platform', 'settings'], data);
      for (const queryKey of [['platform', 'me'], ['platform', 'support-limits'], ['support-limits'], ['pos6']]) {
        void cache.invalidateQueries({ queryKey });
      }
      clear();
      setNotice('Platform ayarları güncellendi.');
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) {
        setReview(false);
        refresh();
      }
    },
  });
  const stale = source.revision !== current.revision || (save.error instanceof ApiError && save.error.status === 409);
  const blocked = invalid || !changes.length || save.isPending || stale;
  return <Card variant="outlined" sx={{ minWidth: 0 }}>
    <Stack direction="row" flexWrap="wrap" gap={1} justifyContent="space-between" sx={{ p: 2, bgcolor: ds.surface2 }}>
      <Typography variant="body2" fontWeight={650}>Genel ayarlar · Sürüm {current.revision}</Typography>
      <Typography variant="body2" color="text.secondary">{current.updatedAt ? fmtDateTime(current.updatedAt) : 'Varsayılan ayarlar'}</Typography>
    </Stack>
    {groups.map(group => <Box key={group.title} sx={{ p: { xs: 2, md: 2.5 }, borderTop: 1, borderColor: 'divider' }}>
      <Typography component="h2" variant="h6">{group.title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>{group.info}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: 'repeat(2,minmax(0,1fr))' }, gap: 2 }}>
        {group.rows.map(row => {
          const [key, label, min, max, unit] = row;
          const value = valueOf(key);
          const error = issue(row, value);
          return <TextField key={key} label={label} size="small" value={value} error={!!error}
            helperText={error || (unit ? min + '–' + max + ' ' + unit : undefined)}
            slotProps={{ htmlInput: { inputMode: unit ? 'numeric' : 'text', maxLength: unit ? 8 : max },
              input: { endAdornment: unit ? <InputAdornment position="end">{unit}</InputAdornment> : undefined } }}
            onChange={e => {
              setNotice('');
              setDraft({ source, edits: { ...draft?.edits, [key]: e.target.value } });
            }} />;
        })}
      </Box>
    </Box>)}
    <Stack gap={1.5} sx={{ borderTop: 1, borderColor: 'divider', p: 2 }}>
      {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
      {stale && <Alert severity="warning">Ayarlar değişti. Taslağınız korundu. Güncel değerleri almak için taslağı bırakın.</Alert>}
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
        <Typography variant="body2" color="text.secondary" role="status" sx={{ mr: 'auto' }}>
          {invalid ? 'Hatalı alanları kontrol edin.' : changes.length ? changes.length + ' değişiklik' : 'Değişiklik yok'}
        </Typography>
        {draft && <Button disabled={save.isPending} onClick={() => { clear(); save.reset(); if (stale) refresh(); }}>Taslağı bırak</Button>}
        <Button variant="contained" disabled={blocked} onClick={() => { save.reset(); setReview(true); }}>Değişiklikleri incele</Button>
      </Stack>
    </Stack>
    <Dialog open={review} fullWidth maxWidth="sm" onClose={() => { if (!save.isPending) setReview(false); }}>
      <DialogTitle>Platform ayarlarını onayla</DialogTitle>
      <DialogContent dividers>
        <Stack gap={2}>
          <Alert severity="warning">Bu değişiklikler tüm platformda uygulanacak ve işlem kaydına eklenecek.</Alert>
          {changes.map(change => <Box key={change.label} sx={{ overflowWrap: 'anywhere' }}>
            <Typography fontWeight={650}>{change.label}</Typography>
            <Typography variant="body2">{change.before.trim()} → {change.after.trim()}</Typography>
          </Box>)}
          <TextField label="Değişiklik gerekçesi" multiline minRows={2} value={reason} onChange={e => setReason(e.target.value)}
            helperText="En az 12 karakter yazın." slotProps={{ htmlInput: { maxLength: 300 } }} />
          {stale && <Alert severity="warning">Ayarlar değişti. Yeni sürümü kontrol edin.</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button disabled={save.isPending} onClick={() => setReview(false)}>Geri dön</Button>
        <Button variant="contained" disabled={blocked || reason.trim().length < 12} onClick={() => save.mutate()}>Ayarları uygula</Button>
      </DialogActions>
    </Dialog>
  </Card>;
}
