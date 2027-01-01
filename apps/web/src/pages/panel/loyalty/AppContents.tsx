/** Müşteri uygulamasının içeriği: hikâye, kayan görsel, açılış duyurusu, girişten önceki tanıtım, yazılar ve "Nasıl kullanılır" rehberleri. */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { ResponsiveTable, useNarrowScreen } from '../../../components/ResponsiveTable';
import { RichTextField } from '../../../components/RichTextField';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { currentLocale, t, tx } from '../../../i18n';
import { fmtDateTime, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { draggingSx, useSortable } from '../pos/Sortable';
import { type Content, type ContentKind, type Features, isoTime, KEYS, localTime, type Overview } from './appAdmin';
import { AppImageField, AppVideoField } from './AppMedia';
import { ContentPreview } from './AppPreview';
import { GUIDE_DRAFTS, guideDraft } from './guideDrafts';

const INTRO_LIMIT = 5;
const touch = { minHeight: 44 };
const KIND_LABEL: Record<ContentKind, string> = { STORY: tx('Hikâye'), SLIDER: tx('Slider'), POPUP: tx('Açılış duyurusu'), INTRO: tx('Tanıtım görseli'), ARTICLE: tx('Yazı'), GUIDE: tx('Rehber') };
const SECTIONS: Record<ContentKind, [string, string]> = {
  INTRO: [tx('Tanıtım'), tx('Uygulamayı ilk açan müşteri girişten önce bir kez görür. En çok 5 görsel yayında olur.')],
  STORY: [tx('Hikâyeler'), tx('Üst şeritte daireler; her hikâyede birden çok kare.')],
  SLIDER: [tx('Slider'), tx('Ana sayfada kayan görseller.')],
  POPUP: [tx('Açılış duyurusu'), tx('Uygulama açılınca bir kez gösterilir; aynı anda tek duyuru yayında olur.')],
  ARTICLE: [tx('Yazılar'), tx('Haber, tarif ya da duyuru yazıları. Yenisi üstte görünür.')],
  GUIDE: [tx('Nasıl kullanılır'), tx('Müşteriye uygulamayı adım adım anlatan rehberler. Verdiğiniz sırayla görünür; hazır taslakla başlayabilirsiniz.')],
};
/** Sırası elle verilen türler; duyuru tektir, yazılar yayın tarihine göre dizilir. */
const ORDERED: ContentKind[] = ['INTRO', 'STORY', 'SLIDER', 'GUIDE'];
const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? '';

function ContentDialog({ businessId, business, kind, initial, features, nextOrder, onClose }: { businessId: string; business: string; kind: ContentKind; initial: Content | null; features?: Features; nextOrder: number; onClose(): void }) {
  const narrow = useNarrowScreen();
  const [f, setF] = useState({
    title: initial?.title ?? '',
    body: initial?.body ?? '',
    summary: initial?.summary ?? '',
    imageUrl: initial?.imageUrl ?? '',
    coverUrl: initial?.coverUrl ?? '',
    videoUrl: initial?.videoUrl ?? '',
    frames: initial?.frames?.length ? initial.frames.map((x) => ({ imageUrl: x.imageUrl, caption: x.caption ?? '' })) : kind === 'STORY' ? [{ imageUrl: '', caption: '' }] : [],
    linkUrl: initial?.linkUrl ?? '',
    startsAt: localTime(initial?.startsAt),
    endsAt: localTime(initial?.endsAt),
    sortOrder: String(initial?.sortOrder ?? 0),
    active: initial?.active ?? true,
  });
  const [uploading, setUploading] = useState(0);
  const article = kind === 'ARTICLE' || kind === 'GUIDE';
  const [draft, setDraft] = useState('');
  const pick = (id: string) => {
    const d = guideDraft(id);
    setDraft(id);
    if (d) setF((x) => ({ ...x, title: d.title, body: d.body }));
  };
  const save = useAccountMutation((api, body: unknown) => (initial ? api.patch(`/mobile-admin/contents/${initial.id}`, body) : api.post('/mobile-admin/contents', body)), KEYS);
  // Yeni sunucuda sıra listeden verilir: düzenleme sıraya dokunmaz, yeni içerik sona eklenir.
  const order = features ? (initial || !ORDERED.includes(kind) ? {} : { sortOrder: Math.min(nextOrder, 999) }) : { sortOrder: Number(f.sortOrder) || 0 };
  const submit = () =>
    save.mutate(
      {
        businessId,
        kind,
        title: f.title,
        body: f.body || null,
        imageUrl: f.imageUrl || null,
        ...(article ? { summary: f.summary.trim() || null } : {}),
        ...(article && features?.video ? { videoUrl: f.videoUrl || null } : {}),
        ...(kind === 'STORY' && features?.storyCover ? { coverUrl: f.coverUrl || null } : {}),
        frames: kind === 'STORY' ? f.frames.filter((x) => x.imageUrl).map((x) => ({ imageUrl: x.imageUrl, caption: x.caption || null })) : null,
        linkUrl: article ? null : f.linkUrl || null,
        startsAt: isoTime(f.startsAt, initial?.startsAt),
        endsAt: isoTime(f.endsAt, initial?.endsAt),
        ...order,
        active: f.active,
      },
      { onSuccess: onClose },
    );
  const media = { upload: !!features?.files, businessId, onBusy: (busy: boolean) => setUploading((n) => n + (busy ? 1 : -1)) };
  const length = article ? plain(f.body).length : 0;
  const missing = !f.title.trim() || (kind === 'INTRO' && !f.imageUrl) || (article && (!length || length > 30_000));
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth={article ? 'lg' : 'md'} fullScreen={narrow}>
      <DialogTitle>{initial ? t('{KIND_LABEL} düzenle', { KIND_LABEL: t(KIND_LABEL[kind]) }) : t('Yeni {tur}', { tur: t(KIND_LABEL[kind]).toLocaleLowerCase(currentLocale()) })}</DialogTitle>
      <DialogContent>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} sx={{ pt: 1 }}>
        <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
          {kind === 'GUIDE' && !initial && (
            <TextField select label={t('Hazır taslak (isteğe bağlı)')} value={draft} onChange={(e) => pick(e.target.value)} helperText={draft ? t('Metin dolduruldu. İşletmenizde olmayan bir şey anlatıyorsa düzeltin.') : t('Seçince başlık ve metin dolar; yazdıklarınızın yerine geçer.')}>
              {GUIDE_DRAFTS.map((d) => <MenuItem key={d.id} value={d.id} sx={touch}>{t(d.title)}</MenuItem>)}
            </TextField>
          )}
          <TextField required label={t('Başlık')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          {article && <TextField label={t('Kısa özet (isteğe bağlı)')} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} helperText={kind === 'GUIDE' ? t('Listede başlığın altında görünür.') : t('Listede başlığın altında görünür. Boşsa yazının başı gösterilir.')} slotProps={{ htmlInput: { maxLength: 300 } }} />}
          {article ? (
            <RichTextField key={draft} label={kind === 'GUIDE' ? t('Anlatım') : t('Yazı')} initial={draft ? f.body : initial?.body ?? ''} onChange={(body) => setF((x) => ({ ...x, body }))} error={length > 30_000} helperText={length > 30_000 ? t('Yazı çok uzun: {n} karakter. En çok 30.000 karakter yazın.', { n: fmtNumber(length) }) : undefined} />
          ) : kind !== 'SLIDER' && (
            <TextField label={t('Metin')} multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 600 } }} />
          )}
          {kind === 'STORY' ? (
            <>
              {features?.storyCover && <AppImageField {...media} label={t('Kapak görseli (isteğe bağlı)')} value={f.coverUrl} onChange={(v) => setF((x) => ({ ...x, coverUrl: v }))} helperText={t('Üst şeritteki daire. Boşsa ilk kare gösterilir.')} />}
              {f.frames.map((fr, i) => (
                <SectionCard key={i} title={t('Kare {n}', { n: i + 1 })} padding={1.5}>
                  <Stack spacing={1}>
                    <AppImageField {...media} label={t('Görsel')} value={fr.imageUrl} onChange={(v) => setF((x) => ({ ...x, frames: x.frames.map((y, j) => (j === i ? { ...y, imageUrl: v } : y)) }))} />
                    <TextField size="small" label={t('Kare yazısı')} value={fr.caption} onChange={(e) => setF({ ...f, frames: f.frames.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) })} slotProps={{ htmlInput: { maxLength: 140 } }} />
                    {f.frames.length > 1 && <Button color="error" sx={touch} disabled={uploading > 0} onClick={() => setF({ ...f, frames: f.frames.filter((_, j) => j !== i) })}>{t('Kareyi kaldır')}</Button>}
                  </Stack>
                </SectionCard>
              ))}
              {f.frames.length < 10 && <Button sx={touch} onClick={() => setF({ ...f, frames: [...f.frames, { imageUrl: '', caption: '' }] })}>{t('Kare ekle')}</Button>}
            </>
          ) : (
            <AppImageField {...media} label={t('Görsel')} value={f.imageUrl} onChange={(v) => setF((x) => ({ ...x, imageUrl: v }))} />
          )}
          {article && features?.video && <AppVideoField businessId={businessId} onBusy={media.onBusy} value={f.videoUrl} onChange={(v) => setF((x) => ({ ...x, videoUrl: v }))} />}
          {!article && <TextField label={t('Bağlantı (isteğe bağlı)')} placeholder={t('https://… ya da /menu')} value={f.linkUrl} onChange={(e) => setF({ ...f, linkUrl: e.target.value })} />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="datetime-local" label={kind === 'ARTICLE' ? t('Yayın tarihi') : t('Yayın başlangıcı')} value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} helperText={kind === 'ARTICLE' ? t('Boşsa hemen yayınlanır.') : undefined} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            <TextField type="datetime-local" label={t('Yayın bitişi')} value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
          </Stack>
          {!features && kind !== 'POPUP' && <TextField type="number" label={t('Sıra')} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} />}
          <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label={kind === 'POPUP' ? t('Yayında (diğer duyuru kapanır)') : t('Yayında')} />
          <ErrorAlert error={save.error} />
        </Stack>
        <Box sx={{ width: { md: 300 }, flexShrink: 0 }}>
          <Box sx={{ position: { md: 'sticky' }, top: 0 }}><ContentPreview kind={kind} business={business} f={f} /></Box>
        </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button sx={touch} disabled={save.isPending} onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" sx={touch} onClick={submit} disabled={missing || uploading > 0 || save.isPending}>{save.isPending ? t('Kaydediliyor…') : t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Bir türün listesi: tutamaçla ya da oklarla sıralanır. */
