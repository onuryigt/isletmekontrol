import { EventEmitter } from 'node:events';
const K='/tmp/claude-0/s/973493848732/scratchpad/a-yetki/apps/kasa-ajani/src/yazdirma/';
const { createScale } = await import(K+'tarti.js'); const { openSerial } = await import(K+'seri.js');
const satir='ST,GS,+  1.250kg\r\n';
const say={};
for(let i=0;i<satir.length;i++){ const child=new EventEmitter(); child.stdout=new EventEmitter(); child.stderr=new EventEmitter(); child.kill=()=>{};
 const t=createScale({baglanti:'seri',port:'/dev/ttyUSB0',baud:9600,dataBits:8,parity:'NONE',stopBits:1},{waitMs:300,openSerial:(s,o)=>openSerial(s,{...o,platform:'linux',spawn:()=>child})});
 const p=t.read().catch(e=>({hata:e.code})); child.stdout.emit('data',Buffer.from(satir.slice(i))); setTimeout(()=>child.stdout.emit('data',Buffer.from(satir)),100);
 const r=await p; console.log(i, JSON.stringify(satir.slice(i)), JSON.stringify(r)); t.close(); }
// kararsız satır
{ const child=new EventEmitter(); child.stdout=new EventEmitter(); child.stderr=new EventEmitter(); child.kill=()=>{}; const t=createScale({baglanti:'seri',port:'x'},{openSerial:(s,o)=>openSerial({port:'/dev/ttyUSB0',baud:9600,dataBits:8,parity:'NONE',stopBits:1},{...o,platform:'linux',spawn:()=>child})}); const p=t.read(); child.stdout.emit('data',Buffer.from('US,GS,+  0.900kg\r\n'.slice(3))); console.log('kararsız yarım', JSON.stringify(await p)); }
process.exit(0)
