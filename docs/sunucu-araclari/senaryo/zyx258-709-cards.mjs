/** #709: abonelikte birden çok kart: ekle, seç, sil, sınır, bekleyen yenileme, çift dokunuş. EN */
import { sleep } from '../lib/pos.mjs'; import { ownerApi } from '../lib/http.mjs'; import { seed, PASSWORD } from '../lib/seed.mjs'; import { sql } from '../lib/db.mjs';
export default { name: 'zyx258', title: '#709 kartlar', timeoutMs: 200_000, async run(t) {
  const EN = +(process.env.EN || 1366), J = JSON.stringify, W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`; const s = await seed(), { owner } = s, api = ownerApi(owner), A = owner.accountId;
  await sql(`UPDATE accounts SET trial_ends_at = now() - interval '1 minute' WHERE id='${A}'`);
  await api.put('/billing/profile', { partyType: 'INDIVIDUAL', name: 'Deneme Kişi', taxId: '10000000146', address: 'Örnek Sok. 1', city: 'İstanbul', email: 'fatura@ornek.test' });
  t.log('abone ' + J(await api.post('/billing/checkout', { branches: 1, period: 'MONTHLY' })));
  const ad = async (n) => sql(`UPDATE subscriptions SET payment_method_label='Visa •••• ${n}' WHERE account_id='${A}'`);
  const db = async () => J({ s: (await sql(`SELECT payment_method_label l,status FROM subscriptions WHERE account_id='${A}'`))[0], k: (await sql(`SELECT label FROM billing_cards WHERE account_id='${A}' ORDER BY created_at`)).map((x) => x.label), o: (await sql(`SELECT kind,status,total_kurus FROM payments WHERE account_id='${A}' ORDER BY created_at`)).map((x) => Object.values(x).join(':')) });
  await ad(1111);
  const { page: p } = await t.newDevice('sahip', { contextOptions: { viewport: { width: EN, height: EN < 600 ? 800 : 768 } } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('HATA ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) t.log('kötü ' + r.status() + ' ' + new URL(r.url()).pathname); });
  await p.goto(W + '/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(4000); await p.keyboard.press('Escape'); await sleep(500); await p.keyboard.press('Escape');
  const git = async () => { await p.goto(W + '/panel/abonelik'); await sleep(2500); };
  const kart = async () => (await p.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(0, 700); const d = () => p.getByRole('dialog').last(); const foto = (n) => p.screenshot({ path: `${process.env.FOTO || '/tmp'}/zyx258-${n}-${EN}.png` });
  const uyari = async () => J(await p.getByRole('alert').allInnerTexts());
  await git(); t.log('ilk ' + await kart());
  await p.getByRole('button', { name: 'Kart ekle' }).dblclick(); await sleep(700); t.log('ekle penceresi ' + (await d().innerText()).replace(/\s+/g, ' ')); await d().getByRole('button', { name: 'Devam et' }).dblclick(); await sleep(2500); t.log('eklenince ' + await uyari() + ' ' + await db());
  await ad(2222); await git(); t.log('iki kart ' + await kart()); await foto('iki');
  await p.getByRole('button', { name: 'Visa •••• 1111: bu kartı kullan' }).dblclick(); await sleep(700); t.log('pencere açık ' + await p.getByRole('dialog').count() + ' ' + await db()); await d().getByRole('button', { name: 'Bu kartı kullan' }).dblclick(); await sleep(2500); t.log('seçilince ' + await uyari() + ' ' + await db());
  await sql(`UPDATE subscriptions SET current_period_start=now()-interval '31 days', current_period_end=now()-interval '1 hour', status='PAST_DUE', last_renewal_attempt_at=now()-interval '5 minutes' WHERE account_id='${A}'`);
  await git(); t.log('ödeme alınamadı ' + await kart()); await p.getByRole('button', { name: 'Visa •••• 2222: bu kartı kullan' }).click(); await sleep(600); t.log('pencere ' + (await d().innerText()).replace(/\s+/g, ' ')); await d().getByRole('button', { name: 'Bu kartı kullan' }).dblclick(); await sleep(3500); t.log('yenileme ' + await uyari() + ' ' + await db());
  for (const n of [3333, 4444, 5555]) { await api.post('/billing/card'); await ad(n); } await git(); t.log('beş kart ' + await kart()); await foto('bes');
  t.log('altıncı ' + await api.post('/billing/card').then((r) => 'OLDU ' + J(r), (e) => String(e.message).slice(0, 200)));
  await p.getByRole('button', { name: 'Visa •••• 1111: sil' }).dblclick(); await sleep(700); t.log('sil penceresi ' + (await d().innerText()).replace(/\s+/g, ' ') + ' ' + await db()); await d().getByRole('button', { name: 'Sil' }).dblclick(); await sleep(2500); t.log('silinince ' + await uyari() + ' ' + await db() + ' ekle açık mı ' + await p.getByRole('button', { name: 'Kart ekle' }).isEnabled());
  await sql(`UPDATE subscriptions SET current_period_start=now()-interval '60 days', current_period_end=now()-interval '20 days', status='CANCELED' WHERE account_id='${A}'`); await sql(`UPDATE accounts SET access_ends_at=now()-interval '10 days' WHERE id='${A}'`); await git(); t.log('bitince ' + J({ kullan: await p.getByRole('button', { name: /bu kartı kullan/ }).count(), sil: await p.getByRole('button', { name: /^Visa.*: sil$/ }).count() })); await p.getByRole('button', { name: 'Visa •••• 2222: sil' }).click(); await sleep(600); await d().getByRole('button', { name: 'Sil' }).click(); await sleep(2000); t.log('bitince silme ' + await uyari() + ' ' + await db());
  t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
