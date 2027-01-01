import { askResults } from '/tmp/claude-0/s/973493848732/scratchpad/w417/apps/api/src/pos/approval-results';
let z=9;const r=()=>{z=(z*1664525+1013904223)>>>0;return z/4294967296};
// PIN'le onay: geri çevrilen istek hiç kaydedilmez. Gerçekte isteklerin %30'u reddediliyor.
let n=0;for(let i=0;i<300;i++){const a:any[]=[];for(let k=0;k<60;k++){if(r()<.3)continue;a.push({action:'LINE_VOID',amount:Math.round(3000+r()*30000),outcome:'APPROVED',ruleOnly:true,tunable:true,ms:9000});}const x=askResults(a,{LINE_VOID:0})[0];if(x.suggest)n++;if(!i)console.log(JSON.stringify(x));}console.log('müdür %30 reddederken eşik yükseltme önerisi',n,'/300');
