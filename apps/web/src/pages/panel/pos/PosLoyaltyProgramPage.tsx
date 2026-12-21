import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { loyaltyCardInk, POS_LOYALTY_COLORS as themes } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { LOYALTY_INVALIDATE, type LoyaltyProgram, useLoyaltyProgram } from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { UnitSelects, useLoyaltyUnits } from '../loyalty/common';
import { PosLoyaltyRecords } from './PosLoyaltyRecords';

type Rule = { itemId: string; points: number };
type Item = { id: string; name: string; price: number; menuCategoryId: string | null; menuCategory: { name: string } | null };
const icons = { Kahve: '☕', Pizza: '🍕', Lahmacun: '🫓', Şarap: '🍷', Restoran: '🍽', 'Kapaklı Bardak': '🥤' };
const modes = { POINTS: 'Para puan', PRODUCT: 'Ürün puanı', STAMP: 'Damga', DISCOUNT: 'Yüzde indirim' };
const steps = ['Mod seçimi', 'Kart görünümü', 'Puan kazandıracak ürünler', 'Ödül ürünleri'];
const tour = [
  'Program türünü seçin. Ürün puanında kazanılan ve harcanan puanı ayrı belirleyebilirsiniz.',
  'Kart başlığını, temasını ve damga simgesini seçin.',
  'Kazanım listesine ürün ekleyin. Her ürün için bir adet başına puan girin.',
  'Ödül listesine ürün ekleyip gereken puanı yazın.',
  'Sadakatin geçerli olacağı ödeme yöntemlerini işaretleyin.',
  'Programı etkinleştirin. Kasada Sadakat kullan ile kart kodunu okutun.',
  'Kasada harcanabilir puanı kontrol edin. Ürün puanında bir adet ödül seçin.',
  'Adisyonlar ve hareketlerden iadeler dahil işlemleri izleyin.',
];

interface Rules {
  productMode: boolean;
  earn: Rule[];
  rewards: Rule[];
  theme: keyof typeof themes;
  icon: keyof typeof icons;
  location: string;
  verifyEmail: boolean;
  appleLogo: string;
  samsungLogo: string;
  samsungColor: string;
}
interface Setup {
  joinUrl?: string;
  rules: Rules | null;
  items: Item[];
  methods: { id: string; name: string; loyaltyAllowed: boolean }[];
  balance: number;
  count: number;
  canEdit: boolean;
  qr: string;
  qrTopUp: boolean;
}
const empty: Rules = {
  productMode: false, earn: [], rewards: [], theme: 'Kahve', icon: 'Kahve',
  location: '', verifyEmail: false, appleLogo: '', samsungLogo: '', samsungColor: themes['Gece Yarısı'],
};

export function PosLoyaltyProgramPage() {
  const units = useLoyaltyUnits();
  const { businessId } = units;
  const { accountId, api } = useSession();
  const program = useLoyaltyProgram(businessId);
  const setup = useQuery({
    queryKey: ['pos-loyalty', accountId, businessId], enabled: !!businessId,
    queryFn: () => api.get<Setup>('/pos-admin/loyalty?businessId=' + businessId),
  });
  const [view, setView] = useState('setup');
  return <Stack spacing={2}>
    <PageHeader title="Kasada sadakat" subtitle="Ürün puanları, üyelik kartları ve kasadaki hareketler" />
    <UnitSelects units={units} showBranch={false} />
    <Tabs variant="scrollable" value={view} onChange={(_, v) => setView(v)} aria-label="Sadakat bölümleri">
      <Tab value="setup" label="Genel bakış" /><Tab value="tickets" label="Sadakat adisyonları" />
      <Tab value="history" label="Hareketler" /><Tab value="cards" label="Kartlar" />
      <Tab value="products" label="Ürünler" />
    </Tabs>
    <ErrorAlert error={units.scope.error ?? program.error ?? setup.error} />
    {!businessId && !units.scope.isPending && <Alert severity="info">Yetkili olduğunuz işletme bulunamadı.</Alert>}
    {businessId && view !== 'setup' && <PosLoyaltyRecords key={accountId + businessId + view} businessId={businessId} view={view} />}
    {view === 'setup' && (units.scope.isPending || !!businessId && (program.isPending || setup.isPending)) && <Loading />}
    {view === 'setup' && businessId && program.data?.businessId === businessId && setup.data &&
      <Program key={accountId + businessId} program={program.data} data={setup.data} />}
  </Stack>;
}

