import { useEffect, useRef, useState } from 'react';
import { CreditHeader, useSetupWallet } from './SetupWallet';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { ErrorAlert } from '../../../components/common';
import { kurusOf, tlInput } from '../../../lib/finance';
import type { MenuAdmin } from '../../../lib/pos';
import { POS_MENU_INVALIDATE, POS_PATHS, countryTaxRates } from '../../../lib/posPanel';
import { ApiError } from '../../../api/client';
import { useSession } from '../../../lib/session';
import { useAccountMutation } from '../../../lib/queries';

import { type Draft, keyOf, prepareDraft } from './setupDraft';
import { OpeningReturn, useOpeningOrigin } from '../OpeningReturn';
import { SetupSource } from './SetupSource';
import { SetupStudio } from './SetupStudio';
import { t as translate, tx } from '../../../i18n';

type Row = Omit<Draft, 'price'> & { amount: string; tax: string };
type Saved = { id: string; name: string; category: string };
const blank: Row = { name: '', category: '', amount: '', tax: '', description: '' };
type Field = 'name' | 'category' | 'description' | 'price' | 'tax';
type Problem = { field: Field; text: string; inCatalog?: boolean };
/** Sunucunun geri çevirdiği satırlar; aynı ad ya da kategori yeniden gönderilmesin. */
type Refused = { names: string[]; categories: string[] };
const nobody: Refused = { names: [], categories: [] };
const stages = [tx('Menüyü getir'), tx('Ürünleri kontrol et'), tx('Fotoğrafları düzenle'), tx('Kasayı hazırla')];

type WizardProps = { menu: MenuAdmin; close(): void; initialBranch?: string | null };

export function SetupWizard(props: WizardProps) {
  const { accountId, user } = useSession();
  // A route or session change must not carry a draft, consent or pending response into another branch.
  const scope = [accountId, user?.id, props.menu.business.id, props.initialBranch];
  return <ScopedWizard key={JSON.stringify(scope)} {...props}/>;
}

