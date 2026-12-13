// Streaming, mono. LocalAudio 652153b + sherpa-onnx v2.0.1 STFT.
const F=n=>new Float32Array(n),pi=Math.PI
function resample(up){
 const rate=up?16000:48000, cutoff=up?7200:7920, radius=3*rate/cutoff
 const taps=Array.from({length:up?3:1},(_,p)=>{
  const a=[]
  for(let j=-19;j<=20;j++){
   const x=j-p/3
   if(Math.abs(x)<radius)a.push([j,(x?Math.sin(2*pi*cutoff*x/rate)/(pi*x):2*cutoff/rate)*(.5+.5*Math.cos(pi*x/radius))])
  }
  return a
 })
 let q=Array(20).fill(0),i=60
 return input=>{
  q.push(...input)
  const y=[]
  while(i/3+radius<q.length){
   let v=0
   for(const [j,c] of taps[i%3])v+=q[Math.floor(i/3)+j]*c
   y.push(v);i+=up?1:9
  }
  const cut=Math.floor(i/3)-20;q.splice(0,cut);i-=3*cut
  return y
 }
}
async function modelBytes(name){
 const config=await fetch('model-sources.json')
 if(!config.ok)throw Error('无法读取降噪模型地址')
 const source=(await config.json())[name]
 if(!source)throw Error('无可用降噪模型地址')
 let response
 try{
  response=await fetch(source.url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
 }catch{
  throw Error(source.sha256?'无法从 CDN 下载降噪模型，请检查 HTTPS、CORS 和下载地址':'无法下载降噪模型')
 }
 if(!response.ok)throw Error('降噪模型下载失败 (HTTP '+response.status+')')
 const bytes=await response.arrayBuffer()
 if(source.sha256){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  const hex=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
  if(hex!==source.sha256)throw Error('CDN 降噪模型校验失败，请上传与当前镜像一致的文件')
 }
 return bytes
}
async function init(name,mode){
 if(name==='raw')return x=>x
 if(name==='rn'){
  const mod=await WebAssembly.compile(await modelBytes(name))
  const wasi={};for(const f of WebAssembly.Module.imports(mod))wasi[f.name]=()=>8
  const {exports:w}=await WebAssembly.instantiate(mod,{wasi_snapshot_preview1:wasi})
  w._initialize?.()
  const addr=w.init()
  return x=>{
   const data=new Float32Array(w.memory.buffer,addr,480)
   data.set(x.map(v=>v*32768));w.run()
   return new Float32Array(w.memory.buffer,addr,480).map(v=>v/32768)
  }
 }
 const gpu=mode==='gpu',threads=gpu?1:Number(mode||1)
 if(threads>1&&(!crossOriginIsolated||typeof SharedArrayBuffer==='undefined'))throw Error('此环境没有跨源隔离，无法启动多线程')
 if(gpu&&(!navigator.gpu||!await navigator.gpu.requestAdapter()))throw Error('无可用 WebGPU 适配器，请选 WASM')
 importScripts(gpu?'ort.webgpu.min.js':'ort.wasm.min.js')
 ort.env.wasm.numThreads=threads
 const dp=name==='dp',h=dp?160:256,N=2*h
 const session=await ort.InferenceSession.create(new Uint8Array(await modelBytes(name)),{executionProviders:gpu?[dp?{name:'webgpu',forceCpuNodeNames:['/model/spec_norm/Concat', '/model/enc/erb_conv0_buffer/Concat', '/model/enc/df_conv0_buffer/Concat', '/model/enc/df_conv0/df_conv0.1/Concat', '/model/enc/df_fc_emb/df_fc_emb.0/Split', '/model/enc/df_fc_emb/df_fc_emb.0/Concat', '/model/enc/combine/Concat', '/model/enc/emb_gru/linear_in/linear_in.0/Split', '/model/enc/emb_gru/linear_in/linear_in.0/Concat', '/model/enc/emb_gru/gru.0/grucell/Split', '/model/enc/emb_gru/gru.0/grucell/Split_1', '/model/enc/emb_gru/linear_out/linear_out.0/Split', '/model/enc/emb_gru/linear_out/linear_out.0/Concat', '/model/erb_dec/emb_gru/linear_in/linear_in.0/Split', '/model/erb_dec/emb_gru/linear_in/linear_in.0/Concat', '/model/erb_dec/emb_gru/gru.0/grucell/Split', '/model/erb_dec/emb_gru/gru.0/grucell/Split_1', '/model/erb_dec/emb_gru/gru.1/grucell/Split', '/model/erb_dec/emb_gru/gru.1/grucell/Split_1', '/model/erb_dec/emb_gru/linear_out/linear_out.0/Split', '/model/erb_dec/emb_gru/linear_out/linear_out.0/Concat', '/model/erb_dec/emb_gru/Concat', '/model/erb_dec/convt2/convt2.0/Concat', '/model/erb_dec/convt1/convt1.0/Concat', '/model/df_dec/df_gru/linear_in/linear_in.0/Split', '/model/df_dec/df_gru/linear_in/linear_in.0/Concat', '/model/df_dec/df_gru/gru.0/grucell/Split', '/model/df_dec/df_gru/gru.0/grucell/Split_1', '/model/df_dec/df_gru/gru.1/grucell/Split', '/model/df_dec/df_gru/gru.1/grucell/Split_1', '/model/df_dec/df_gru/Concat', '/model/df_dec/df_skip/Split', '/model/df_dec/df_skip/Concat', '/model/df_dec/df_convp_buffer/Concat', '/model/df_dec/df_convp/df_convp.1/Concat', '/model/df_dec/df_out/df_out.0/Split', '/model/df_dec/df_out/df_out.0/Concat', '/model/df_dec/Concat', '/model/mask/spec_buffer/Concat', '/model/df_op/coefs_buffer/Concat', '/model/df_op/spec_buffer/Concat', '/model/df_op/Concat', '/model/df_op/Concat_1', '/model/df_op/Concat_2', '/model/Concat']}:'webgpu','wasm']:['wasm']})
 const ins=session.inputNames,outs=session.outputNames,feed={}
 for(let i=1;i<ins.length;i++){
  const shape=session.inputMetadata[i].shape
  const values=F(shape.reduce((a,b)=>a*b,1))
  if(dp){
   for(let j=0;j<32;j++)values[j]=-60-30*j/31
   for(let j=0;j<96;j++)values[32+j]=.001-.0009*j/95
  }
  feed[ins[i]]=new ort.Tensor('float32',values,shape)
 }
 if(gpu){
  // Compile pipelines before microphone capture. Discard the warm-up state.
  feed[ins[0]]=new ort.Tensor('float32',F(N+2),dp?[1,1,h+1,2]:[1,h+1,1,2])
  await session.run(feed)
 }
 const down=resample(false),up=resample(true),q=[],prev=F(h),tail=F(h)
 const win=F(N).map((_,i)=>dp?Math.sin(pi/2*Math.sin(pi*(i+.5)/N)**2):Math.sin(pi*i/N))
 const cos=F(N*(h+1)),sin=F(cos.length)
 for(let k=0;k<=h;k++)for(let j=0;j<N;j++){
  const a=2*pi*k*j/N;cos[k*N+j]=Math.cos(a);sin[k*N+j]=Math.sin(a)
 }
 let first=true
 return async block=>{
  q.push(...down(block))
  if(q.length<h)return []
  const frame=F(N),spec=F(N+2)
  frame.set(prev);prev.set(q.splice(0,h));frame.set(prev,h)
  for(let j=0;j<N;j++)frame[j]*=win[j]
  for(let k=0;k<=h;k++){
   let a=0,b=0
   for(let j=0;j<N;j++){a+=frame[j]*cos[k*N+j];b-=frame[j]*sin[k*N+j]}
   spec[2*k]=a;spec[2*k+1]=b
  }
  feed[ins[0]]=new ort.Tensor('float32',spec,dp?[1,1,h+1,2]:[1,h+1,1,2])
  const result=await session.run(feed)
  for(let i=1;i<ins.length;i++)feed[ins[i]]=result[outs[i]]
  const z=result[outs[0]].data
  for(let j=0;j<N;j++){
   let v=z[0]+(j%2?-1:1)*z[N]
   for(let k=1;k<h;k++)v+=2*(z[2*k]*cos[k*N+j]-z[2*k+1]*sin[k*N+j])
   frame[j]=v*win[j]/N
  }
  const y=tail.map((v,j)=>v+frame[j]);tail.set(frame.subarray(h))
  if(first){first=false;return []}
  return up(y)
 }
}
let chain=Promise.resolve(),run
onmessage=({data})=>{chain=chain.then(async()=>{
 const t=performance.now()
 if(typeof data==='string'){run=await init(...data.split(':'));postMessage({ready:performance.now()-t});return}
 const y=Float32Array.from(await run(data))
 if(!y.every(Number.isFinite))throw Error('输出含非有限数值')
 postMessage({y,ms:performance.now()-t},[y.buffer])
}).catch(e=>postMessage({error:String(e)}))}
