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
      if (request === revision.current) setError({ text: payErrorText(err), approvable: false });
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
      setError({ text: payErrorText(err), approvable: errorApprovable(err) });
    } finally {
      paying.current = false;
      setBusy(false);
    }
  };

  const share = found ? corporateAmount(found, amount) : 0;
  return (
    <Box component="section" aria-label="Anlaşmalı şirket çalışanı" sx={{ mb: 1.5, p: 1.5, border: `1px solid ${ds.line}`, borderRadius: '12px' }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <BadgeOutlinedIcon sx={{ color: ds.ink3 }} aria-hidden />
        <RegisterTextField
          label="Anlaşmalı şirket çalışan kodu"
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
          Sorgula
        </Button>
      </Stack>
      {found && (
        <Stack spacing={0.5} sx={{ mt: 1 }} aria-live="polite">
          <Typography sx={{ fontWeight: 700 }}>
            {found.employee.fullName} · {found.company.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[
              found.employeeRemaining !== null ? `Kişi kalan ${fmtMoney(found.employeeRemaining)}` : null,
              found.companyRemaining !== null ? `Şirket kalan ${fmtMoney(found.companyRemaining)}` : null,
              found.dailyMealLimit !== null ? `Bugün ${found.mealsToday}/${found.dailyMealLimit} öğün` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Limitsiz'}
          </Typography>
          {found.problem || !found.usable ? (
            <Alert severity="error">{found.problem?.message || 'Çalışan kodu kullanılamıyor.'}</Alert>
          ) : (
            <>
              {share < amount && (
                <Typography variant="body2">
                  Şirket payı {fmtMoney(share, currency)}; kalan {fmtMoney(amount - share, currency)} çalışandan başka yöntemle alınır.
                </Typography>
              )}
              {!found.withinLimits && <Alert severity="warning">Limit aşılıyor; yazarken yetkili onayı istenebilir.</Alert>}
              <Button variant="contained" onClick={() => void pay(false)} disabled={disabled || busy || share <= 0} sx={{ minHeight: 48, alignSelf: 'flex-start' }}>
                Şirkete yaz · {fmtMoney(share, currency)}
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
                Yetkili onayıyla yaz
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
