import re,os,sys
src=sys.argv[1]
sch=open(src+'/apps/api/prisma/schema.prisma').read()
models={}
for m in re.finditer(r'^model (\w+) \{(.*?)^\}',sch,re.S|re.M):
    rel={}
    for l in m[2].split('\n'):
        x=re.match(r'\s+(\w+)\s+(\w+)(\[\])?\??\s*(.*)',l)
        if x: rel[x[1]]=(x[2],bool(x[3]),x[4])
    models[m[1]]=rel
comp={}
for a,rel in models.items():
    for f,(t,lst,rest) in rel.items():
        k=re.search(r'fields:\s*\[([^\]]+)\]',rest)
        if t in models and k and ',' in k[1]:
            comp.setdefault(a[0].lower()+a[1:],set()).add(f)
            for bf,(bt,bl,br) in models[t].items():
                if bt==a: comp.setdefault(t[0].lower()+t[1:],set()).add(bf)
big=set('posTicketPayment posTicket posTicketLine posTicketEvent sale saleItem salePayment saleRemovedItem stockMovement loyaltyTransaction attendanceRecord posDelivery posAccountEntry auditLog shift staffLedgerEntry notification posPrintJob posApproval posKitchenTicket stockWasteLine stockEntryLine ledgerEntry mobilePushDelivery corporateMealUsage posQrFeedback loyaltyMember stockLevel posMenuItem stockProduct'.split())
for r,_,fs in os.walk(src+'/apps/api/src'):
    for f in fs:
        if not f.endswith('.ts') or '.spec' in f: continue
        p=os.path.join(r,f); s=open(p).read()
        for m in re.finditer(r'\.(\w+)\.findMany\(',s):
            d=0;i=m.end()-1
            for j in range(i,len(s)):
                if s[j] in '([{': d+=1
                elif s[j] in ')]}':
                    d-=1
                    if d==0: break
            b=s[i:j+1]
            if m[1] not in comp or m[1] not in big: continue
            # üst düzey select/include içinde bileşik ilişki
            k=re.search(r'\b(select|include):',b)
            if not k: continue
            hit=[x for x in comp[m[1]] if re.search(r'\b'+x+r':\s*(\{|true)',b[k.start():])]
            if hit and not re.search(r'\btake\b',b):
                w=re.search(r'where:\s*(.{0,150})',b,re.S)
                print(f"{p.split('/src/')[1]}:{s[:m.start()].count(chr(10))+1} {m[1]} -> {','.join(hit)} | {re.sub(r'\s+',' ',w[1]) if w else ''}")
