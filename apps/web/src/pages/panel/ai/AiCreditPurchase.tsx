/**
 * Yapay zekâ kredisi satın alma: paketler, son 30 günün kullanımına göre
 * her paketin tahmini kaç gün yeteceği ve önerilen paket, satın alma (abonelik
 * ödemeleriyle aynı ödeme sağlayıcısı; test ortamında sahte) ve satın alma
 * geçmişi (fatura durumuyla). Hesap kendi anahtarıyla çalışıyorsa gizlenir.
 */
import { Alert, Box, Button, Card, Chip, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard } from '../../../components/ui';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { currentLocale, t, tx } from '../../../i18n';

export interface CreditPackView {
  key: 'S' | 'M' | 'L';
  label: string;
  credits: number;
  bonus: number;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  daysCovered: number | null;
}
export interface CreditPacks {
  hidden: boolean;
  canBuy: boolean;
  owner: boolean;
  provider: { enabled: boolean; testMode: boolean };
  usage: { last30Days: number; monthlyFree: number };
  recommended: CreditPackView['key'] | null;
  packs: CreditPackView[];
}
export interface CreditPurchase {
  id: string;
  pack: string | null;
  credits: number;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  totalKurus: number;
  failureReason: string | null;
  createdAt: string;
  invoice: { status: string; number: string | null } | null;
}

const kurus = (k: number) => fmtMoney(k);
const STATUS: Record<CreditPurchase['status'], { label: string; color: 'warning' | 'success' | 'error' }> = {
  PENDING: { label: tx('Bekliyor'), color: 'warning' },
  SUCCEEDED: { label: tx('Yüklendi'), color: 'success' },
  FAILED: { label: tx('Alınamadı'), color: 'error' },
};
const RETURN_TEXT: Record<string, { severity: 'success' | 'info' | 'error'; text: string }> = {
  basarili: { severity: 'success', text: tx('Ödeme alındı; kredi bakiyenize yüklendi.') },
  bekliyor: { severity: 'info', text: tx('Ödemenin sonucu henüz kesinleşmedi. Birkaç dakika içinde geçmişte görünür.') },
  basarisiz: { severity: 'error', text: tx('Ödeme alınamadı. Kartınızdan para çekilmedi.') },
  hata: { severity: 'error', text: tx('Ödeme sonucu okunamadı. Satın alma geçmişini kontrol edin.') },
};

export function coverText(days: number | null): string {
  if (days == null) return t('Şu anki kullanımınızla aylık ücretsiz kredi yetiyor');
  if (days >= 365) return t('Kullanım hızınızla bir yıldan uzun yeter');
  return t('Kullanım hızınızla yaklaşık {days} gün yeter', { days });
}

function invoiceText(p: CreditPurchase): string {
  if (!p.invoice) return p.status === 'SUCCEEDED' ? t('Fatura sırada') : '–';
  if (p.invoice.number) return p.invoice.number;
  return p.invoice.status === 'MANUAL' ? t('Elle kesilecek') : t('Kesiliyor');
}

