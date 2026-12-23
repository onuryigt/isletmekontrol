import { readDemo } from '../../components/DemoNotice';
import CheckIcon from '@mui/icons-material/Check';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  Grid,
  Link,
  Slider,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { BillingPeriod, Plans, Quote } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { publicSite } from '../../config';
import { siteLinks } from '../../lib/roofLinks';
import { usePageMeta } from '../../lib/pageMeta';
import { planIntentSearch } from '../../lib/planIntent';
import { faq } from './content';
import { Faq } from './LandingPage';
import { freeMonthsText, lira, priceMail, tierDetail, tierLabel, usePlans, usePublicQuote } from './pricing';
import { Section, SiteLayout } from './SiteLayout';

/** Temel pakette her abonelikte açık olanlar. Satış, prim ve kasa bağlantısı ayrı modüldür. */
export const INCLUDED = [
  'Personel ve yönetici sayısına göre ek ücret yok',
  'Vardiya, giriş-çıkış, mola, görev ve izin',
  'Puantaj ve personel maliyeti',
  'Bildirimler ve günlük özet',
  'Personel telefon uygulaması ve mobil web',
  'Rol ve yetki yönetimi',
  'Kişisel veri dökümü ve işlem kaydı',
];

export const PRICING_DESCRIPTION =
  'Şube başına aylık, açık fiyat. Şube sayısı arttıkça şube başı ücret düşer; yıllık ödemede indirim. Ücretsiz deneme, kart bilgisi istenmez.';

type PublicPlans = Plans | undefined;

function openModules(plans: PublicPlans) {
  return plans?.modules?.filter(m => m.open !== false && !m.requires.some(key =>
    plans.modules?.some(dep => dep.key === key && dep.open === false)));
}

/** Herkese açık fiyat sayfası; tutarların görünüp görünmeyeceği `config.ts` içindeki tek ayardadır. */
export function PricingPage({ modulesOnly = false }: { modulesOnly?: boolean }) {
  return publicSite.showPrices ? <PricedPage modulesOnly={modulesOnly} /> : <AskForPricePage modulesOnly={modulesOnly} />;
}

/** Fiyatlar yayımlanmadan önce: paket ve modüller ne işe yarar, fiyat için nereye yazılır. */
function AskForPricePage({ modulesOnly }: { modulesOnly: boolean }) {
  usePageMeta({
    title: modulesOnly ? 'Ek modüller' : 'Fiyatlar',
    description: 'Temel paket ve modüller ne işe yarar. Fiyat için bize yazın.',
    path: modulesOnly ? '/ek-moduller' : '/fiyatlar',
  });
  const plans = usePlans();
  const modules = openModules(plans.data) ?? [];
  const rows = [
    ...(modulesOnly ? [] : [{ key: 'temel', label: 'Temel paket', description: 'Vardiya, puantaj, izin, görev ve personelin telefon ekranı.', requires: [] as string[] }]),
    ...modules,
  ];
  const name = (key: string) => modules.find((m) => m.key === key)?.label ?? key;
  return (
    <SiteLayout>
      <Section
        title={modulesOnly ? 'Ek modüller' : 'Fiyatlar'}
        subtitle="Fiyatları henüz yayımlamadık. Şube sayınızı ve istediğiniz modülleri yazın, yanıtlayalım."
      >
        <Stack alignItems="center" sx={{ mb: 5 }}>
          <Button href={priceMail()} variant="contained" size="large">Fiyat için bize yazın</Button>
        </Stack>
        {plans.isPending && <Loading label="Modüller yükleniyor" />}
        <Box component="ul" sx={{ maxWidth: 820, mx: 'auto', my: 0, p: 0, listStyle: 'none', borderTop: 1, borderColor: 'divider' }}>
          {rows.map((m) => (
            <Stack component="li" key={m.key} direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 3 }} alignItems={{ sm: 'center' }}
              sx={{ py: 2, borderBottom: 1, borderColor: 'divider' }}>
              <Box sx={{ flex: { sm: 1 }, minWidth: 0 }}>
                <Typography variant="h6" component="h3">{m.label}</Typography>
                <Typography color="text.secondary">{m.description}</Typography>
                {m.requires.length > 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {m.requires.map(name).join(', ')} modülüyle birlikte alınır.
                  </Typography>
                )}
              </Box>
              <Link href={priceMail(m.label)} aria-label={`Bize yazın, ${m.label}`} sx={{ whiteSpace: 'nowrap', alignSelf: { xs: 'flex-start', sm: 'center' } }}>
                Bize yazın
              </Link>
            </Stack>
          ))}
        </Box>
      </Section>
      {!modulesOnly && <IncludedSection />}
      {!modulesOnly && (
        <Section id="sss" title="Sıkça sorulanlar" tinted>
          <Faq items={faq(plans.data, readDemo(), false)} />
        </Section>
      )}
    </SiteLayout>
  );
}

