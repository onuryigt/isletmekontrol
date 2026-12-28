import { randomBytes, randomInt } from 'node:crypto';

// Tek kullanımlık yerel kabul hesabı. Çıktı erişim bilgisi içerir.
if (process.env.POS_DEMO !== 'local' || process.env.NODE_ENV === 'production') {
  throw new Error('Yalnız izole yerel API ile POS_DEMO=local kullanın.');
}
const firma = process.env.POS_MAC_DEMO === '1' && process.env.POS_FIRMA_DEMO === '1';
const origin = firma ? 'http://127.0.0.1:35191' : process.env.POS_MAC_DEMO === '1' ? 'http://127.0.0.1:34191' : 'http://localhost:3101';
const email = `pos-demo-${randomBytes(5).toString('hex')}@example.invalid`;
const password = `Demo-${randomBytes(firma ? 18 : 9).toString('hex')}`;
const fullName = 'Deneme Kasa Sorumlusu';
const businessName = 'Deneme Lokantası';
const pin = String(randomInt(1000, 10000));

async function request(method, path, { body, token, accountId, session } = {}) {
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new Error('Kurulum yalnızca yerel sunucuda çalışır.');
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (accountId) headers['X-Account-Id'] = accountId;
  if (session) headers['X-Pos-Session'] = session;
  const res = await fetch(url, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    const detail = [data?.code, data?.message].filter(Boolean).join(' · ');
    throw new Error(`${method} ${path} → ${res.status}${detail ? ` · ${detail}` : ''}`);
  }
  return data;
}

