/**
 * Başabaş ciro: bu ay masrafı çıkarmak için ne kadar ciro gerekir, günde ne
 * kadar kaldı (docs/sozlesme/basabas-ciro.md). Seçili tarihlere değil, içinde
 * bulunulan aya bakar.
 */
import { Alert, Box, Button, Card, LinearProgress, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { WhyDialog, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t as translate, tx } from '../../../i18n';
import { type BreakEvenReport, type CostBehavior, useFinanceReport } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { whyTone } from '../../../lib/why';
import { BreakEvenTry } from './BreakEvenTry';

const BEHAVIOR: Record<CostBehavior, string> = { VARIABLE: tx('Ciroyla artar'), FIXED: tx('Her ay aynı'), IGNORE: tx('Hesaba girmesin') };
const NO_RESULT: Record<Exclude<BreakEvenReport['status'], 'OK'>, string> = {
  NO_REVENUE: tx('Hesap için ciro ve gider kaydı olan en az iki hafta gerekir.'),
  NO_EXPENSES: tx('Mal alışı gibi ciroyla artan bir gider girilmemiş. Giderler girilince gereken ciro burada görünür.'),
  NO_FULL_MONTH: tx('Satış geçen ayın ortasında başladığı için örnek alınacak tam ay henüz yok. Bu ayın ilk iki haftası dolunca gereken ciro burada görünür.'),
  NO_FIXED: tx('Bu ay için kira ya da maaş gibi sabit bir maliyet girilmemiş.'),
  NO_MARGIN: tx('Son aylarda girilen giderler cirodan yüksek; bu oranla masraf hiçbir ciroda çıkmaz. Bir kerelik alımları hesaptan çıkarıp yeniden bakın.'),
};

const NO_STAFF: Record<Exclude<BreakEvenReport['staffStatus'], 'OK'>, string> = {
  EXCLUDED: tx('Personel maliyeti bu hesapta yok; gerçekte daha çok ciro gerekir.'),
  INCOMPLETE: tx('Bazı çalışanların maliyeti eksik; gerçekte daha çok ciro gerekebilir.'),
  NONE: tx('Personel maliyeti girilmemiş; çalışanınız varsa gerçekte daha çok ciro gerekir.'),
};

function Outlook({ d }: { d: BreakEvenReport }) {
  const r = d.result!;
  const money = (n: number) => fmtMoney(n, d.currency);
  if (r.reached) return <Typography>{translate('Masraf {gun} günü çıktı. Bundan sonraki cironun yaklaşık {oran} kadarı kâra kalır.', { gun: fmtDate(r.day!), oran: fmtPct(Math.round((100 - r.variablePct) * 10) / 10) })}</Typography>;
  return (
    <>
      <Typography sx={{ fontWeight: 600 }}>
        {r.day ? translate('Bu gidişle masraf {gun} günü çıkar.', { gun: fmtDate(r.day) }) : translate('Bu gidişle masraf bu ay çıkmıyor.')}
      </Typography>
      <Typography color="text.secondary">
        {translate('Bugün dahil {n} gün kaldı: günde {gereken} gerekiyor, son dört haftada günde ortalama {ortalama} yapıldı.', { n: r.daysLeft, gereken: money(r.perDay), ortalama: money(r.pace) })}
      </Typography>
    </>
  );
}

function How({ d, branchId, error, retry, onClose }: { d: BreakEvenReport; branchId?: string; error: unknown; retry(): void; onClose(): void }) {
  const save = useAccountMutation((api, v: { id: string; costBehavior: CostBehavior }) => api.patch(`/finance/categories/${v.id}`, { costBehavior: v.costBehavior }), ['finance-reports', 'finance-categories']);
  const money = (n: number) => fmtMoney(n, d.currency);
  const { fixed, basis, result } = d;
  return (
    <WhyDialog title={translate('Başabaş ciro nasıl hesaplandı?')} error={error} retry={retry} onClose={onClose}>
      <Stack spacing={2.5}>
        <WhySection title={translate('Bu ayın sabit yükü')}>
          <WhyRow label={translate('Sabit maliyetler')} note={fixed.pending ? translate('{tutar} henüz ödenmedi (beklenen)', { tutar: money(fixed.pending) }) : undefined} value={money(fixed.recurring)} />
          <WhyRow label={translate('Her ay aynı giderler')} note={translate('Aylık ortalama; bu ay daha çoksa bu ayınki')} value={money(fixed.expenses)} />
          <WhyRow label={translate('Personel maliyeti')} note={fixed.staff === null ? undefined : basis.partial ? translate('Bu ayın geçen günlerinden ay sonuna tamamlandı') : translate('Son tam ay; bu ay daha çoksa bu ayınki')} value={fixed.staff === null ? translate('Dahil edilmedi') : money(fixed.staff)} />
          <WhyRow strong label={translate('Toplam')} value={money(fixed.total)} />
          {!!fixed.moved && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('Önceki aylarda gider olarak yazılan ayda ortalama {tutar} artık sabit maliyetlerde; iki kez sayılmasın diye ortalamadan düşüldü.', { tutar: money(fixed.moved) })}</Typography>}
        </WhySection>
        {basis.months.length > 0 && (
          <WhySection title={translate('Ciroyla artan giderler')}>
            <WhyRow label={translate('Ciro')} note={basis.months.map((m) => m.label).join(', ')} value={money(basis.revenue)} />
            <WhyRow label={translate('Ciroyla artan giderler')} note={result ? translate('Cironun {oran} kadarı', { oran: fmtPct(result.variablePct) }) : undefined} value={money(basis.variable)} />
          </WhySection>
        )}
        {result && (
          <WhySection title={translate('Sonuç')}>
            <WhyRow strong label={translate('Gereken ciro')} note={translate('Sabit yük, cirodan geriye kalan paya bölünür')} value={money(result.breakEven)} />
            <WhyRow label={translate('Bu gidişle ay sonu cirosu')} value={money(result.projected.revenue)} />
            <WhyRow label={translate('Bu gidişle ay sonu kârı')} value={money(result.projected.profit)} tone={whyTone(result.projected.profit)} />
          </WhySection>
        )}
        {d.categories.length > 0 && (
          <WhySection title={translate('Gider türleri hesaba nasıl girsin?')}>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{translate('Buzdolabı gibi bir kerelik alımları hesaptan çıkarın. Seçim işletmenin bütün şubelerinde geçerlidir; kâr raporunu değiştirmez.')}</Typography>
            <ErrorAlert error={save.error} />
            <Stack spacing={1.5}>
              {d.categories.map((c) => {
                const name = c.businessName ? `${c.businessName} · ${c.name}` : c.name;
                return (
                  <Stack key={c.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ overflowWrap: 'anywhere' }}>{name}</Typography>
                      <Typography variant="caption" color="text.secondary">{c.monthly ? translate('Ayda ortalama {tutar}', { tutar: money(c.monthly) }) : translate('Bu ay {tutar}', { tutar: money(c.current) })}</Typography>
                    </Box>
                    {c.canManage ? (
                      <TextField select size="small" value={c.behavior} disabled={save.isPending} onChange={(e) => save.mutate({ id: c.id, costBehavior: e.target.value as CostBehavior })}
                        slotProps={{ select: { SelectDisplayProps: { 'aria-label': `${name}: ${translate(BEHAVIOR[c.behavior])}` } } }}
                        sx={{ width: { xs: '100%', sm: 190 }, flexShrink: 0, '& .MuiSelect-select.MuiSelect-select': { minHeight: 44, boxSizing: 'border-box', display: 'flex', alignItems: 'center' } }}>
                        {(Object.keys(BEHAVIOR) as CostBehavior[]).map((b) => <MenuItem key={b} value={b} sx={{ minHeight: 44 }}>{translate(BEHAVIOR[b])}</MenuItem>)}
                      </TextField>
                    ) : <Typography color="text.secondary">{translate(BEHAVIOR[c.behavior])}</Typography>}
                  </Stack>
                );
              })}
            </Stack>
          </WhySection>
        )}
        <Typography variant="caption" color="text.secondary">
          {translate('Tahmindir; muhasebe kaydı değildir. Girilmeyen gider hesapta yoktur. Diğer ödemeler ve tahsilatlar dahil edilmez.')}
          {!branchId && ` ${translate('Gördüğünüz bütün şubelerin toplamıdır.')}`}
        </Typography>
      </Stack>
    </WhyDialog>
  );
}

