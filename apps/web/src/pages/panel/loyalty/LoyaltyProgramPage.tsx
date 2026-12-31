/**
 * Sadakat programı (55. aşama): tür (damga kartı, para puan, yüzde indirim),
 * kurallar, süre dolumu ve üye kartı. İşletme başına tek program; işletmenin
 * tamamında sadakat yöneten kişi değiştirir.
 */
import { Alert, Box, Button, Card, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, Switch, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney, fmtMoneyWhole } from '../../../lib/format';
import { bpOf, FREQUENCY_LABEL, type Frequency, LOYALTY_INVALIDATE, type LoyaltyProgram, pctOfBp, PROGRAM_TYPE_LABEL, PROGRAM_TYPE_TEXT, type ProgramType, useLoyaltyProgram } from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { LoyaltyCurrency, unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { UnitSelects, useLoyaltyUnits } from './common';
import { t as translate } from '../../../i18n';
import { BranchProgramsCard } from './BranchPrograms';
import { FIRST_LOAD_KEY, FirstLoadGiftCard } from './FirstLoadGift';
import { BirthdaySettingsCard } from './LoyaltyBirthday';
import { ProductScopeCard, scopeBody, type ScopeForm, scopeForm } from './ProductScope';
import { TiersCard } from './LoyaltyTiers';

interface Form {
  type: ProgramType;
  active: boolean;
  name: string;
  stampThreshold: string;
  stampReward: string;
  earnRate: string;
  minSpend: string;
  discountRate: string;
  discountCap: string;
  discountFrequency: Frequency;
  expiryDays: string;
  codeFormat: 'QR' | 'BARCODE';
  cardTitle: string;
  scope: ScopeForm;
}

const formOf = (p: LoyaltyProgram): Form => ({
  type: p.type,
  active: p.active,
  name: p.name,
  stampThreshold: String(p.stampThreshold),
  stampReward: p.stampReward,
  earnRate: String(p.earnRateBp / 100).replace('.', ','),
  minSpend: p.minSpend ? tlInput(p.minSpend) : '',
  discountRate: String(p.discountRateBp / 100).replace('.', ','),
  discountCap: p.discountCap ? tlInput(p.discountCap) : '',
  discountFrequency: p.discountFrequency,
  expiryDays: p.expiryDays ? String(p.expiryDays) : '',
  codeFormat: p.codeFormat,
  cardTitle: p.cardTitle ?? '',
  scope: scopeForm(p),
});

function ProgramForm({ program }: { program: LoyaltyProgram }) {
  const currency = useLoyaltyCurrency();
  const [f, setF] = useState<Form>(() => formOf(program));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setF(formOf(program)), [program]);
  const save = useAccountMutation((api, body: object) => api.put<LoyaltyProgram>('/loyalty/program', body), [...LOYALTY_INVALIDATE, FIRST_LOAD_KEY, 'loyalty-birthday-settings']);
  const set = (patch: Partial<Form>) => {
    setSaved(false);
    setF((x) => ({ ...x, ...patch }));
  };
  const ro = !program.canEdit;
  const submit = () => {
    const body: Record<string, unknown> = { businessId: program.businessId, type: f.type, active: f.active, name: f.name.trim(), codeFormat: f.codeFormat, cardTitle: f.cardTitle.trim() || null };
    if (!body.name) return setError(translate('Programın adını yazın.'));
    const minSpend = f.minSpend.trim() ? kurusOf(f.minSpend) : 0;
    if (minSpend === null) return setError(translate('En az harcama tutarı geçersiz.'));
    body.minSpend = minSpend;
    if (f.type === 'STAMP') {
      const n = Number(f.stampThreshold);
      if (!Number.isInteger(n) || n < 2 || n > 100) return setError(translate('Ödül için damga sayısı 2 ile 100 arasında olmalı.'));
      if (!f.stampReward.trim()) return setError(translate('Ödülü yazın (ör. bir kahve).'));
      body.stampThreshold = n;
      body.stampReward = f.stampReward.trim();
    } else if (f.type === 'POINTS') {
      const bp = bpOf(f.earnRate);
      if (bp === null || bp > 5_000) return setError(translate('Puan oranı %0,01 ile %50 arasında olmalı.'));
      body.earnRateBp = bp;
    } else {
      const bp = bpOf(f.discountRate);
      if (bp === null || bp > 10_000) return setError(translate('İndirim oranı %0,01 ile %100 arasında olmalı.'));
      const cap = f.discountCap.trim() ? kurusOf(f.discountCap) : null;
      if (f.discountCap.trim() && !cap) return setError(translate('En çok indirim tutarı geçersiz.'));
      body.discountRateBp = bp;
      body.discountCap = cap;
      body.discountFrequency = f.discountFrequency;
    }
    if (f.expiryDays.trim()) {
      const d = Number(f.expiryDays);
      if (!Number.isInteger(d) || d < 7 || d > 3650) return setError(translate('Süre dolumu 7 ile 3650 gün arasında olmalı.'));
      body.expiryDays = d;
    } else body.expiryDays = null;
    const scope = scopeBody(f.scope, f.type);
    if ('error' in scope) return setError(scope.error);
    Object.assign(body, scope.body);
    setError(null);
    save.mutate(body, { onSuccess: () => setSaved(true) });
  };
  return (
    <Stack spacing={2}>
      {ro && <Alert severity="info">{translate('Programı işletmenin tamamında sadakat yöneten kişi değiştirir.')}</Alert>}
      <SectionCard title={translate('Program türü')}>
        <RadioGroup data-tour="c-sadakat-tur" value={f.type} onChange={(e) => set({ type: e.target.value as ProgramType })}>
          {(Object.keys(PROGRAM_TYPE_LABEL) as ProgramType[]).map((t) => (
            <FormControlLabel
              key={t}
              value={t}
              disabled={ro}
              control={<Radio />}
              label={
                <span>
                  <strong>{translate(PROGRAM_TYPE_LABEL[t])}</strong>
                  <Typography variant="body2" color="text.secondary" component="span" sx={{ display: 'block' }}>
                    {translate(PROGRAM_TYPE_TEXT[t])}
                  </Typography>
                </span>
              }
              sx={{ alignItems: 'flex-start', mb: 1 }}
            />
          ))}
        </RadioGroup>
        {program.saved && f.type !== program.type && <Alert severity="warning">{translate('Tür değişince mevcut bakiyeler yeni türe çevrilmez; üyeler eski bakiyelerini görmeye devam eder.')}</Alert>}
      </SectionCard>
      <SectionCard title={translate('Kurallar')}>
        <Stack spacing={2}>
          <TextField size="small" label={translate('Program adı')} value={f.name} onChange={(e) => set({ name: e.target.value })} disabled={ro} slotProps={{ htmlInput: { maxLength: 80 } }} />
          {f.type === 'STAMP' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" label={translate('Ödül için damga')} value={f.stampThreshold} onChange={(e) => set({ stampThreshold: e.target.value.replace(/\D/g, '') })} disabled={ro} helperText={translate('Her uygun alışveriş bir damga.')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
              <TextField size="small" label={translate('Ödül')} value={f.stampReward} onChange={(e) => set({ stampReward: e.target.value })} disabled={ro} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
            </Stack>
          )}
          {f.type === 'POINTS' && (
            <TextField size="small" label={translate('Puan oranı (%)')} value={f.earnRate} onChange={(e) => set({ earnRate: e.target.value })} disabled={ro} helperText={translate('Harcamanın bu yüzdesi para puan olur. {tutar} alışverişte {puan} puan.', { tutar: fmtMoneyWhole(10_000, currency), puan: bpOf(f.earnRate) ? fmtMoney(Math.floor((10_000 * (bpOf(f.earnRate) as number)) / 10_000), currency) : '–' })} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
          )}
          {f.type === 'DISCOUNT' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" label={translate('İndirim oranı (%)')} value={f.discountRate} onChange={(e) => set({ discountRate: e.target.value })} disabled={ro} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
              <TextField size="small" label={unitLabel(translate('En çok indirim (TL)'), currency)} value={f.discountCap} onChange={(e) => set({ discountCap: e.target.value })} disabled={ro} helperText={translate('Boş: sınırsız.')} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
              <TextField select size="small" label={translate('Kullanım sıklığı')} value={f.discountFrequency} onChange={(e) => set({ discountFrequency: e.target.value as Frequency })} disabled={ro} sx={{ minWidth: 160 }}>
                {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(FREQUENCY_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField data-tour="c-sadakat-en-az" size="small" label={unitLabel(translate('En az harcama (TL)'), currency)} value={f.minSpend} onChange={(e) => set({ minSpend: e.target.value })} disabled={ro} helperText={translate('Altındaki alışveriş sayılmaz. Boş: sınır yok.')} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
            <TextField size="small" label={translate('Süre dolumu (gün)')} value={f.expiryDays} onChange={(e) => set({ expiryDays: e.target.value.replace(/\D/g, '') })} disabled={ro} helperText={translate('Son hareketten bu kadar gün sonra bakiye düşer. Boş: süresiz.')} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          </Stack>
        </Stack>
      </SectionCard>
      <ProductScopeCard program={program} type={f.type} form={f.scope} onChange={(scope) => set({ scope })} />
      <SectionCard title={translate('Üye kartı')} subtitle={translate('Kart kodu ödül kullanımında doğrulama için de kullanılır.')}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField data-tour="c-sadakat-kart" select size="small" label={translate('Kod biçimi')} value={f.codeFormat} onChange={(e) => set({ codeFormat: e.target.value as 'QR' | 'BARCODE' })} disabled={ro} sx={{ minWidth: 160 }}>
            <MenuItem value="QR">{translate('Karekod')}</MenuItem>
            <MenuItem value="BARCODE">{translate('Barkod')}</MenuItem>
          </TextField>
          <TextField size="small" label={translate('Kart başlığı')} value={f.cardTitle} onChange={(e) => set({ cardTitle: e.target.value })} disabled={ro} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {program.smsEnabled ? translate('SMS açık: ödül kullanımında müşteriye tek kullanımlık kod gider. Yalnızca kod ve bakiye bilgisi gönderilir.') : translate('SMS gönderimi kapalı: ödül kullanımı üye kart koduyla doğrulanır.')}
        </Typography>
      </SectionCard>
      <Card sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
          <FormControlLabel data-tour="c-sadakat-etkin" control={<Switch checked={f.active} onChange={(e) => set({ active: e.target.checked })} disabled={ro} />} label={f.active ? translate('Program etkin: puan verilir ve ödül kullanılır') : translate('Program kapalı')} />
          {!ro && (
            <Button variant="contained" onClick={submit} disabled={save.isPending}>
              {translate('Programı kaydet')}
            </Button>
          )}
        </Stack>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {saved && (
          <Alert severity="success" sx={{ mt: 2 }}>
            {translate('Program kaydedildi.')}
          </Alert>
        )}
        <ErrorAlert error={save.error} />
        {program.updatedByName && program.updatedAt && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
            {translate('Son değiştiren {kisi}, {tarih}', { kisi: program.updatedByName, tarih: fmtDateTime(program.updatedAt) })} · {program.typeLabel}
            {program.type === 'DISCOUNT' ? ` ${pctOfBp(program.discountRateBp)}` : ''}
          </Typography>
        )}
      </Card>
    </Stack>
  );
}

export function LoyaltyProgramPage() {
  const units = useLoyaltyUnits();
  const currency = units.business?.currency;
  const program = useLoyaltyProgram(units.businessId);
  return (
    <LoyaltyCurrency.Provider value={currency}>
      <PageHeader title={translate('Sadakat programı')} subtitle={translate('Müşterilerin geri gelmesi için damga kartı, para puan ya da yüzde indirim. İşletme başına bir program.')} />
      <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
        <UnitSelects units={units} showBranch={false} />
      </Stack>
      {(units.scope.isPending || program.isPending) && <Loading />}
      <ErrorAlert error={units.scope.error ?? program.error} />
      {program.data && <ProgramForm key={program.data.businessId} program={program.data} />}
      {program.data && units.scope.data?.tiers && program.data.saved && (
        <Box sx={{ mt: 2 }} data-tour="c-sadakat-kademe">
          <TiersCard key={program.data.businessId} businessId={program.data.businessId} />
        </Box>
      )}
      {program.data && units.scope.data?.branchPrograms && program.data.saved && units.businessBranches.length > 0 && (
        <Box sx={{ mt: 2 }} data-tour="c-sadakat-sube">
          <BranchProgramsCard key={program.data.businessId} businessId={program.data.businessId} />
        </Box>
      )}
      {program.data && (
        <Box sx={{ mt: 2 }}>
          <BirthdaySettingsCard businessId={program.data.businessId} canEdit={program.data.canEdit} />
        </Box>
      )}
      {program.data && (
        <Box sx={{ mt: 2 }}>
          <FirstLoadGiftCard businessId={program.data.businessId} canEdit={program.data.canEdit} />
        </Box>
      )}
    </LoyaltyCurrency.Provider>
  );
}
