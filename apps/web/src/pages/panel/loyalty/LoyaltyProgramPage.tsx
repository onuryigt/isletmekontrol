/**
 * Sadakat programı (55. aşama): tür (damga kartı, para puan, yüzde indirim),
 * kurallar, süre dolumu ve üye kartı. İşletme başına tek program; işletmenin
 * tamamında sadakat yöneten kişi değiştirir.
 */
import { Alert, Button, Card, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, Switch, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { bpOf, FREQUENCY_LABEL, type Frequency, LOYALTY_INVALIDATE, type LoyaltyProgram, pctOfBp, PROGRAM_TYPE_LABEL, PROGRAM_TYPE_TEXT, type ProgramType, useLoyaltyProgram } from '../../../lib/loyalty';
import { useAccountMutation } from '../../../lib/queries';
import { UnitSelects, useLoyaltyUnits } from './common';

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
});

function ProgramForm({ program }: { program: LoyaltyProgram }) {
  const [f, setF] = useState<Form>(() => formOf(program));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setF(formOf(program)), [program]);
  const save = useAccountMutation((api, body: object) => api.put<LoyaltyProgram>('/loyalty/program', body), LOYALTY_INVALIDATE);
  const set = (patch: Partial<Form>) => {
    setSaved(false);
    setF((x) => ({ ...x, ...patch }));
  };
  const ro = !program.canEdit;
  const submit = () => {
    const body: Record<string, unknown> = { businessId: program.businessId, type: f.type, active: f.active, name: f.name.trim(), codeFormat: f.codeFormat, cardTitle: f.cardTitle.trim() || null };
    if (!body.name) return setError('Programın adını yazın.');
    const minSpend = f.minSpend.trim() ? kurusOf(f.minSpend) : 0;
    if (minSpend === null) return setError('En az harcama tutarı geçersiz.');
    body.minSpend = minSpend;
    if (f.type === 'STAMP') {
      const n = Number(f.stampThreshold);
      if (!Number.isInteger(n) || n < 2 || n > 100) return setError('Ödül için damga sayısı 2 ile 100 arasında olmalı.');
      if (!f.stampReward.trim()) return setError('Ödülü yazın (ör. bir kahve).');
      body.stampThreshold = n;
      body.stampReward = f.stampReward.trim();
    } else if (f.type === 'POINTS') {
      const bp = bpOf(f.earnRate);
      if (bp === null || bp > 5_000) return setError('Puan oranı %0,01 ile %50 arasında olmalı.');
      body.earnRateBp = bp;
    } else {
      const bp = bpOf(f.discountRate);
      if (bp === null || bp > 10_000) return setError('İndirim oranı %0,01 ile %100 arasında olmalı.');
      const cap = f.discountCap.trim() ? kurusOf(f.discountCap) : null;
      if (f.discountCap.trim() && !cap) return setError('En çok indirim tutarı geçersiz.');
      body.discountRateBp = bp;
      body.discountCap = cap;
      body.discountFrequency = f.discountFrequency;
    }
    if (f.expiryDays.trim()) {
      const d = Number(f.expiryDays);
      if (!Number.isInteger(d) || d < 7 || d > 3650) return setError('Süre dolumu 7 ile 3650 gün arasında olmalı.');
      body.expiryDays = d;
    } else body.expiryDays = null;
    setError(null);
    save.mutate(body, { onSuccess: () => setSaved(true) });
  };
  return (
    <Stack spacing={2}>
      {ro && <Alert severity="info">Programı işletmenin tamamında sadakat yöneten kişi değiştirir.</Alert>}
      <SectionCard title="Program türü">
        <RadioGroup data-tour="c-sadakat-tur" value={f.type} onChange={(e) => set({ type: e.target.value as ProgramType })}>
          {(Object.keys(PROGRAM_TYPE_LABEL) as ProgramType[]).map((t) => (
            <FormControlLabel
              key={t}
              value={t}
              disabled={ro}
              control={<Radio />}
              label={
                <span>
                  <strong>{PROGRAM_TYPE_LABEL[t]}</strong>
                  <Typography variant="body2" color="text.secondary" component="span" sx={{ display: 'block' }}>
                    {PROGRAM_TYPE_TEXT[t]}
                  </Typography>
                </span>
              }
              sx={{ alignItems: 'flex-start', mb: 1 }}
            />
          ))}
        </RadioGroup>
        {program.saved && f.type !== program.type && <Alert severity="warning">Tür değişince mevcut bakiyeler yeni türe çevrilmez; üyeler eski bakiyelerini görmeye devam eder.</Alert>}
      </SectionCard>
      <SectionCard title="Kurallar">
        <Stack spacing={2}>
          <TextField size="small" label="Program adı" value={f.name} onChange={(e) => set({ name: e.target.value })} disabled={ro} slotProps={{ htmlInput: { maxLength: 80 } }} />
          {f.type === 'STAMP' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" label="Ödül için damga" value={f.stampThreshold} onChange={(e) => set({ stampThreshold: e.target.value.replace(/\D/g, '') })} disabled={ro} helperText="Her uygun alışveriş bir damga." slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
              <TextField size="small" label="Ödül" value={f.stampReward} onChange={(e) => set({ stampReward: e.target.value })} disabled={ro} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
            </Stack>
          )}
          {f.type === 'POINTS' && (
            <TextField size="small" label="Puan oranı (%)" value={f.earnRate} onChange={(e) => set({ earnRate: e.target.value })} disabled={ro} helperText={`Harcamanın bu yüzdesi para puan olur. 100 TL'lik alışverişte ${bpOf(f.earnRate) ? fmtMoney(Math.floor((10_000 * (bpOf(f.earnRate) as number)) / 10_000)) : '–'} puan.`} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
          )}
          {f.type === 'DISCOUNT' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" label="İndirim oranı (%)" value={f.discountRate} onChange={(e) => set({ discountRate: e.target.value })} disabled={ro} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
              <TextField size="small" label="En çok indirim (TL)" value={f.discountCap} onChange={(e) => set({ discountCap: e.target.value })} disabled={ro} helperText="Boş: sınırsız." slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
              <TextField select size="small" label="Kullanım sıklığı" value={f.discountFrequency} onChange={(e) => set({ discountFrequency: e.target.value as Frequency })} disabled={ro} sx={{ minWidth: 160 }}>
                {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {FREQUENCY_LABEL[k]}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField data-tour="c-sadakat-en-az" size="small" label="En az harcama (TL)" value={f.minSpend} onChange={(e) => set({ minSpend: e.target.value })} disabled={ro} helperText="Altındaki alışveriş sayılmaz. Boş: sınır yok." fullWidth slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
            <TextField size="small" label="Süre dolumu (gün)" value={f.expiryDays} onChange={(e) => set({ expiryDays: e.target.value.replace(/\D/g, '') })} disabled={ro} helperText="Son hareketten bu kadar gün sonra bakiye düşer. Boş: süresiz." fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          </Stack>
        </Stack>
      </SectionCard>
      <SectionCard title="Üye kartı" subtitle="Kart kodu ödül kullanımında doğrulama için de kullanılır.">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField data-tour="c-sadakat-kart" select size="small" label="Kod biçimi" value={f.codeFormat} onChange={(e) => set({ codeFormat: e.target.value as 'QR' | 'BARCODE' })} disabled={ro} sx={{ minWidth: 160 }}>
            <MenuItem value="QR">Karekod</MenuItem>
            <MenuItem value="BARCODE">Barkod</MenuItem>
          </TextField>
          <TextField size="small" label="Kart başlığı" value={f.cardTitle} onChange={(e) => set({ cardTitle: e.target.value })} disabled={ro} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {program.smsEnabled ? 'SMS açık: ödül kullanımında müşteriye tek kullanımlık kod gider. Yalnızca kod ve bakiye bilgisi gönderilir.' : 'SMS gönderimi kapalı: ödül kullanımı üye kart koduyla doğrulanır.'}
        </Typography>
      </SectionCard>
      <Card sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
          <FormControlLabel data-tour="c-sadakat-etkin" control={<Switch checked={f.active} onChange={(e) => set({ active: e.target.checked })} disabled={ro} />} label={f.active ? 'Program etkin: puan verilir ve ödül kullanılır' : 'Program kapalı'} />
          {!ro && (
            <Button variant="contained" onClick={submit} disabled={save.isPending}>
              Programı kaydet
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
            Program kaydedildi.
          </Alert>
        )}
        <ErrorAlert error={save.error} />
        {program.updatedByName && program.updatedAt && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
            Son değiştiren {program.updatedByName}, {fmtDateTime(program.updatedAt)} · {program.typeLabel}
            {program.type === 'DISCOUNT' ? ` ${pctOfBp(program.discountRateBp)}` : ''}
          </Typography>
        )}
      </Card>
    </Stack>
  );
}

export function LoyaltyProgramPage() {
  const units = useLoyaltyUnits();
  const program = useLoyaltyProgram(units.businessId);
  return (
    <>
      <PageHeader title="Sadakat programı" subtitle="Müşterilerin geri gelmesi için damga kartı, para puan ya da yüzde indirim. İşletme başına bir program." />
      <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
        <UnitSelects units={units} showBranch={false} />
      </Stack>
      {(units.scope.isPending || program.isPending) && <Loading />}
      <ErrorAlert error={units.scope.error ?? program.error} />
      {program.data && <ProgramForm key={program.data.businessId} program={program.data} />}
    </>
  );
}