export function BreakEvenCard({ branchId }: { branchId?: string }) {
  const q = useFinanceReport<BreakEvenReport>('break-even', { branchId });
  const [open, setOpen] = useState(false);
  const [trying, setTrying] = useState(false);
  const d = q.data;
  if (!d) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const r = d.result;
  return (
    <Card component="section" aria-label={translate('Başabaş ciro')} sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle2" component="h2" color="text.secondary">{translate('Bu ay masrafı çıkarmak için')}</Typography>
      {r ? (
        <>
          <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>{translate('{tutar} ciro gerekiyor', { tutar: fmtMoney(r.breakEven, d.currency) })}</Typography>
          <LinearProgress variant="determinate" color={r.reached ? 'success' : 'primary'} value={Math.min(100, Math.max(0, (d.revenue / r.breakEven) * 100))} aria-label={translate('Gereken cironun yapılan kısmı')} sx={{ my: 1, height: 8, borderRadius: 1 }} />
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{translate('Bu ay şu ana kadar {tutar} yapıldı ({oran})', { tutar: fmtMoney(d.revenue, d.currency), oran: fmtPct(Math.round((d.revenue / r.breakEven) * 1000) / 10) })}</Typography>
          <Outlook d={d} />
          {d.basis.partial && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('Önceki aylardan tam kayıt olmadığı için hesap yalnız bu ayın geçen günlerine dayanır; ay tamamlandıkça kesinleşir.')}</Typography>}
          {d.staffStatus !== 'OK' && <Alert severity="warning" sx={{ mt: 1.5 }}>{translate(NO_STAFF[d.staffStatus])}</Alert>}
        </>
      ) : (
        <Typography sx={{ mt: 0.5 }}>{translate(NO_RESULT[d.status as keyof typeof NO_RESULT])}</Typography>
      )}
      <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" alignItems="center">
        {(r || d.categories.length > 0) && <Button onClick={() => setOpen(true)} sx={{ minHeight: 44, marginInlineStart: -1 }}>{translate('Nasıl hesaplandı?')}</Button>}
        {r && <Button onClick={() => setTrying(!trying)} aria-expanded={trying} sx={{ minHeight: 44 }}>{translate('Masrafım değişirse?')}</Button>}
        {d.status === 'NO_FIXED' && <Link component={RouterLink} to="/panel/finans/sabit-maliyetler" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{translate('Sabit maliyet gir')}</Link>}
        {d.status === 'NO_EXPENSES' && <Link component={RouterLink} to="/panel/finans/giderler" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{translate('Gider gir')}</Link>}
      </Stack>
      {trying && r && <BreakEvenTry d={d} />}
      {open && <How d={d} branchId={branchId} error={q.error} retry={() => void q.refetch()} onClose={() => setOpen(false)} />}
    </Card>
  );
}
