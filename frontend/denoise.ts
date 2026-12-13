export type Model = 'off' | 'rn' | 'gt' | 'dp'

export async function denoise(model: Exclude<Model,'off'>, capture:MediaTrackConstraints, signal:AbortSignal, failed:()=>void){
  const ctx=new AudioContext({sampleRate:48000})
  let worker:Worker|undefined, stream:MediaStream|undefined, node:AudioWorkletNode|undefined
  let source:MediaStreamAudioSourceNode|undefined, output:MediaStreamAudioDestinationNode|undefined
  let timer=0, pending=0, ready=false, rejectReady:(error:Error)=>void=()=>{}
  function stop(){
    clearTimeout(timer)
    worker?.terminate();source?.disconnect();node?.disconnect()
    stream?.getTracks().forEach(t=>t.stop());output?.stream.getTracks().forEach(t=>t.stop())
    if(ctx.state!=='closed')void ctx.close().catch(()=>{})
    signal.removeEventListener('abort',abort)
  }
  function abort(){stop();rejectReady(new Error('cancelled'))}
  function fault(){if(signal.aborted)return;stop();if(ready)failed();else rejectReady(new Error('denoiser failed'))}
  signal.addEventListener('abort',abort,{once:true})
  try{
    signal.throwIfAborted()
    if(ctx.sampleRate!==48000)throw Error('unsupported sample rate')
    const running=ctx.resume()
    void running.catch(()=>{})
    await new Promise<void>((resolve,reject)=>{
      rejectReady=reject
      timer=window.setTimeout(fault,60000)
      worker=new Worker('/lab/engine.js')
      worker.onerror=fault
      worker.onmessageerror=fault
      worker.onmessage=({data})=>{
        if(data.error){fault();return}
        if(data.ready!==undefined){clearTimeout(timer);resolve();return}
        pending=Math.max(0,pending-1)
        if(!pending)clearTimeout(timer)
        if(data.y?.length&&!signal.aborted)node?.port.postMessage(data.y,[data.y.buffer])
      }
      worker.postMessage(`${model}:1`)
    })
    signal.throwIfAborted()
    await running
    await ctx.audioWorklet.addModule('/lab/audio.js')
    signal.throwIfAborted()
    stream=await navigator.mediaDevices.getUserMedia({audio:{...capture,channelCount:1,noiseSuppression:false}})
    signal.throwIfAborted()
    ready=true
    stream.getAudioTracks().forEach(t=>t.addEventListener('ended',fault,{once:true}))
    source=ctx.createMediaStreamSource(stream)
    node=new AudioWorkletNode(ctx,'capture',{outputChannelCount:[1],processorOptions:{buffer:model==='rn'?2400:3840}})
    output=ctx.createMediaStreamDestination()
    output.channelCount=1
    node.port.onmessage=({data})=>{
      if(signal.aborted||typeof data==='string')return
      if(pending>=40){fault();return}
      if(!pending)timer=window.setTimeout(fault,3000)
      pending++
      worker?.postMessage(data,[data.buffer])
    }
    source.connect(node);node.connect(output)
    return output.stream.getAudioTracks()[0]
  }catch(error){stop();throw error}
}