export function AiCreditPurchase() {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const packs = useQuery({ queryKey: ['ai-credit-packs', accountId], queryFn: () => api.get<CreditPacks>('/ai/credit-packs'), enabled: !!accountId });
  const history = useQuery({ queryKey: ['ai-credit-purchases', accountId], queryFn: () => api.get<CreditPurchase[]>('/ai/credit-packs/purchases'), enabled: !!accountId && packs.data?.hidden === false });
  const [buying, setBuying] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [bought, setBought] = useState<number | null>(null);

  if (packs.isPending) return <Loading rows={2} />;
  if (packs.error) return <ErrorAlert error={packs.error} onRetry={() => packs.refetch()} />;
  const d = packs.data!;
  if (d.hidden) return null;
  const back = params.get('odeme');

  const buy = async (p: CreditPackView) => {
    setBuying(p.key);
    setError(null);
    setBought(null);
    try {
      const r = await api.post<{ status: 'DONE'; credits: number } | { status: 'REDIRECT'; redirectUrl: string }>('/ai/credit-packs/purchase', { pack: p.key, expectedTotalKurus: p.totalKurus });
      if (r.status === 'REDIRECT') {
        window.location.assign(r.redirectUrl);
        return;
      }
      setBought(r.credits);
      await Promise.all([qc.invalidateQueries({ queryKey: ['ai'] }), qc.invalidateQueries({ queryKey: ['ai-credit-purchases'] }), qc.invalidateQueries({ queryKey: ['ai-credit-packs'] })]);
    } catch (e) {
      setError(e);
      void history.refetch();
    } finally {
      setBuying(null);
    }
  };

  const label = t('Kredi satın alma geçmişi');
  const rows = history.data ?? [];
  return (
    <SectionCard
      title={t('Kredi satın al')}
      subtitle={t('Son 30 günde {kullanilan} kredi kullanıldı; aylık ücretsiz kredi {ucretsiz}. Paket kredisi ücretsiz krediden sonra harcanır ve aydan aya devreder.', { kullanilan: d.usage.last30Days.toLocaleString(currentLocale()), ucretsiz: d.usage.monthlyFree.toLocaleString(currentLocale()) })}
    >
      <Stack spacing={2} data-tour="yz-kredi-satin-al">
        {back && RETURN_TEXT[back] && (
          <Alert severity={RETURN_TEXT[back].severity} onClose={() => { const n = new URLSearchParams(params); n.delete('odeme'); setParams(n, { replace: true }); }}>
            {t(RETURN_TEXT[back].text)}
          </Alert>
        )}
        {d.provider.testMode && <Alert severity="info">{t('Test ortamı: ödeme sahte sağlayıcıyla alınır, karttan para çekilmez.')}</Alert>}
        {!d.owner && <Alert severity="info">{t('Kredi satın almayı yalnız hesap sahibi yapabilir.')}</Alert>}
        {d.owner && !d.provider.enabled && <Alert severity="warning">{t('Ödeme altyapısı henüz bağlanmadı.')}</Alert>}
        {bought != null && <Alert severity="success">{t('{n} kredi bakiyenize yüklendi.', { n: bought.toLocaleString(currentLocale()) })}</Alert>}
        <ErrorAlert error={error} />
        <Grid container spacing={2}>
          {d.packs.map((p) => (
            <Grid key={p.key} size={{ xs: 12, sm: 4 }}>
              <Card variant="outlined" component="section" aria-label={p.label} sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 1, borderColor: d.recommended === p.key ? 'primary.main' : undefined }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography fontWeight={700}>{p.label}</Typography>
                  {d.recommended === p.key && <Chip size="small" color="primary" label={t('Size önerilen')} />}
                </Stack>
                <Typography variant="h5" component="p">
                  {t('{n} kredi', { n: (p.credits + p.bonus).toLocaleString(currentLocale()) })}
                </Typography>
                {p.bonus > 0 && <Typography variant="body2" color="success.main">{t('{n} kredi hediye dahil', { n: p.bonus.toLocaleString(currentLocale()) })}</Typography>}
                <Typography variant="body2">
                  {kurus(p.totalKurus)} <Box component="span" sx={{ color: 'text.secondary' }}>{t('(KDV dahil; KDV hariç {tutar})', { tutar: kurus(p.netKurus) })}</Box>
                </Typography>
                <Typography variant="body2" color="text.secondary">{coverText(p.daysCovered)}</Typography>
                <Box sx={{ flex: 1 }} />
                <Button variant={d.recommended === p.key ? 'contained' : 'outlined'} disabled={!d.canBuy || !!buying} onClick={() => void buy(p)} sx={{ minHeight: 44 }}>
                  {buying === p.key ? t('Ödeme başlatılıyor…') : t('{tutar} öde', { tutar: kurus(p.totalKurus) })}
                </Button>
              </Card>
            </Grid>
          ))}
        </Grid>
        {rows.length > 0 && (
          <ResponsiveTable
            label={label}
            rows={rows}
            rowKey={(r) => r.id}
            card={(r) => ({
              title: t('{n} kredi', { n: r.credits.toLocaleString(currentLocale()) }),
              subtitle: fmtDateTime(r.createdAt),
              amount: kurus(r.totalKurus),
              badge: <Chip size="small" label={t(STATUS[r.status].label)} color={STATUS[r.status].color} />,
              fields: [{ label: t('Fatura'), value: invoiceText(r) }, r.failureReason ? { label: t('Neden'), value: r.failureReason } : null],
            })}
          >
            <Table size="small" aria-label={label}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Tarih')}</TableCell>
                  <TableCell>{t('Paket|kredi')}</TableCell>
                  <TableCell align="right">{t('Kredi')}</TableCell>
                  <TableCell align="right">{t('Tutar')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell>{t('Fatura')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                    <TableCell>{d.packs.find((p) => p.key === r.pack)?.label ?? r.pack ?? '–'}</TableCell>
                    <TableCell align="right">{r.credits.toLocaleString(currentLocale())}</TableCell>
                    <TableCell align="right">{kurus(r.totalKurus)}</TableCell>
                    <TableCell>
                      <Chip size="small" label={t(STATUS[r.status].label)} color={STATUS[r.status].color} />
                      {r.failureReason && <Typography variant="caption" color="error" component="div">{r.failureReason}</Typography>}
                    </TableCell>
                    <TableCell>{invoiceText(r)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ResponsiveTable>
        )}
      </Stack>
    </SectionCard>
  );
}
