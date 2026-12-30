import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { type BarPoint, BarChart } from '../../../components/charts/BarChart';
import { Barcode128 } from '../../../components/Barcode128';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { startTour } from '../../../components/shell/events';
import { SectionCard } from '../../../components/ui';
import { loyaltyCardInk, POS_LOYALTY_COLORS as themes } from '../../../design/tokens';
import { parseDay } from '../../../lib/dateRange';
import { addDays, dayKey, fmtDateTime, fmtDay, fmtMoney, fmtMoneyWhole, fmtNumber } from '../../../lib/format';
import { balanceLabel, kindText, LOYALTY_INVALIDATE, type LoyaltyProgram, type LoyaltyReport, pointsLabel, type ProgramType, useLoyaltyMembers, useLoyaltyProgram, useLoyaltyReport, useLoyaltyTransactions } from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { LoyaltyCurrency, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { UnitSelects, useLoyaltyUnits } from '../loyalty/common';
import { CONTROL_KEYS, PosLoyaltyControl, TierDistribution, unitText, useLoyaltyInsights } from './PosLoyaltyControl';
import { PosLoyaltyRecords } from './PosLoyaltyRecords';
import { numberFormat, t as translate, tx } from '../../../i18n';

type Rule = { itemId: string; points: number };
type Item = { id: string; name: string; price: number; menuCategoryId: string | null; menuCategory: { name: string } | null };
const icons = { Kahve: '☕', Pizza: '🍕', Lahmacun: '🫓', Şarap: '🍷', Restoran: '🍽', 'Kapaklı Bardak': '🥤' };
const modes = { POINTS: tx('Para puan|sadakat'), PRODUCT: tx('Ürün puanı'), STAMP: tx('Damga'), DISCOUNT: tx('Yüzde indirim') };
const steps = [tx('Mod seçimi'), tx('Kart görünümü'), tx('Puan kazandıracak ürünler'), tx('Ödül ürünleri')];

interface Rules {
  productMode: boolean;
  earn: Rule[];
  rewards: Rule[];
  theme: keyof typeof themes;
  icon: keyof typeof icons;
  location: string;
  /** u-sadakat-qr 15: kartta harita bağlantısı verilen şube. */
  locationBranchId?: string | null;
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
  /** Bakiyesi sıfır olmayan üye: program birimi değiştirilemez. */
  withBalance: number;
  canEdit: boolean;
  qr: string;
  qrTopUp: boolean;
  branches?: { id: string; name: string; address: string | null; mapUrl: string | null }[];
  /** Kayıtlarda sunucunun tanıdığı yeni süzgeçler; eski sunucuda yok. */
  recordFilters?: string[];
}
const empty: Rules = {
  productMode: false, earn: [], rewards: [], theme: 'Kahve', icon: 'Kahve', // i18n-ignore tema ve simge kimliği
  location: '', verifyEmail: false, appleLogo: '', samsungLogo: '', samsungColor: themes['Gece Yarısı'],
};

export function PosLoyaltyProgramPage() {
  const units = useLoyaltyUnits();
  const { businessId } = units;
  const currency = units.business?.currency;
  const { accountId, api } = useSession();
  const program = useLoyaltyProgram(businessId);
  const setup = useQuery({
    queryKey: ['pos-loyalty', accountId, businessId], enabled: !!businessId,
    queryFn: () => api.get<Setup>('/pos-admin/loyalty?businessId=' + businessId),
  });
  const [view, setView] = useState('setup');
  // u-sadakat-qr 17: adisyondan üyenin hareketlerine geçiş.
  const [member, setMember] = useState<{ id: string; name: string } | null>(null);
  return <LoyaltyCurrency.Provider value={currency}><Stack spacing={2}>
    <PageHeader title={translate('Kasada sadakat')} subtitle={translate('Ürün puanları, üyelik kartları ve kasadaki hareketler')} />
    <UnitSelects units={units} showBranch={false} />
    <Tabs data-tour="c-sadakat-kasa-bolumler" variant="scrollable" value={view} onChange={(_, v) => setView(v)} aria-label={translate('Sadakat bölümleri')}>
      <Tab value="setup" label={translate('Genel bakış')} /><Tab value="tickets" label={translate('Sadakat adisyonları')} />
      <Tab value="history" label={translate('Hareketler')} /><Tab value="cards" label={translate('Kartlar')} />
      <Tab value="products" label={translate('Ürünler')} /><Tab value="control" label={translate('Denetim|kontrol')} />
    </Tabs>
    <ErrorAlert error={units.scope.error ?? program.error ?? setup.error} />
    {!businessId && !units.scope.isPending && <Alert severity="info">{translate('Yetkili olduğunuz işletme bulunamadı.')}</Alert>}
    {businessId && view === 'control' && <PosLoyaltyControl key={accountId + businessId} businessId={businessId} />}
    {businessId && view !== 'setup' && view !== 'control' && <PosLoyaltyRecords key={accountId + businessId + view + (member?.id ?? '')} businessId={businessId} view={view}
      filterable={setup.data?.recordFilters} branches={units.businessBranches} programType={units.business?.programType}
      member={member} openMember={(m) => { setMember(m); setView('history'); }} clearMember={() => setMember(null)} />}
    {view === 'setup' && (units.scope.isPending || !!businessId && (program.isPending || setup.isPending)) && <Loading />}
    {view === 'setup' && businessId && program.data?.businessId === businessId && setup.data &&
      <Program key={accountId + businessId} program={program.data} data={setup.data} openControl={() => setView('control')} />}
  </Stack></LoyaltyCurrency.Provider>;
}

function Program({ program: p, data, openControl }: { program: LoyaltyProgram; data: Setup; openControl(): void }) {
  const currency = useLoyaltyCurrency();
  const initial = {
    ...(data.rules ?? empty), productMode: p.type === 'POINTS' && !!data.rules?.productMode,
    businessId: p.businessId, name: p.name, cardTitle: p.cardTitle ?? '', codeFormat: p.codeFormat,
    type: p.type, active: p.active, stampThreshold: p.stampThreshold, earnRateBp: p.earnRateBp,
    discountRateBp: p.discountRateBp, qrTopUp: data.qrTopUp, excluded: data.methods.filter((m) => !m.loyaltyAllowed).map((m) => m.id),
  };
  const [f, set] = useState(initial);
  // Adım adreste durur: yenilenince ve geri dönünce kalınan yerden sürer.
  const [params, setParams] = useSearchParams();
  const [code, setCode] = useState('00000001');
  const [preview, show] = useState(0);
  const save = useAccountMutation((api, body: typeof f) => api.put('/pos-admin/loyalty', body), ['pos-loyalty', 'pos-methods', ...CONTROL_KEYS, ...LOYALTY_INVALIDATE]);
  const [confirmReset, askReset] = useState(false);
  const reset = useAccountMutation((api) => api.post('/pos-admin/loyalty/control/reset', { businessId: p.businessId }), ['pos-loyalty', 'pos-methods', ...CONTROL_KEYS, ...LOYALTY_INVALIDATE]);
  const patch = (v: Partial<typeof f>) => { save.reset(); set((prev) => ({ ...prev, ...v })); };
  const mode = f.productMode ? 'PRODUCT' : f.type;
  const savedMode = initial.productMode ? 'PRODUCT' : initial.type;
  // Sunucu bakiyeli üye varken birim değişikliğini reddeder; kullanıcı kaydetmeden önce bilsin.
  const unitLocked = !!data.rules && data.withBalance > 0 && (mode === 'PRODUCT' || savedMode === 'PRODUCT' ? mode !== savedMode : f.type !== initial.type);
  const incomplete = f.productMode && (!f.earn.length || !f.rewards.length);
  const invalid = [...f.earn, ...f.rewards].some((r) => !Number.isInteger(r.points) || r.points < 1 || r.points > 1_000_000);
  const thresholdOk = Number.isInteger(f.stampThreshold) && f.stampThreshold >= 2 && f.stampThreshold <= 100;
  const firstOk = !!f.name.trim() && f.name.length <= 80 && thresholdOk
    && f.earnRateBp >= 1 && f.earnRateBp <= 5000 && f.discountRateBp >= 1 && f.discountRateBp <= 10000;
  const mapLink = data.branches?.find((b) => b.id === f.locationBranchId)?.mapUrl ?? null;
  const cardOk = f.cardTitle.length <= 60 && f.location.length <= 120 && (!f.locationBranchId || !!mapLink);
  const earningOk = f.earn.length > 0 && f.earn.every((r) => Number.isInteger(r.points) && r.points > 0 && r.points <= 1_000_000);
  const lastStep = !firstOk ? 0 : !cardOk ? 1 : !earningOk ? 2 : 3;
  const asked = Number(params.get('adim'));
  const step = Number.isInteger(asked) && asked > 1 ? Math.min(asked - 1, lastStep) : 0;
  const go = (n: number) => setParams((now) => {
    const next = new URLSearchParams(now);
    if (n) next.set('adim', String(n + 1));
    else next.delete('adim');
    return next;
  }, { replace: true });
  const target = f.productMode ? f.rewards[0]?.points ?? 1 : f.stampThreshold;
  const example = f.productMode ? f.earn[0]?.points ?? 0 : Math.min(4, target - 1);
  const color = preview === 2 ? f.samsungColor : themes[f.theme];
  const logo = [f.cardTitle, f.appleLogo, f.samsungLogo][preview];
  const caption = f.productMode ? translate('İlk üründen {puan} puan', { puan: example }) : f.type === 'STAMP' ? translate('Her uygun satışta bir damga')
    : f.type === 'POINTS' ? translate('{tutar} alışverişte {puan} puan', { tutar: fmtMoneyWhole(10_000, currency), puan: fmtMoney(f.earnRateBp, currency) }) : translate('{tutar} alışverişte {indirim} indirim', { tutar: fmtMoneyWhole(10_000, currency), indirim: fmtMoney(f.discountRateBp, currency) });
  return <Stack spacing={2}>
    {!data.rules && <SetupEmpty canEdit={data.canEdit} start={() => go(0)} />}
    {data.rules && <Summary businessId={p.businessId} type={p.type} openControl={openControl} />}
    <SectionCard title={translate('{adet} etkin üye', { adet: data.count })} subtitle={translate('Toplam bakiye {bakiye}', { bakiye: fmtNumber(data.balance) }) + ' · ' + (p.active ? translate('Program etkin') : translate('Program kapalı'))}
      action={<Button size="small" onClick={() => startTour('c-sadakat-program')}>{translate('Nasıl kullanılır?')}</Button>}>
      <Button component={Link} to="/panel/sadakat/program">{translate('Harcama sınırları, sıklık ve süre dolumu')}</Button>
    </SectionCard>
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) 350px' } }}>
      <SectionCard>
        <Tabs data-tour="c-sadakat-kasa-adimlar" variant="scrollable" value={step} onChange={(_, v) => go(v)} aria-label={translate('Kurulum adımları')}>
          {steps.map((label, i) => <Tab key={label} label={translate(label)} disabled={i > lastStep} />)}
        </Tabs>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {step === 0 && <>
            <TextField label={translate('Program adı')} value={f.name} onChange={(e) => patch({ name: e.target.value })} />
            <TextField data-tour="c-sadakat-kasa-mod" select label={translate('Mod')} value={mode} onChange={(e) => patch({ productMode: e.target.value === 'PRODUCT', type: e.target.value === 'PRODUCT' ? 'POINTS' : e.target.value as LoyaltyProgram['type'] })}>
              {Object.entries(modes).map(([key, label]) => <MenuItem key={key} value={key}>{translate(label)}</MenuItem>)}
            </TextField>
            {mode === 'STAMP' && <Stack direction="row" alignItems="center" spacing={1}>
              <Button aria-label={translate('Damga eşiğini azalt')} disabled={f.stampThreshold <= 2} onClick={() => patch({ stampThreshold: f.stampThreshold - 1 })}>−</Button>
              <TextField type="number" label={translate('Ödül için damga')} value={f.stampThreshold} error={!thresholdOk} helperText={translate('2–100 damga')}
                slotProps={{ htmlInput: { min: 2, max: 100, step: 1 } }} onChange={(e) => patch({ stampThreshold: Number(e.target.value) })} />
              <Button aria-label={translate('Damga eşiğini artır')} disabled={f.stampThreshold >= 100} onClick={() => patch({ stampThreshold: f.stampThreshold + 1 })}>+</Button>
            </Stack>}
            {mode === 'PRODUCT' ? <Alert severity="info">{translate('Kazanım ve ödül listelerini doldurun. Para puanla aynı bakiye kullanılır. Diğer kanallarda para puan oranı korunur.')}</Alert> :
              mode !== 'STAMP' && <TextField label={mode === 'POINTS' ? translate('Puan oranı (%)') : translate('İndirim oranı (%)')} type="number"
                value={(mode === 'POINTS' ? f.earnRateBp : f.discountRateBp) / 100}
                onChange={(e) => patch({ [mode === 'POINTS' ? 'earnRateBp' : 'discountRateBp']: Math.round(Number(e.target.value) * 100) })} />}
            <FormControlLabel control={<Switch checked={f.qrTopUp} onChange={(_, qrTopUp) => patch({ qrTopUp })} />} label={translate('Cari hesapta QR yükleme talebini aç')} />
            <Typography data-tour="c-sadakat-kasa-yontem" fontWeight={700}>{translate('Sadakatin geçerli olduğu yöntemler')}</Typography>
            {data.methods.map((m) => <FormControlLabel key={m.id} label={m.name}
              control={<Checkbox checked={!f.excluded.includes(m.id)} onChange={(_, yes) => patch({ excluded: yes ? f.excluded.filter((x) => x !== m.id) : [...f.excluded, m.id] })} />} />)}
          </>}
          {step === 1 && <>
            <TextField label={translate('Kart başlığı')} value={f.cardTitle} onChange={(e) => patch({ cardTitle: e.target.value })} />
            <TextField select label={translate('Kod biçimi')} value={f.codeFormat} onChange={(e) => patch({ codeFormat: e.target.value as LoyaltyProgram['codeFormat'] })}>
              <MenuItem value="QR">{translate('Karekod')}</MenuItem><MenuItem value="BARCODE">{translate('Barkod (Code 128)')}</MenuItem>
            </TextField>
            <TextField select label={translate('Tema')} value={f.theme} onChange={(e) => patch({ theme: e.target.value as Rules['theme'] })}>
              {Object.keys(themes).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField select label={translate('Damga simgesi')} value={f.icon} onChange={(e) => patch({ icon: e.target.value as Rules['icon'] })}>
              {Object.entries(icons).map(([name, icon]) => <MenuItem key={name} value={name}>{icon} {name}</MenuItem>)}
            </TextField>
            <TextField label={translate('Kartta işletme konumu')} value={f.location} onChange={(e) => patch({ location: e.target.value })} />
            <TextField select label={translate('Harita bağlantısı verilecek şube')} value={f.locationBranchId ?? ''} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
              helperText={mapLink ? translate('Kartta "Yol tarifi" bağlantısı çıkar; telefon haritalar uygulamasında açar.') : f.locationBranchId ? translate('Bu şubenin adresi ya da konumu yok; şube ayarlarından girin.') : translate('Seçilmezse kartta yalnız konum metni görünür.')}
              error={!!f.locationBranchId && !mapLink}
              onChange={(e) => patch({ locationBranchId: e.target.value || null })}>
              <MenuItem value="">{translate('Bağlantı yok')}</MenuItem>
              {(data.branches ?? []).map((b) => <MenuItem key={b.id} value={b.id}>{b.name}{b.mapUrl ? '' : translate(' (adres yok)')}</MenuItem>)}
            </TextField>
            <CardLogo brand="Apple" value={f.appleLogo} change={(appleLogo) => patch({ appleLogo })} />
            <CardLogo brand="Samsung" value={f.samsungLogo} change={(samsungLogo) => patch({ samsungLogo })} />
            <TextField label={translate('Samsung arka planı')} type="color" value={f.samsungColor} onChange={(e) => patch({ samsungColor: e.target.value })} />
            <FormControlLabel control={<Switch checked={f.verifyEmail} onChange={(_, verifyEmail) => patch({ verifyEmail })} />} label={translate('E-posta doğrulaması iste')} />
            <Typography variant="caption">{translate('Açıkken üyenin yeni e-postasına doğrulama bağlantısı gider. Doğrulanmayan adres kampanya listesine, e-posta aramasına ve dışa aktarmaya girmez. Apple ve Samsung cüzdanına aktarım için ilgili geliştirici hesabı gerekir.')}</Typography>
          </>}
          {step >= 2 && <Products key={step} items={data.items} rows={step === 2 ? f.earn : f.rewards}
            change={(rows) => patch({ ...(step === 2 ? { earn: rows } : { rewards: rows }), productMode: true, type: 'POINTS' })} />}
          <Stack direction="row" spacing={1} flexWrap="wrap">
            <Button disabled={step === 0} onClick={() => go(step - 1)}>{translate('Önceki adım')}</Button>
            {step < 3 && <Button disabled={step >= lastStep} onClick={() => go(step + 1)}>{translate('Sonraki adım')}</Button>}
          </Stack>
        </Stack>
      </SectionCard>
      <Stack spacing={2}>
        <SectionCard title={translate('Canlı örnek')} subtitle={caption}>
          <Tabs value={preview} onChange={(_, n) => show(n)} variant="scrollable" aria-label={translate('Kart önizlemesi')}>
            {['Web', 'Apple Wallet', 'Samsung Wallet'].map((t) => <Tab key={t} label={t} />)}
          </Tabs>
          <Box sx={{ bgcolor: color, color: loyaltyCardInk(color), p: 2, my: 2, borderRadius: 3, overflowWrap: 'anywhere' }}>
            {preview > 0 && logo.startsWith('data:image/png;base64,')
              ? <Box component="img" src={logo} alt={preview === 1 ? translate('Apple kart logosu') : translate('Samsung kart logosu')} sx={{ maxWidth: '100%', maxHeight: 56 }} />
              : <Typography fontWeight={700}>{logo || f.cardTitle || f.name}</Typography>}
            <Typography variant="caption">{f.location}</Typography>
            {mapLink && <Typography variant="caption" display="block"><Box component="a" href={mapLink} target="_blank" rel="noopener" sx={{ color: 'inherit' }}>{translate('Yol tarifi ↗')}</Box></Typography>}
            <Typography sx={{ mt: 2 }}>{translate('ÜYE · {kod}', { kod: code })}</Typography>
            {f.codeFormat === 'BARCODE' && code.length > 0 && <Box sx={{ my: 1 }}><Barcode128 value={code} height={48} label={translate('Örnek kart barkodu {kod}', { kod: code })} /></Box>}
            <Typography>{translate('ÖDÜL · {mevcut} / {hedef}', { mevcut: example, hedef: target })}</Typography>
            <Box aria-label={translate('Damga ızgarası')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 1, my: 1 }}>
              {Array.from({ length: Math.max(1, Math.min(10, target)) }, (_, i) => <Box key={i} sx={{ textAlign: 'center', border: '1px solid', borderRadius: 2 }}>{i < example ? icons[f.icon] : '·'}</Box>)}
            </Box>
          </Box>
          <TextField fullWidth size="small" label={translate('Örnek kart kodu')} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <Button href={data.qr} download="sadakat-katilim.png">{translate('İşletme QR kodunu indir')}</Button>
          {preview > 0 && <Alert severity="info" sx={{ mb: 1 }}>{translate('Bu bir önizlemedir. Cüzdan kartı üretimi için {hesap} hesabı gerekir; müşteri kartı web ve kasa kodu olarak çalışır.', { hesap: preview === 1 ? 'Apple Developer' : 'Samsung Wallet' })}</Alert>}
          {data.joinUrl && <Button href={data.joinUrl} target="_blank" rel="noopener">{translate('Müşteri katılım bağlantısı')}</Button>}
          <Typography variant="caption" display="block">{translate('Müşteri kendi kartını oluşturabilir. Bağlantı yalnız etkin programda çalışır.')}</Typography>
        </SectionCard>
      </Stack>
    </Box>
    <SectionCard>
      <FormControlLabel data-tour="c-sadakat-kasa-etkin" control={<Switch checked={f.active} onChange={(_, active) => patch({ active })} />} label={translate('Program etkin')} />
      {!firstOk && <Alert severity="warning">{translate('Program adını, damga eşiğini ve oranları kontrol edin.')}</Alert>}
      {!cardOk && <Alert severity="warning">{translate('Kart başlığı en çok 60, konum 120 karakter olmalı; harita için seçilen şubenin adresi olmalı.')}</Alert>}
      {incomplete && <Alert severity="warning">{translate('Kazanım ve ödül için en az birer ürün seçin.')}</Alert>}
      {invalid && <Alert severity="warning">{translate('Ürün puanı 1 ile 1.000.000 arasında tam sayı olmalı.')}</Alert>}
      {!data.canEdit && <Alert severity="info">{translate('Kaydetmek için satış ekranı yönetme yetkisi gerekli.')}</Alert>}
      {unitLocked && <Alert severity="warning">{translate('{adet} üyenin bakiyesi var. Bakiyeler korunsun diye program birimi (mod) değiştirilemez; önceki moda dönün.', { adet: data.withBalance })}</Alert>}
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
        <Button variant="contained" disabled={!data.canEdit || !firstOk || !cardOk || incomplete || invalid || unitLocked || save.isPending} onClick={() => save.mutate(f)}>{data.rules ? translate('Kaydet') : translate('Kurulumu tamamla')}</Button>
        <Button onClick={() => { patch(initial); go(0); }}>{translate('İptal|eylem')}</Button>
        <Button color="warning" disabled={!data.canEdit || !data.rules} onClick={() => { reset.reset(); askReset(true); }}>{translate('Kurulumu sıfırla')}</Button>
      </Stack>
      <ConfirmDialog open={confirmReset} danger title={translate('Kurulum sıfırlansın mı?')} confirmLabel={translate('Sıfırla')} busy={reset.isPending} error={reset.error}
        text={translate('Program kapanır; ürün listeleri, kart görünümü ve ödeme yöntemi kısıtları silinir. Üyeler ve bakiyeleri korunur. İşlem denetim kaydına yazılır.')}
        onClose={() => askReset(false)} onConfirm={() => reset.mutate(undefined, { onSuccess: () => {
          askReset(false);
          go(0);
          set({ ...initial, ...empty, locationBranchId: null, active: false, qrTopUp: false, excluded: [] });
        } })} />
      {reset.isSuccess && <Alert severity="success">{translate('Kurulum sıfırlandı. Program kapalı; yeniden kurabilirsiniz.')}</Alert>}
      {save.isSuccess && <Alert severity="success">{translate('Program kaydedildi.')}</Alert>}
      <ErrorAlert error={save.error} />
    </SectionCard>
  </Stack>;
}

