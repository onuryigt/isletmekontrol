import { Alert, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { t } from '../../../i18n';
import { useSession } from '../../../lib/session';
import { ModelQuote, useQuote, useSetupWallet } from './SetupWallet';
import { sensitive } from './setupSensitive';

export type DraftArea = { name: string; count: number; check: boolean };

function valid(areas: DraftArea[]) {
  return Array.isArray(areas) && areas.length > 0 && areas.length <= 20 &&
    areas.every(a => typeof a?.name === 'string' && !!a.name.trim() && a.name.length <= 40 &&
      Number.isInteger(a.count) && a.count > 0 && a.count <= 200 && typeof a.check === 'boolean') &&
    new Set(areas.map(a => a.name.trim().toLocaleLowerCase('tr'))).size === areas.length;
}

export function TableDraft({ branchId, disabled, fits, apply }: {
  branchId: string; disabled: boolean; fits(areas: DraftArea[]): boolean; apply(areas: DraftArea[]): void;
}) {
  const { api, view } = useSession();
  const wallet = useSetupWallet(branchId);
  const config = view || wallet.isError ? undefined : wallet.data;
  const quote = useQuote(config, 'guide');
  const [open, show] = useState(false);
  const [text, edit] = useState('');
  const [areas, setAreas] = useState<DraftArea[]>([]);
  const [checked, verify] = useState<string[]>([]);
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const description = text.trim();
  const blocked = description.length < 3 || description.length > 400 || sensitive.test(description.normalize('NFKC'));
  function clear() {
    quote.setConsent(false);
    setAreas([]);
    verify([]);
    fail(false);
  }
  async function ask() {
    if (busy || disabled || blocked || !config?.enabled) return;
    const order = quote.begin();
    if (!order) return;
    clear();
    wait(true);
    try {
      const result = await api.post<{ areas: DraftArea[] }>('/pos/onboarding/' + encodeURIComponent(branchId) + '/ai/tables', {
        ...order.charge, description,
      });
      if (valid(result.areas)) setAreas(result.areas);
      else fail(true);
    } catch {
      fail(true);
    } finally {
      try { await order.finish(); } finally { wait(false); }
    }
  }
  if (!config?.enabled || !quote.model) return null;
  return <Stack spacing={1}>
    <Button disabled={busy || disabled} aria-expanded={open} sx={{ alignSelf: 'flex-start' }}
      onClick={() => { clear(); show(!open); }}>{t('Yazıdan masa taslağı')}</Button>
    {open && <>
      <TextField label={t('Bölüm adları ve masa sayıları')} value={text} onChange={e => { clear(); edit(e.target.value); }}
        disabled={disabled || busy} error={!!description && blocked} slotProps={{ htmlInput: { maxLength: 400 } }}
        helperText={t('Örnek: Salon 12, Bahçe 8. Kişisel veri yazmayın.')} />
      <ModelQuote quote={quote} busy={busy || disabled} onChange={clear} />
      <FormControlLabel control={<Checkbox checked={quote.consent} disabled={blocked || disabled || busy || !!quote.problem}
        onChange={e => quote.setConsent(e.target.checked)} />}
        label={config.demo ? t('Yerel öneri için gösterilen deneme kredisinin kullanımını onaylıyorum.')
          : t('Masa tarifimin {recipient} gönderilmesini ve gösterilen kredi tutarını onaylıyorum.', { recipient: quote.recipient })} />
      <Button variant="outlined" disabled={blocked || disabled || busy || !quote.consent} onClick={() => void ask()}>
        {busy ? t('Öneri hazırlanıyor…') : t('Taslak oluştur')}
      </Button>
      {failed && <Alert severity="warning">{t('Öneri alınamadı. Yerel öneriyle kuruluma devam edebilirsiniz.')}</Alert>}
      {!!areas.length && <>
        {areas.map(a => a.check ? <FormControlLabel key={a.name} label={t('Doğrula: {ad} · {n} masa', { ad: a.name, n: a.count })}
          control={<Checkbox checked={checked.includes(a.name)} onChange={e => verify(e.target.checked ? [...checked, a.name] : checked.filter(n => n !== a.name))} />} />
          : <Typography key={a.name}>{a.name} · {a.count}</Typography>)}
        {!fits(areas) && <Alert severity="warning">{t('En fazla 20 bölüm eklenebilir.')}</Alert>}
        <Button disabled={busy || disabled || !fits(areas) || areas.some(a => a.check && !checked.includes(a.name))}
          onClick={() => { apply(areas); clear(); edit(''); show(false); }}>{t('Uygula')}</Button>
      </>}
    </>}
  </Stack>;
}
