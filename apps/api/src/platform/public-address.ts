import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';
import * as ip from 'ipaddr.js';

export function validHostname(host:string):boolean {
  return typeof host==='string' && host.length<=253 && !isIP(host)
    && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)
    && !/(^|\.)(localhost|local|internal|home|lan|invalid|onion|arpa)$/i.test(host);
}

// The caller must connect to this literal address, preserving the original hostname
// for TLS validation. Do not follow redirects or perform a second name lookup.
export async function publicAddress(host:string):Promise<{address:string;family:4|6}> {
  const invalid = () => new BadRequestException('Genel ağdan erişilebilir bir sunucu alan adı gerekli.');
  if (!validHostname(host)) throw invalid();
  let timer: NodeJS.Timeout | undefined;
  try {
    const addresses = await Promise.race([
      lookup(host,{all:true}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(invalid()),4500);}),
    ]);
    if (!addresses.length || addresses.some(({address,family})=>{
      if (!isIP(address) || isIP(address)!==family || ip.parse(address).range() !== 'unicast') return true;
      return family===6 ? !/^[23]/i.test(address) || /^2001:(?:0?[01][a-f\d]{0,2}|db8):/i.test(address)
        : /^(?:168\.63\.129\.16|192\.0\.0\.\d+|192\.88\.99\.\d+)$/.test(address);
    })) throw invalid();
    const {address,family} = addresses.find(a=>a.family===4) ?? addresses[0];
    return {address,family:family===4?4:6};
  } catch { throw invalid(); }
  finally { clearTimeout(timer); }
}
