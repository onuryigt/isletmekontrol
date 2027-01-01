/** #697: kasada üyenin doğum günü, salonda bekleyen marş, 25 şubeli zincirde bir yıllık kapanış raporu (ZINCIR=1). EN KOYU=1 */
import { randomUUID } from 'node:crypto'; import { sleep, pair, enterPin, deviceToken, openTable } from '../lib/pos.mjs'; import { sql } from '../lib/db.mjs'; import { ownerApi, terminalApi } from '../lib/http.mjs'; import { seed } from '../lib/seed.mjs'; import { addMudur } from '../lib/mudur.mjs';
export default { name: 'zyx239', title: '#697 doğum günü ve marş', timeoutMs: 280_000, async run(t) {
  const O = (process.env.RESIM ?? '/tmp/u7'), EN = +(process.env.EN ?? 1366), BOY = EN < 700 ? 844 : 768, J = JSON.stringify; const s = await seed(); const api = ownerApi(s.owner), { businessId, branchId, accountId } = s.owner; const dene = async (ad, f) => { try { return await f(); } catch (e) { t.log('HATA ' + ad + ' ' + String(e.message).slice(0, 300)); } };
  const gun = (n) => new Date(Date.now() + 3 * 36e5 - n * 864e5).toISOString().slice(0, 10);
  if (process.env.ZINCIR) {
    await api.put('/modules/FINANCE', { enabled: true });
    await sql(`INSERT INTO branches SELECT (jsonb_populate_record(NULL::branches, to_jsonb(b) || jsonb_build_object('id', gen_random_uuid(), 'name', 'Şube ' || n, 'code', 'S' || n))).* FROM branches b, generate_series(1, 24) n WHERE b.id='${branchId}'`);
    await sql(`INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, counted_cash, created_by_name, updated_at) SELECT gen_random_uuid(), b.account_id, b.business_id, b.id, current_date - n, 'APPROVED', 1000, 'x', now() FROM branches b, generate_series(1, 365) n WHERE b.account_id='${accountId}'`);
    const cl = (await sql(`INSERT INTO closing_payment_lines (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), '${accountId}', '${businessId}', 'Nakit2', 'CASH', now()) RETURNING id`))[0].id;
    await sql(`INSERT INTO cash_closing_lines (id, account_id, closing_id, line_id, name, kind, declared_amount) SELECT gen_random_uuid(), account_id, id, '${cl}', 'Nakit', 'CASH', 1000 FROM cash_closings WHERE account_id='${accountId}'`);
    t.log('kapanış ' + J(await sql(`SELECT count(*) FROM cash_closings WHERE account_id='${accountId}'`)));
    for (const y of ['/finance/reports/daily', '/finance/reports/closing-expenses', '/finance/reports/cash-differences', '/finance/reports/profit', '/finance/closings', '/finance/reports/daily/export', '/finance/closings/differences']) for (const g of [30, 364]) { const t0 = performance.now(); let m = 'tamam'; try { await api.get(`${y}?businessId=${businessId}&from=${gun(g)}&to=${gun(0)}`); } catch (e) { m = String(e.message).replace(/^.*-> /, '').slice(0, 150); if (/JSON|token/.test(m)) m = 'dosya'; } t.log(`${y} ${g} gün ${Math.round(performance.now() - t0)} ms ${m}`); }
    return;
  }
  await api.put('/modules/LOYALTY', { enabled: true }); await dene('program', () => api.put('/loyalty/program', { businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 500, minSpend: 0 }));
  await api.put('/pos/print-settings', { businessId, values: { coursesEnabled: true, courseNames: ['Başlangıç', 'Ana yemek', 'Tatlı'] } });
  const st = await dene('istasyon', () => api.post('/pos/stations', { businessId, isDefault: true, name: 'Mutfak' })); await dene('yazıcı', () => api.post('/pos/printers', { branchId, name: 'Ekran', kind: 'KDS', connection: 'NONE', stationId: (st.station ?? st).id }));
  await api.post('/pos/menu/publish', { businessId });
  const uye = async (name, phone, dogum) => { const m = await api.post('/loyalty/members', { businessId, name, phone, consent: true, branchId }); const id = (await sql('SELECT id FROM loyalty_members WHERE code=$1 AND account_id=$2', [m.code, accountId]))[0].id; const d = new Date(Date.now() + 3 * 36e5 + dogum * 864e5); await sql(`INSERT INTO mobile_member_profiles (member_id, account_id, business_id, birth_month, birth_day, updated_at) VALUES ($1,$2,$3,$4,$5,now())`, [id, accountId, businessId, d.getUTCMonth() + 1, d.getUTCDate()]); return m.code; };
  const A = await uye('Ayşe Yılmaz', '05321112201', 0), B = await uye('Ali Yıldız', '05321112202', 1);
  const { page: p } = await t.newDevice('K', { contextOptions: { viewport: { width: EN, height: BOY }, colorScheme: process.env.KOYU ? 'dark' : 'light' } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('HATA ' + e.message)); await pair(p, s.terminals[0].code); await enterPin(p, 'Selin Sorumlu', s.staff.lead.pin); await sleep(1200);
  const dev = await deviceToken(p), sel = terminalApi(dev, await terminalApi(dev).login(s.staff.lead.membershipId, s.staff.lead.pin)); await sel.ensureDrawer(); const id = (n) => s.items[n].id ?? s.items[n];
  const masalar = await sql('select id,name from pos_tables where branch_id=$1 order by name', [branchId]);
  const ac = async (m, kod) => { const x = (await sel.post('/pos/tickets', { tableId: m.id, clientOpId: randomUUID() })).ticket; for (const n of ['Çay', 'Tost', 'Kahve']) await sel.cmd(x.id, { type: 'ADD_ITEM', menuItemId: id(n), quantity: 1 }); if (kod) await sel.cmd(x.id, { type: 'SET_CUSTOMER', customer: kod });
    if (kod === A) await dene('marş', async () => { const l = await sql('select id,name from pos_ticket_lines where ticket_id=$1', [x.id]); const li = (n) => l.find((x) => x.name === n).id; await sel.cmd(x.id, { type: 'ASSIGN_COURSE', lineIds: [li('Çay')], course: 1 }); await sel.cmd(x.id, { type: 'ASSIGN_COURSE', lineIds: [li('Tost')], course: 2 }); await sel.post('/pos/tickets/' + x.id + '/unlock', {}); });
    return x.id; };
  const a = await ac(masalar[0], A), b = await ac(masalar[1], B);
  t.log('doğum günü A ' + J(await sel.get(`/pos/tickets/${a}/occasion`)) + ' B ' + J(await sel.get(`/pos/tickets/${b}/occasion`)));
  t.log('mutfak ' + J(await sql('select name,status,course from pos_kitchen_items where ticket_id=$1', [a])));
  const duzen = async () => { const v = await sel.get('/pos/floor'); return v.areas.flatMap((x) => x.tables).flatMap((x) => x.tickets).map((x) => x.courseDueAt); };
  t.log('önce ' + J(await duzen())); await sql(`update pos_kitchen_items set status='READY', ready_at=now() at time zone 'utc' - interval '25 minutes' where ticket_id=$1 and course=1`, [a]); t.log('hazır olunca ' + J(await duzen()));
  await p.reload(); await sleep(2500); if (await p.getByText('Selin Sorumlu').count() && !(await p.getByText(masalar[0].name, { exact: true }).count())) await enterPin(p, 'Selin Sorumlu', s.staff.lead.pin); await sleep(2000); await p.screenshot({ path: `${O}-salon-${EN}${process.env.KOYU ? 'k' : ''}.png` });
  t.log('salon yazısı ' + (await p.getByText(/marş bekliyor/i).count()) + ' · aria ' + J(await p.locator('[aria-label*="marş"]').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')))));
  await openTable(p, masalar[0].name); await sleep(2200); if (EN < 700) { await p.getByRole('button', { name: /Adisyon.*₺|₺.*→/ }).last().click().catch(() => t.log('çubuk yok')); await sleep(700); }
  const yazi = p.getByText('Müşterinin doğum günü bugün').last(); t.log('A yazı ' + (await yazi.count()) + ' ' + J(await yazi.boundingBox().catch(() => null)) + ' taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.screenshot({ path: `${O}-dogum-${EN}${process.env.KOYU ? 'k' : ''}.png` });
  await sel.cmd(a, { type: 'SET_CUSTOMER', customer: B }).catch((e) => t.log('müşteri ' + e.message.slice(0, 200))); await sleep(3500); t.log('müşteri değişince yazı ' + (await p.getByText('Müşterinin doğum günü bugün').count()));
  await sel.cmd(a, { type: 'FIRE_COURSE', course: 2 }).catch((e) => t.log('ateşle ' + e.message.slice(0, 200))); t.log('gönderilince ' + J(await duzen()));
} };
