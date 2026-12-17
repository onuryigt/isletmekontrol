"""Build offline Turkish operating handbook with pandoc and Python 3."""
from pathlib import Path
import html, re, subprocess, sys
from urllib.parse import quote
repo=Path(__file__).resolve().parents[1]
source=repo/'docs/birimler'
files=sorted(source.glob('[0-9][0-9]-*.md'))
assert [p.name[:2] for p in files]==['%02d'%i for i in range(12)]
revision=subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip()
names=['Genel yönetim','Ürün ve deneyim','Mağaza operasyonları','Platform','Franchise','Ekosistem','Finans ve uyum','Veri ve yapay zekâ','Güvenilirlik','Müşteri başarısı','Bağımsız kalite','Karar matrisi']
def link(m):
    raw=html.unescape(m[1])
    if raw.startswith(('https://','http://','#','mailto:')):return m[0]
    path,_,frag=raw.partition('#')
    target=(source/path).resolve()
    if not target.exists(): raise ValueError(target)
    url='https://github.com/onuryigt/isletmekontrol/'+('tree' if target.is_dir() else 'blob')+'/'+revision+'/'+quote(str(target.relative_to(repo)))
    return 'href="'+url+('#'+frag if frag else '')+'"'
sections=[]
nav=[]
for i,f in enumerate(files):
    rendered=subprocess.check_output(['pandoc','-f','gfm','-t','html5','--wrap=none','--id-prefix','b'+str(i)+'-',str(f)],text=True)
    rendered=re.sub('href="([^"]+)"',link,rendered)
    rendered=re.sub(r'<h1[^>]*>\d+ · (.*?)</h1>', r'<h1>\1</h1>',rendered)
    rendered=re.sub('<colgroup>.*?</colgroup>','',rendered,flags=re.S)
    rendered=rendered.replace('<table>','<div class="scroll"><table>').replace('</table>','</table></div>')
    nav.append(f'<a href="#b{i}"><span>{i:02d}</span>{names[i]}</a>')
    sections.append(f'<article id="b{i}"><div class="eyebrow">BÖLÜM {i:02d} &nbsp; / &nbsp; {html.escape(names[i].replace("i","İ").upper())}</div>{rendered}</article>')
