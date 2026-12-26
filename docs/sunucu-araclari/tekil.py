import re,sys
pat=re.compile(r'''^\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'):\s*(.*?),?\s*$''')
for p in sys.argv[1:]:
    L=open(p).read().splitlines(True); last={}; 
    for i,l in enumerate(L):
        m=pat.match(l)
        if m: last.setdefault(m[1][1:-1],[]).append((i,m[2]))
    drop=set()
    for k,v in last.items():
        if len(v)>1:
            if len({x[1].replace("'",'"') for x in v})>1: print('FARKLI',p.split('/')[-2:],k[:90],[x[1][:140] for x in v])
            drop|={i for i,_ in v[:-1]}
    print(p,'silinen',len(drop)); open(p,'w').write(''.join(l for i,l in enumerate(L) if i not in drop))