/** Kurulum bitmeden yönlendiren boş durum. */
function SetupEmpty({ canEdit, start }: { canEdit: boolean; start(): void }) {
  if (!canEdit) return <SectionCard title={translate('Sadakat programı henüz kurulmadı')}>
    <Typography>{translate('Programı işletmenin tamamını yöneten kişi kurar. Kurulum bitince özet burada görünür; şubede yapmanız gereken bir şey yok.')}</Typography>
  </SectionCard>;
  const todo = [translate('Program türünü ve oranı seçin'), translate('Kart görünümünü ve kod biçimini belirleyin'), translate('Kazanım ve ödül ürünlerini ekleyin (ürün puanında)'), translate('Programı etkinleştirip kaydedin')];
  return <SectionCard title={translate('Sadakat programı henüz kurulmadı')} subtitle={translate('Dört adımda kurulur; kaydedene kadar kasada görünmez.')}>
    <Stack component="ol" spacing={0.5} sx={{ pl: 3, my: 1 }}>{todo.map((t) => <Typography component="li" key={t}>{t}</Typography>)}</Stack>
    <Button variant="contained" onClick={start}>{translate('Kuruluma başla')}</Button>
  </SectionCard>;
}

/** Program özeti: son 30 günün ölçüleri, kademe dağılımı ve denetim sayaçları. */
function Summary({ businessId, type, openControl }: { businessId: string; type: string; openControl(): void }) {
  const report = useLoyaltyReport({ businessId });
  const insights = useLoyaltyInsights(businessId);
  const r = report.data;
  const i = insights.data;
  const tiles = r && i ? [
    [translate('Etkin üye'), numberFormat().format(i.totals.members)],
    [translate('Son 30 gün yeni üye'), numberFormat().format(i.totals.newMembers30)],
    [translate('Ziyaret (30 gün)'), numberFormat().format(r.visits)],
    [translate('Geri gelme oranı'), r.returnRate === null ? '—' : '%' + Math.round(r.returnRate * 100)],
    [translate('Kazanılan (30 gün)'), unitText(r.earned, type)],
    [translate('Kullanılan (30 gün)'), unitText(r.redeemed, type)],
    [translate('Bekleyen bakiye'), unitText(i.totals.balance, type)],
    [translate('Doğrulanmış e-posta'), i.totals.verified + ' / ' + i.totals.withEmail],
  ] : [];
  return <SectionCard title={translate('Program özeti')} subtitle={translate('Son 30 gün')}
    action={i && (i.openFlags || i.totals.pendingAdjust) ? <Button color="warning" onClick={openControl}>{translate('{uyari} uyarı · {onay} onay bekliyor', { uyari: i.openFlags, onay: i.totals.pendingAdjust })}</Button> : undefined}>
    <ErrorAlert error={report.error ?? insights.error} />
    {(report.isPending || insights.isPending) && !report.error && !insights.error ? <Loading /> : r && i && <Stack spacing={2}>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' } }}>
        {tiles.map(([label, value]) => <Box key={label} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 2 }}>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
          <Typography fontWeight={700}>{value}</Typography>
        </Box>)}
      </Box>
      {i.totals.members > 0 && <TierDistribution data={i} />}
      {i.notes.slice(0, 2).map((n) => <Alert key={n.text} severity={n.tone}>{n.text}</Alert>)}
      <DailyVisits from={r.from} to={r.to} daily={r.daily} total={r.visits} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2, minmax(0,1fr))' } }}>
        <RecentMembers businessId={businessId} type={r.programType} />
        <RecentMoves businessId={businessId} type={r.programType} />
      </Box>
    </Stack>}
  </SectionCard>;
}

