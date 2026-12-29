import { Alert, Box, Button, Checkbox, FormControlLabel, FormHelperText, Grid, MenuItem, Stack, TextField } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorAlert, Loading } from '../../../../components/common';
import { useSession } from '../../../../lib/session';
import { POS6_PATHS } from '../../../pos/pos6Routes';
import { useSortable, draggingSx } from '../Sortable';
import { Check, Count, KitchenPanel, Multi, Pick, Row, Section, names, useRead, useSave, type BranchProps, type Printer, type Station } from '../KitchenPanel';
import { t } from '../../../../i18n';

interface Block { type: string; enabled: boolean; align: string; bold: boolean; invert: boolean; font: string; size: number; divider: boolean; spaceAfter: string; options: Record<string, string | string[] | boolean> }
interface Field { key: string; label: string; type: string; help?: string; choices?: { value: string; label: string }[] }
interface Spec { type: string; label: string; help?: string; options: Field[] }
interface Template { id: string; businessId: string; kind: string; name: string; version: number; stationIds: string[]; blocks: Block[] }
interface Preview { logoWarning?: string; logoPreview?: string; document?: { lines: { kind?: string; align?: 'left' | 'center' | 'right'; family?: string }[] }; text: string; fallback?: string }
function OptionCheck({ field, checked, change }: { field: Field; checked: boolean; change: (v: boolean) => void }) {
  const helpId = useId();
  if (!field.help) return <Check label={field.label} value={checked} onChange={change} />;
  return <Box>
    <FormControlLabel label={field.label} control={
      <Checkbox checked={checked} onChange={e => change(e.target.checked)} slotProps={{ input: { 'aria-describedby': helpId } }} />
    } />
    <FormHelperText id={helpId} sx={{ mt: 0, marginInlineStart: 4 }}>{field.help}</FormHelperText>
  </Box>;
}

