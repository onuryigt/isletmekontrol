/**
 * Anlaşmalı şirket çalışanı: cari ödeme penceresinde çalışan kodu girilir
 * (`POST /pos/corporate/lookup`), şirket, kalan limitler ve bu adisyonda
 * şirketin karşılayacağı pay gösterilir. "Şirkete yaz" şirketin carisine
 * PAY (ACCOUNT, partyId, employeeCode) gönderir; çalışan payı kalan olarak
 * başka yöntemle alınır. Limit aşımı (422 CORPORATE_LIMIT, approvable) cari
 * yetkilisinin PIN onayıyla geçilir. Kod URL'ye konmaz, gövdede gider.
 */
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { type KeyboardEvent, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import type { PosApi } from '../posApi';
import { RegisterTextField } from '../RegisterTextField';
import { useLanguage } from '../terminalLanguage';
import { payErrorText } from './paymentModel';

export interface CorporateLookup {
  usable: boolean;
  problem: { code: string; message: string } | null;
  partyId: string;
  company: { id: string; title: string };
  employee: { id: string; fullName: string };
  employeeRemaining: number | null;
  companyRemaining: number | null;
  mealsToday: number;
  dailyMealLimit: number | null;
  /** Bu adisyonda şirkete yazılabilecek tutar (kuruş). */
  companyShare: number | null;
  /** Çalışanın kendi ödeyeceği (kuruş). */
  employeeShare: number | null;
  withinLimits: boolean;
}

/** Şirkete yazılacak tutar: şirket payı ile ödeme tutarının küçüğü. */
export function corporateAmount(r: CorporateLookup, amount: number): number {
  return r.companyShare === null ? amount : Math.min(amount, r.companyShare);
}

function errorApprovable(err: unknown): boolean {
  const body = (err as { details?: { approvable?: boolean } } | null)?.details;
  return errorCode(err) === 'CORPORATE_LIMIT' && body?.approvable !== false;
}

export function CorporateCode({
  api,
  ticketId,
  amount,
  currency,
  disabled,
  onPay,
}: {
  api: PosApi;
  ticketId?: string | null;
  amount: number;
  currency?: string;
  disabled?: boolean;
  /** Şirkete yazar; `override`: yetkili onayıyla limit aşımı. Hata fırlatırsa burada gösterilir. */
  onPay(r: CorporateLookup, code: string, payAmount: number, override: boolean): Promise<void>;
}) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<CorporateLookup | null>(null);
  const revision = useRef(0);
  const paying = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; approvable: boolean } | null>(null);

  const lookup = async () => {
    const c = code.trim();
    if (c.length < 2 || busy || disabled || paying.current) return;
    const request = ++revision.current;
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      const result = await api.corporateLookup({ code: c, ...(ticketId ? { ticketId } : {}), amount });
      if (request === revision.current) setFound(result);
    } catch (err) {
      if (request === revision.current) setError({ text: payErrorText(err, tr), approvable: false });
    } finally {
      if (request === revision.current) setBusy(false);
    }
  };

  const pay = async (override: boolean) => {
    if (!found?.usable || found.problem || busy || disabled || paying.current) return;
    paying.current = true;
    setBusy(true);
    setError(null);
    try {
      await onPay(found, code.trim(), corporateAmount(found, amount), override);
    } catch (err) {
      setError({ text: payErrorText(err, tr), approvable: errorApprovable(err) });
    } finally {
      paying.current = false;
      setBusy(false);
    }
  };

  const share = found ? corporateAmount(found, amount) : 0;
  return (
    <Box component="section" aria-label={tr('Anlaşmalı şirket çalışanı', 'Contracted company employee')} sx={{ mb: 1.5, p: 1.5, border: `1px solid ${ds.line}`, borderRadius: '12px' }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <BadgeOutlinedIcon sx={{ color: ds.ink3 }} aria-hidden />
        <RegisterTextField
          label={tr('Anlaşmalı şirket çalışan kodu', 'Company employee code')}
          disabled={disabled || (busy && !!found)}
          value={code}
          onValue={(v) => {
            if (paying.current || disabled) return;
            // Kod aynı değere geri dönse bile önceki isteğin sonucunu kullanma.
            revision.current++;
            setBusy(false);
            setCode(v);
            setFound(null);
            setError(null);
          }}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === 'Enter') void lookup();
          }}
          size="small"
          fullWidth
          autoComplete="off"
          inputProps={{ maxLength: 40 }}
        />
        <Button variant="outlined" color="inherit" onClick={() => void lookup()} disabled={disabled || busy || code.trim().length < 2} sx={{ minHeight: 40, flex: 'none' }}>
          {tr('Sorgula', 'Look up')}
        </Button>
      </Stack>
      {found && (
        <Stack spacing={0.5} sx={{ mt: 1 }} aria-live="polite">
          <Typography sx={{ fontWeight: 700 }}>
            {found.employee.fullName} · {found.company.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[
              found.employeeRemaining !== null ? tr('Kişi kalan {amount}', 'Employee has {amount} left', { amount: fmtMoney(found.employeeRemaining) }) : null,
              found.companyRemaining !== null ? tr('Şirket kalan {amount}', 'Company has {amount} left', { amount: fmtMoney(found.companyRemaining) }) : null,
              found.dailyMealLimit !== null ? tr('Bugün {n}/{max} öğün', 'Meals today {n}/{max}', { n: found.mealsToday, max: found.dailyMealLimit }) : null,
            ]
              .filter(Boolean)
              .join(' · ') || tr('Limitsiz', 'No limit')}
          </Typography>
          {found.problem || !found.usable ? (
            <Alert severity="error">{found.problem?.message || tr('Çalışan kodu kullanılamıyor.', 'This employee code cannot be used.')}</Alert>
          ) : (
            <>
              {share < amount && (
                <Typography variant="body2">
                  {tr('Şirket payı {share}; kalan {rest} çalışandan başka yöntemle alınır.', 'Company pays {share}; the employee pays the remaining {rest} another way.', { share: fmtMoney(share, currency), rest: fmtMoney(amount - share, currency) })}
                </Typography>
              )}
              {!found.withinLimits && <Alert severity="warning">{tr('Limit aşılıyor; yazarken yetkili onayı istenebilir.', 'Over the limit; manager approval may be required.')}</Alert>}
              <Button variant="contained" onClick={() => void pay(false)} disabled={disabled || busy || share <= 0} sx={{ minHeight: 48, alignSelf: 'flex-start' }}>
                {tr('Şirkete yaz', 'Charge to company')} · {fmtMoney(share, currency)}
              </Button>
            </>
          )}
        </Stack>
      )}
      {error && (
        <Alert
          severity="error"
          sx={{ mt: 1 }}
          action={
            error.approvable ? (
              <Button color="inherit" size="small" onClick={() => void pay(true)} disabled={disabled || busy} sx={{ minHeight: 40, fontWeight: 700 }}>
                {tr('Yetkili onayıyla yaz', 'Charge with manager approval')}
              </Button>
            ) : undefined
          }
        >
          {error.text}
        </Alert>
      )}
    </Box>
  );
}