/** Günlere göre ziyaret; ziyaret olmayan gün de sıfır olarak yerini alır. */
function DailyVisits({ from, to, daily, total }: { from: string; to: string; daily: LoyaltyReport['daily']; total: number }) {
  if (!total) return null;
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const last = parseDay(to);
  const points: BarPoint[] = [];
  for (let d = parseDay(from); d && last && d <= last && points.length < 62; d = addDays(d, 1)) {
    const key = dayKey(d);
    const x = byDay.get(key);
    points.push({
      key, label: String(d.getDate()), value: x?.visits ?? 0, title: fmtDay(d),
      detail: translate('{n} ziyaret', { n: fmtNumber(x?.visits ?? 0) }) + (x?.redemptions ? translate(' · {n} ödül', { n: fmtNumber(x.redemptions) }) : ''),
    });
  }
  return <Box><BarChart title={translate('Günlük ziyaret')} total={translate('{n} ziyaret', { n: fmtNumber(total) })} axis={(v) => (Number.isInteger(v) ? fmtNumber(v) : '')} points={points} /></Box>;
}

const RECENT = 5;

function RecentList({ title, to, query, rows }: { title: string; to: string; query: { isPending: boolean; error: unknown }; rows: { id: string; name: string; note: string; value: string; sub?: string }[] }) {
  return <Box component="section" aria-label={title} sx={{ minWidth: 0 }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
      <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600 }}>{title}</Typography>
      <Button component={Link} to={to} sx={{ minHeight: 44 }} aria-label={translate('{baslik}: tümünü gör', { baslik: title })}>{translate('Tümünü gör')}</Button>
    </Stack>
    <ErrorAlert error={query.error} />
    {query.isPending ? <Loading rows={2} /> : !query.error && !rows.length ? <Typography variant="body2" color="text.secondary">{translate('Henüz yok.')}</Typography>
      : <Stack component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>{rows.map((x) => <Stack key={x.id} component="li" direction="row" spacing={1.5} justifyContent="space-between" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.name}</Typography>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>{x.note}</Typography>
        </Box>
        <Box sx={{ textAlign: 'end', flexShrink: 0 }}>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{x.value}</Typography>
          {x.sub && <Typography variant="caption" color="text.secondary" component="div">{x.sub}</Typography>}
        </Box>
      </Stack>)}</Stack>}
  </Box>;
}

