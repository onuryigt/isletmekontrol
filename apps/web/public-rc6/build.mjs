import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {copyFileSync,cpSync,mkdirSync} from 'node:fs'
const out=process.env.RC6_OUTPUT || process.cwd()+'/dist'
await build({root:process.cwd(),configFile:false,plugins:[react(),{name:'demo-height',transform(code,key){if(key.includes('/src/pages/pos/'))return code.replaceAll('100dvh','calc(100dvh - 32px)')}}],define:{__APP_VERSION__:JSON.stringify('RC6'),'import.meta.env.VITE_POS_DEMO':'"1"'},build:{outDir:out,emptyOutDir:true}})
copyFileSync('../public/demo-menu.webp',out+'/demo-menu.webp')
cpSync('../public/icons',out+'/icons',{recursive:true})
for(const name of ['satis','satis/paket','m/kurye']){
  mkdirSync(out+'/'+name,{recursive:true})
  copyFileSync(out+'/index.html',out+'/'+name+'/index.html')
}