function ContentRows({ kind, rows, canOrder, onOrder, onEdit, onRemove }: { kind: ContentKind; rows: Content[]; canOrder: boolean; onOrder(ids: string[]): Promise<unknown>; onEdit(r: Content): void; onRemove(r: Content): void }) {
  const now = Date.now();
  const state = (c: Content): [string, boolean] => (!c.active ? [t('Kapalı|anahtar'), false] : c.startsAt && new Date(c.startsAt).getTime() > now ? [t('Bekliyor'), false] : c.endsAt && new Date(c.endsAt).getTime() <= now ? [t('Süresi doldu'), false] : [t('Yayında'), true]);
  const counted = kind === 'STORY' || kind === 'POPUP';
  const orderable = canOrder && rows.length > 1;
  const [saving, setSaving] = useState(false);
  const order = (ids: string[]) => { setSaving(true); return onOrder(ids).finally(() => setSaving(false)); };
  const sort = useSortable({ items: rows, getId: (r) => r.id, getLabel: (r) => r.title, onReorder: order, disabled: !orderable || saving });
  const shift = (i: number, by: number) => {
    const ids = rows.map((x) => x.id);
    ids.splice(i + by, 0, ...ids.splice(i, 1));
    void order(ids).catch(() => undefined);
  };
  const badge = (r: Content) => <StatusBadge status={state(r)[1] ? 'ontrack' : 'info'} label={state(r)[0]} />;
  const period = (r: Content) => `${r.startsAt ? fmtDateTime(r.startsAt) : t('hemen')} – ${r.endsAt ? fmtDateTime(r.endsAt) : t('süresiz')}`;
  const name = (r: Content) => r.title + (kind === 'STORY' ? t(' · {n} kare', { n: fmtNumber(r.frames?.length ?? 0) }) : '');
  const actions = (r: Content, i: number, handle?: boolean) => (
    <>
      {orderable && (
        <>
          {handle && sort.handle(r)}
          <IconButton sx={{ width: 44, height: 44 }} disabled={saving || i === 0} aria-label={t('{ad}: yukarı taşı', { ad: r.title })} onClick={() => shift(i, -1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
          <IconButton sx={{ width: 44, height: 44 }} disabled={saving || i === rows.length - 1} aria-label={t('{ad}: aşağı taşı', { ad: r.title })} onClick={() => shift(i, 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
        </>
      )}
      <Button sx={touch} aria-label={t('{ad}: düzenle', { ad: r.title })} onClick={() => onEdit(r)}>{t('Düzenle')}</Button>
      <Button color="error" sx={touch} aria-label={t('{ad}: sil', { ad: r.title })} onClick={() => onRemove(r)}>{t('Sil')}</Button>
    </>
  );
  const label = t('{KIND_LABEL} listesi', { KIND_LABEL: t(KIND_LABEL[kind]) });
  return (
    <>
      <ResponsiveTable label={label} rows={sort.ordered} rowKey={(r) => r.id} card={(r, i) => ({ title: name(r), badge: badge(r), row: orderable ? sort.rowProps(r) : undefined, fields: [counted && { label: t('Görüntülenme'), value: fmtNumber(r.viewCount) }, { label: t('Yayın'), value: period(r) }], actions: actions(r, i, true) })}>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>{t('Başlık')}</TableCell>
              <TableCell>{t('Durum')}</TableCell>
              <TableCell>{t('Yayın')}</TableCell>
              {counted && <TableCell align="right">{t('Görüntülenme')}</TableCell>}
              <TableCell align="right">{t('İşlem|eylem')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {sort.ordered.map((r, i) => (
              <TableRow key={r.id} {...(orderable ? sort.rowProps(r) : {})} sx={draggingSx}>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{orderable && sort.handle(r)}{name(r)}</TableCell>
                <TableCell>{badge(r)}</TableCell>
                <TableCell>{period(r)}</TableCell>
                {counted && <TableCell align="right">{fmtNumber(r.viewCount)}</TableCell>}
                <TableCell align="right" sx={{ whiteSpace: { md: 'nowrap' } }}>{actions(r, i)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ResponsiveTable>
      {orderable && sort.live}
    </>
  );
}

export function ContentsTab({ businessId, data }: { businessId: string; data: Overview }) {
  const [edit, setEdit] = useState<{ kind: ContentKind; item: Content | null } | null>(null);
  const [removing, setRemoving] = useState<Content | null>(null);
  const del = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/contents/${id}?businessId=${businessId}`), KEYS);
  const sort = useAccountMutation(async (api, v: { kind: ContentKind; ids: string[] }) => api.put('/mobile-admin/contents/order', { businessId, ...v }), KEYS);
  const f = data.features;
  const kinds: ContentKind[] = [...(f?.intro ? ['INTRO' as const] : []), 'STORY', 'SLIDER', 'POPUP', ...(f?.articles ? ['ARTICLE' as const] : []), ...(f?.guides ? ['GUIDE' as const] : [])];
  const listOf = (kind: ContentKind) => (kind === 'INTRO' ? data.intro ?? [] : kind === 'ARTICLE' ? data.articles ?? [] : kind === 'GUIDE' ? data.guides ?? [] : data.contents.filter((c) => c.kind === kind));
  return (
    <Stack spacing={2} data-tour="k-mobil-icerik">
      <ErrorAlert error={sort.error} />
      {kinds.map((kind) => {
        const rows = listOf(kind);
        const full = kind === 'INTRO' && rows.filter((r) => r.active).length >= INTRO_LIMIT;
        return (
          <SectionCard key={kind} title={t(SECTIONS[kind][0])} subtitle={t(SECTIONS[kind][1])} action={<Button variant="outlined" sx={touch} onClick={() => setEdit({ kind, item: null })}>{t('Ekle')}</Button>}>
            {full && <Alert severity="info" sx={{ mb: 1 }}>{t('5 tanıtım görseli yayında. Yenisini yayınlamak için birini kapatın.')}</Alert>}
            {rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">{t('Henüz yok.')}</Typography>
            ) : (
              <ContentRows kind={kind} rows={rows} canOrder={!!f && ORDERED.includes(kind)} onOrder={(ids) => sort.mutateAsync({ kind, ids })} onEdit={(item) => setEdit({ kind, item })} onRemove={(r) => { del.reset(); setRemoving(r); }} />
            )}
          </SectionCard>
        );
      })}
      {edit && <ContentDialog businessId={businessId} business={data.business} kind={edit.kind} initial={edit.item} features={f} nextOrder={Math.max(-1, ...listOf(edit.kind).map((x) => x.sortOrder)) + 1} onClose={() => setEdit(null)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('İçerik silinsin mi?')}
        text={removing ? t('"{ad}" uygulamadan kalkar ve geri alınamaz. Geçici olarak gizlemek için düzenleyip yayından kaldırabilirsiniz.', { ad: removing.title }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={del.isPending}
        error={del.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && del.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Stack>
  );
}