function ScopedWizard({ menu, close, initialBranch }: WizardProps) {
  const origin = useOpeningOrigin();
  const [charging, setCharging] = useState(false);
  const branches = menu.branches.filter(b => b.editable);
  const [branchId, branch] = useState(initialBranch
    ? branches.find(b => b.id === initialBranch)?.id ?? ''
    : branches.length === 1 ? branches[0].id : '');
  const selected = branches.find(b => b.id === branchId);
  const scope = new URLSearchParams({ isletme: menu.business.id, sube: branchId });
  const [step, go] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [warnings, warn] = useState<string[]>([]);
  const [approved, approve] = useState(false);
  const [studio, show] = useState<Saved[]>([]);
  const [discard, ask] = useState(false);
  const [page, paginate] = useState(0);
  const size = 25;
  const [notes, note] = useState<{ renamed: string[]; repeated: number }>({ renamed: [], repeated: 0 });
  const [refused, refuse] = useState<Refused>(nobody);
  const [target, aim] = useState<{ row: number; fix: boolean } | null>(null);
  const [remind, setRemind] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const consent = useRef<HTMLInputElement>(null);
  // Sayfa değişince listenin başına, düzeltme istenince sorunlu alana gidilir.
  useEffect(() => {
    if (!target) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${target.row}"]`);
    row?.scrollIntoView?.({ block: 'start' });
    if (target.fix) row?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus({ preventScroll: true });
  }, [target]);
  const root = '/pos/onboarding/' + branchId;
  const config = useSetupWallet(selected?.id ?? '');
  const wallet = config.isError ? undefined : config.data;
  const enabled = wallet?.enabled === true;
  const existing = menu.items.filter(i => !i.archived).map(i => ({
    id: i.id, name: i.name, category: menu.categories.find(c => c.id === i.menuCategoryId)?.name ?? '',
  }));
  // Arşivdeki ad burada elenmez: geri alınan yüklemenin ürünlerini sunucu yeniden açar.
  const catalog = new Set([...existing.map(i => keyOf(i.name)), ...refused.names]);
  const closed = new Set(refused.categories);
  const used = new Set<string>();
  const items = rows.map(row => ({
    category: row.category.trim(), name: row.name.trim(), description: row.description.trim(),
    price: /^\d+([.,]\d{1,2})?$/.test(row.amount.trim()) ? kurusOf(row.amount) : null,
    taxRateBp: row.tax === '' ? null : Number(row.tax),
  }));
  const problems = items.map((i): Problem | null => {
    const text = translate('Ürün adını, kategoriyi ve açıklama uzunluğunu kontrol edin.');
    if (!i.name || i.name.length > 120) return { field: 'name', text };
    if (!i.category || i.category.length > 60) return { field: 'category', text };
    if (i.description.length > 300) return { field: 'description', text };
    if (catalog.has(keyOf(i.name))) return { field: 'name', inCatalog: true, text: translate('Bu ürün katalogda veya arşivde zaten var. Adı değiştirin veya satırı çıkarın.') };
    if (used.has(keyOf(i.name))) return { field: 'name', text: translate('Bu ad listede başka bir satırda da var. Adı değiştirin veya satırı çıkarın.') };
    used.add(keyOf(i.name));
    if (closed.has(keyOf(i.category))) return { field: 'category', text: translate('Bu kategori satışa uygun değil. Farklı bir kategori yazın.') };
    if (i.price === null || i.price > 100000000) return { field: 'price', text: translate('TL fiyatını en fazla iki ondalık hane ile girin.') };
    return i.taxRateBp === null ? { field: 'tax', text: translate('KDV oranı seçin.') } : null;
  });
  const apply = useAccountMutation<void, {items: Saved[]}>(
    a => a.post(root + '/apply', { items, confirmed: true }), POS_MENU_INVALIDATE);
  const change = (next: Row[]) => {
    setRows(next); approve(false); setRemind(false); apply.reset(); ask(false);
    if (page * size >= next.length) paginate(Math.max(0, Math.ceil(next.length / size) - 1));
  };
  const begin = (list: Draft[], messages: string[]) => {
    const draft = prepareDraft(list);
    note(draft);
    change(draft.items.length ? draft.items.map(i => ({...i, amount: tlInput(i.price), tax: ''})) : [blank]);
    warn(messages); paginate(0); go(1); refuse(nobody);
  };
  const turn = (next: number) => { paginate(next); aim({ row: next * size, fix: false }); };
  const exit = () => { if (!apply.isPending) step === 1 && !discard ? ask(true) : close(); };
  const saved = apply.isSuccess;
  const busy = apply.isPending || charging;
  const firstError = problems.findIndex(Boolean);
  const bad = problems.filter(Boolean).length;
  const inCatalog = problems.filter(p => p?.inCatalog).length;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  // Üstünde durulan satırdan sonraki sorun; sona gelince baştan.
  const fixNext = () => {
    const from = target?.fix ? target.row : -1;
    const after = problems.findIndex((p, i) => p && i > from);
    const row = after >= 0 ? after : firstError;
    if (row < 0) return;
    paginate(Math.floor(row / size));
    aim({ row, fix: true });
  };
  const save = () => {
    if (firstError >= 0) return fixNext();
    if (!approved) { setRemind(true); consent.current?.focus(); return; }
    apply.mutate(undefined, {
      onSuccess: result => { show(result.items); go(2); ask(false); },
      onError: error => {
        const found = error instanceof ApiError ? (error.details as { rows?: { row: number; reason: string }[] } | undefined)?.rows : undefined;
        if (!Array.isArray(found) || !found.length) return;
        const names = found.filter(f => f.reason === 'NAME').map(f => keyOf(items[f.row - 1]?.name ?? ''));
        const categories = found.filter(f => f.reason === 'CATEGORY').map(f => keyOf(items[f.row - 1]?.category ?? ''));
        refuse(old => ({ names: [...old.names, ...names], categories: [...old.categories, ...categories] }));
        approve(false);
        paginate(Math.floor((found[0].row - 1) / size));
        aim({ row: found[0].row - 1, fix: true });
      },
    });
  };
  const pager = <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
    <Button disabled={busy || !page} onClick={() => turn(page-1)}>{translate('Önceki')}</Button>
    <Typography>{translate('{ilk}-{son} / {toplam} ürün', { ilk: rows.length ? page*size+1 : 0, son: Math.min(rows.length, (page+1)*size), toplam: rows.length })}</Typography>
    <Button disabled={busy || page+1 >= pages} onClick={() => turn(page+1)}>{translate('Sonraki')}</Button>
  </Stack>;
  if (branchId && !selected) return <Dialog open onClose={close}>
    <DialogTitle>{translate('Şube erişimi değişti')}</DialogTitle>
    <DialogContent>{translate('Bu şubede kuruluma devam edilemiyor. Kaydedilen ürünleri kontrol edin ve asistanı yeniden açın.')}</DialogContent>
    <DialogActions><Button onClick={close}>{translate('Kapat')}</Button></DialogActions>
  </Dialog>;
  return <Dialog open fullWidth maxWidth="md" onClose={() => { if (!busy) step === 1 ? ask(true) : close(); }}>
    <DialogTitle>
      <Typography component="span" variant="overline" color="text.secondary">{translate('{isletme} · Kurulum asistanı · {adim} / 4', { isletme: menu.business.name, adim: step + 1 })}</Typography>
      <Box>{translate(stages[step])}</Box>
    </DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        {branchId && <CreditHeader query={config} />}
        {step === 0 && <>
          <TextField select disabled={busy} label={translate('Kurulum yapılacak şube')} value={branchId} onChange={e => branch(e.target.value)}>
            {branches.map(b => <MenuItem value={b.id} key={b.id}>{b.name}</MenuItem>)}
          </TextField>
          {initialBranch && !branchId && branches.length > 0 && <Alert severity="warning">{translate('Bağlantıdaki şube bu işletmede düzenlenemiyor. Devam etmek için şubeyi seçin.')}</Alert>}
          {!branches.length && <Alert severity="warning">{translate('Düzenleme yetkiniz olan bir şube gerekiyor.')}</Alert>}
          {branchId && <>
            {import.meta.env.VITE_POS_DEMO === '1' && !config.isPending && !enabled && (
              <Button variant="contained" onClick={() => begin([
                {name:'Örnek kıymalı pide',category:'Pideler',description:translate('Kıyma, soğan ve maydanoz'),price:22000},
                {name:'Örnek kaşarlı pide',category:'Pideler',description:translate('Kaşar peyniri ve tereyağı'),price:24550},
                {name:'Örnek yayık ayranı',category:translate('Soğuk içecekler'),description:translate('30 cl'),price:null},
              ], [translate('Bu örnek bir taslaktır. Ayranın fiyatını siz girin.')])}>{translate('Örnek pide menüsüyle dene')}</Button>
            )}
            <SetupSource key={branchId} branchId={branchId} wallet={wallet} onBusy={setCharging} enabled={enabled} onDraft={begin} />
            {!!existing.length && <Button variant="outlined" disabled={busy} onClick={() => { show(existing); go(2); }}>{translate('Mevcut ürünlere fotoğraf ekle')}</Button>}
          </>}
        </>}
        {step === 1 && <>
          <Alert severity="info">{translate('Ürünler {isletme} işletmesinin ortak kataloğuna eklenir. QR açıklamaları yalnızca {sube} şubesine kaydedilir. İçerik ve alerjenleri kendiniz doğrulayın.', { isletme: menu.business.name, sube: selected?.name ?? '' })}</Alert>
          {warnings.map((w,i) => <Alert key={i} severity="warning">{w}</Alert>)}
          <ErrorAlert error={apply.error} />
          <TextField disabled={busy} select label={translate('Tüm satırlara KDV uygula')} value="" onChange={e => change(rows.map(r => ({...r, tax: e.target.value})))}>
            {countryTaxRates(menu).map(t => <MenuItem key={t} value={String(t)}>%{t/100}</MenuItem>)}
          </TextField>
          {!!notes.renamed.length && <Alert severity="info">{translate('Aynı ad birden çok kategoride geçiyordu. Satışta karışmasın diye {n} ürünün adına kategorisi eklendi: {adlar}', { n: notes.renamed.length, adlar: notes.renamed.join(', ') })}</Alert>}
          {!!notes.repeated && <Alert severity="info">{translate('Menüde birebir tekrar eden {n} satır bir kez alındı.', { n: notes.repeated })}</Alert>}
          {bad > 0 && <Alert severity="warning" action={<Button color="inherit" disabled={busy} onClick={fixNext}>{translate('Sıradakine git')}</Button>}>
            {translate('{toplam} üründen {n} tanesinde düzeltme gerekiyor. Hepsi düzelince kaydedebilirsiniz.', { toplam: rows.length, n: bad })}
          </Alert>}
          {inCatalog > 1 && <Button variant="outlined" disabled={busy} onClick={() => change(rows.filter((_,k) => !problems[k]?.inCatalog))}>{translate('Katalogda olan {n} satırı çıkar', { n: inCatalog })}</Button>}
          {pager}
          <Stack spacing={2} ref={list}>
          {rows.slice(page*size, (page+1)*size).map((r,j) => {
            const i = page*size+j;
            const edit = (patch: Partial<Row>) => change(rows.map((v,k) => k === i ? {...v,...patch} : v));
            const wrong = (field: Field) => problems[i]?.field === field;
            return <Stack key={i} data-row={i} spacing={1.5} sx={{borderBottom: 1,borderColor:'divider',pt:1,pb:2}}>
              <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
                <TextField disabled={busy} fullWidth error={wrong('name')} label={translate('Ürün adı')} value={r.name} onChange={e => edit({name:e.target.value})}/>
                <TextField disabled={busy} fullWidth error={wrong('category')} label={translate('Kategori')} value={r.category} onChange={e => edit({category:e.target.value})}/>
                <TextField disabled={busy} error={wrong('price')} label={translate('Fiyat (TL)')} inputProps={{ inputMode:'decimal' }} value={r.amount} onChange={e => edit({amount:e.target.value})}/>
                <TextField disabled={busy} select error={wrong('tax')} label={translate('KDV')} sx={{minWidth:100}} value={r.tax} onChange={e => edit({tax:e.target.value})}>
                  {countryTaxRates(menu).map(t => <MenuItem key={t} value={String(t)}>%{t/100}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField disabled={busy} multiline error={wrong('description')} label={translate('QR menü açıklaması')} value={r.description} onChange={e => edit({description:e.target.value})}/>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography variant="body2" color="error">{problems[i]?.text}</Typography>
                <Button disabled={busy} onClick={() => change(rows.filter((_,k) => k !== i))}>{translate('Satırı çıkar')}</Button>
              </Stack>
            </Stack>;
          })}
          </Stack>
          {pager}
          <Button variant="outlined" sx={{alignSelf:'flex-start'}} disabled={busy || rows.length >= 500} onClick={() => {
            change([...rows,blank]); paginate(Math.floor(rows.length/size)); aim({ row: rows.length, fix: true });
          }}>{translate('Satır ekle')}</Button>
          <FormControlLabel control={<Checkbox disabled={busy || firstError >= 0} checked={approved} slotProps={{ input: { ref: consent } }} onChange={e => { approve(e.target.checked); setRemind(false); }}/>} label={translate('Fiyatları, KDV oranlarını ve içerikleri kontrol ettim.')}/>
          {remind && <Alert severity="warning">{translate('Kaydetmek için yukarıdaki onay kutusunu işaretleyin.')}</Alert>}
          {discard && <Alert severity="warning" action={<Button onClick={() => ask(false)}>{translate('Vazgeç')}</Button>}>{translate('Kapatırsanız taslak silinecek.')}</Alert>}
        </>}
        {step === 2 && <>
          {saved && <Alert severity="success">{translate('{n} ürün kaydedildi. Fotoğrafları şimdi veya daha sonra ekleyebilirsiniz.', { n: studio.length })}</Alert>}
          <SetupStudio branchId={branchId} items={studio} wallet={wallet} onBusy={setCharging} enabled={enabled && !wallet?.demo}/>
        </>}
        {step === 3 && <>
          <Alert severity="info">{translate('Kasada fiyat ve ürünleri kontrol edin. Menü için yayın ayarlarını ve şube görünürlüğünü gözden geçirin.')}</Alert>
          {[[POS_PATHS.floor,translate('Salon ve masalar')],[POS_PATHS.paymentMethods,translate('Ödeme yöntemleri')],[POS_PATHS.settings,translate('Yazıcılar, paket servis ve müşteri aktarımı')],[POS_PATHS.terminals,translate('Terminaller')],['/panel/satis-ekrani/paket/menu',translate('QR ve mobil menü')],[POS_PATHS.catalog,translate('Satış ekranını önizle')]].map(([url,label]) =>
            <Button component={Link} key={url} to={{pathname:url, search:'?'+scope.toString()+(url===POS_PATHS.catalog?'&gorunum=onizleme':'')}} onClick={close} variant="outlined">{label}</Button>)}
        </>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{flexWrap:'wrap'}}>
      <Button disabled={busy} onClick={exit}>{discard ? translate('Taslağı sil ve kapat') : translate('Kapat')}</Button>
      {step === 1 && <Button variant="contained" disabled={!rows.length || busy || rows.length>500} onClick={save}>{busy ? translate('Kaydediliyor…') : rows.length+translate(' ürünü kaydet')}</Button>}
      {step >= 2 && !busy && origin?.opening.branchId === branchId && origin.opening.businessId === menu.business.id &&
        <OpeningReturn origin={origin} />}
      {step === 2 && <Button variant="contained" disabled={busy} onClick={() => go(3)}>{translate('Kuruluma devam et')}</Button>}
    </DialogActions>
  </Dialog>;
}
