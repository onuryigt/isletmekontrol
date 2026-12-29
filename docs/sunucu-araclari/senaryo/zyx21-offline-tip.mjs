/** Kesintide "Üstü kalsın" bahşişi, kısmi nakit, kesinti sürerken yenileme; dönünce tek kayıt ve kasa tutarı. */
import { sql } from '../lib/db.mjs';
import { addItem, goQuickSale, noPendingLines, sel, sleep, TEXT, until, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';
export default { name: 'zyx21', title: 'Kesintide bahşiş ve kısmi nakit', timeoutMs: 260_000, async run(t) {
  const lead = await t.apiTerminal('T-kasa', 'lead'); await lead.api.ensureDrawer();
  const { page: p, context, terminal } = await t.pairedDevice('A', 'waiter'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 180))).catch(() => {}); });
  const yaz = async (e) => t.log(e + ' ' + JSON.stringify((await p.locator('[role=dialog],[role=alert]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 330)).filter(Boolean)));
  const yaz2 = async (e) => { const s = await sql('SELECT t.number, t.status, t.total, t.tip_total tip, (SELECT json_agg(json_build_object(\'a\', p.amount, \'v\', p.tendered, \'u\', p.change, \'b\', p.tip, \'d\', p.status) ORDER BY p.created_at) FROM pos_ticket_payments p WHERE p.ticket_id=t.id) od FROM pos_tickets t WHERE t.terminal_id=$1 ORDER BY t.opened_at', [terminal.id]).catch((x) => x.message); t.log(e + ' ' + JSON.stringify(s)); };
  const shot = (n) => p.screenshot({ path: `${process.env.OUT}-zyx21-${n}.png` });
  await goQuickSale(p); await addItem(p, 'Çay'); await until(() => noPendingLines(p), { message: 'çay' }); await waitConn(p, TEXT.online, 10_000); await waitOfflineReady(p, { requireIdb: false });
  await context.setOffline(true); await waitConn(p, TEXT.offline, 8_000); await addItem(p, 'Tost');
  // 1: 110 TL için 150 verildi, üstü kalsın
  await sel.payCash(p).click(); await sleep(800); const d = sel.cashDialog(p); await d.getByRole('textbox', { name: 'Alınan nakit' }).first().fill('150'); await sleep(400); const tip = p.getByRole('checkbox', { name: /Üstü kalsın/ }); t.log('üstü kalsın seçeneği ' + await tip.count()); if (await tip.count()) await tip.check(); await sleep(400); await yaz('ödeme penceresi'); await shot('pencere');
  await d.locator('button[aria-keyshortcuts="Enter"]').last().dblclick(); await sleep(1800); await yaz('ödeme alındı'); await shot('alindi');
  const y = p.getByRole('button', { name: 'Yeni satış' }); if (await y.count()) await y.first().click(); await sleep(800);
  // 2: yeni adisyon, 90 TL, 40 kısmi; yenile; kalan 50 için 60 ver, üstü kalsın
  if (!(await p.getByRole('textbox', { name: /Ürün ara/ }).count())) await goQuickSale(p).catch(() => {}); await addItem(p, 'Tost'); await sel.payCash(p).click(); await sleep(800);
  await sel.cashDialog(p).getByRole('textbox', { name: 'Alınan nakit' }).first().fill('40'); await sleep(400); await yaz('kısmi pencere'); const kis = p.getByRole('button', { name: /al, kalanı bırak/ }); t.log('kısmi düğmesi ' + await kis.count()); if (await kis.count()) await kis.click(); else await p.keyboard.press('Escape'); await sleep(1500); await yaz('kısmi sonrası'); await shot('kismi');
  for (let i = 0; i < 2 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(700); }
  await p.reload(); await sleep(4000); await yaz('kesintide yenilendi'); await shot('yenilendi');
  if (await p.getByText('Kim satış yapıyor?').count() || await p.getByRole('button', { name: /Ali Garson/ }).count()) { const { enterPin } = await import('../lib/pos.mjs'); await enterPin(p, 'Ali Garson', '1357'); await sleep(1500); }
  if (!(await sel.payCash(p).count())) { t.log('adisyon ekranda değil: ' + (await p.locator('main,body').first().innerText()).replace(/\s+/g, ' ').slice(0, 400)); }
  else { await sel.payCash(p).click(); await sleep(800); await yaz('kalan pencere'); await sel.cashDialog(p).getByRole('textbox', { name: 'Alınan nakit' }).first().fill('60'); await sleep(400); const k = p.getByRole('checkbox', { name: /Üstü kalsın/ }); if (await k.count()) await k.check(); await sleep(300); await sel.cashDialog(p).locator('button[aria-keyshortcuts="Enter"]').last().click(); await sleep(1800); await yaz('kalan alındı'); }
  await context.setOffline(false); await waitBackOnline(p).catch((e) => t.log('dönüş ' + e.message.slice(0, 100))); await waitQueueDrained(p).catch((e) => t.log('kuyruk ' + e.message.slice(0, 100))); await sleep(3000); await yaz2('sunucuda'); await yaz('sonda'); await shot('son');
  const g = await lead.api.get('/pos/day-end').catch((e) => ({ hata: e.message })); t.log('kasa beklenen ' + JSON.stringify(g.expected ?? g.system ?? g.control ?? g.hata).slice(0, 500));
} };
