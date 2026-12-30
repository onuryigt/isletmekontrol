import json,sys,collections
d=json.load(open(f'/tmp/claude-0/s/973493848732/scratchpad/fuzz/gun-{sys.argv[1]}.json')); r=d['api']['receipts']; L=d['api']['ledger']['b']; p7=d['api']['receipts7']
if r['s']!=200: print(r); sys.exit()
b=r['b']; rows=b['rows']; T=b['totals']; print('satır',len(rows),'adet',b['count'],'para',b.get('currency'),'sütun',[c['key'] for c in b['columns']])
sales={x['id']:x for x in d['sales']}; print('kapalı fiş',sum(x['status']!='OPEN' for x in sales.values()))
for k in T:
    s=sum(x.get(k,0) for x in rows); l=L['totals'].get(k)
    if s!=T[k] or (l is not None and l!=T[k]): print('FARK',k,'satırlar',s,'toplam',T[k],'defter',l)
pay=collections.Counter(); 
for x in d['pays']: pay[(x['sale_id'],x['method'])]+=x['amount']
bad=0
for x in rows:
    s=sales[x['_saleId']]; g=-1 if s['type']=='RETURN' else 1; done=s['status']=='COMPLETED'
    e={'receiptTotal':g*s['total'] if done else 0,'cancelled':s['total'] if s['status']=='CANCELLED' else 0}
    for (i,m),a in pay.items():
        if i==s['id']: e['pay_'+m]=g*a if done else 0
    for k,v in e.items():
        if x.get(k,0)!=v: bad+=1; print('satır fark',s['id'][:6],s['status'],s['type'],k,x.get(k),v) if bad<8 else 0
    if done and x['taxBase']+x['tax']+x.get('unallocated',0)+x.get('taxUnknown',0)!=x['receiptTotal']: bad+=1; print('matrah+KDV tutmuyor',s['id'][:6],x) if bad<8 else 0
print('kötü',bad,'durum',collections.Counter((x['status'],x['type']) for x in sales.values()))
print('sayfa 2 eş',[y['_saleId'] for y in p7['b']['rows']]==[y['_saleId'] for y in rows[7:14]], 'toplam eş',p7['b']['totals'].get('tax')==T.get('tax'))
