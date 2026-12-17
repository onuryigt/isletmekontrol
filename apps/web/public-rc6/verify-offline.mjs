import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const out=process.env.RC6_OUTPUT||'dist'
const read=path=>readFileSync(out+(path==='/'?'/index.html':path))
const origin='https://demo.invalid'
test('Simgeler, başlatma adresi ve bağımsız pencere',()=>{
  const manifest=JSON.parse(read('/kasa.webmanifest'))
  assert.equal(manifest.display,'standalone')
  assert.equal(manifest.start_url,'/')
  for(const icon of [...manifest.icons,{src:'/icons/apple-touch-icon.png',sizes:'180x180'}]){
    const bytes=read(icon.src)
    assert.equal(bytes.readUInt32BE(16)+'x'+bytes.readUInt32BE(20),icon.sizes)
  }
  assert.match(read('/').toString(),/rel="manifest" href="\/kasa.webmanifest"/)
})
test('İnternetsiz açılış için tüm kaynaklar var, POST ve API önbellek dışı',async()=>{
  const files=new Map(), events={},removed=[]
  const cache={
    addAll:async requests=>{
      for(const req of requests){
        const path=new URL(req.url).pathname
        if(path.endsWith('.js')||path.endsWith('.css'))assert.equal(req.cache,'force-cache')
        if(!path.startsWith('/assets/'))assert.equal(req.cache,'reload')
        files.set(path,read(path))
      }
    },
    match:async path=>files.get(path),
  }
  let takeover=false
  const self={skipWaiting(){assert.ok(files.has("/")); takeover=true},location:{origin},addEventListener:(name,fn)=>events[name]=fn,clients:{claim:async()=>{}}}
  const caches={open:async()=>cache,keys:async()=>['rc6-demo-old','other'],delete:async name=>removed.push(name)}
  runInNewContext(read('/kasa-sw.js').toString(),{self,caches,URL,Request:class extends Request{constructor(path,opts){super(origin+path,opts)}},fetch(){throw Error('offline')}})
  for(const kind of ['install','activate']){
    let job
    events[kind]({waitUntil(p){job=p}})
    await job
  }
  assert.ok(takeover)
  assert.deepEqual(removed,['rc6-demo-old'])
  const get=(path,method='GET')=>{
    let result
    events.fetch({request:{method,mode:'navigate',url:new URL(path,origin).href},respondWith(value){result=value}})
    return result
  }
  for(const route of ['/','/satis?ekran=masalar','/satis/paket','/m/kurye/'])assert.deepEqual(await get(route),read('/'))
  for(const match of read('/').toString().matchAll(/(?:src|href)="(\/[^"]+)"/g))assert.ok(await get(match[1]))
  assert.ok(await get('/demo-menu.webp'))
  assert.equal(get('/api/pos/terminal'),undefined)
  assert.equal(get('/satis','POST'),undefined)
  assert.equal(get('https://other.invalid/'),undefined)
})