export function PosTemplateEditorPage() {
  const { id } = useParams();
  return <KitchenPanel key={id} title={t('Fiş düzenleyici')}>{p => <Editor {...p} />}</KitchenPanel>;
}
function Editor({ branchId, businessId, dirty }: BranchProps) {
  const { id } = useParams();
  const { api } = useSession();
  const path = 'receipt-templates/' + id;
  const current = useRead<Template>(path);
  const [draft, setDraft] = useState<Template>();
  const template = draft ?? current.data;
  const kind = template?.kind;
  const catalog = useRead<{ blocks: Spec[]; defaults: Block[] }>(kind ? 'receipt-templates/schema?kind=' + kind : '');
  const history = useRead<{ versions: { version: number; name: string }[] }>(path + '/versions');
  const stations = useRead<{ stations: Station[] }>('stations?businessId=' + businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const [columns, width] = useState(42);
  const [last, sample] = useState(false);
  const [printerId, pick] = useState('');
  const [preview, show] = useState<Preview>();
  const [error, fail] = useState<unknown>();
  const save = useSave();
  const specs = catalog.data?.blocks ?? [];
  const blocks = template?.blocks ?? [];
  const patch = (v: Partial<Template>) => { if (template) { setDraft({ ...template, ...v }); dirty?.(true); } };
  const order = useSortable({ items: blocks, getId: b => b.type, getLabel: b => specs.find(s => s.type === b.type)?.label ?? b.type, onReorder: ids => patch({ blocks: ids.map(k => blocks.find(b => b.type === k)!) }) });
  const body = JSON.stringify({ businessId, branchId, kind, columns, blocks, source: last ? 'LAST_TICKET' : 'SAMPLE' });
  useEffect(() => {
    if (!kind) return;
    let active = true;
    const timer = setTimeout(() => {
      api.post<Preview>('/pos/receipt-templates/preview', JSON.parse(body)).then(p => { if (active) { show(p); fail(null); } }, err => { if (active) { show(undefined); fail(err); } });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [api, body, kind]);
  if (current.error || catalog.error) return <ErrorAlert error={current.error || catalog.error} />;
  if (!template || !catalog.data) return <Loading />;
  if (template.businessId !== businessId) return <Alert severity="warning">{t('Bu şablonun işletmesinden bir şube seçin.')}</Alert>;
  const clear = () => { setDraft(undefined); dirty?.(false); };
  return <>
    <Row>
      <Button component={Link} to={POS6_PATHS.templates}>{t('Şablonlara dön')}</Button>
      <TextField size="small" label={t('Şablon adı')} value={template.name} onChange={e => patch({ name: e.target.value })} />
      {draft ? t('Kaydedilmemiş değişiklikler') : t('Kayıtlı · Sürüm ') + template.version}
      <Button variant="contained" disabled={save.busy || !draft} onClick={() => save.run(async a => {
        const { name, version, stationIds } = template;
        await a.put('/pos/' + path, { name, version, blocks, stationIds });
        clear();
      })}>{t('Kaydet')}</Button>
      <Button onClick={() => patch({ blocks: catalog.data!.defaults })}>{t('Varsayılana dön')}</Button>
      <Pick label={t('Sürüme dön')} value="" options={Object.fromEntries((history.data?.versions ?? []).map(v => [v.version, v.version + ' · ' + v.name]))} onChange={v => {
        if (window.confirm(t('Bu sürüm geri yüklensin mi?'))) void save.run(async a => { await a.post('/pos/' + path + '/versions/' + v + '/restore', { version: template.version }); clear(); });
      }} />
    </Row>{save.feedback}
    {['KITCHEN', 'MOVE', 'VOID'].includes(template.kind) && <Multi label={t('Mutfak istasyonları · Boşsa tümü')} options={names(stations.data?.stations)} value={template.stationIds} onChange={stationIds => patch({ stationIds })} />}
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 7 }}>
        <Section title={t('Fiş blokları')}>{order.live}
          {order.ordered.map(b => {
            const spec = specs.find(s => s.type === b.type);
            const update = (v: Partial<Block>) => patch({ blocks: blocks.map(x => x.type === b.type ? { ...x, ...v } : x) });
            return <Box key={b.type} {...order.rowProps(b)} sx={{ borderTop: 1, borderColor: 'divider', pt: 1, ...draggingSx }}>
              <Row>{order.handle(b)}<Box sx={{ textDecoration: b.enabled ? 'none' : 'line-through' }}><Check label={spec?.label ?? b.type} value={b.enabled} onChange={enabled => update({ enabled })} /></Box></Row>
              <details><summary>{t('Biçim ve alanlar')}</summary>
                <Stack spacing={2} sx={{ py: 2 }}>{spec?.help}
                  <Row>
                    <Pick label={t('Hizalama')} value={b.align} options={{ left: t('Sol'), center: t('Orta|hizalama'), right: t('Sağ') }} onChange={align => update({ align })} />
                    <Pick label={t('Yazı tipi')} value={b.font} options={{ A: t('Standart'), B: t('Sık'), C: t('Eş aralıklı'), D: t('Tırnaklı'), Roboto: 'Roboto', 'Roboto Mono': 'Roboto Mono', 'Open Sans': 'Open Sans', Merriweather: 'Merriweather' }} onChange={font => update({ font })} />
                    <Count label={t('Punto')} min={12} max={60} value={b.size} onChange={size => update({ size })} />
                    <Pick label={t('Alt boşluk')} value={b.spaceAfter} options={{ NONE: t('Yok'), SMALL: t('Az|boşluk'), MEDIUM: t('Orta|boşluk'), LARGE: t('Çok|boşluk') }} onChange={spaceAfter => update({ spaceAfter })} />
                    <Check label={t('Kalın')} value={b.bold} onChange={bold => update({ bold })} />
                    <Check label={t('Ters renk')} value={b.invert} onChange={invert => update({ invert })} />
                    <Check label={t('Altına ayraç')} value={b.divider} onChange={divider => update({ divider })} />
                  </Row>
                  {spec?.options.map(f => {
                    if (b.type === 'QR' && (b.options.orderTracking || b.options.digitalReceipt) && ['url', 'caption'].includes(f.key)) return null;
                    const value = b.options[f.key];
                    const change = (v: string | string[] | boolean) => update({ options: { ...b.options, [f.key]: v } });
                    if (f.type === 'boolean') return <OptionCheck key={f.key} field={f} checked={!!value} change={change} />;
                    if (f.type === 'select') return (
                      <TextField key={f.key} select label={f.label} helperText={f.help} disabled={!f.choices?.length}
                        value={value ?? ''} onChange={e => change(e.target.value)}
                        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                        {f.choices?.map(choice => <MenuItem key={choice.value} value={choice.value}>{choice.label}</MenuItem>)}
                      </TextField>
                    );
                    return <TextField key={f.key} label={f.label} helperText={f.help} multiline={f.type === 'lines'} value={Array.isArray(value) ? value.join('\n') : value ?? ''} onChange={e => change(f.type === 'lines' ? e.target.value.split('\n') : e.target.value)} />;
                  })}
                </Stack>
              </details>
            </Box>;
          })}
        </Section>
      </Grid>
      <Grid size={{ xs: 12, md: 5 }}>
        <Box sx={{ position: { md: 'sticky' }, top: 80 }}>
          <Section title={t('Canlı ön izleme')}>
            <Row><Pick label={t('Sütun')} value={String(columns)} options={{ 32: '32', 42: '42', 48: '48' }} onChange={v => { width(+v); pick(''); }} />
              <Check label={t('Son adisyon')} value={last} onChange={sample} /></Row>
            <ErrorAlert error={error || printers.error} />
            {preview?.fallback && <Alert severity="info">{preview.fallback}</Alert>}
            {preview?.logoWarning && <Alert severity="warning">{preview.logoWarning} <Link to={POS6_PATHS.printSettings}>{t('Yazdırma ayarları')}</Link></Alert>}
            {preview?.logoPreview && <Alert severity="info">{t('Logo baskısı için kasa ajanının 1.0.1 veya daha yeni sürümü ve GS v 0 destekli termal yazıcı gerekir.')}</Alert>}
            <Box component="pre" sx={{ overflow: 'auto', maxHeight: '52vh', p: 1.5, bgcolor: 'white', color: 'black', fontSize: 13 }}>{preview?.text.split('\n').map((line, i) => {
              const row = preview.document?.lines[i];
              if (row?.kind === 'image' && preview.logoPreview) {
                return <span key={i} style={{ display: 'block', textAlign: row.align ?? 'center' }}>
                  <img alt={t('İşletme logosu')} src={preview.logoPreview} style={{ maxWidth: '100%', maxHeight: 96 }} />
                </span>;
              }
              const family = row?.family;
              return <span key={i} style={{ fontFamily: family ? '"' + family + '", monospace' : undefined }}>{line}{'\n'}</span>;
            })}</Box>
            {blocks.some(b => b.font.length > 1) && <small>{t('Ön izleme cihazda kurulu yazı tiplerini kullanır. Termal baskı yazıcının yerleşik yazı tipiyle çıkar.')}</small>}
            <Row>
              <Pick label={t('Deneme yazıcısı')} options={names(printers.data?.filter(p => p.kind === 'PRINTER' && p.columns === columns))} value={printerId} onChange={pick} />
              <Button disabled={!preview || !printerId || save.busy} onClick={() => save.run(a => a.post('/pos/receipt-templates/test', { ...JSON.parse(body), printerId, clientRequestId: crypto.randomUUID() }), t('Deneme kuyruğa eklendi.'))}>{t('Deneme çıktısı')}</Button>
            </Row>
          </Section>
        </Box>
      </Grid>
    </Grid>
  </>;
}