function Program({ program: p, data }: { program: LoyaltyProgram; data: Setup }) {
  const initial = {
    ...(data.rules ?? empty), productMode: p.type === 'POINTS' && !!data.rules?.productMode,
    businessId: p.businessId, name: p.name, cardTitle: p.cardTitle ?? '', codeFormat: p.codeFormat,
    type: p.type, active: p.active, stampThreshold: p.stampThreshold, earnRateBp: p.earnRateBp,
    discountRateBp: p.discountRateBp, qrTopUp: data.qrTopUp, excluded: data.methods.filter((m) => !m.loyaltyAllowed).map((m) => m.id),
  };
  const [f, set] = useState(initial);
  const [step, go] = useState(0);
  const [guide, guideTo] = useState(-1);
  const [code, setCode] = useState('00000001');
  const [preview, show] = useState(0);
  const save = useAccountMutation((api, body: typeof f) => api.put('/pos-admin/loyalty', body), ['pos-loyalty', 'pos-methods', ...LOYALTY_INVALIDATE]);
  const patch = (v: Partial<typeof f>) => { save.reset(); set((prev) => ({ ...prev, ...v })); };
  const mode = f.productMode ? 'PRODUCT' : f.type;
  const incomplete = f.productMode && (!f.earn.length || !f.rewards.length);
  const invalid = [...f.earn, ...f.rewards].some((r) => !Number.isInteger(r.points) || r.points < 1 || r.points > 1_000_000);
  const thresholdOk = Number.isInteger(f.stampThreshold) && f.stampThreshold >= 2 && f.stampThreshold <= 100;
  const firstOk = !!f.name.trim() && f.name.length <= 80 && thresholdOk
    && f.earnRateBp >= 1 && f.earnRateBp <= 5000 && f.discountRateBp >= 1 && f.discountRateBp <= 10000;
  const cardOk = f.cardTitle.length <= 60 && f.location.length <= 120;
  const earningOk = f.earn.length > 0 && f.earn.every((r) => Number.isInteger(r.points) && r.points > 0 && r.points <= 1_000_000);
  const lastStep = !firstOk ? 0 : !cardOk ? 1 : !earningOk ? 2 : 3;
  const target = f.productMode ? f.rewards[0]?.points ?? 1 : f.stampThreshold;
  const example = f.productMode ? f.earn[0]?.points ?? 0 : Math.min(4, target - 1);
  const color = preview === 2 ? f.samsungColor : themes[f.theme];
  const logo = [f.cardTitle, f.appleLogo, f.samsungLogo][preview];
  const caption = f.productMode ? 'İlk üründen ' + example + ' puan' : f.type === 'STAMP' ? 'Her uygun satışta bir damga'
    : '100 TL alışverişte ' + fmtMoney(f.type === 'POINTS' ? f.earnRateBp : f.discountRateBp) + (f.type === 'POINTS' ? ' puan' : ' indirim');
  return <Stack spacing={2}>
    <SectionCard title={data.count + ' etkin üye'} subtitle={'Toplam bakiye ' + data.balance.toLocaleString('tr') + ' · ' + (p.active ? 'Program etkin' : 'Program kapalı')}
      action={<Button onClick={() => guideTo(0)}>Nasıl kullanılır?</Button>}>
      {guide >= 0 && <Alert severity="info">
        <b>{guide + 1} / 8</b> · {tour[guide]}
        <Stack direction="row"><Button disabled={!guide} onClick={() => guideTo(guide - 1)}>Geri</Button>
          <Button onClick={() => guideTo(guide === 7 ? -1 : guide + 1)}>{guide === 7 ? 'Tamamla' : 'İleri'}</Button></Stack>
      </Alert>}
      <Button component={Link} to="/panel/sadakat/program">Harcama sınırları, sıklık ve süre dolumu</Button>
    </SectionCard>
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) 350px' } }}>
      <SectionCard>
        <Tabs variant="scrollable" value={step} onChange={(_, v) => go(v)} aria-label="Kurulum adımları">
          {steps.map((label, i) => <Tab key={label} label={label} disabled={i > lastStep} />)}
        </Tabs>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {step === 0 && <>
            <TextField label="Program adı" value={f.name} onChange={(e) => patch({ name: e.target.value })} />
            <TextField select label="Mod" value={mode} onChange={(e) => patch({ productMode: e.target.value === 'PRODUCT', type: e.target.value === 'PRODUCT' ? 'POINTS' : e.target.value as LoyaltyProgram['type'] })}>
              {Object.entries(modes).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
            </TextField>
            {mode === 'STAMP' && <Stack direction="row" alignItems="center" spacing={1}>
              <Button aria-label="Damga eşiğini azalt" disabled={f.stampThreshold <= 2} onClick={() => patch({ stampThreshold: f.stampThreshold - 1 })}>−</Button>
              <TextField type="number" label="Ödül için damga" value={f.stampThreshold} error={!thresholdOk} helperText="2–100 damga"
                slotProps={{ htmlInput: { min: 2, max: 100, step: 1 } }} onChange={(e) => patch({ stampThreshold: Number(e.target.value) })} />
              <Button aria-label="Damga eşiğini artır" disabled={f.stampThreshold >= 100} onClick={() => patch({ stampThreshold: f.stampThreshold + 1 })}>+</Button>
            </Stack>}
            {mode === 'PRODUCT' ? <Alert severity="info">Kazanım ve ödül listelerini doldurun. Para puanla aynı bakiye kullanılır. Diğer kanallarda para puan oranı korunur.</Alert> :
              mode !== 'STAMP' && <TextField label={mode === 'POINTS' ? 'Puan oranı (%)' : 'İndirim oranı (%)'} type="number"
                value={(mode === 'POINTS' ? f.earnRateBp : f.discountRateBp) / 100}
                onChange={(e) => patch({ [mode === 'POINTS' ? 'earnRateBp' : 'discountRateBp']: Math.round(Number(e.target.value) * 100) })} />}
            <FormControlLabel control={<Switch checked={f.qrTopUp} onChange={(_, qrTopUp) => patch({ qrTopUp })} />} label="Cari hesapta QR yükleme talebini aç" />
            <Typography fontWeight={700}>Sadakatin geçerli olduğu yöntemler</Typography>
            {data.methods.map((m) => <FormControlLabel key={m.id} label={m.name}
              control={<Checkbox checked={!f.excluded.includes(m.id)} onChange={(_, yes) => patch({ excluded: yes ? f.excluded.filter((x) => x !== m.id) : [...f.excluded, m.id] })} />} />)}
          </>}
          {step === 1 && <>
            <TextField label="Kart başlığı" value={f.cardTitle} onChange={(e) => patch({ cardTitle: e.target.value })} />
            <TextField select label="Kod biçimi" value={f.codeFormat} onChange={(e) => patch({ codeFormat: e.target.value as LoyaltyProgram['codeFormat'] })}>
              <MenuItem value="QR">Karekod</MenuItem><MenuItem value="BARCODE">Barkod</MenuItem>
            </TextField>
            <TextField select label="Tema" value={f.theme} onChange={(e) => patch({ theme: e.target.value as Rules['theme'] })}>
              {Object.keys(themes).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField select label="Damga simgesi" value={f.icon} onChange={(e) => patch({ icon: e.target.value as Rules['icon'] })}>
              {Object.entries(icons).map(([name, icon]) => <MenuItem key={name} value={name}>{icon} {name}</MenuItem>)}
            </TextField>
            <TextField label="Kartta işletme konumu" value={f.location} onChange={(e) => patch({ location: e.target.value })} />
            <CardLogo brand="Apple" value={f.appleLogo} change={(appleLogo) => patch({ appleLogo })} />
            <CardLogo brand="Samsung" value={f.samsungLogo} change={(samsungLogo) => patch({ samsungLogo })} />
            <TextField label="Samsung arka planı" type="color" value={f.samsungColor} onChange={(e) => patch({ samsungColor: e.target.value })} />
            <FormControlLabel control={<Switch checked={f.verifyEmail} onChange={(_, verifyEmail) => patch({ verifyEmail })} />} label="E-posta doğrulaması iste" />
            <Typography variant="caption">Doğrulama iletisi ve cihaz cüzdanına aktarım bağlı değil.</Typography>
          </>}
          {step >= 2 && <Products key={step} items={data.items} rows={step === 2 ? f.earn : f.rewards}
            change={(rows) => patch({ ...(step === 2 ? { earn: rows } : { rewards: rows }), productMode: true, type: 'POINTS' })} />}
          <Stack direction="row" spacing={1} flexWrap="wrap">
            <Button disabled={step === 0} onClick={() => go(step - 1)}>Önceki adım</Button>
            {step < 3 && <Button disabled={step >= lastStep} onClick={() => go(step + 1)}>Sonraki adım</Button>}
          </Stack>
        </Stack>
      </SectionCard>
      <Stack spacing={2}>
        <SectionCard title="Canlı örnek" subtitle={caption}>
          <Tabs value={preview} onChange={(_, n) => show(n)} variant="scrollable" aria-label="Kart önizlemesi">
            {['Web', 'Apple Wallet', 'Samsung Wallet'].map((t) => <Tab key={t} label={t} />)}
          </Tabs>
          <Box sx={{ bgcolor: color, color: loyaltyCardInk(color), p: 2, my: 2, borderRadius: 3, overflowWrap: 'anywhere' }}>
            {preview > 0 && logo.startsWith('data:image/png;base64,')
              ? <Box component="img" src={logo} alt={preview === 1 ? 'Apple kart logosu' : 'Samsung kart logosu'} sx={{ maxWidth: '100%', maxHeight: 56 }} />
              : <Typography fontWeight={700}>{logo || f.cardTitle || f.name}</Typography>}
            <Typography variant="caption">{f.location}</Typography>
            <Typography sx={{ mt: 2 }}>ÜYE · {code}</Typography>
            <Typography>ÖDÜL · {example} / {target}</Typography>
            <Box aria-label="Damga ızgarası" sx={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 1, my: 1 }}>
              {Array.from({ length: Math.max(1, Math.min(10, target)) }, (_, i) => <Box key={i} sx={{ textAlign: 'center', border: '1px solid', borderRadius: 2 }}>{i < example ? icons[f.icon] : '·'}</Box>)}
            </Box>
          </Box>
          <TextField fullWidth size="small" label="Örnek kart kodu" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <Button href={data.qr} download="sadakat-katilim.png">İşletme QR kodunu indir</Button>
          {data.joinUrl && <Button href={data.joinUrl} target="_blank" rel="noopener">Müşteri katılım bağlantısı</Button>}
          <Typography variant="caption" display="block">Müşteri kendi kartını oluşturabilir. Bağlantı yalnız etkin programda çalışır.</Typography>
        </SectionCard>
      </Stack>
    </Box>
    <SectionCard>
      <FormControlLabel control={<Switch checked={f.active} onChange={(_, active) => patch({ active })} />} label="Program etkin" />
      {!firstOk && <Alert severity="warning">Program adını, damga eşiğini ve oranları kontrol edin.</Alert>}
      {!cardOk && <Alert severity="warning">Kart başlığı en çok 60, konum 120 karakter olmalı.</Alert>}
      {incomplete && <Alert severity="warning">Kazanım ve ödül için en az birer ürün seçin.</Alert>}
      {invalid && <Alert severity="warning">Ürün puanı 1 ile 1.000.000 arasında tam sayı olmalı.</Alert>}
      {!data.canEdit && <Alert severity="info">Kaydetmek için satış ekranı yönetme yetkisi gerekli.</Alert>}
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
        <Button variant="contained" disabled={!data.canEdit || !firstOk || !cardOk || incomplete || invalid || save.isPending} onClick={() => save.mutate(f)}>{data.rules ? 'Kaydet' : 'Kurulumu tamamla'}</Button>
        <Button onClick={() => { patch(initial); go(0); }}>İptal</Button>
        <Button color="warning" onClick={() => { patch({ ...empty, active: false, excluded: [], qrTopUp: false, type: 'POINTS', cardTitle: '' }); go(0); }}>Kurulumu sıfırla</Button>
      </Stack>
      {save.isSuccess && <Alert severity="success">Program kaydedildi.</Alert>}
      <ErrorAlert error={save.error} />
    </SectionCard>
  </Stack>;
}

