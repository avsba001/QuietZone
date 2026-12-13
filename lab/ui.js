const $=id=>document.getElementById(id),put=(id,s)=>$(id).textContent=s,pen=document.querySelector('canvas').getContext('2d')
const choose=()=>{$('backend').disabled=!['gt','dp'].includes($('model').value);if($('backend').disabled)$('backend').value='1'}
$('model').onchange=choose;choose()
let active,playback,results,clips
function draw(x,y){
 pen.clearRect(0,0,900,146)
 for(const [a,c] of [[x,'#8db6ff'],[y,'#63e7c9']]){
  pen.beginPath();pen.strokeStyle=c;pen.lineWidth=2
  a.forEach((v,i)=>pen.lineTo(900*i/a.length,73-72*Math.tanh(6*v)));pen.stroke()
 }
}
function stop(msg){
 const s=active;if(!s)return
 active=null;clearTimeout(s.watch);choose();clearInterval(s.tick);s.node?.disconnect();s.worker.terminate()
 s.stream?.getTracks().forEach(t=>t.stop());s.ctx.close()
 $('stop').disabled=true;$('start').disabled=$('model').disabled=false
 $('listen').checked=false
 $('before').disabled=$('after').disabled=!clips.n
 $('save').disabled=!results
 put('state',msg||'已停止 · 指标保留到下次检测')
}
$('mix').oninput=()=>put('percent',$('mix').value+'%')
$('listen').onchange=()=>{if(active)active.gain.gain.value=$('listen').checked?1:0}
$('stop').onclick=()=>stop()
window.onpagehide=()=>{stop();playback?.close()}
for(const id of ['before','after'])$(id).onclick=()=>{
 playback?.close()
 const ctx=playback=new AudioContext(),src=ctx.createBufferSource()
 src.buffer=ctx.createBuffer(1,clips.n,48000);src.buffer.copyToChannel(clips[id].subarray(0,clips.n),0)
 src.connect(ctx.destination);src.start()
}
$('save').onclick=()=>{
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify(results,null,2)],{type:'application/json'}))
 a.download='voice-'+results.model+'-'+results.requestedBackend+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
$('start').onclick=async()=>{
 playback?.close();playback=null
 const model=$('model').value,backendMode=$('backend').value
 let s
 try{
 const ctx=new AudioContext({sampleRate:48000});let effective=backendMode,reason="",worker=new Worker('engine.js')
 s=active={ctx,worker,gain:ctx.createGain()}
 const fail=e=>{if(active===s)stop('检测中止 · '+e)}
 const resume=ctx.resume()
 $('start').disabled=$('model').disabled=$('before').disabled=$('after').disabled=$('save').disabled=true
 $('stop').disabled=false
 clips={before:new Float32Array(720000),after:new Float32Array(720000),n:0};results=null
 for(const id of ['rtf','p95','queue','drop'])put(id,'—')
 pen.clearRect(0,0,900,146)
 put('state','加载 '+$('model').selectedOptions[0].text+' …')
 worker.onerror=e=>fail(e.message)
 const delay={rn:960,gt:0,dp:1920,raw:0}[model]
 const dry=Array(delay).fill(0),times=[]
 let pending=0,glitches=0,total=0,frames=0,mix=+$('mix').value/100,initMs
 const update=()=>{
  if(!frames)return
  const p95=times.slice().sort((a,b)=>a-b)[Math.ceil(times.length*.95)-1]
  results={model,requestedBackend:backendMode,effectiveMode:effective,fallbackReason:reason,isolated:crossOriginIsolated,initMs,frames,rtf:total/frames/10,p95,pending,glitches,settings:s.settings}
  put('rtf',results.rtf.toFixed(3));put('p95',p95.toFixed(2)+' ms');put('queue',pending*10+' ms');put('drop',glitches)
  put('detail','初始化 '+Math.round(initMs)+' ms · 已处理 '+(frames/100).toFixed(1)+' 秒 · '+(results.rtf>=1?'平均速度不足':'请结合缓冲异常判断流畅度'))
 }
 worker.onmessage=async({data:d})=>{
  if(active!==s)return
  if(d.error&&effective==='gpu'&&initMs===undefined){
   reason=d.error;effective='1'
   put('state','WebGPU 初始化失败，正在回退到单线程 WASM')
   const old=worker;old.terminate()
   worker=s.worker=new Worker('engine.js')
   worker.onmessage=old.onmessage;worker.onerror=old.onerror
   clearTimeout(s.watch);s.watch=setTimeout(()=>fail('WASM 加载超时'),120000)
   worker.postMessage(model+':1');return
  }
  if(d.error)return fail(d.error)
  if(d.ready!==undefined){
   clearTimeout(s.watch);initMs=d.ready
   try{
    put('state','请授权麦克风')
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:false,echoCancellation:false,autoGainControl:false}})
    if(active!==s){stream.getTracks().forEach(t=>t.stop());return}
    s.stream=stream
    const {sampleRate,noiseSuppression,echoCancellation,autoGainControl}=stream.getAudioTracks()[0].getSettings()
    s.settings={sampleRate,noiseSuppression,echoCancellation,autoGainControl}
    await resume;await ctx.audioWorklet.addModule('audio.js')
    if(active!==s)return
    const node=s.node=new AudioWorkletNode(ctx,'capture',{outputChannelCount:[1],processorOptions:{buffer:model==='rn'?2400:3840}})
    node.onprocessorerror=()=>fail('AudioWorklet 运行错误')
    node.port.onmessage=({data:x})=>{
     if(active!==s)return
     if(typeof x==='string'){glitches++;return}
     if(pending>=150){update();return fail('积压 1.5 秒，请改用轻量模型或关闭其他高负载程序')}
     if(pending===0)s.watch=setTimeout(()=>fail('引擎响应超时，请改用单线程 WASM'),30000);pending++;dry.push(...x);worker.postMessage(x,[x.buffer])
    }
    ctx.createMediaStreamSource(stream).connect(node).connect(s.gain).connect(ctx.destination)
    $('listen').onchange();s.tick=setInterval(update,300)
    put('state',(reason?'已回退到单线程 WASM · ':'检测中 · ')+(noiseSuppression?'浏览器仍启用了原生降噪':'请说话并加入键盘声，停止后可对比试听'))
   }catch(e){fail(e.message)}
   return
  }
  clearTimeout(s.watch);pending--;frames++;total+=d.ms;times.push(d.ms);if(times.length>1000)times.shift()
  const y=d.y;if(!y.length)return
  const x=dry.splice(0,y.length)
  if(x.length!==y.length)return fail('输入输出长度异常')
  const target=+$('mix').value/100
  for(let i=0;i<y.length;i++){
   mix+=(target-mix)*.004
   y[i]=Math.max(-1,Math.min(1,x[i]*(1-mix)+y[i]*mix))
   if(clips.n<720000){clips.before[clips.n]=x[i];clips.after[clips.n++]=y[i]}
  }
  if(frames%4===0)draw(x,y)
  s.node.port.postMessage(y,[y.buffer])
  if(frames===1)update()
 }
 $('backend').disabled=true;s.watch=setTimeout(()=>fail('加载超过 120 秒，请检查网络或换用 WASM'),120000);worker.postMessage(model+':'+$('backend').value)
 }catch(e){if(s)stop(e.message);else put('state',e.message)}
}
