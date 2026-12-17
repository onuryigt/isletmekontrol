// Run only inside the disposable local demo with POS_DEMO=local POS_MAC_DEMO=1 FIELD_DISPOSABLE=1.
// Each viewport gets an isolated synthetic business. No physical terminal or provider is involved.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const sizes = [[1366,768,false],[1366,768,true],[1024,768,true],[768,1024,true],[390,844,true],[320,568,true]];

async function run() {
  const env=process.env;
  if (env.NODE_ENV==='production' || env.FIELD_DISPOSABLE!=='1' || env.POS_DEMO!=='local' ||
      env.POS_MAC_DEMO!=='1' || env.POS_FIRMA_DEMO==='1') throw Error('Yalnız izole kasa denemesi');
  const origin='http://127.0.0.1:34190';
  const browser=await chromium.launch({executablePath:env.CHROMIUM_PATH || undefined});
  let failures=0;
  try {
    for (const [width,height,touch] of sizes) {
      if(env.LAB_WIDTH && Number(env.LAB_WIDTH)!==width) continue;
      const id=width+'x'+height+(touch?'-touch':'-mouse');
      const page=await browser.newPage({viewport:{width,height},hasTouch:touch,locale:'tr-TR',timezoneId:'Europe/Istanbul',serviceWorkers:'block'});
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      page.setDefaultTimeout(7500);
      const text=name=>page.getByText(name,{exact:true}).filter({visible:true}).first();
      const button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
      let step='', taps=0, hidden=[];
      const press=async (locator,key)=>{
        step=key;
        await locator.waitFor(); await locator.page().waitForTimeout(320);
        const inside=await locator.evaluate(e=>{
          const r=e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
        if(!inside) hidden.push(key);
        if(touch) await locator.tap(); else await locator.click();
        taps++;
      };
      const tap=name=>press(text(name),name);
      const act=name=>press(button(name),String(name));
      try {
        step='seed';
        const a=JSON.parse(execFileSync(process.execPath,[join(__dirname,'pos-demo.mjs')],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
        await page.addInitScript(token=>localStorage.setItem('ik.pos.terminal',token),a.deviceToken);
        await page.goto(origin+'/satis');
        await tap(a.fullName);
        for(const d of a.pin) await press(button(d),'PIN');
        for (const [i,parts] of [1,1,2,3].entries()) {
          await tap('Salon');
          await tap('Salon '+(i+1));
          await act('Masayı aç');
          await tap('Çay');
          step='Ürün';
          await text('₺35,00').waitFor();
          taps=0;hidden=[];
          if(width < 600) await act(/^Adisyon [0-9]+ · Sepet/);
          if(parts>1){
            await act(/Ödeme (al|ekranı)/);
            await tap('1/'+parts);
          }
          for(let k=0;k<parts;k++){
            const card=i===1 || k===1;
            await act(card?/Kredi kartı ile öde/:/Nakit ile öde/);
            if(!card || parts>1) await act(card?/Terminale gönder/:/Ödemeyi al/);
            if(k+1<parts) {
              step='Kalan pay';
              const rest=parts===2?'₺17,50':k===0?'₺23,34':'₺11,67';
              await text(rest).waitFor();
            }
          }
          step='Fiş';
          await text('Ödeme alındı').waitFor();
          const receipt=await page.getByText(/^Fiş .*₺35,00/).first().innerText();
          assert(receipt.includes(parts>1?parts+' ödeme':i===0?'Nakit':'Kredi'));
          console.log(JSON.stringify({id,parts,case:['cash','card','half','third'][i],taps,hidden}));
          await act(/Yeni satış/);
        }
      } catch(e) {
        failures++;
        console.log(JSON.stringify({id,step,taps,hidden,error:e.name}));
        if(env.LAB_DEBUG && step!=='PIN' && step!=='seed') {
          await page.screenshot({path:join(env.LAB_DEBUG,id+'.png')});
        }
      } finally {await page.close()}
    }
  } finally {await browser.close()}
  if(failures) process.exitCode=1;
}
run().catch(e=>{console.log('Deneme durdu',e.name);process.exitCode=1});