function Products({ items, rows, change }: { items: Item[]; rows: Rule[]; change(rows: Rule[]): void }) {
  const [term, search] = useState('');
  const [category, select] = useState('');
  const [points, setPoints] = useState('100');
  const categories = new Map(items.flatMap((i) => i.menuCategoryId ? [[i.menuCategoryId, i.menuCategory?.name] as const] : []));
  const selected = new Map(rows.map((r) => [r.itemId, r.points]));
  const valid = Number(points) > 0 && Number(points) <= 1_000_000;
  function add(list: Item[]) {
    change([...rows, ...list.filter((i) => !selected.has(i.id)).map((i) => ({ itemId: i.id, points: Number(points) }))]);
  }
  const shown = items.filter((i) => (!category || i.menuCategoryId === category) && i.name.toLocaleLowerCase('tr').includes(term.toLocaleLowerCase('tr')));
  return <>
    <Typography>{selected.size} ürün seçili · Toplu ekleme mevcut puanları korur.</Typography>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <TextField label="Ürün ara" value={term} onChange={(e) => search(e.target.value)} />
      <TextField select sx={{ minWidth: 150 }} label="Kategori" value={category} onChange={(e) => select(e.target.value)}>
        <MenuItem value="">Tümü</MenuItem>
        {[...categories].map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
      </TextField>
      <TextField label="Adet başına puan" value={points} error={!valid} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ''))} />
    </Stack>
    <Stack direction="row">
      <Button disabled={!category || !valid} onClick={() => add(items.filter((i) => i.menuCategoryId === category))}>Kategoriyi ekle</Button>
      <Button disabled={!valid} onClick={() => add(items)}>Tüm ürünleri ekle</Button>
    </Stack>
    <Stack spacing={1} sx={{ maxHeight: 420, overflow: 'auto', py: 1 }}>
      {!shown.length && <Typography>Ürün bulunamadı.</Typography>}
      {shown.map((i) => <Stack key={i.id} direction="row" alignItems="center" justifyContent="space-between" gap={1}>
        <FormControlLabel label={i.name + ' · ' + fmtMoney(i.price)} control={<Checkbox checked={selected.has(i.id)} disabled={!selected.has(i.id) && !valid}
          onChange={(_, yes) => yes ? add([i]) : change(rows.filter((r) => r.itemId !== i.id))} />} />
        {selected.has(i.id) && <TextField size="small" sx={{ width: 130 }} label={i.name + ' puanı'} value={selected.get(i.id) || ''}
          onChange={(e) => change(rows.map((r) => r.itemId === i.id ? { ...r, points: Number(e.target.value.replace(/\D/g, '')) } : r))} />}
      </Stack>)}
    </Stack>
  </>;
}

function CardLogo({ brand, value, change }: { brand: string; value: string; change: (logo: string) => void }) {
  const [error, setError] = useState('');
  const choose = (file?: File) => {
    if (!file) return;
    const message = 'En fazla 16 KB boyutunda bir PNG seçin.';
    if (file.type !== 'image/png' || file.size > 16384) return setError(message);
    const reader = new FileReader();
    reader.onerror = () => setError(message);
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !reader.result.startsWith('data:image/png;base64,iVBORw0KGgo')) return setError(message);
      setError('');
      change(reader.result);
    };
    reader.readAsDataURL(file);
  };
  return <Stack spacing={0.5}>
    {value.startsWith('data:image/png;base64,')
      ? <Button onClick={() => change('')}>{brand} logosunu kaldır</Button>
      : <TextField label={brand + ' logo metni'} value={value} onChange={(e) => change(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />}
    <Button component="label">{brand} logosu yükle · PNG, 16 KB
      <input type="file" accept="image/png" hidden aria-label={brand + ' logo dosyası'} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
    </Button>
    {error && <Alert severity="warning">{error}</Alert>}
  </Stack>;
}