function PricedPage({ modulesOnly }: { modulesOnly: boolean }) {
  usePageMeta({ title: modulesOnly ? 'Ek modüller' : 'Fiyatlar', description: readDemo() ? 'Şube ve modül fiyatlarını karşılaştırın.' : PRICING_DESCRIPTION, path: modulesOnly ? '/ek-moduller' : '/fiyatlar' });
  const plans = usePlans();
  const [period, setPeriod] = useState<BillingPeriod>('MONTHLY');
  const p = plans.data && {
    ...plans.data,
    modules: openModules(plans.data),
  };

  if (modulesOnly) return (
    <SiteLayout>
      <Section title="Ek modüller" subtitle="Şube başına modül ücretlerini karşılaştırın.">
        {plans.isPending && <Loading label="Modüller yükleniyor" />}
        {plans.isError && <ErrorAlert error={plans.error} />}
        {p && (p.modules?.length ? <>
          <Stack alignItems="center" sx={{ mb: 4 }}>
            <PeriodSwitch p={p} value={period} onChange={setPeriod} />
          </Stack>
          <ModuleCards p={p} period={period} />
        </> : <Typography align="center">Şu anda listelenen ek modül yok.</Typography>)}
        <Box textAlign="center" mt={4}>
          <Button component={RouterLink} to="/fiyatlar" variant="contained">Tüm fiyatları görün</Button>
        </Box>
      </Section>
    </SiteLayout>
  );

  return (
    <SiteLayout>
      <Section title="Fiyatlar" subtitle="Temel paket etkin şube sayısına göre aylık hesaplanır; ihtiyacınız olan modülleri üstüne eklersiniz. Personel ve kullanıcı sayısı ücreti değiştirmez.">
        {plans.isPending && <Loading label="Fiyatlar yükleniyor" />}
        {plans.isError && (
          <Box sx={{ maxWidth: 560, mx: 'auto' }}>
            <ErrorAlert error={plans.error} />
          </Box>
        )}
        {p && (
          <>
            <Stack alignItems="center" sx={{ mb: 4 }}>
              <PeriodSwitch p={p} value={period} onChange={setPeriod} />
            </Stack>
            <TierCards p={p} period={period} />
            <Typography color="text.secondary" variant="body2" textAlign="center" sx={{ mt: 2 }}>
              Fiyatlara KDV (%{p.vatPercent}) dahil değildir. Kurulum ücreti yok.{!readDemo() && ` Denemede en fazla ${p.trialBranchLimit} şube açılabilir.`}
            </Typography>
          </>
        )}
      </Section>

      {!!p?.modules?.length && (
        <Section id="moduller" title="Ek modüller" subtitle={`İşletmenize gerekeni seçin, gerekmeyene ödemeyin. Modül ücreti şube başına aylıktır.${readDemo() ? '' : ' Denemede hepsi açık.'}`}>
          <ModuleCards p={p} period={period} />
        </Section>
      )}

      {p && (
        <Section id="hesapla" title="Kaç şubeniz var?" subtitle="Şube sayısını seçin, ödeyeceğiniz tutarı KDV ile birlikte görün." tinted>
          <Calculator p={p} period={period} onPeriod={setPeriod} />
        </Section>
      )}

      <IncludedSection />

      <Section id="sss" title="Sıkça sorulanlar" tinted>
        <Faq items={faq(p, readDemo())} />
      </Section>
    </SiteLayout>
  );
}