function RecentMembers({ businessId, type }: { businessId: string; type: ProgramType | null }) {
  const currency = useLoyaltyCurrency();
  const list = useLoyaltyMembers({ businessId, limit: RECENT });
  // Hiç gelmemiş üyeler listenin sonundadır; "son gelen" sayılmaz.
  const rows = (list.data?.items ?? []).filter((m) => m.lastVisitAt).slice(0, RECENT);
  return <RecentList title={translate('Son gelen üyeler')} to="/panel/sadakat/uyeler" query={list}
    rows={rows.map((m) => ({ id: m.id, name: m.name, note: fmtDateTime(m.lastVisitAt!), value: translate('{n} ziyaret', { n: fmtNumber(m.visitCount) }), sub: type === 'POINTS' || type === 'STAMP' ? balanceLabel(type, m.balance, currency) : undefined }))} />;
}

function RecentMoves({ businessId, type }: { businessId: string; type: ProgramType | null }) {
  const currency = useLoyaltyCurrency();
  const list = useLoyaltyTransactions({ businessId, limit: RECENT });
  return <RecentList title={translate('Son hareketler')} to="/panel/sadakat/hareketler" query={list}
    rows={(list.data?.items ?? []).slice(0, RECENT).map((x) => ({ id: x.id, name: x.memberName ?? '–', note: [fmtDateTime(x.createdAt), kindText(x), x.reversed && translate('Geri alındı')].filter(Boolean).join(' · '), value: pointsLabel(type, x.points, currency), sub: x.amount !== null ? fmtMoney(x.amount, currency) : undefined }))} />;
}

