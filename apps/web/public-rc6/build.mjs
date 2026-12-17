import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {copyFileSync,cpSync,mkdirSync} from 'node:fs'
const out=process.env.RC6_OUTPUT || process.cwd()+'/dist'
await build({root:process.cwd(),configFile:false,plugins:[react(),{name:'demo-height',transform(code,key){if(key.includes('/src/pages/pos/'))return code.replaceAll('100dvh','var(--app-h)')}}],define:{'import.meta.env.VITE_IN_MEMORY_FLOOR':'"1"',__APP_VERSION__:JSON.stringify('Karaali Pilot'),'import.meta.env.VITE_POS_DEMO':'"1"'},build:{outDir:out,emptyOutDir:true}})
copyFileSync('../public/demo-menu.webp',out+'/demo-menu.webp')
cpSync('../public/icons',out+'/icons',{recursive:true})
for(const name of ['satis','satis/paket','m/kurye']){
  mkdirSync(out+'/'+name,{recursive:true})
  copyFileSync(out+'/index.html',out+'/'+name+'/index.html')
}
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const files=['/','/kasa.webmanifest','/demo-menu.webp',...['icons','assets'].flatMap(dir=>readdirSync(out+'/'+dir).map(file=>'/'+dir+'/'+file))]
const hash=createHash('sha256')
for (const file of files) hash.update(file).update(readFileSync(out+(file==='/'?'/index.html':file)))
const worker=readFileSync('worker.js','utf8')
const version=hash.update(worker).digest('hex').slice(0,16)
writeFileSync(out+'/kasa-sw.js',`const VERSION='${version}',FILES=${JSON.stringify(files)};\n`+worker)
