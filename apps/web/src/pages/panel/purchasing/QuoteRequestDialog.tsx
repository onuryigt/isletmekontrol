/**
 * Tedarikçilerden fiyat teklifi isteme: ürünler ve tedarikçiler seçilir, hazır
 * ileti ve doldurulacak dosya çıkar. Sistem kendisi ileti göndermez. Dosyada ve
 * iletide şimdiki fiyatlar yazmaz; gelen dosya "Dosyadan al" ile yüklenir.
 */
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/Download';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel, FormGroup, FormLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDate } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { fmtQty, parseQty, stockQs, useProductLookup } from '../../../lib/stock';
import { whatsappLink } from '../../../lib/whatsapp';
import { DayField, ProductPicker, QtyField, todayKey } from '../stock/common';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

/** Ürün kimlikleri adrese yazıldığı için liste kısa tutulur. */
const MAX_LINES = 100;
/** Bundan uzun e-posta bağlantısını bazı posta programları açmaz. */
const MAX_MAILTO = 1900;

interface QuoteLine {
  key: number;
  productId: string;
  qty: string;
}
let seq = 0;
const newLine = (): QuoteLine => ({ key: ++seq, productId: '', qty: '' });

export const quoteMailto = (to: string, subject: string, body: string) => {
  const link = (text: string) => `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}${text ? `&body=${encodeURIComponent(text)}` : ''}`;
  const full = link(body.replace(/\r?\n/g, '\r\n'));
  return full.length <= MAX_MAILTO ? { href: full, bodyIncluded: true } : { href: link(''), bodyIncluded: false };
};

