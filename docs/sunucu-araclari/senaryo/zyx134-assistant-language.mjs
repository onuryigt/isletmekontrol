/** Aynı hazır soru Türkçe ve öteki dillerde aynı sayıları vermeli (#644). */
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx134', title: 'Asistan dillerde aynı sayı', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const m = await addMudur(api, branchId);
  for (const x of ['AI', 'STOCK', 'LOYALTY', 'FINANCE', 'QR', 'CHANNELS', 'RESERVATION', 'BONUS']) await api.put('/modules/' + x, { enabled: true }).catch(() => {});
  const { page: a } = await t.newDevice('Kasa', {}); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  const pm = (await k.get('/pos/menu/terminal')).paymentMethods; const id = (n) => s.items[n].id ?? s.items[n];
  const ind = await api.post('/pos/ops/discounts', { businessId, name: 'Memnuniyet', type: 'PERCENT', value: 1000, scope: 'ANY' }).catch((e) => { t.log('ind0 ' + e.message.slice(0, 300)); return {}; });
  for (let i = 0; i < 14; i++) { let x = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); let tk = x.ticket ?? x; const c = async (b) => { const r = await k.cmd(tk.id, { clientOpId: crypto.randomUUID(), version: tk.version, ...b }); tk = r.ticket ?? r; };
    await c({ type: 'ADD_ITEM', menuItemId: id(['Tost', 'Kahve', 'Çay'][i % 3]), quantity: 3 + i }); if (i % 4 === 1) await c({ type: 'DISCOUNT', discountId: ind.id }).catch((e) => t.log('ind ' + e.message.slice(0, 160))); if (i === 5) { await c({ type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' }).catch((e) => t.log('iptal ' + e.message.slice(0, 160))); continue; }
    await c({ type: 'PAY', paymentMethodId: pm[i % 2].id, mode: 'FULL', amount: tk.remaining ?? tk.total, ...(i % 3 ? {} : { tip: 1500 }) }).catch((e) => t.log('öde ' + e.message.slice(0, 200))); }
  await sleep(2500);
  await sql("UPDATE sales SET closed_at=closed_at-interval '8 days', opened_at=opened_at-interval '8 days' WHERE id IN (SELECT id FROM sales WHERE branch_id=$1 ORDER BY id LIMIT 4)", [branchId]).catch((e) => t.log('kaydır ' + e.message));
  const H = { authorization: 'Bearer ' + s.owner.token, 'x-account-id': s.owner.accountId, 'content-type': 'application/json', 'x-requested-with': 'isletme' };
  const ist = async (yol, lang, body) => { const r = await fetch('http://127.0.0.1:3905' + yol, { method: body ? 'POST' : 'GET', headers: { ...H, 'accept-language': lang }, body: body && JSON.stringify(body) }); const j = await r.json().catch(() => ({})); return { st: r.status, j }; };
  const oz = {}; const sorular = {}; for (const l of ['tr', 'en', 'de', 'ar']) { const o = await ist('/ai', l); if (o.st !== 200) t.log('özet ' + o.st + JSON.stringify(o.j).slice(0, 200)); sorular[l] = o.j.presets ?? []; }
  t.log('soru ' + Object.values(sorular).map((x) => x.length).join());
  const latin = (x) => x.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/[٫٬]/g, '.');
  const say = (x) => (latin(String(x)).replace(/(\d)[.,\u00a0\u202f\s](?=\d{3}(\D|$))/g, '$1').match(/\d+([.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.').replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')).sort().join(' ');
  let fark = 0, dolu = 0, ayni = 0; const hepsi = [];
  for (const q of sorular.tr) { const c = {}; for (const l of ['tr', 'en', 'de', 'ar']) { const qq = sorular[l].find((x) => x.key === q.key); const r = await ist('/ai/ask', l, { tool: q.key, text: qq?.question }); const ms = r.j.messages?.at(-1); c[l] = { st: r.st, icerik: ms?.content ?? JSON.stringify(r.j).slice(0, 150), tablo: ms?.table, data: ms?.data }; }
    if (c.tr.tablo?.rows?.length) dolu++;
    for (const l of ['en', 'de', 'ar']) { const A = c.tr, B = c[l]; const ra = (A.tablo?.rows ?? []).map((r) => say(r.join(' | '))), rb = (B.tablo?.rows ?? []).map((r) => say(r.join(' | ')));
      const ne = A.st !== B.st ? 'durum ' + A.st + '/' + B.st : JSON.stringify([...ra].sort()) !== JSON.stringify([...rb].sort()) ? 'tablo ' + JSON.stringify(A.tablo?.rows?.slice(0, 2)) + ' ≠ ' + JSON.stringify(B.tablo?.rows?.slice(0, 2)) : say(A.icerik) !== say(B.icerik) ? 'metin ' + A.icerik.slice(0, 220) + ' ≠ ' + B.icerik.slice(0, 220) : '';
      if (ne) { fark++; if (hepsi.length < 14) hepsi.push(q.key + ' ' + l + ' ' + ne); } else ayni++;
      const tk = (B.icerik + ' ' + JSON.stringify(B.tablo ?? '')).match(/[^" ,.]*[şğıİ][^" ,.]*/g); if (tk && l === 'en') oz[q.key] = [...new Set(tk)].slice(0, 4).join(); } }
  t.log(`dolu tablo ${dolu}/${sorular.tr.length}, aynı ${ayni}, farklı ${fark}`); for (const h of hepsi) t.log(h); t.log('en kalan Türkçe harfli ' + JSON.stringify(oz).slice(0, 900));
} };
