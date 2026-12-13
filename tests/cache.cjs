const assert=require('node:assert/strict'), fs=require('node:fs'), https=require('node:https'), path=require('node:path')
const dir=process.argv[2], ca=fs.readFileSync(path.join(dir,'tls/cert.pem'))
function request(url,tag){
 return new Promise((resolve,reject)=>{
  const headers=tag?{'If-None-Match':tag}:{}
  https.get('https://127.0.0.1:8444'+url,{ca,headers,timeout:5000},res=>{
   const chunks=[]
   res.on('data',chunk=>chunks.push(chunk))
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}))
   res.on('error',reject)
  }).on('timeout',function(){this.destroy(new Error('HTTP test timed out'))}).on('error',reject)
 })
}
async function main(){
 const tags=new Map()
 for(const [file,text] of [['gtcrn_simple.onnx','model-a'],['dpdfnet_baseline.onnx','model-b'],['rn.wasm','model-c']]){
  const res=await request('/lab/'+file)
  assert.equal(res.status,200)
  assert.equal(res.body,text)
  assert.equal(res.headers['cache-control'],'private,no-cache')
  assert.match(res.headers.etag,/^"[a-f0-9]{64}"$/)
  tags.set(file,res.headers.etag)
 }
 assert.equal(new Set(tags.values()).size,3)
 for(const [file,tag] of tags){
  const res=await request('/lab/'+file,'"other", W/'+tag)
  assert.equal(res.status,304)
  assert.equal(res.headers.etag,tag)
  assert.equal(res.body,'')
 }
 const file='gtcrn_simple.onnx'
 fs.writeFileSync(path.join(dir,'lab',file),'model-z')
 const updated=await request('/lab/'+file,tags.get(file))
 assert.equal(updated.status,200)
 assert.equal(updated.body,'model-z')
 assert.notEqual(updated.headers.etag,tags.get(file))
 assert.equal((await request('/lab/missing.onnx','*')).status,404)
 assert.equal((await request('/lab/engine.js','*')).status,200)
 console.log('Model and WASM cache validation passed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