out=Path(sys.argv[1])
out.write_text('''<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>POS · Yönetim ve operasyon el kitabı</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f2;color:#163835;font:16px/1.6 system-ui, sans-serif}aside{width:266px;background:#0e2929;position:fixed;inset:0 auto 0 0;padding:28px 16px;overflow:auto;color:#fafcf9}main{margin-left:266px}header{background:#143935;color:white;padding:48px clamp(24px,5vw,85px)}header h1{font-size:clamp(32px,4vw,54px);max-width:820px;margin:15px 0 20px;letter-spacing:-.04em}header p{max-width:720px;color:#dbebe7}.eyebrow{font-size:12px;letter-spacing:.13em;color:#137061;font-weight:750}aside .eyebrow,header .eyebrow{color:#81f9c8}aside .eyebrow{padding:0 10px}a{color:#096858;text-underline-offset:3px}nav a{color:#dce8e5;display:flex;gap:12px;text-decoration:none;padding:9px 10px;font-size:14px;border-radius:5px}nav a span{font-size:12px;color:#82cbb5;font-variant-numeric:tabular-nums}nav a:hover,nav a.current{color:white;background:#24524b}input,button{font:inherit;border:0;border-radius:6px;padding:10px 12px}input{width:100%;margin:18px 0 6px;color:white;background:#20413e;border:1px solid #547570}input::placeholder{color:#c6dad4}button{background:#9bffd5;color:#12352e;font-weight:650;cursor:pointer}small{display:block;font-size:12px;padding:4px 10px 14px;color:#bdcfc8}article{max-width:1100px;margin:auto;padding:50px clamp(24px,5vw,85px);border-bottom:1px solid #b4cbc5;overflow-wrap:anywhere}h1,h2,h3{line-height:1.18;letter-spacing:-.025em}article h1{font-size:34px;margin:12px 0 30px}h2{font-size:23px;margin:38px 0 12px;padding-top:18px;border-top:1px solid #b9cfca}h3{font-size:19px;margin:28px 0 8px}li{margin:.55em 0}.scroll{overflow:auto}table{background:white;width:100%;border-collapse:collapse;font-size:14px;line-height:1.5}th,td{padding:12px 14px;vertical-align:top;text-align:left;border-bottom:1px solid #d2e2de;min-width:132px}th{background:#19463f;color:#fff}td:first-child{font-weight:630}tbody tr:nth-child(even){background:#e9f3ef}code{font-size:.88em}blockquote{margin:1em 0;border-left:4px solid #12a77a;padding:4px 20px;background:#e5f4ee}.tools{display:flex;gap:10px;flex-wrap:wrap}.tools a{color:#9bffd5;padding:10px}.tools button{font-size:14px}#results{max-height:40vh;overflow:auto}#results a{display:block;padding:8px;color:#e6fff3;text-decoration:none;font-size:13px;border-bottom:1px solid #47645e}.covernav{display:none}
@media(max-width:840px){aside{position:static;width:100%;padding:16px}main{margin:0}nav{display:grid;grid-template-columns:1fr 1fr}nav a{font-size:13px;gap:6px;padding:5px}article{padding:30px 18px}article h1{font-size:28px}header{padding:26px 20px}.scroll{border-right:2px solid #d2e2de}small{padding-bottom:5px}}
@page{size:A4;margin:17mm 15mm 19mm}
@media print{body{background:white;font:10pt/1.4 Arial,sans-serif;print-color-adjust:exact}aside,.tools{display:none}main{margin:0}article{break-before:page;padding:0;border:0;max-width:none}article h1{font-size:22pt}h2{font-size:14pt;margin-top:20px;padding-top:10px}h3{font-size:12pt}h1,h2,h3,thead,.eyebrow{break-after:avoid}tr,li,blockquote{break-inside:avoid}table{table-layout:fixed;font-size:8.7pt;line-height:1.32}th,td{min-width:0;padding:5px}td:first-child,th:first-child{width:21%}.scroll{overflow:visible}header{padding:38px 32px}header h1{font-size:30pt}header p{font-size:11pt}.covernav{display:block;margin:25px 0}.covernav a{color:#153d38;border-bottom:1px solid #d1e4df;display:block;text-decoration:none;padding:8px;font-weight:bold}.covernav span{color:#137061;margin-right:16px}a{color:#145a50}p{orphans:3;widows:3}}
</style>
<aside id="index"><div class="eyebrow">POS &nbsp; / &nbsp; YÖNETİM</div>
<input id="q" type="search" placeholder="El kitabında ara" aria-label="El kitabında ara"><small id="count" aria-live="polite">10 direktörlük · 12 bölüm</small>
<div id="results"></div><nav>'''+''.join(nav)+'''</nav></aside>
<main><header><div class="eyebrow">KARAALİ &nbsp; / &nbsp; PİLOT HAZIRLIĞI</div><h1>Yönetim ve operasyon el kitabı</h1>
<p>Bir modül talebinden vardiya kapanışına kadar kimin karar vereceğini, kimin uygulayacağını ve hangi durumda durulacağını inceleyin.</p>
<p>Önerilen organizasyon modeli. Saha onayı bekliyor. Uygulamadaki mevcut denetimler ve gelecek hedefleri bölüm bölüm açıklanmıştır.</p>
<div class="tools"><button onclick="window.print()">Yazdır veya PDF olarak kaydet</button><a href="#b11">17 kararın sorumluları →</a></div></header>
<div class="covernav">'''+''.join(nav)+'''</div>'''+''.join(sections)+'''</main>
<script>
const q=document.getElementById('q'), count=document.getElementById('count'), results=document.getElementById('results');
const items=[...document.querySelectorAll('article p,article li,article tr,article h2,article h3')];
const norm=s=>s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replaceAll('ı','i');
items.forEach((e,i)=>{if(!e.id)e.id='r'+i});
q.oninput=()=>{
 const value=norm(q.value.trim());results.replaceChildren();
 if(!value){count.textContent='10 direktörlük · 12 bölüm';return}
 let n=0;for(const e of items){const s=e.textContent.trim().replace(/\\s+/g,' '),i=norm(s).indexOf(value);if(i<0)continue;n++;
 const a=document.createElement('a');a.href='#'+e.id;a.textContent=e.closest('article').id.slice(1).padStart(2,'0')+' · '+s.slice(Math.max(0,i-30),i+55);results.append(a)}
 count.textContent=n+' eşleşme'
};
const links=[...document.querySelectorAll('nav a')],chapters=[...document.querySelectorAll('article')];
function active(){const i=chapters.findLastIndex(e=>e.getBoundingClientRect().top<=100);links.forEach((e,j)=>e.classList.toggle('current',j===i))}
window.addEventListener('scroll',active,{passive:true});active();
</script></html>''',encoding='utf-8')