export function QuoteRequestDialog({ ctx, businesses, onClose }: { ctx: PurchasingCtx; businesses: { id: string; name: string }[]; onClose(): void }) {
  const { api } = useSession();
  const [businessId, setBusinessId] = useState(businesses.length === 1 ? businesses[0].id : businesses.some((b) => b.id === ctx.businessId) ? ctx.businessId! : '');
  const [lines, setLines] = useState<QuoteLine[]>(() => [newLine()]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [due, setDue] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ subject: string; body: string; productIds: string[] } | null>(null);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [fileError, setFileError] = useState<unknown>(null);
  const lookup = useProductLookup(businessId || undefined, !!businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const suppliers = ctx.meta.suppliers.filter((s) => s.businessId === businessId);
  const picked = suppliers.filter((s) => chosen.includes(s.id));
  const unitOf = (id: string) => {
    const p = products.find((x) => x.id === id);
    return p ? (units.find((u) => u.id === (p.displayUnitId ?? p.unitId))?.abbreviation ?? '') : '';
  };
  const set = (key: number, patch: Partial<QuoteLine>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const prepare = () => {
    setFormError(null);
    if (!businessId) return setFormError(t('İşletmeyi seçin.'));
    const filled = lines.filter((l) => l.productId || l.qty.trim());
    if (!filled.length) return setFormError(t('En az bir ürün ekleyin.'));
    const rows: string[] = [];
    const seen = new Set<string>();
    for (const [n, l] of filled.entries()) {
      const product = products.find((p) => p.id === l.productId);
      if (!product) return setFormError(t('{sira}. satırda ürün seçin.', { sira: n + 1 }));
      if (seen.has(product.id)) return setFormError(t('{sira}. satırdaki ürün listede iki kez var.', { sira: n + 1 }));
      seen.add(product.id);
      const qty = l.qty.trim() ? parseQty(l.qty) : null;
      if (l.qty.trim() && !qty) return setFormError(t('{name}: miktar geçersiz.', { name: product.name }));
      rows.push(qty ? t('- {urun}: yaklaşık {miktar} {birim}', { urun: product.name, miktar: fmtQty(qty), birim: unitOf(product.id) }) : `- ${product.name} (${unitOf(product.id)})`);
    }
    if (!picked.length) return setFormError(t('En az bir tedarikçi seçin.'));
    if (due && due < todayKey()) return setFormError(t('Son yanıt günü geçmişte olamaz.'));
    const business = businesses.find((b) => b.id === businessId)?.name ?? '';
    const body = [
      t('Merhaba,'),
      t('Aşağıdaki ürünler için KDV hariç birim fiyatınızı rica ederiz:'),
      rows.join('\n'),
      due ? t('Yanıtınızı {tarih} gününe kadar bekliyoruz.', { tarih: fmtDate(due) }) : '',
      t('Ekte dosya varsa fiyat sütununu doldurup geri göndermeniz yeterlidir.'),
      business,
    ];
    setCopied(null);
    setMessage({ subject: t('{isletme}: fiyat teklifi isteği', { isletme: business }), body: body.filter(Boolean).join('\n\n'), productIds: [...seen] });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message!.body);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };
  const download = async () => {
    setFileError(null);
    try {
      const file = await api.download(`/purchasing/prices/template${stockQs({ businessId, supplierId: picked[0].id, format: 'xlsx', productIds: message!.productIds.join(','), blank: 'true' })}`, 'fiyat-teklifi.xlsx');
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setFileError(e);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="teklif-iste">
      <DialogTitle id="teklif-iste">{t('Fiyat teklifi iste')}</DialogTitle>
      {message ? (
        <>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity="info">{t('Sistem ileti göndermez. Dosyayı indirin, iletiyi kendi e-postanızdan ya da mesaj uygulamanızdan gönderin. Tedarikçinin doldurduğu dosyayı "Dosyadan al" ile yükleyince fiyatlar karşılaştırmaya girer.')}</Alert>
              <TextField size="small" label={t('Konu')} value={message.subject} onChange={(e) => setMessage({ ...message, subject: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
              <TextField size="small" label={t('İleti metni')} value={message.body} onChange={(e) => { setMessage({ ...message, body: e.target.value }); setCopied(null); }} multiline minRows={6} maxRows={14} />
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => void copy()}>
                  {t('Metni kopyala')}
                </Button>
                <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download()}>
                  {t('Doldurulacak dosyayı indir')}
                </Button>
              </Stack>
              {copied === 'ok' && <Alert severity="success">{t('Metin panoya kopyalandı.')}</Alert>}
              {copied === 'fail' && <Alert severity="warning">{t('Kopyalanamadı; metni seçip elle kopyalayın.')}</Alert>}
              <ErrorAlert error={fileError} />
              <Box component="ul" aria-label={t('Teklif istenecek tedarikçiler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {picked.map((s) => {
                  const wa = whatsappLink(s.phone, `${message.subject}\n\n${message.body}`);
                  const mail = s.email ? quoteMailto(s.email, message.subject, message.body) : null;
                  return (
                    <Stack component="li" key={s.id} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                          {s.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                          {[s.email ?? t('Tedarikçinin e-posta adresi kayıtlı değil'), wa.number ? s.phone : t('WhatsApp için telefonu kayıtlı değil')].join(' · ')}
                          {mail && !mail.bodyIncluded ? ` · ${t('Metin uzun; kopyalayıp e-postaya yapıştırın.')}` : ''}
                          {wa.number && !wa.textIncluded ? ` · ${t('Metin uzun; kopyalayıp yazışmaya yapıştırın.')}` : ''}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                        {wa.number && (
                          <Button component="a" href={wa.href} target="_blank" rel="noopener noreferrer" startIcon={<WhatsAppIcon />} aria-label={t("{ad} için WhatsApp'ta aç", { ad: s.name })}>
                            {t("WhatsApp'ta aç")}
                          </Button>
                        )}
                        {mail && (
                          <Button component="a" href={mail.href} startIcon={<MailOutlineIcon />} aria-label={t('{ad} için e-posta aç', { ad: s.name })}>
                            {t('E-posta aç')}
                          </Button>
                        )}
                      </Stack>
                    </Stack>
                  );
                })}
              </Box>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setMessage(null)}>{t('Geri')}</Button>
            <Button variant="contained" onClick={onClose}>
              {t('Kapat')}
            </Button>
          </DialogActions>
        </>
      ) : (
        <>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {businesses.length > 1 && (
                <TextField
                  select
                  size="small"
                  label={t('İşletme')}
                  value={businessId}
                  onChange={(e) => {
                    setBusinessId(e.target.value);
                    setChosen([]);
                    setLines([newLine()]);
                  }}
                >
                  {businesses.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              {lookup.isError ? (
                <ErrorAlert error={lookup.error} onRetry={() => void lookup.refetch()} />
              ) : businessId && lookup.isPending ? (
                <Loading label={t('Ürünler yükleniyor')} rows={1} />
              ) : (
                lines.map((l, n) => (
                  <Box key={l.key} role="group" aria-label={t('{sira}. satır', { sira: n + 1 })} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr auto', sm: '2fr 1fr auto' }, alignItems: 'start' }}>
                    <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
                      <ProductPicker fullWidth label={t('{sira}. ürün', { sira: n + 1 })} products={products} value={l.productId} onChange={(p) => set(l.key, { productId: p?.id ?? '' })} />
                    </Box>
                    <QtyField fullWidth label={t('Yaklaşık miktar')} value={l.qty} unit={unitOf(l.productId)} onChange={(qty) => set(l.key, { qty })} />
                    <IconButton sx={{ width: 44, height: 44 }} aria-label={t('{sira}. satırı sil', { sira: n + 1 })} disabled={lines.length < 2} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}>
                      <DeleteOutlineIcon />
                    </IconButton>
                  </Box>
                ))
              )}
              <Box>
                <Button startIcon={<AddIcon />} disabled={!businessId || lines.length >= MAX_LINES} onClick={() => setLines((all) => [...all, newLine()])}>
                  {t('Satır ekle')}
                </Button>
              </Box>
              {businessId && (
                <FormControl component="fieldset">
                  <FormLabel component="legend">{t('Tedarikçiler')}</FormLabel>
                  {suppliers.length ? (
                    <FormGroup sx={{ maxHeight: 260, overflowY: 'auto', flexWrap: 'nowrap' }}>
                      {suppliers.map((s) => (
                        <FormControlLabel
                          key={s.id}
                          sx={{ minHeight: 44, mx: 0 }}
                          control={<Checkbox checked={chosen.includes(s.id)} onChange={(e) => setChosen((all) => (e.target.checked ? [...all, s.id] : all.filter((x) => x !== s.id)))} />}
                          label={s.name}
                        />
                      ))}
                    </FormGroup>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      {t('Bu işletmede tedarikçi yok. Önce tedarikçiyi cari kartlara ekleyin.')}
                    </Typography>
                  )}
                </FormControl>
              )}
              <DayField label={t('Son yanıt günü (isteğe bağlı)')} value={due} onChange={setDue} min={todayKey()} fullWidth />
              {formError && <Alert severity="warning">{formError}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Vazgeç')}</Button>
            <Button variant="contained" onClick={prepare}>
              {t('İletiyi hazırla')}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
