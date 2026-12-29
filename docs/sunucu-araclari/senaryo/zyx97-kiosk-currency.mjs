/** Avrolu işletmede kiosk, QR menü, üye puanı, kasada kalan ve iade aynı birimde mi (#615). BIRIM=USD */
import { readFileSync } from 'node:fs';
import * as P from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export default { name: 'zyx97', title: 'Avrolu işletmede kiosk, QR menü ve puan', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner); const O = process.env.OUT; const biz = owner.businessId, br = owner.branchId;
  t.log('yeni hesapta açık modüller ' + JSON.stringify(await sql('SELECT module m, enabled e FROM account_modules WHERE account_id=$1 ORDER BY 1', [owner.accountId])));
  // stok seçeneği: boş fiyat
  await sql('UPDATE businesses SET currency=$2 WHERE id=$1', [biz, process.env.BIRIM ?? 'EUR']); await api.put('/modules/QR', { enabled: true }); const uyeM = await addMudur(api, br);
  await api.put('/modules/LOYALTY', { enabled: true });
  const ph = '0532' + String(Date.now()).slice(-7);
  await api.put('/loyalty/program', { businessId: biz, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 1000 });
  const m = await api.post('/loyalty/members', { businessId: biz, name: 'Ayşe Yılmaz', phone: ph, consent: true }); await api.post(`/loyalty/members/${m.id}/adjust`, { points: 3000, note: 'açılış' });
  await api.post('/pos/payment-methods', { businessId: biz, name: 'Puan', kind: 'LOYALTY' }).catch((e) => t.log('yöntem ' + e.message.slice(0, 200)));
  await api.post(`/pos/delivery/${br}/menu`, { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true });
  await api.put(`/pos/delivery/${br}/kiosk`, { memberLogin: 'BOTH', memberSpend: true });
  const prof = await api.post('/pos/terminal-profiles', { businessId: biz, name: 'Kiosk', role: 'KIOSK' }); await api.patch('/pos/terminals/' + s.terminals[1].id, { profileId: prof.id });
  const { page } = await t.newDevice('Kiosk'); page.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const ist = []; page.on('request', (r) => { if (/kiosk\/order$/.test(r.url())) ist.push(r.postData()); }); const kod = []; page.on('response', (r) => { if (r.status() >= 400 && /kiosk/.test(r.url())) kod.push(r.status() + r.url().replace(/^.*kiosk/, ' ')); });
  await page.goto('/satis'); await sleep(1500); await page.getByLabel(/kod/i).first().fill(s.terminals[1].code).catch((e) => t.log('kod ' + e.message.slice(0, 100))); await page.keyboard.press('Enter'); await sleep(4000); await page.screenshot({ path: `${O}-zyx97-bas.png` });
  const b = (n) => page.getByRole('button', { name: n }).first(); const { page: kasa } = await t.newDevice('Kasa'); await P.pair(kasa, s.terminals[0].code).catch(() => {}); const bd = await P.deviceToken(kasa); const k = terminalApi(bd, await terminalApi(bd).login(uyeM, '8642')); await k.ensureDrawer();
  const metin = async (n) => { const x = (await page.locator('body').innerText()).replace(/\s+/g, ' '); t.log(`${n} | TL ${(x.match(/₺[\d.,]*|\bTL\b/g) ?? []).join(' ') || 'yok'} | tutar ${(x.match(/[€$]\s?[\d.,]+|[\d.,]+\s?[€$]/g) ?? []).join(' ')}` + (kod.length ? ' | AĞ ' + kod.splice(0).join(';') : '')); await page.screenshot({ path: `${O}-zyx97-${n}.png` }); };
  const gir = async () => { await b(/[Üü]ye girişi|Üye misiniz/).click(); await sleep(500); await page.getByRole('textbox', { name: 'Telefon numarası' }).first().fill(ph); await b('Kod gönder').click(); await sleep(1500); const c = [...readFileSync(process.env.APILOG, 'utf8').matchAll(/SMS \(yalnızca günlük\)[^\n]*?(\d{6})/g)].at(-1)?.[1]; await page.getByRole('textbox', { name: 'SMS kodu' }).first().fill(c); await b('Giriş yap').click(); await sleep(2000); };
  const bak = async () => JSON.stringify((await sql('SELECT balance::int b FROM loyalty_members WHERE id=$1', [m.id]))[0]) + ' ' + JSON.stringify(await sql('SELECT p.amount::int a, p.status s, m.kind k FROM pos_ticket_payments p JOIN pos_payment_methods m ON m.id=p.payment_method_id JOIN pos_tickets t ON t.id=p.ticket_id WHERE t.branch_id=$1 ORDER BY p.created_at', [br]).catch((e) => e.message));
  await b('Siparişe başla').click(); await sleep(1500); if (await page.getByRole('button', { name: /Burada yiyeceğim/ }).count()) await b(/Burada yiyeceğim/).click(); await sleep(600); if (await page.getByRole('button', { name: /Bütün menü|Tüm menü/ }).count()) await b(/Bütün menü|Tüm menü/).click(); await sleep(400); await metin('menu');
  await b(/^Tost.*[Ss]epete ekle/).click(); await sleep(1300); await gir(); await metin('giris');
  await page.getByRole('checkbox', { name: /kullan/ }).first().click(); await sleep(500); const alan = page.getByRole('textbox', { name: /Kullanılacak tutar/ }).first(); t.log('alan: ' + await alan.getAttribute('aria-label') + ' / ' + await alan.getAttribute('placeholder') + ' / ' + (await page.locator('label', { hasText: 'Kullanılacak tutar' }).first().innerText())); await alan.fill('12,50'); await b('Tutarı uygula').click(); await sleep(1500); await metin('uygula');
  await b('Siparişi gönder').click(); await sleep(2500); await metin('siparis'); t.log('istek ' + ist.map((x) => { const j = JSON.parse(x); return JSON.stringify({ a: j.loyaltyAmount, c: j.currency }); }).join(' ')); t.log('kayıt ' + await bak());
  const tk = (await sql('SELECT id FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [br]))[0].id; const g = await k.get('/pos/tickets/' + tk); const tt = g.ticket ?? g; t.log('kasada ' + JSON.stringify({ total: tt.total, paid: tt.paid, remaining: tt.remaining ?? tt.due, currency: tt.currency }));
  const nakit = (await api.get(`/pos/payment-methods?businessId=${biz}`)).methods.find((x) => x.kind === 'CASH'); await k.cmd(tk, { type: 'PAY', paymentMethodId: nakit.id, amount: 9000 - 1250, tendered: 9000 - 1250 }).catch((e) => t.log('öde ' + e.message.slice(0, 220))); await sleep(4500); await metin('odendi'); t.log('kayıt ' + await bak());
  const ln = (await sql('SELECT id FROM pos_ticket_lines WHERE ticket_id=$1', [tk]))[0].id; await k.cmd(tk, { type: 'REFUND', lines: [{ lineId: ln, quantity: 1 }], reason: 'Ürün hatalı' }).catch((e) => t.log('iade ' + e.message.slice(0, 260))); await sleep(4500); await metin('iade'); t.log('kayıt ' + await bak());
  t.log('satış ' + JSON.stringify(await sql('SELECT currency, total::int, status FROM sales WHERE branch_id=$1', [br])) + ' puan ' + JSON.stringify(await sql('SELECT kind, points::int p, amount::int a FROM loyalty_transactions WHERE member_id=$1 ORDER BY created_at', [m.id]).catch((e) => e.message)));
  const l0 = ((await api.get(`/pos/delivery/${br}`)).links ?? [])[0]; const q = await page.context().newPage(); await q.goto((l0.url ?? l0.path ?? l0.href).replace(/^https?:\/\/[^/]+/, '')); await sleep(3500); const x = (await q.locator('body').innerText()).replace(/\s+/g, ' '); t.log('QR | TL ' + ((x.match(/₺[\d.,]*|\bTL\b/g) ?? []).join(' ') || 'yok') + ' | ' + x.slice(0, 200));
}};
