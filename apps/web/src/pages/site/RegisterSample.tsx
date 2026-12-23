import {useState} from 'react';
import {Box, Button, ButtonBase, Stack, Typography} from '@mui/material';
import RemoveRounded from '@mui/icons-material/RemoveRounded';
import {brandColors as brand, darkTokens as colors, FONT_DISPLAY} from '../../design/tokens';
import {BrandMark} from '../../design/BrandMark';

const menu = [
  ['Latte', 90, 1], ['Çay', 35, 0], ['Limonata', 80, 2],
  ['Tavuk dürüm', 199, 4], ['Izgara köfte', 290, 3], ['San Sebastian', 185, 6],
] as const;
const initial = [1,0,0,0,0,1];
const money = (amount:number) => '₺'+amount.toLocaleString('tr-TR');
const focus = {'&:focus-visible':{outline:'2px solid '+brand.saffron,outlineOffset:2}};

/** In-memory demonstration only. No terminal, network or shared cart. */
export function RegisterSample(){
  const [units,setUnits]=useState(initial);
  const [step, setStep] = useState<'order' | 'kitchen' | 'payment' | 'closed'>('order');
  const [people, setPeople] = useState(1);
  const total=menu.reduce((sum,[,price],i)=>sum+price*units[i],0);
  const change=(index:number,by:number)=>setUnits(prev=>prev.map((n,i)=>i===index ? Math.max(0,Math.min(99,n+by)):n));
  // Kalan kuruşlar ilk kişilere dağıtılır. Örnekte gerçek ödeme alınmaz.
  const perPerson = Math.floor(total * 100 / people);
  const shares = Array.from({ length: people }, (_, i) =>
    (perPerson + Number(i < total * 100 % people)) / 100);
  const next = { order: 'kitchen', kitchen: 'payment', payment: 'closed', closed: 'order' } as const;
  const action = { order: 'Mutfağa gönder', kitchen: 'Ödemeye geç', payment: 'Örnek hesabı kapat', closed: 'Tekrar dene' };
  const title = { order: 'Sipariş', kitchen: 'Mutfak', payment: 'Hesap bölme', closed: 'Adisyon kapandı' };
  return <Box role="group"  aria-label="Örnek kasa" sx={{textAlign:'left',p:{xs:1.5,sm:2.5},color:colors.ink,bgcolor:brand.ink,borderRadius:'22px',fontVariantNumeric:'tabular-nums',boxShadow:'0 24px 45px -30px rgba(0,0,0,.45)'}}>
    <Box sx={{display:'flex',alignItems:'center',gap:1.25,pb:2}}>
      <BrandMark size={26}/><Typography fontWeight={650}>Masa 04</Typography>
      <Typography variant="body2" sx={{ml:'auto',color:colors.ink2}}>{title[step]}</Typography>
    </Box>
    {step === 'order' ? <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'minmax(0,1.85fr) minmax(172px,1fr)'},gap:{xs:1.5,sm:2}}}>
      <Box sx={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:1,alignContent:'start'}}>
        {menu.map(([name,price,tile],i)=><ButtonBase key={name} aria-label={name+' ekle'} disabled={units[i]>=99} onClick={()=>change(i,1)}
          sx={{display:'block',textAlign:'left',borderRadius:'10px',color:colors.ink,bgcolor:colors.surface2,overflow:'hidden',...focus,'&:hover .shot':{transform:'scale(1.04)'}}}>
          <Box sx={{overflow:'hidden'}}><Box className="shot" sx={{aspectRatio:'1.16',backgroundImage:'url(/demo-menu.webp)',backgroundSize:'400% 200%',backgroundPosition:(tile%4)*100/3+'% '+(tile>3?'100%':'0%'),transition:'transform .18s','@media (prefers-reduced-motion: reduce)':{transition:'none'}}}/></Box>
          <Box sx={{p:{xs:.75,sm:1},fontSize:{xs:11,sm:13},lineHeight:1.4,overflowWrap:'anywhere'}}>{name}
            <Box sx={{fontWeight:650,fontSize:15,mt:.5}}>{money(price)}</Box>
          </Box>
        </ButtonBase>)}
      </Box>
      <Box sx={{display:'flex',flexDirection:'column',borderLeft:{sm:'1px solid '+colors.line},pl:{sm:2},minWidth:0}}>
        <Typography fontWeight={650} sx={{mb:.5}}>Adisyon</Typography>
        <Box sx={{maxHeight:224,overflowY:'auto',mb:1}}>
          {menu.map(([name,price],i)=>units[i]>0&&<ButtonBase key={name} aria-label={name+' azalt'} onClick={()=>change(i,-1)} sx={{width:'100%',minHeight:46,gap:.6,textAlign:'left',fontSize:12,borderBottom:'1px solid '+colors.line,color:colors.ink,'&:focus-visible':{boxShadow:'inset 0 0 0 2px '+brand.saffron}}}>
            <RemoveRounded sx={{fontSize:15,color:colors.ink2}}/><b>{units[i]}</b>{name}<Box sx={{ml:'auto',fontWeight:600}}>{money(price*units[i])}</Box>
          </ButtonBase>)}
          {!total&&<Typography variant="body2" sx={{py:1,color:colors.ink2}}>Menüden bir ürün seçin.</Typography>}
        </Box>
        <Box role="status" aria-live="polite" aria-atomic="true" sx={{order:{xs:-1,sm:0},display:{xs:'flex',sm:'block'},alignItems:'center',justifyContent:'space-between',mt:'auto',pt:1,color:brand.saffron,fontFamily:FONT_DISPLAY,fontWeight:650,fontSize:26}}>
          <Typography component="span" sx={{display:'block',color:colors.ink2,fontSize:13}}>Toplam</Typography>{money(total)}
        </Box>
      </Box>
    </Box> : (
      <Stack spacing={2} sx={{ p: { xs: 1, md: 4 }, minHeight: 300 }}>
        <Typography variant="h4" component="h3" sx={{ textWrap: 'balance' }}>
          {step === 'kitchen' ? 'Hazırlanacak ürünler' : step === 'payment' ? 'Kaç kişi ödeyecek?' : 'Örnek adisyon kapandı.'}
        </Typography>
        {step === 'payment' && (
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
            {[1, 2, 3, 4].map(n => (
              <ButtonBase key={n} aria-pressed={people === n} onClick={() => setPeople(n)}
                sx={{ p: 1.5, borderRadius: 3, minHeight: 46, ...focus,
                  bgcolor: people === n ? brand.saffron : colors.surface2, color: people === n ? brand.ink : colors.ink }}>
                {n} kişi
              </ButtonBase>
            ))}
          </Stack>
        )}
        {step === 'kitchen' ? menu.map(([name],i) => units[i] > 0 && (
          <Typography key={name} fontSize={21}>{units[i]} × {name}</Typography>
        )) : shares.map((amount, i) => (
          <Stack key={i} direction="row" justifyContent="space-between">
            <Typography fontSize={18}>{i + 1}. kişi</Typography>
            <Typography fontSize={18}>{money(amount)}</Typography>
          </Stack>
        ))}
        <Typography role="status" fontWeight={650} fontSize={24} color={brand.saffron}>
          {step === 'kitchen' ? 'Hazırlanıyor' : 'Toplam ' + money(total)}
        </Typography>
      </Stack>
    )}
    <Stack direction="row" flexWrap="wrap" gap={1} justifyContent="flex-end" sx={{ mt: 2 }}>
      {(step === 'kitchen' || step === 'payment') && (
        <Button onClick={() => setStep('order')} sx={{ color: colors.ink, minHeight: 48, ...focus }}>Siparişi düzenle</Button>
      )}
      <Button disabled={!total} variant="contained" onClick={() => {
        if (step === 'closed') { setUnits(initial); setPeople(1); }
        setStep(next[step]);
      }} sx={{ bgcolor: brand.saffron, color: brand.ink, minHeight: 48, borderRadius: 3, ...focus,
        '&:hover': { bgcolor: colors.ink }, '&.Mui-disabled': { bgcolor: colors.surface2, color: colors.ink2 } }}>
        {action[step]}
      </Button>
    </Stack>
  </Box>;
}
