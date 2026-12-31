/**
 * Model karşılaştırması: sağlayıcının liste fiyatı ve modelin bu işletmede
 * ölçülen süresi, sıralanabilir. Kendi anahtarın sağlayıcısında model buradan
 * sohbete açılır; sunucu her modeli eklemeden önce ücretsiz sınar.
 */
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, Checkbox, FormControlLabel, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { currentLocale, t, tx } from '../../../i18n';
import { AI_INVALIDATE, COST_LABEL, type ComparedModel, type OwnKeyList, type OwnKeyProvider, useModelComparison } from '../../../lib/ai';
import { fmtDay } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';

type SortKey = 'suggested' | 'chat' | 'invoice' | 'price';
const SORTS: Record<SortKey, string> = { suggested: tx('Önerilen sıra'), chat: tx('En hızlı yanıt'), invoice: tx('En hızlı fatura okuma'), price: tx('En düşük fiyat') };
/** Tek tük yanıt "en hızlı" saydırmaz. */
const ENOUGH = 3;

const num = (n: number, digits: number) => n.toLocaleString(currentLocale(), { maximumFractionDigits: digits });
const usd = (n: number) => `${n.toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const total = (m: ComparedModel) => (m.price ? m.price.inputUsd + m.price.outputUsd : null);
const value: Record<Exclude<SortKey, 'suggested'>, (m: ComparedModel) => number | null> = {
  chat: (m) => m.chat?.medianMs ?? null,
  invoice: (m) => m.invoice?.medianMs ?? null,
  price: total,
};

/** Küçükten büyüğe; bilinmeyen değer sonda, eşitlikte önerilen sıra korunur. */
function sorted(models: ComparedModel[], by: SortKey): ComparedModel[] {
  if (by === 'suggested') return models;
  const of = value[by];
  return [...models].sort((a, b) => (of(a) ?? Infinity) - (of(b) ?? Infinity) || 0);
}

/** En küçük değerli tek model; karşılaştıracak ikinci model yoksa ya da eşitse yok. */
function best(models: ComparedModel[], of: (m: ComparedModel) => number | null): string | null {
  const known = models.flatMap((m) => { const v = of(m); return v === null || m.closing?.closed ? [] : [{ id: m.id, v }]; }).sort((a, b) => a.v - b.v);
  return known.length > 1 && known[0].v < known[1].v ? known[0].id : null;
}

export function ModelComparison({ keys, start }: { keys: OwnKeyProvider[]; /** İlk açılan sağlayıcı. */ start: OwnKeyProvider['provider'] }) {
  const comparison = useModelComparison();
  const [chosen, setChosen] = useState(start);
  const [sort, setSort] = useState<SortKey>('suggested');
  const wide = useMediaQuery('(min-width:1100px)');
  const save = useAccountMutation((a, { provider, ...body }: { provider: string; add?: string[]; remove?: string[] }) => a.put<OwnKeyList>(`/ai/own-keys/${provider}/chat-models`, body), AI_INVALIDATE);

  const title = t('Modelleri karşılaştırın');
  if (comparison.isPending) return <SectionCard title={title}><Loading rows={3} /></SectionCard>;
  if (comparison.error) return <SectionCard title={title}><ErrorAlert error={comparison.error} onRetry={() => comparison.refetch()} /></SectionCard>;
  const data = comparison.data!;
  const p = data.providers.find((x) => x.provider === chosen) ?? data.providers[0];
  const key = keys.find((k) => k.provider === p.provider);
  const chat = key?.chatModels ?? [];
  const main = key?.configured ? (key.taskModels?.ASSISTANT ?? key.model) : null;
  const cheapest = best(p.models, total);
  const fastest = best(p.models, (m) => (m.chat && m.chat.count >= ENOUGH ? m.chat.medianMs : null));
  const rows = sorted(p.models, sort);
  const full = chat.length >= (key?.maxChatModels ?? 0);

  const name = (m: ComparedModel) => (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" gap={0.5} useFlexGap flexWrap="wrap" alignItems="center">
        <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{m.label}</Typography>
        {m.id === p.defaultModel && <StatusBadge status="info" label={t('Önerilen')} />}
        {m.id === fastest && <StatusBadge status="ahead" label={t('En hızlı')} />}
        {m.id === cheapest && <StatusBadge status="ahead" label={t('En ucuz')} />}
        {m.closing && <StatusBadge status={m.closing.closed ? 'critical' : 'behind'} label={m.closing.closed ? t('Sağlayıcı kapattı') : t('{tarih} kapanıyor', { tarih: fmtDay(m.closing.on) })} />}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p">{[m.note, m.cost && t(COST_LABEL[m.cost])].filter(Boolean).join(' · ') || m.id}</Typography>
    </Box>
  );
  const time = (v: ComparedModel['chat']) => (v ? t('{n} sn ({adet} ölçüm)', { n: num(v.medianMs / 1000, 1), adet: num(v.count, 0) }) : t('Ölçülmedi'));
  const price = (m: ComparedModel) => (m.price ? (
    <>
      {t('{girdi} girdi · {cikti} çıktı', { girdi: usd(m.price.inputUsd), cikti: usd(m.price.outputUsd) })}
      {m.price.over && <Typography variant="caption" color="text.secondary" component="p">{t('{n} birimden uzun istekte {girdi} · {cikti}', { n: num(m.price.over.units, 0), girdi: usd(m.price.over.inputUsd), cikti: usd(m.price.over.outputUsd) })}</Typography>}
    </>
  ) : t('Fiyatı bilinmiyor'));
  const choice = (m: ComparedModel): ReactNode => {
    const always = m.id === main;
    const on = always || chat.includes(m.id);
    return (
      <Box>
        <FormControlLabel
          sx={{ minHeight: 44, m: 0 }}
          control={<Checkbox checked={on} disabled={always || save.isPending || (!on && (full || !!m.closing?.closed))} slotProps={{ input: { 'aria-label': t('{model} sohbette seçilsin', { model: m.label }) } }}
            onChange={() => save.mutate({ provider: p.provider, ...(on ? { remove: [m.id] } : { add: [m.id] }) })} />}
          label={<Typography variant="body2">{always ? t('Asistanın modeli') : t('Sohbette')}</Typography>}
        />
      </Box>
    );
  };

  return (
    <SectionCard title={title} subtitle={t('Süre, son {gun} günde bu işletmenin aldığı yanıtların ortancasıdır. Fiyat, sağlayıcının 1 milyon birim için liste fiyatıdır.', { gun: data.days })}>
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
          <TextField select size="small" label={t('Sağlayıcı')} value={p.provider} onChange={(e) => { save.reset(); setChosen(e.target.value as OwnKeyProvider['provider']); }} sx={{ minWidth: { sm: 220 } }}>
            {data.providers.map((x) => <MenuItem key={x.provider} value={x.provider}>{x.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('Sıralama')} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} sx={{ minWidth: { sm: 220 } }}>
            {(Object.keys(SORTS) as SortKey[]).map((k) => <MenuItem key={k} value={k}>{t(SORTS[k])}</MenuItem>)}
          </TextField>
        </Stack>
        <ErrorAlert error={save.error} />
        {key?.configured && (
          <Typography variant="body2" color="text.secondary" role="status">
            {save.isPending ? t('Model sınanıyor…') : full ? t('Sohbete en çok {n} model eklenir.', { n: key.maxChatModels ?? 0 }) : t('İşaretlediğiniz modeller sohbette seçilebilir. Eklenen model önce ücretsiz sınanır.')}
            {!key.active && ` ${keys.some((k) => k.active) ? t('Bu modeller sohbette ana anahtarınızın modellerinin yanında çıkar; seçilince ücreti {saglayici} alır.', { saglayici: p.label }) : t('Sohbette çıkmaları için önce bir anahtarı "Kullan" ile ana anahtar yapın.')}`}
          </Typography>
        )}
        {wide ? (
          <TableContainer>
            <Table size="small" aria-label={title}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Model')}</TableCell>
                  <TableCell>{t('Asistan yanıtı')}</TableCell>
                  <TableCell>{t('Fatura okuma')}</TableCell>
                  <TableCell>{t('Liste fiyatı')}</TableCell>
                  {key?.configured && <TableCell>{t('Sohbette')}</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>{name(m)}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{time(m.chat)}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{time(m.invoice)}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{price(m)}</TableCell>
                    {key?.configured && <TableCell>{choice(m)}</TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Stack component="ul" aria-label={title} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((m) => (
              <Stack key={m.id} component="li" spacing={0.75} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0, pt: 0 } }}>
                {name(m)}
                <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5, rowGap: 0.5, '& dt': { color: 'text.secondary' }, '& dd': { m: 0, fontVariantNumeric: 'tabular-nums' }, typography: 'body2' }}>
                  <dt>{t('Asistan yanıtı')}</dt><dd>{time(m.chat)}</dd>
                  <dt>{t('Fatura okuma')}</dt><dd>{time(m.invoice)}</dd>
                  <dt>{t('Liste fiyatı')}</dt><dd>{price(m)}</dd>
                </Box>
                {key?.configured && choice(m)}
              </Stack>
            ))}
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary">
          {t('Fiyatlar {tarih} tarihinde okundu ve değişebilir; kesin tutar sağlayıcı faturasındadır.', { tarih: fmtDay(data.pricesReadOn) })}{' '}
          <Link href={p.priceUrl} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            {t('Güncel fiyat sayfası')}{' '}<OpenInNewIcon sx={{ fontSize: 14 }} aria-hidden />
          </Link>
        </Typography>
      </Stack>
    </SectionCard>
  );
}
