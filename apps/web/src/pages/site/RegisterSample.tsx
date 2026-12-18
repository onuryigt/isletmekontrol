import {useState} from 'react';
import {Box, ButtonBase, Typography} from '@mui/material';
import RemoveRounded from '@mui/icons-material/RemoveRounded';
import {brandColors as brand, darkTokens as colors, FONT_DISPLAY} from '../../design/tokens';
import {BrandMark} from '../../design/BrandMark';

const menu = [
  ['Latte', 90, 1], ['Çay', 35, 0], ['Limonata', 80, 2],
  ['Tavuk dürüm', 199, 4], ['Izgara köfte', 290, 3], ['San Sebastian', 185, 6],
] as const;
const initial = [1,0,0,0,0,1];
const money = (amount:number) => '₺'+amount.toLocaleString('tr-TR');
const focus = {'&:focus-visible':{outline:'2px solid '+brand.mint,outlineOffset:2}};

/** In-memory demonstration only. No terminal, network or shared cart. */
export function RegisterSample(){
  const [units,setUnits]=useState(initial);
  const total=menu.reduce((sum,[,price],i)=>sum+price*units[i],0);
  const change=(index:number,by:number)=>setUnits(prev=>prev.map((n,i)=>i===index ? Math.max(0,Math.min(99,n+by)):n));
  return <Box role="group" aria-label="Örnek kasa" sx={{p:{xs:1.5,sm:2.5},color:colors.ink,bgcolor:brand.graphite,borderRadius:'22px',fontVariantNumeric:'tabular-nums',boxShadow:'0 24px 45px -30px rgba(0,0,0,.45)'}}>
    <Box sx={{display:'flex',alignItems:'center',gap:1.25,pb:2}}>
      <BrandMark size={26}/><Typography fontWeight={650}>Masa 04</Typography>
      <Typography variant="body2" sx={{ml:'auto',color:colors.ink2}}>Örnek kasa</Typography>
    </Box>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'minmax(0,1.85fr) minmax(172px,1fr)'},gap:{xs:1.5,sm:2}}}>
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
          {menu.map(([name,price],i)=>units[i]>0&&<ButtonBase key={name} aria-label={name+' azalt'} onClick={()=>change(i,-1)} sx={{width:'100%',minHeight:46,gap:.6,textAlign:'left',fontSize:12,borderBottom:'1px solid '+colors.line,color:colors.ink,'&:focus-visible':{boxShadow:'inset 0 0 0 2px '+brand.mint}}}>
            <RemoveRounded sx={{fontSize:15,color:colors.ink2}}/><b>{units[i]}</b>{name}<Box sx={{ml:'auto',fontWeight:600}}>{money(price*units[i])}</Box>
          </ButtonBase>)}
          {!total&&<Typography variant="body2" sx={{py:1,color:colors.ink2}}>Menüden bir ürün seçin.</Typography>}
        </Box>
        <Box role="status" aria-live="polite" aria-atomic="true" sx={{order:{xs:-1,sm:0},display:{xs:'flex',sm:'block'},alignItems:'center',justifyContent:'space-between',mt:'auto',pt:1,color:brand.mint,fontFamily:FONT_DISPLAY,fontWeight:650,fontSize:26}}>
          <Typography component="span" sx={{display:'block',color:colors.ink2,fontSize:13}}>Toplam</Typography>{money(total)}
        </Box>
      </Box>
    </Box>
  </Box>;
}
