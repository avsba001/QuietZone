const assert=require('node:assert/strict'), fs=require('node:fs'), https=require('node:https'), path=require('node:path'), vm=require('node:vm'), crypto=require('node:crypto')
const ca=fs.readFileSync(path.join(process.argv[2],'tls/cert.pem'))
function request(url){
 return new Promise((resolve,reject)=>{
  https.get('https://127.0.0.1:8444'+url,{ca,timeout:5000},async res=>{
   try{const chunks=[];for await(const chunk of res)chunks.push(chunk);resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()})}catch(e){reject(e)}
  }).on('timeout',function(){this.destroy(new Error('HTTP test timed out'))}).on('error',reject)
 })
}
const hash=text=>crypto.createHash('sha256').update(text).digest('hex')
async function main(){
 const config=await request('/lab/model-sources.json')
 assert.equal(config.status,200)
 assert.equal(config.headers['cache-control'],'no-store')
 const sources=JSON.parse(config.body)
 assert.deepEqual(sources,{rn:{url:'https://rn.example.test/rn.wasm',sha256:hash('model-c')},gt:{url:'https://gt.example.test/model.onnx',sha256:hash('model-a')},dp:{url:'dpdfnet_baseline.onnx'}})
 const engine=await request('/lab/engine.js'), home=await request('/')
 assert.match(engine.headers['content-security-policy'],/connect-src 'self' wss: https:\/\/rn\.example\.test https:\/\/gt\.example\.test;/)
 assert.doesNotMatch(home.headers['content-security-policy'],/example\.test/)
 let corrupt=false
 const seen=[]
 const worker=vm.createContext({crypto:crypto.webcrypto,onmessage:null,fetch:async(url,opts)=>{
  seen.push(url)
  if(url==='model-sources.json')return new Response(JSON.stringify(sources))
  assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.referrerPolicy,'no-referrer')
  return new Response(corrupt?'wrong':url===sources.rn.url?'model-c':url===sources.gt.url?'model-a':'model-b')
 }})
 vm.runInContext(engine.body,worker)
 for(const [name,body] of [['rn','model-c'],['gt','model-a'],['dp','model-b']]){
  assert.equal(Buffer.from(await worker.modelBytes(name)).toString(),body)
  assert.equal(seen.at(-1),sources[name].url)
 }
 corrupt=true
 await assert.rejects(worker.modelBytes('rn'),/CDN/)
 assert.equal(seen.at(-1),sources.rn.url)
 console.log('Model source config, worker policy and CDN checksum passed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
