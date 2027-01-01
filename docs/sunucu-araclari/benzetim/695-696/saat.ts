import { weakHours, spreadSale } from '/tmp/claude-0/s/973493848732/scratchpad/w418/apps/api/src/payroll/weak-hours';
let z=5; const r=()=>{z=(z*1664525+1013904223)>>>0;return z/4294967296};
type Dd=any; const HALF=.5;
// öneri: saat, günlerin en az yarısında en az 15 dakika açık adisyon ya da o saatte anında satış gördüyse satış saatidir; değilse satışı/maliyeti hiç değerlendirilmez
function yeni(days:Dd[],keep:number){const by=new Map<number,Dd[]>();days.forEach(d=>by.set(d.weekday,[...(by.get(d.weekday)??[]),d]));return weakHours(days.map(d=>{const s=by.get(d.weekday)!;const ok=Array.from({length:24},(_,h)=>s.filter(x=>x.busy[h]).length>=s.length*HALF);return {...d,sales:d.sales.map((v:number,h:number)=>ok[h]?Math.max(v,.0001):0),cost:d.cost.map((v:number,h:number)=>ok[h]?v:0)}}),keep)}
function sube(o:any){const days:Dd[]=[];for(let d=0;d<56;d++){const sales=Array(24).fill(0),cost=Array(24).fill(0),min=Array(24).fill(0),ac=Array(24).fill(0),an=Array(24).fill(0);
 const sat=(a:number,f:number,t:number)=>{f=Math.max(0,f);spreadSale(sales,a,f,t);for(let m=Math.floor(f);m<t;m++)ac[Math.min(23,Math.floor(m/60))]++;};
 for(const [h0,h1,n] of o.servis)for(let h=h0;h<h1;h++){const k=Math.round(n*(.6+.8*r()));for(let i=0;i<k;i++){const f=h*60+r()*59;sat(45000,f,Math.min(f+30+r()*50,h1*60-1+ (0)));}}
 if(r()<o.gec)sat(60000,o.son*60-50,o.son*60+1+r()*5); if(r()<o.erken)sat(20000,o.ilk*60-10*r(),o.ilk*60+25); if(r()<(o.gece??0)){sat(50000,0,5)}
 for(const [h0,h1,n] of o.kisi)for(let h=h0;h<h1;h++){cost[h]+=n*20000;min[h]+=n*60;}
 days.push({weekday:d%7+1,sales,cost,minutes:min,paidMinutes:min,busy:ac.map(x=>x>=15)});}return days;}
const yaz=(l:any[])=>l.map(x=>`${x.kind} ${x.from}-${x.to} g${x.weekdays.length}`).join(', ')||'yok';
for(const [ad,o] of Object.entries({normal:{servis:[[11,23,6]],son:23,ilk:11,gec:.3,erken:.3,kisi:[[10,24,7]]},hepGec:{servis:[[11,23,6]],son:23,ilk:11,gec:.9,erken:.9,kisi:[[10,24,7]]},gece24:{servis:[[10,24,6]],son:24,ilk:10,gec:0,erken:0,gece:.3,kisi:[[8,24,7]]},bolunmus:{servis:[[12,15,6],[18,23,6]],son:23,ilk:12,gec:.2,erken:.2,kisi:[[10,24,6]]},gercekZayif:{servis:[[9,11,1],[11,22,6]],son:22,ilk:9,gec:.2,erken:.2,kisi:[[8,23,4]]}} as any)){const d=sube(o);console.log(ad,'\n  şimdi:',yaz(weakHours(d,.65)).slice(0,260),'\n  öneri:',yaz(yeni(d,.65)).slice(0,260));}
