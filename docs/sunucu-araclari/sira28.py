import re,collections
K='/tmp/claude-0/s/973493848732/scratchpad/kanal/docs/'
tam=collections.defaultdict(list);kis=collections.defaultdict(list)
for l in open(K+'ustunluk.md').read().split('\n'):
    if not re.match(r'\| [a-z][a-z-]*-\d+ \|',l): continue
    c=[x.strip() for x in re.split(r'(?<!\\)\|',l)]
    if c[6]!='eksik': continue
    d=tam if 'Sunucusu hazır ve testli, ekranı bekliyor' in c[5] else kis if 'Bir bölümünün sunucusu hazır' in c[5] else None
    if d is None: continue
    for q in dict.fromkeys(re.findall(r'docs/sozlesme/([\w-]+)\.md',c[5])): d[q].append((c[1],c[2]))
p=K+'ekran-sirasi.md'; s=open(p).read().split('\n')
h=next(i for i,l in enumerate(s) if l.startswith('| ---')); e=h+1
while e<len(s) and s[e].startswith('|'): e+=1
old=[l.split('|')[1].strip() for l in s[h+1:e]]
new=[]
for q in sorted(set(tam)|set(kis),key=lambda q:(-len(tam[q]),-len(kis[q]),q)):
    t='; '.join(f'{a} {b}' for a,b in tam[q]); 
    if kis[q]: t+=(' · ' if t else '')+'kısmi: '+', '.join(a for a,_ in kis[q])
    new.append(f'| {q} | {len(tam[q])} | {len(kis[q])} | {t} |')
s[h+1:e]=new
o='\n'.join(s).replace('yirmi yedinci güncelleme','yirmi sekizinci güncelleme'); open(p,'w').write(o)
nn={l.split('|')[1].strip() for l in new}
print(len(old),len(new),'cikan',sorted(set(old)-nn),'yeni',sorted(nn-set(old)))
