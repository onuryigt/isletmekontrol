// Only run against a fresh disposable Firma demo, never a real business.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { totpCode } = require('../apps/api/dist/platform/totp.js');
const site = 'http://127.0.0.1:35190';
async function run() {
  if (process.env.POS_DEMO !== 'local' || process.env.NODE_ENV === 'production' || process.env.FIELD_DISPOSABLE !== '1')
    throw Error('Yalnızca geçici yerel firma denemesi içindir.');
  const a = JSON.parse(readFileSync('.kasa/firma/deneme.json','utf8'));
  assert(/^pos-demo-[a-f0-9]{10}@example\.invalid$/.test(a.email));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({viewport:{width:1366,height:820}, locale:'tr-TR'});
  page.setDefaultTimeout(20000);
  const visit = path => page.goto(site+path);
  const submit = () => page.locator('button[type=submit]:visible').first().click();
  const button = name => page.getByRole('button',{name,exact:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.route('**/*',route=>new URL(route.request().url()).origin===site?route.continue():route.abort());
  try {
    await visit('/yonetim');
    await page.locator('input[type=email]').fill(a.email);
    await page.locator('input[type=password]').fill(a.password);
    await submit();
    await page.waitForURL(site+'/yonetim');
    await page.locator('input[type=password]').fill(a.password);
    const setup = page.waitForResponse(r=>r.url()===site+'/api/platform/2fa/setup');
    await submit();
    const {secret}=await (await setup).json();
    await page.getByLabel('Doğrulama kodu').first().fill(totpCode(secret));
    await submit();
    await page.getByRole('link',{name:'Ekip',exact:true}).waitFor();
    console.log('Firma girişi ve iki adımlı doğrulama geçti');
    const walletResponse=()=>page.waitForResponse(r=>r.url().endsWith('/pos/onboarding/'+a.branchId+'/ai') && r.ok()).then(r=>r.json());
    const initial=walletResponse();
    await visit('/panel/satis-ekrani/kurulum?adim=prova&sube='+a.branchId);
    const task=page.getByRole('combobox',{name:/Kasayı yeniden açınca/});
    await task.waitFor();
    await page.getByRole('heading',{name:'Entegrasyon test merkezi'}).waitFor();
    const channels = page.getByRole('group',{name:'Yemek kanalları'}).getByRole('button');
    assert.equal(await channels.count(),4);
    const seen = new Set();
    for (let i=0; i<4; i++) {
      await channels.nth(i).click();
      const observed = page.waitForResponse(r=>r.url().endsWith('/channel-lab') && r.request().method()==='PUT');
      await button('Yerel testi çalıştır').click();
      const response = await observed;
      assert(response.ok());
      const report = await response.json();
      assert.equal(report.branchId,a.branchId);
      const row = report.channels.find(c=>c.platform===response.request().postDataJSON().platform);
      assert(row.checks.length===(['GETIR','TRENDYOL'].includes(row.platform)?12:8) && row.checks.every(c=>c.passed));
      assert(row.stage==='pending' && row.field==='pending' && !row.enabled);
      assert.equal(row.localOnly,true);
      if (['GETIR','TRENDYOL'].includes(row.platform)) {
        assert.equal(row.tgoAccess,'LOCAL_ONLY');
        assert.equal(row.tgoConfigured,false);
        assert.equal(await page.getByRole('button',{name:'Test paketini oku'}).count(),0);
      } else assert.equal(row.tgoAccess,undefined);
      await page.getByText(/Yerel deneme modunda resmî test başarısı kaydedilemez/).waitFor();
      seen.add(row.platform);
      await button('Yeniden çalıştır').waitFor();
      assert.equal(await button('Başarılı bildir').count(),0);
      await button('Sorun bildir').waitFor();
    }
    assert.equal(seen.size,4);
    console.log('Dört kanalda 40 yerel kontrol geçti, resmî test ve saha onayları bekliyor');
    for(const width of [390,1024,1366]){
      await page.setViewportSize({width,height:820});
      await page.waitForTimeout(350);
      const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert(extra<=1,'Saha sayfasında yatay taşma '+width+' / '+extra);
    }
    const before=await initial;
    assert(before.demo && before.enabled);
    await button('Örnek öneriyi dene').click();
    assert(await button('Öneri al').isDisabled());
    await page.getByRole('checkbox',{name:/Yerel öneri için/}).check();
    const next=walletResponse();
    const guide=page.waitForResponse(r=>r.url().endsWith('/ai/guide'));
    await button('Öneri al').click();
    assert((await guide).ok());
    await page.getByText('Yerel deneme önerisi',{exact:true}).waitFor();
    assert.equal((await next).balance,before.balance-1);
    console.log('Yerel asistan onayı ve tek deneme kredisi düşümü geçti');
    await task.click();
    await page.getByRole('option',{name:'Sorun var'}).click();
    await page.getByText('1 sorun',{exact:true}).waitFor();
    await page.reload();
    await button('Yeniden çalıştır').waitFor();
    assert.equal(await button('Başarılı bildir').count(),0);
    await button('Sorun bildir').waitFor();
    await page.getByText('1 sorun',{exact:true}).waitFor();
    console.log('Mobil ve masaüstü yerleşimi, şube kaydı ve yenileme geçti');
    await visit('/panel/kasa-merkezi?sekme=ajan&sube='+a.branchId);
    const [agent] = await Promise.all([page.waitForEvent('download'), button('Programı indir').click()]);
    assert.equal(agent.suggestedFilename(),'kasa-ajani.zip');
    const archive=readFileSync(await agent.path());
    assert.equal(archive.readUInt32LE(0),0x04034b50);
    for (const path of ['bin/kasa-ajani.js','windows/kur.cmd','src/yazdirma/kopru.js']) {
      assert(archive.includes(Buffer.from('kasa-ajani/'+path)), 'Ajan dosyası eksik '+path);
    }
    assert(!archive.includes(Buffer.from('kasa-ajani/test/')));
    console.log('Panelden kasa ajanı indirme ve arşiv içeriği geçti');
    await visit('/panel/market');
    await page.getByText('0 kurulum · 0 güncelleme',{exact:true}).waitFor();
    await button('Android Caller ID ayrıntıları').click();
    for (const action of ['Şubeye kur','Duraklat','Devam ettir']) {
      await button(action).click();
      const save=page.waitForResponse(r=>r.url().endsWith('/installations/ANDROID_CALLER_ID') && r.request().method()==='PUT');
      await button('İşlemi onayla').click();
      const saved=await save;
      assert(saved.ok(),'Market değişikliği reddedildi '+saved.status());
      const result=await saved.json();
      assert.equal(result.items.find(i=>i.key==='ANDROID_CALLER_ID').enabled,action!=='Duraklat');
      await button('İşlemi onayla').waitFor({state:'hidden'});
    }
    await button('Kapat').click();
    await page.reload();
    await page.getByText('1 kurulum · 0 güncelleme',{exact:true}).waitFor();
    for(const route of ['market','market/franchise','market/talepler']){
      if(route!=='market'){
        const ok=page.waitForResponse(r=>r.url().includes('/api/modules/franchise') && r.ok());
        await visit('/panel/'+route);
        await ok;
      }
      for(const width of [390,1024,1366]){
        await page.setViewportSize({width,height:820});
        await page.waitForTimeout(300);
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
        assert(overflow<=1,route+' taşma '+width+' / '+overflow);
      }
    }
    console.log('Market kurulumu, duraklatma, yeniden açma ve franchise ekranları geçti');
    await visit('/yonetim/hesaplar/'+a.accountId);
    await button('Kasa raporunu getir').click();
    await page.getByText('Başarısız · 1',{exact:true}).waitFor();
    await page.getByText(/Kasayı yeniden açınca/).first().waitFor();
    await page.getByText('Yerel kontrol · 8/8 geçti',{exact:true}).nth(1).waitFor();
    await page.getByText('Yerel kontrol · 12/12 geçti',{exact:true}).nth(1).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Şube sonucu yetkili firma ekranında doğrulandı');
  } catch(e) {
    console.error('Kontrol durdu',new URL(page.url()).pathname.split('/').slice(0,3).join('/'),e.name,
      e.name==='AssertionError'?e.message:'',await page.locator('h1,h2').allTextContents().then(xs=>xs.slice(0,5)));
    process.exitCode=1;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e.name);process.exitCode=1});
