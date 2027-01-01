# Merkezî çözümün dışında kalan: (1) GROWING'de olmayan modelde bileşik ilişkili findMany, (2) iki kat iç içe ilişki
import re,os,sys
src=sys.argv[1]; code=open(src+'/apps/api/src/db/wide-read.ts').read()
G=set(re.findall(r"'([A-Z]\w+)'",code[code.index('new Set'):code.index(']);')]))
sch=open(src+'/apps/api/prisma/schema.prisma').read()
M={}; 
for m in re.finditer(r'^model (\w+) \{(.*?)^\}',sch,re.S|re.M):
    M[m[1]]={x[1]:(x[2],bool(x[3]),x[4]) for l in m[2].split('\n') if (x:=re.match(r'\s+(\w+)\s+(\w+)(\[\])?\??\s*(.*)',l))}
def comp(a,f):
    t,lst,rest=M[a][f]
    if t not in M: return False
    k=re.search(r'fields:\s*\[([^\]]+)\]',rest)
    if k: return ',' in k[1]
    return any(bt==a and (k:=re.search(r'fields:\s*\[([^\]]+)\]',br)) and ',' in k[1] for bt,bl,br in M[t].values())
low={a[0].lower()+a[1:]:a for a in M}
def close(s,i):
    d=0
    for j in range(i,len(s)):
        if s[j] in '([{': d+=1
        elif s[j] in ')]}':
            d-=1
            if d==0: return j
    return len(s)-1
def rels(b,a,depth=1,path=()):
    """b: '{...}' seçim gövdesi"""
    out=[]
    i=1
    while i<len(b):
        m=re.compile(r'\s*(\w+):\s*').match(b,i)
        if m:
            f=m[1]; j=m.end()
            e=j
            if j<len(b) and b[j]=='{': e=close(b,j)
            if f in M[a] and M[a][f][0] in M:
                t=M[a][f][0]; c=comp(a,f); out.append((path+(f,),c,M[a][f][1],t))
                if b[j]=='{':
                    inner=b[j:e+1]
                    k=re.search(r'\b(select|include):\s*\{',inner)
                    if k: out+=rels(inner[k.end()-1:close(inner,k.end()-1)+1],t,depth+1,path+(f,))
            i=e+1
            n=b.find(',',i); 
            if b[j:j+1]!='{': i=n+1 if n>=0 else len(b)
            continue
        if b[i] in '{[(' : i=close(b,i)+1; continue
        i+=1
    return out
for r,_,fs in os.walk(src+'/apps/api/src'):
    for f in fs:
        if not f.endswith('.ts') or '.spec' in f: continue
        p=os.path.join(r,f); s=open(p).read()
        for m in re.finditer(r'\.(\w+)\.(findMany|findUnique|findFirst|findUniqueOrThrow|findFirstOrThrow)\(',s):
            a=low.get(m[1]); 
            if not a: continue
            b=s[m.end()-1:close(s,m.end()-1)+1]; k=re.search(r'\b(select|include):\s*\{',b)
            if not k: continue
            rs=rels(b[k.end()-1:close(b,k.end()-1)+1],a)
            top=b[:k.start()]; tk=re.search(r'\btake:\s*([\w_]+)',re.sub(r'(select|include):.*','',top)+b[close(b,k.end()-1):]); ln=s[:m.start()].count('\n')+1; w=re.sub(r'\s+',' ',(re.search(r'where:\s*(.{0,110})',b,re.S) or [0,''])[1])
            loc=f"{p.split('/src/')[1]}:{ln} {a}.{m[2]} take={tk[1] if tk else '-'}"
            one=[x for x in rs if len(x[0])==1 and x[1]]
            if m[2]=='findMany' and a not in G and one: print('1|',loc,[x[0][0] for x in one],'|',w)
            for x in rs:
                if len(x[0])>=2 and x[1] and any(y[2] for y in rs if y[0]==x[0][:len(y[0])] and len(y[0])<len(x[0])): print('2|',loc,'.'.join(x[0]),'|',w)