async function seed() {
  const phoneConfig = await request('GET', '/auth/phone/config');
  if (phoneConfig.required) throw new Error('Yerel API telefon doğrulaması istiyor. Sahte SMS sağlayıcısı kapalı yerel yapılandırmayı kullanın.');
  const signedUp = await request('POST', '/auth/signup', { body: {
    fullName, email, password, businessName, branchName: 'Merkez',
    phone: `05${String(randomInt(1_000_000_000)).padStart(9, '0')}`,
    acceptTerms: true, acceptPrivacyNotice: true,
  } });
  const accountId = signedUp.account.id;
  const businessId = signedUp.business.id;
  const branchId = signedUp.branch.id;
  const admin = (method, path, body) => request(method, path, { body, token: signedUp.accessToken, accountId });

  // Yerel örnek profil. Abonelik açmaz, ödeme veya belge oluşturmaz.
  await admin('PUT', '/billing/profile', {
    partyType: 'CORPORATE', name: 'Deneme Lokantası (Test)', taxOffice: 'Deneme',
    taxId: String(randomInt(1000000000, 10000000000)), address: 'Test adresi', city: 'İstanbul', email,
  });

  const moduleKeys = ['SALES', 'POS', 'QR', 'CHANNELS', 'RESERVATION', 'STOCK', 'FINANCE', 'LOYALTY', 'POS_HUB', 'BONUS', ...(firma ? ['AI'] : [])];
  for (const key of moduleKeys) await admin('PUT', `/modules/${key}`, { enabled: true });
  const modules = await admin('GET', '/modules');
  const inactive = moduleKeys.filter((key) => !modules.some((mod) => mod.key === key && mod.enabled));
  if (inactive.length) throw new Error(`Etkinleşmeyen modüller: ${inactive.join(', ')}`);

  const catalog = [
    { name: 'İçecekler', color: '#386c60', station: 'Bar', items: [['Çay', 3500], ['Latte', 12000], ['Limonata', 9500]] },
    { name: 'Ana yemekler', color: '#9a4e36', station: 'Sıcak', items: [['Izgara köfte', 29500], ['Tavuk dürüm', 19500], ['Mercimek çorbası', 9900]] },
    { name: 'Tatlılar', color: '#775786', station: 'Tatlı', items: [['San Sebastian', 15500], ['Sütlaç', 11500]] },
  ];
  const { stations } = await admin('POST', '/pos/stations/seed-defaults', { businessId, preset: 'RESTAURANT' });
  const routes = [];
  for (const { name, color, station, items } of catalog) {
    const category = await admin('POST', '/pos/menu/categories', { businessId, name, color });
    const target = stations.find((entry) => entry.name === station);
    if (!target) throw new Error(`İstasyon bulunamadı: ${station}`);
    routes.push({ menuCategoryId: category.id, stationIds: [target.id] });
    for (const [itemName, price] of items) {
      await admin('POST', '/pos/menu/items', { businessId, menuCategoryId: category.id, name: itemName, price, taxRateBp: 1000 });
    }
  }
  await admin('PUT', '/pos/routes', { businessId, categories: routes, items: [] });
  await admin('POST', '/pos/menu/publish', { businessId });

  const rooms = [{ name: 'Salon', count: 6 }, { name: 'Bahçe', count: 3 }];
  for (const { name, count } of rooms) {
    const area = await admin('POST', '/pos/areas', { branchId, name });
    const tables = Array.from({ length: count }, (_, i) => ({
      name: `${name} ${i + 1}`, shape: 'RECT', x: i % 3 * 2, y: Math.floor(i / 3) * 2,
      w: 1, h: 1, rotation: 0, seats: 4,
    }));
    await admin('PUT', `/pos/areas/${area.id}/layout`, { layoutVersion: area.layoutVersion, fixtures: [], tables });
    await admin('PATCH', `/pos/areas/${area.id}`, { showPlan: false });
  }

  let waiterPin;
  if (process.env.POS_MAC_DEMO === '1') {
    // Sadece dış posta gönderimi kapalı bağımsız deneme sunucusundaki örnek personel.
    // Örnek işletmenin yalnızca yerel günlük sürücüsüne yazılan davet öncesi onayı.
    const { readFileSync } = await import('node:fs');
    let code;
    for (let attempt = 0; attempt < 20 && !code; attempt++) {
      const fakeMailbox = readFileSync(firma ? '.kasa/firma/kasa.log' : '.kasa/kasa.log', 'utf8').split('→ ' + email).at(-1);
      if (fakeMailbox?.startsWith('\nKonu: E-posta doğrulama')) code = fakeMailbox.match(/kodunuz: (\d+)/)?.[1];
      if (!code) await new Promise(done => setTimeout(done, 200));
    }
    if (!code) throw Error('Deneme hesabının yerel doğrulama postası bulunamadı.');
    await request('POST','/auth/email/verify',{body:{code},token:signedUp.accessToken});
    const role = (await admin('GET', '/roles')).find(r => r.name === 'Personel');
    const invitation = await admin('POST', '/invitations', {
      email: 'servis-' + randomBytes(6).toString('hex') + '@example.invalid', roleId: role.id, units: [{ branchId }],
    });
    const staff = await request('POST', '/invitations/accept', {body: {
      token: invitation.token, fullName: 'Deneme Garsonu', password: 'Test-' + randomBytes(12).toString('hex'),
      acceptTerms: true, acceptPrivacyNotice: true,
    }});
    do { waiterPin = String(randomInt(1000, 10000)); } while (waiterPin === pin);
    await admin('PUT', '/pos/staff/' + staff.membershipId + '/pin', {pin: waiterPin});
  }
  const { membershipId } = await admin('GET', '/me/access');
  await admin('PUT', '/pos/me/pin', { pin });
  const { terminal, pairingCode } = await admin('POST', '/pos/terminals', { branchId, name: 'Deneme Kasa' });
  const { deviceToken } = await request('POST', '/pos/terminal/pair', { body: { code: pairingCode } });
  const { sessionToken } = await request('POST', '/pos/session', { body: { membershipId, pin }, token: deviceToken });
  const pos = (method, path, body) => request(method, path, { token: deviceToken, session: sessionToken, body });
  const drawer = await pos('GET', '/pos/drawers');
  if (!drawer.session && !drawer.closed) await pos('POST', `/pos/drawers/${drawer.id}/open`, { opening: 0 });
  const [menu, floor] = await Promise.all([pos('GET', '/pos/menu/terminal'), pos('GET', '/pos/floor')]);
  // Sanal ÖKC, Z raporunda da kart ve nakit iadelerini hesaba katar.
  const fiscal = '/pos/fiscal/' + branchId;
  await admin('PUT', fiscal + '/device', {
    name: 'Deneme ÖKC', brand: 'Beko', deviceModel: 'Deneme', serial: 'TEST-S', registration: 'TEST-R',
    connection: 'CLOUD', protocol: 'GMP-3', mode: 'OK',
  });
  const group = await admin('PUT', fiscal + '/group', { name: 'Deneme', rateBp: 1000, fiscalDepartment: 1 });
  for (const item of menu.items) await admin('PUT', fiscal + '/item/' + item.id, { groupId: group.id });
  await admin('PUT', fiscal + '/config', {
    integration: 'AUTO', fiscalOnSend: 'skip', profiles: [], threshold: 0, accounting: 'NONE', mappings: [],
  });

  // Only the synthetic register created here, never a user-selected branch.
  if (!firma && process.env.POS_MAC_DEMO === '1' && process.env.DELIVERY_PLATFORM_DRIVER === 'fake' && !process.env.DELIVERY_BRIDGE_ORIGIN) {
    for (const platform of ['YEMEKSEPETI', 'GETIR', 'MIGROS', 'TRENDYOL']) {
      await admin('POST', '/pos/delivery/' + branchId + '/platform', {
        platform, enabled: true, key: randomBytes(16).toString('hex'), remoteBranch: 'DEMO-' + platform,
        autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 0, mappings: [],
      });
    }
  }
  const itemCount = catalog.reduce((total, category) => total + category.items.length, 0);
  const tableCount = rooms.reduce((total, area) => total + area.count, 0);
  if (menu.items.length !== itemCount || floor.areas.flatMap((area) => area.tables).length !== tableCount) {
    throw new Error('Terminal menüsü veya masa planı beklenen örnek kayıtları içermiyor.');
  }

  console.log(JSON.stringify({
    ...(firma ? { userId: signedUp.user.id } : {}),
    email, password, accountId, businessId, branchId, terminalId: terminal.id, fullName, pin, waiterPin,
    modules: moduleKeys, itemCount, tableCount,
    panelPath: '/giris', terminalPath: '/satis',
    deviceToken,
  }, null, 2));
}

seed().catch((error) => {
  console.error(`Yerel POS demosu hazırlanamadı. ${error.message}`);
  if (error.cause?.message) console.error(error.cause.message);
  process.exitCode = 1;
});
