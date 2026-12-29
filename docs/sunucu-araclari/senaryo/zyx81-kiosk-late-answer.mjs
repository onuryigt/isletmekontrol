/** Kiosk: önceki misafirin geç dönen "hizmet dışı" yanıtı yeni misafirin sepetini silmez (#597). */
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true };
export default { name: 'zyx81', title: 'Kioskta geç yanıt', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId, businessId } = s.owner; await api.put('/modules/QR', { enabled: true });
  await api.post(`/pos/delivery/${branchId}/menu`, QR); await api.put(`/pos/delivery/${branchId}/kiosk`, { askPlace: false, idleSeconds: 15, callNumber: 'OFF' });
  const prof = await api.post('/pos/terminal-profiles', { businessId, name: 'Kiosk', role: 'KIOSK' }); const term = await newTerminal(s.owner, 'K'); await api.patch('/pos/terminals/' + term.id, { profileId: prof.id });
  const { page: p, context } = await t.newDevice('K', { contextOptions: { viewport: { width: 1080, height: 1920 } } }); p.setDefaultTimeout(9000); await p.setViewportSize({ width: 1080, height: 1920 }); await pair(p, term.code).catch(() => {});
  let tut = true, birak; const bekle = new Promise((r) => { birak = r; }); await context.route(/kiosk\/order(\?|$)/, async (r) => { if (!tut) return r.continue(); tut = false; await bekle; await r.fulfill({ status: 403, contentType: 'application/json', body: '{"statusCode":403,"code":"POS_KIOSK_OUT_OF_SERVICE","message":"Hizmet dışı."}' }); });
  await p.reload(); const B = (n) => p.getByRole('button', { name: n, exact: false }); const yaz = async (n) => t.log(n + ': ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').replace('Alçak ekran Büyük yazı ', '').slice(0, 200));
  const ekle = async (ad) => { await B('Siparişe başla').waitFor({ timeout: 40000 }); await B('Siparişe başla').click(); await sleep(500); if (await B(/Bütün menü/).count()) await B(/Bütün menü/).first().click(); await B(new RegExp(ad + ' · Sepete ekle')).first().click(); await sleep(1300); };
  await ekle('Çay'); await B('Siparişi gönder').click(); await sleep(1000); await yaz('ilk misafir, yanıt yok'); await ekle('Tost'); await yaz('ikinci misafir'); birak(); await sleep(1500); await yaz('eski yanıt geldi'); t.log('sepet ' + (await p.locator('.basket').innerText().catch(() => 'YOK')).replace(/\s+/g, ' ')); await B('Siparişi gönder').click().catch((e) => t.log('gönderilemedi ' + e.message.slice(0, 80))); await sleep(2000); t.log(JSON.stringify(await sql('SELECT l.name, k.total FROM pos_ticket_lines l JOIN pos_tickets k ON k.id=l.ticket_id WHERE k.branch_id=$1', [branchId])));
} };
