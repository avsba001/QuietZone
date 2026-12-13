const fs=require('fs'), crypto=require('crypto'), https=require('https'), path=require('path')
process.chdir(__dirname)
const preview=process.env.LOCAL_PREVIEW==='1'
if(preview&&process.env.LISTEN_HOST!=='127.0.0.1')throw Error('LOCAL_PREVIEW requires LISTEN_HOST=127.0.0.1')
const hosts=['localhost','127.0.0.1',...(process.env.HOSTS||'').split(',').map(s=>s.trim()).filter(Boolean)]
const san=hosts.map(h=>{
 if(require('net').isIP(h))return 'IP:'+h
 if(!/^[a-z0-9.-]+$/i.test(h))throw Error('HOSTS 仅填写 IP 或域名')
 return 'DNS:'+h
}).join(',')
fs.mkdirSync('tls',{recursive:true,mode:0o700})
if(!fs.existsSync('tls/config')||fs.readFileSync('tls/config','utf8')!==san||!fs.existsSync('tls/key.pem')||!fs.existsSync('tls/cert.pem')||Date.parse(new crypto.X509Certificate(fs.readFileSync('tls/cert.pem')).validTo) < Date.now()){
 let exe='openssl'
 if(process.platform==='win32'){
 const git=path.join(process.env.ProgramFiles,'Git','usr','bin','openssl.exe')
 if(fs.existsSync(git))exe=git
 }
 require('child_process').execFileSync(exe,['req','-x509','-nodes','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-days','90','-subj','/CN=localhost','-addext','subjectAltName='+san,'-addext','basicConstraints=critical,CA:FALSE','-addext','extendedKeyUsage=serverAuth','-keyout','tls/key.pem','-out','tls/cert.pem'])
 fs.writeFileSync('tls/config',san)
}
const cert=fs.readFileSync('tls/cert.pem'), key=fs.readFileSync('tls/key.pem')
console.log('SHA256',new crypto.X509Certificate(cert).fingerprint256)
const assetTags=new Map()
function assetTag(file){
 const stat=fs.statSync(file,{bigint:true})
 const revision=[stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
 const cached=assetTags.get(file)
 if(cached?.revision===revision)return cached.tag
 const tag='"'+crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')+'"'
 assetTags.set(file,{revision,tag})
 return tag
}

const modelSources={}
const cdnOrigins=new Set()
for(const [id,file,key] of [['rn','rn.wasm','RNNOISE_MODEL_URL'],['gt','gtcrn_simple.onnx','GTCRN_MODEL_URL'],['dp','dpdfnet_baseline.onnx','DPDFNET_MODEL_URL']]){
 const raw=process.env[key]?.trim()
 if(!raw){modelSources[id]={url:file};continue}
 let url
 try{url=new URL(raw)}catch{throw Error(key+' must be an absolute HTTPS URL')}
 if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error(key+' must be an HTTPS URL without credentials or a fragment')
 if(!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/i.test(url.hostname))throw Error(key+' has an invalid CDN hostname')
 if(!fs.existsSync('lab/'+file))throw Error(key+' requires the matching bundled model for verification')
 modelSources[id]={url:url.href,sha256:assetTag('lab/'+file).slice(1,-1)}
 cdnOrigins.add(url.origin)
}

const server=https.createServer({cert,key},(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Cross-Origin-Opener-Policy','same-origin')
 res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
 if(req.url==='/probe-page')return res.end(fs.readFileSync('voice-lab-03.html'))
 if(req.url.startsWith('/rtc/')){
  const r=require('http').get({hostname:'127.0.0.1',port:7880,path:req.url},x=>{res.writeHead(x.statusCode);x.pipe(res)})
  r.on('error',()=>{res.writeHead(502);res.end()});return
 }
 const modelConnect=req.url==='/lab/engine.js'&&cdnOrigins.size?' '+[...cdnOrigins].join(' '):''
 res.setHeader('Content-Security-Policy',"default-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; script-src 'self' blob: 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:"+modelConnect+"; frame-ancestors 'none'")
 if(req.method==='GET'&&req.url==='/lab/room-config.json'){
  res.setHeader('Content-Type','application/json; charset=utf-8')
  return res.end(JSON.stringify({preview,guestPinRequired:!!PIN}))
 }
 if(req.method==='GET'&&req.url==='/lab/model-sources.json'){
  res.setHeader('Content-Type','application/json; charset=utf-8')
  return res.end(JSON.stringify(modelSources))
 }
 if(req.url==='/lab'){res.writeHead(302,{Location:'/lab/'});return res.end()}
 if(req.url.startsWith('/lab/')){
  const file=req.url==='/lab/'?'page.html':req.url.slice(5)
  const type={html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css; charset=utf-8',onnx:'application/octet-stream',wasm:'application/wasm'}[file.split('.').pop()]
  if(!/^[a-zA-Z0-9_.-]+[.](js|mjs|css|html|onnx|wasm)$/.test(file)||!fs.existsSync('lab/'+file)){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type',type)
  if(!file.endsWith('html'))res.setHeader('Cache-Control','private,no-cache')
  if(/\.(onnx|wasm)$/.test(file)&&(req.method==='GET'||req.method==='HEAD')){
   const tag=assetTag('lab/'+file)
   res.setHeader('ETag',tag)
   const candidates=(req.headers['if-none-match']||'').split(',').map(s=>s.trim().replace(/^W\//,''))
   if(candidates.includes(tag)||candidates.includes('*')){res.writeHead(304);return res.end()}
   if(req.method==='HEAD')return res.end()
  }
  return fs.createReadStream('lab/'+file).pipe(res)
 }
 res.setHeader('Content-Type','text/html; charset=utf-8')
 res.end(fs.readFileSync('index.html'))
})
server.on('upgrade',(r,s,head)=>{
 s.on('error',()=>{})
 if(r.headers.origin!=='https://'+r.headers.host)return s.destroy()
 if(r.url==='/control')return ctrl.handleUpgrade(r,s,head,join)
 if(/^\/rtc(?:[?\/]|$)/.test(r.url)){
  const u=require('net').connect(7880,'127.0.0.1',()=>{
   u.write('GET '+r.url+' HTTP/1.1\r\n'+Object.entries(r.headers).filter(([k])=>/^(host|upgrade|connection|sec-websocket-.*)$/.test(k)).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n')
   if(head.length)u.write(head)
   s.pipe(u).pipe(s)
  })
  u.on('error',()=>s.destroy());s.on('close',()=>u.destroy());u.on('close',()=>s.destroy());return
 }
 const k=r.headers['sec-websocket-key']
 if(!k||r.url!='/probe'||r.headers.origin!=='https://'+r.headers.host)return s.destroy()
 const accept=crypto.createHash('sha1').update(k+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
 s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n')
 s.end(Buffer.from([129,2,79,75,136,2,3,232]))
})
server.listen(8444,process.env.LISTEN_HOST||undefined,()=>hosts.forEach(h=>console.log('https://'+(h.includes(':')?'['+h+']':h)+':8444')))

const {WebSocketServer}=require('./ws'),ctrl=new WebSocketServer({noServer:true,maxPayload:65536})
const {SECRET,PIN,ADMIN,STUN}=process.env
if(!SECRET||SECRET.length<32||!ADMIN||ADMIN===PIN)throw Error('请先生成密钥')
const members=new Map(),edges=new Map()
const send=(s,d)=>{if(s?.readyState===1)s.send(JSON.stringify(d))}
function token(id,name){
 const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
 const body=enc({alg:'HS256',typ:'JWT'})+'.'+enc({iss:'voicekey',sub:id,name,exp:Math.floor(Date.now()/1000)+600,video:{roomJoin:true,room:'lab',canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:['microphone']}})
 return body+'.'+crypto.createHmac('sha256',SECRET).update(body).digest('base64url')
}
function sync(){
 const list=[...members.values()]
 const degree={},next=new Map(),eligible=list.filter(x=>x.direct&&!x.block&&!x.mobile)
 for(const a of list)for(const b of list){
  if(a.id>=b.id||!a.direct||!b.direct||a.block||b.block||a.mobile||b.mobile||degree[a.id]>=8||degree[b.id]>=8)continue
  if(eligible.length===10&&Math.abs(eligible.indexOf(a)-eligible.indexOf(b))===5)continue
  const k=a.id+':'+b.id
  next.set(k,edges.get(k)||crypto.randomUUID())
  for(const x of [a,b])degree[x.id]=(degree[x.id]||0)+1
 }
 edges.clear();for(const [k,v] of next)edges.set(k,v)
 for(const s of list)send(s,{list:list.map(x=>({id:x.id,name:x.name,block:x.block,mobile:x.mobile,session:edges.get([x.id,s.id].sort().join(':'))}))})
}
function join(s,r){
 const timer=setTimeout(()=>{if(!s.id)s.close()},10000)
 s.on('error',()=>s.terminate())
 s.on('close',()=>{clearTimeout(timer);if(members.delete(s.id))sync()})
 s.on('message',buf=>{
  let m;try{m=JSON.parse(buf)}catch{return s.close()}
  if(!m||typeof m!=='object')return s.close()
  if(!s.id){
   if((m.pin!==ADMIN&&(m.pin??'')!==(PIN||''))||members.size>=10)return s.close(4001,'denied')
   s.name=String(m.name||'访客').slice(0,24);s.id=crypto.randomUUID();s.admin=m.pin===ADMIN
   s.mobile=!!m.mobile||/Android|iPhone|iPad|Mobile/i.test(r.headers['user-agent'])
   s.direct=!preview&&!!m.direct;s.block=false;members.set(s.id,s)
   send(s,{id:s.id,admin:s.admin,...(preview?{preview:true}:{token:token(s.id,s.name),stun:STUN||''})});return sync()
  }
  if(typeof m.direct==='boolean'){s.direct=!preview&&m.direct;return sync()}
  if(s.admin&&typeof m.block==='boolean'&&members.has(m.to)){members.get(m.to).block=m.block;return sync()}
  if(m.session&&edges.get([s.id,m.to].sort().join(':'))===m.session)
   send(members.get(m.to),{from:s.id,session:m.session,sdp:m.sdp})
 })
}