function IncludedSection() {
  return (
    <Section id="dahil" title="Temel pakette">
      <Grid container spacing={1.5} sx={{ maxWidth: 880, mx: 'auto' }}>
        {INCLUDED.map((i) => (
          <Grid key={i} size={{ xs: 12, sm: 6 }}>
            <Stack direction="row" spacing={1.25} alignItems="flex-start">
              <CheckIcon color="success" fontSize="small" sx={{ mt: 0.3 }} aria-hidden />
              <Typography>{i}</Typography>
            </Stack>
          </Grid>
        ))}
      </Grid>
    </Section>
  );
}

function PeriodSwitch({ p, value, onChange }: { p: Plans; value: BillingPeriod; onChange(v: BillingPeriod): void }) {
  const free = freeMonthsText(p);
  return (
    <ToggleButtonGroup exclusive value={value} onChange={(_, v) => v && onChange(v)} aria-label="Ödeme dönemi" color="primary">
      <ToggleButton value="MONTHLY" sx={{ px: 3 }}>
        Aylık ödeme
      </ToggleButton>
      <ToggleButton value="YEARLY" sx={{ px: 3 }}>
        Yıllık ödeme
        {free && <Chip label={`${p.yearlyFreeMonths} ay bedava`} size="small" color="success" sx={{ ml: 1, height: 20 }} />}
      </ToggleButton>
    </ToggleButtonGroup>
  );
}

/** Yıllıkta şube başına aylık eşdeğer (yıllık tutar / 12, kuruşa yuvarlı). */
export function yearlyMonthlyEquivalent(p: Plans, monthlyKurus: number): number {
  return Math.round((monthlyKurus * (12 - p.yearlyFreeMonths)) / 12);
}

function TierCards({ p, period }: { p: Plans; period: BillingPeriod }) {
  return (
    <Grid container spacing={2.5} justifyContent="center">
      {p.tiers.map((t, i) => {
        const shown = period === 'YEARLY' ? yearlyMonthlyEquivalent(p, t.monthlyPerBranchKurus) : t.monthlyPerBranchKurus;
        return (
          <Grid key={t.fromBranch} size={{ xs: 12, sm: 6, md: 4 }}>
            <Card sx={{ height: '100%', borderRadius: 3, borderColor: i === 1 ? 'primary.main' : undefined, borderWidth: i === 1 ? 2 : 1 }}>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" component="h3">
                  {tierLabel(t)}
                </Typography>
                <Typography color="text.secondary" variant="body2" sx={{ minHeight: 40 }}>
                  {tierDetail(t)}
                </Typography>
                <Typography variant="h4" component="p" sx={{ mt: 2, fontWeight: 800 }}>
                  {lira(shown)}
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  şube başına aylık{period === 'YEARLY' ? ', yıllık ödemede' : ''} + KDV
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        );
      })}
    </Grid>
  );
}

function ModuleCards({ p, period }: { p: Plans; period: BillingPeriod }) {
  const name = (key: string) => p.modules?.find((m) => m.key === key)?.label ?? key;
  return (
    <Grid container spacing={2.5} justifyContent="center">
      {p.modules!.map((m) => {
        const shown = period === 'YEARLY' ? yearlyMonthlyEquivalent(p, m.monthlyPerBranchKurus) : m.monthlyPerBranchKurus;
        return (
          <Grid key={m.key} size={{ xs: 12, sm: 6, md: 4 }}>
            <Card sx={{ height: '100%', borderRadius: 3 }}>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" component="h3">
                  {m.label}
                </Typography>
                <Typography color="text.secondary" variant="body2" sx={{ minHeight: 60 }}>
                  {m.description}
                </Typography>
                <Typography variant="h5" component="p" sx={{ mt: 2, fontWeight: 800 }}>
                  + {lira(shown)}
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  şube başına aylık{period === 'YEARLY' ? ', yıllık ödemede' : ''} + KDV
                </Typography>
                {m.requires.length > 0 && (
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                    {m.requires.map(name).join(', ')} modülüyle birlikte alınır.
                  </Typography>
                )}
              </CardContent>
            </Card>
          </Grid>
        );
      })}
    </Grid>
  );
}

