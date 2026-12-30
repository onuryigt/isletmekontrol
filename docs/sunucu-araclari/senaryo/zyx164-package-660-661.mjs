/** #660 telefonda uzun tablo (günlük özet, şube açma) ve #661 üyenin hediye kartı + hareketleri. YALNIZ=tablo|uye EN=390 */
import { randomUUID } from 'node:crypto';
import { sleep, pair } from '../lib/pos.mjs';
import { deviceToken } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx164', title: '#660 tablo, #661 üye hareketleri', timeoutMs: 280_000, async run(t) {
  const EN = Number(process.env.EN ?? 390), O = process.env.OUT, Y = process.env.YALNIZ; const s = await seed(); const api = ownerApi(s.owner); const B = s.owner.businessId;
  for (const m of ['LOYALTY', 'FINANCE']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log(e.message.slice(0, 120)));
  const { page: p } = await t.newDevice('P' + EN, { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) t.log(`yanıt ${r.status()} ${r.url().split('/api')[1].slice(0, 100)}`); });
  const gir = async () => { await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); };
  const git = async (u) => { await p.goto(u); await sleep(3500); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 700 }).catch(() => {}); };
  const m = p.locator('main').last(); const yazi = async (n = 900) => (await m.innerText()).replace(/\s+/g, ' ').slice(0, n);
  if (Y !== 'uye') {
    for (const ad of ['Kadıköy', 'Moda']) await api.post('/branches', { businessId: B, name: ad }).catch((e) => t.log('şube ' + e.message.slice(0, 160)));
    await gir(); await git('/panel/finans/raporlar'); t.log('rapor: ' + await yazi(500));
    const gun = (n) => { const d = new Date(Date.now() + 3 * 3600e3 - n * 864e5); return d.toISOString().slice(0, 10); };
    const alan = m.locator('input[type=date]'); t.log('tarih alanı ' + await alan.count());
    await m.getByRole('button', { name: /^Süzgeçler/ }).first().click().catch(() => {}); await sleep(600);
    if (await alan.count() >= 2) { await alan.nth(0).fill(gun(17)); await alan.nth(1).fill(gun(0)); await sleep(1500); await p.screenshot({ path: `${O}-zyx164-suzgec-${EN}.png` }); for (const b of await p.getByRole('button', { name: /^(Uygula|Tamam|Kapat|Göster.*)$/ }).all()) if (await b.isVisible()) { t.log('kapatan ' + await b.innerText()); await b.click(); break; } await sleep(2000); t.log('süzgeç düğmesi: ' + (await m.getByRole('button', { name: /Süzgeç/ }).allInnerTexts())); }
    const satir = () => m.getByRole('table', { name: 'Günlük işletme özeti' }).locator('tbody > tr').evaluateAll((r) => ({ hepsi: r.length, gorunen: r.filter((x) => x.getClientRects().length).length, son: r.filter((x) => x.getClientRects().length).at(-1)?.innerText.replace(/\s+/g, ' ').slice(0, 60) }));
    t.log('satır ' + JSON.stringify(await satir())); const dg = m.getByRole('button', { name: /şube kırılımı/ }); t.log('düğme ' + await dg.count());
    const h = dg.nth(await dg.count() - 2); const ad = await h.getAttribute('aria-label'); await h.click(); await sleep(1200); t.log('açılan ' + ad + ' → ' + JSON.stringify(await satir()) + ' düğme görünür mü ' + await h.isVisible() + ' daha ' + await m.getByRole('button', { name: /Daha fazla/ }).allInnerTexts());
    await p.screenshot({ path: `${O}-zyx164-tablo-${EN}.png`, fullPage: true });
  }
  if (Y !== 'tablo') {
    const g = await api.post('/finance/gift-cards/groups', { businessId: B, name: 'Üye kartı', loadBonusBp: 1000 }); const gid = g.id ?? g.group?.id;
    const u = await api.post('/loyalty/members', { businessId: B, name: 'Ayşe Üye', phone: '05321112233', consent: true, branchId: s.owner.branchId }).catch((e) => t.log('üye ' + e.message.slice(0, 300))); const uid = u?.id ?? u?.member?.id; t.log('üye ' + uid + ' ' + JSON.stringify(u).slice(0, 200));
    if (Y === 'uye') await gir(); await git('/panel/sadakat/uyeler'); await m.getByRole('button', { name: /^Aç$|Ayşe/ }).first().click(); await sleep(2500); const d = p.getByRole('dialog').last(); const dt = async () => (await ((await d.count()) ? d : m).innerText()).replace(/\s+/g, ' ').slice(0, 1500); t.log('üye kartı: ' + await dt()); await p.screenshot({ path: `${O}-zyx164-uye-${EN}.png` });
    await p.getByRole('button', { name: /[Kk]art(ı)? aç/ }).first().click({ timeout: 4000 }).catch((e) => t.log('kart aç yok ' + e.message.slice(0, 80))); await sleep(2000); t.log('sonra: ' + await dt()); await p.screenshot({ path: `${O}-zyx164-kart-${EN}.png` });
    const kart = (await api.get(`/finance/gift-cards/cards?businessId=${B}`)); t.log('kartlar ' + JSON.stringify(kart).slice(0, 500));
    const { page: k } = await t.newDevice('K'); await pair(k, s.terminals[0].code).catch(() => {}); await sleep(1500); const cih = await deviceToken(k); const te = await terminalApi(cih).login(s.staff.lead.membershipId, s.staff.lead.pin); const T = terminalApi(cih, te); await T.ensureDrawer().catch((e) => t.log('kasa ' + e.message.slice(0, 200)));
    const cid = (kart.items ?? kart.cards ?? kart)[0]?.id; for (let i = 0; i < 5; i++) await T.post(`/pos/gift-cards/${cid}/load`, { clientRequestId: randomUUID(), amount: 10000, method: 'CASH' }).catch((e) => t.log('yük ' + e.message.slice(0, 250)));
    const f = await api.get(`/loyalty/activity?businessId=${B}&memberId=${uid}`); t.log('hareket ' + f.total + ' ' + f.items.map((x) => `${x.type}:${x.amount}→${x.balanceAfter}`).join(' | ')); const enSon = Math.max(...f.items.map((x) => x.balanceAfter ?? 0)); t.log(f.items[0]?.balanceAfter === enSon ? 'üst satır doğru (tesadüf olabilir)' : `!! ÜST SATIR BAKİYESİ ${f.items[0]?.balanceAfter}, GERÇEK ${enSon}`);
    await git(`/panel/sadakat/hareketler?gorunum=paket-kart&uye=${uid}`); t.log('sayfa: ' + await yazi(1200)); await p.screenshot({ path: `${O}-zyx164-hareket-${EN}.png`, fullPage: true }); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  }
} };
