// karekod belirteci: node kod.cjs <hesap> <şube> <adisyon> [receipt|tracking]; anahtar ortam dosyasından okunur, basılmaz
const c=require('crypto'),fs=require('fs');const env=fs.readFileSync(__dirname+'/api3.env','utf8');const nul=env.split('\0').find(x=>x.startsWith('JWT_SECRET='));const m=nul?[0,nul.slice(11)]:env.match(/^(?:export )?JWT_SECRET=['"]?([^'"\n]+)/m)||env.match(/"JWT_SECRET":\s*"([^"]+)"/);
const [,,a,b,t,l='receipt']=process.argv;const key=c.createHmac('sha256',m[1]).update({tracking:'pos-receipt-tracking:v1',receipt:'pos-digital-receipt:v1'}[l]).digest();
const iv=c.randomBytes(12),x=c.createCipheriv('aes-256-gcm',key,iv),B=Buffer.alloc(56);B.write([a,b,t].map(i=>i.replaceAll('-','')).join(''),0,'hex');B.writeBigUInt64BE(BigInt(Date.now()+(l==='receipt'?30*864e5:216e5)),48);
console.log(Buffer.concat([iv,x.update(B),x.final(),x.getAuthTag()]).toString('base64url'));