function Products({ items, rows, change }: { items: Item[]; rows: Rule[]; change(rows: Rule[]): void }) {
  const currency = useLoyaltyCurrency();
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
    <Typography>{translate('{adet} ürün seçili · Toplu ekleme mevcut puanları korur.', { adet: selected.size })}</Typography>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <TextField label={translate('Ürün ara')} value={term} onChange={(e) => search(e.target.value)} />
      <TextField select sx={{ minWidth: 150 }} label={translate('Kategori')} value={category} onChange={(e) => select(e.target.value)}>
        <MenuItem value="">{translate('Tümü')}</MenuItem>
        {[...categories].map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
      </TextField>
      <TextField label={translate('Adet başına puan')} value={points} error={!valid} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ''))} />
    </Stack>
    <Stack direction="row">
      <Button disabled={!category || !valid} onClick={() => add(items.filter((i) => i.menuCategoryId === category))}>{translate('Kategoriyi ekle')}</Button>
      <Button disabled={!valid} onClick={() => add(items)}>{translate('Tüm ürünleri ekle')}</Button>
    </Stack>
    <Stack spacing={1} sx={{ maxHeight: 420, overflow: 'auto', py: 1 }}>
      {!shown.length && <Typography>{translate('Ürün bulunamadı.')}</Typography>}
      {shown.map((i) => <Stack key={i.id} direction="row" alignItems="center" justifyContent="space-between" gap={1}>
        <FormControlLabel label={i.name + ' · ' + fmtMoney(i.price, currency)} control={<Checkbox checked={selected.has(i.id)} disabled={!selected.has(i.id) && !valid}
          onChange={(_, yes) => yes ? add([i]) : change(rows.filter((r) => r.itemId !== i.id))} />} />
        {selected.has(i.id) && <TextField size="small" sx={{ width: 130 }} label={translate('{urun} puanı', { urun: i.name })} value={selected.get(i.id) || ''}
          onChange={(e) => change(rows.map((r) => r.itemId === i.id ? { ...r, points: Number(e.target.value.replace(/\D/g, '')) } : r))} />}
      </Stack>)}
    </Stack>
  </>;
}

function CardLogo({ brand, value, change }: { brand: string; value: string; change: (logo: string) => void }) {
  const [error, setError] = useState('');
  const choose = (file?: File) => {
    if (!file) return;
    const message = translate('En fazla 16 KB boyutunda bir PNG seçin.');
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
      ? <Button onClick={() => change('')}>{translate('{marka} logosunu kaldır', { marka: brand })}</Button>
      : <TextField label={translate('{marka} logo metni', { marka: brand })} value={value} onChange={(e) => change(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />}
    <Button component="label">{translate('{marka} logosu yükle · PNG, 16 KB', { marka: brand })}
      <input type="file" accept="image/png" hidden aria-label={translate('{marka} logo dosyası', { marka: brand })} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
    </Button>
    {error && <Alert severity="warning">{error}</Alert>}
  </Stack>;
}
