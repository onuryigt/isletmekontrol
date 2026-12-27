import re,sys
for p in sys.argv[1:]:
    s=open(p).read()
    def u(m):
        a=m[1].splitlines(True); b=m[2].splitlines(True)
        return ''.join(a+[l for l in b if l not in a])
    s=re.sub(r"<<<<<<<[^\n]*\n(.*?)=======\n(.*?)>>>>>>>[^\n]*\n",u,s,flags=re.S)
    keys=re.findall(r'^\s+("(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)*\'):',s,re.M)
    print(p,'yinelenen:',sorted({k for k in keys if keys.count(k)>1})[:5]); open(p,'w').write(s)