const SLIDER_MAX = 30;

function Calculator({ p, period, onPeriod }: { p: Plans; period: BillingPeriod; onPeriod(v: BillingPeriod): void }) {
  const [branches, setBranches] = useState(1);
  const valid = Number.isInteger(branches) && branches >= 1 && branches <= p.maxBranches;
  const quote = usePublicQuote(branches, period, valid);

  return (
    <Card sx={{ maxWidth: 720, mx: 'auto', borderRadius: 4 }}>
      <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
        <Stack spacing={3}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ sm: 'center' }}>
            <TextField
              label="Şube sayısı"
              type="number"
              value={Number.isFinite(branches) ? branches : ''}
              onChange={(e) => setBranches(Math.floor(Number(e.target.value)))}
              inputProps={{ min: 1, max: p.maxBranches, step: 1, inputMode: 'numeric' }}
              error={!valid}
              helperText={!valid ? `1 ile ${p.maxBranches} arasında bir sayı yazın.` : undefined}
              sx={{ maxWidth: { sm: 160 } }}
            />
            <Slider
              aria-label="Şube sayısı kaydırıcısı"
              min={1}
              max={SLIDER_MAX}
              value={valid ? Math.min(branches, SLIDER_MAX) : 1}
              onChange={(_, v) => setBranches(v as number)}
              valueLabelDisplay="auto"
              sx={{ flexGrow: 1 }}
            />
          </Stack>
          <Stack alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
            <PeriodSwitch p={p} value={period} onChange={onPeriod} />
          </Stack>
          {quote.isError && <ErrorAlert error={quote.error} />}
          {valid && quote.data && <QuoteSummary q={quote.data} />}
          {!readDemo() && <><Button
            component={RouterLink}
            to={siteLinks.signup + planIntentSearch({ branches: valid ? branches : 1, period })}
            variant="contained"
            size="large"
          >
            {p.trialDays} gün ücretsiz deneyin
          </Button>
          <Typography variant="caption" color="text.secondary" textAlign="center">
            Kayıtta kart bilgisi istenmez. Deneme bitmeden abonelik ekranından ödeme yaparsanız seçtiğiniz plan orada hazır gelir.
          </Typography></>}
        </Stack>
      </CardContent>
    </Card>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography color={strong ? 'text.primary' : 'text.secondary'} fontWeight={strong ? 700 : 400}>
        {label}
      </Typography>
      <Typography fontWeight={strong ? 800 : 600} sx={{ fontSize: strong ? '1.25rem' : undefined }}>
        {value}
      </Typography>
    </Stack>
  );
}

export function QuoteSummary({ q }: { q: Quote }) {
  const yearly = q.period === 'YEARLY';
  return (
    <Box sx={{ p: 2.5, borderRadius: 3, bgcolor: 'action.hover' }} aria-live="polite" data-testid="quote-summary">
      <Stack spacing={1}>
        <Line label={`${q.branches} şube, ${yearly ? 'yıllık' : 'aylık'} (KDV hariç)`} value={lira(q.netKurus)} />
        <Line label={`KDV (%${q.vatPercent})`} value={lira(q.taxKurus)} />
        <Divider />
        <Line label={yearly ? 'Yıllık toplam' : 'Aylık toplam'} value={lira(q.totalKurus)} strong />
        <Typography variant="body2" color="text.secondary">
          Şube başına aylık ortalama {lira(q.perBranchMonthlyKurus)} + KDV.
        </Typography>
        {q.savingKurus > 0 && (
          <Alert severity="success" icon={false} sx={{ py: 0 }}>
            Aylık ödemeye göre yılda {lira(q.savingKurus)} + KDV daha az ödersiniz.
          </Alert>
        )}
      </Stack>
    </Box>
  );
}
