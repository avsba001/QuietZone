let context:AudioContext|undefined
export function audio(){
  if(!context || context.state==='closed') context=new AudioContext()
  if(context.state!=='running') void context.resume().catch(()=>{})
  return context
}

export async function gate(track:MediaStreamTrack, stereo:boolean, signal:AbortSignal,
  config:()=>{micVolume:number;vad:boolean;threshold:number}, report:(db:number,open:boolean)=>void, failed:()=>void){
  if(signal.aborted){track.stop();signal.throwIfAborted()}
  const ctx=audio()
  let node:AudioWorkletNode|undefined, source:MediaStreamAudioSourceNode|undefined
  let output:MediaStreamAudioDestinationNode|undefined
  signal.addEventListener('abort',()=>{
    track.stop();source?.disconnect();node?.disconnect();node?.port.close()
    output?.stream.getTracks().forEach(t=>t.stop())
  },{once:true})
  track.addEventListener('ended',failed,{signal})
  await ctx.audioWorklet.addModule('/lab/voice-gate.js')
  signal.throwIfAborted()
  const channels=stereo?2:1
  source=ctx.createMediaStreamSource(new MediaStream([track]))
  output=ctx.createMediaStreamDestination()
  output.channelCount=channels
  node=new AudioWorkletNode(ctx,'voice-gate',{outputChannelCount:[channels],processorOptions:config()})
  node.onprocessorerror=failed
  node.port.onmessage=({data})=>{if(!signal.aborted)report(data.db,data.open)}
  source.connect(node).connect(output)
  return {track:output.stream.getAudioTracks()[0],port:node.port}
}

// Tap the incoming stream before local attenuation. Keep native playout up to unity.
export function monitor(player:HTMLMediaElement, activity:(on:boolean)=>void){
  const ctx=audio(), original=player.srcObject as MediaStream
  const source=ctx.createMediaStreamSource(original), meter=ctx.createAnalyser()
  meter.fftSize=2048
  source.connect(meter)
  const samples=new Float32Array(meter.fftSize)
  let until=0, boost:GainNode|undefined, dest:MediaStreamAudioDestinationNode|undefined
  const timer=window.setInterval(()=>{
    meter.getFloatTimeDomainData(samples)
    let sum=0
    for(const x of samples)sum+=x*x
    if(sum/samples.length>1e-5)until=performance.now()+220
    activity(!player.paused && performance.now()<until)
  },60)
  function reset(){
    if(!boost)return
    source.disconnect(boost);boost.disconnect();boost=undefined
    player.srcObject=original
    dest?.stream.getTracks().forEach(t=>t.stop())
    dest=undefined
  }
  return {
    volume(value:number){
      const playing=!player.paused
      const before=player.srcObject
      if(value>1){
        if(!boost){
          boost=ctx.createGain()
          dest=ctx.createMediaStreamDestination()
          source.connect(boost).connect(dest)
          player.srcObject=dest.stream
        }
        boost.gain.value=value
      }else reset()
      player.volume=Math.min(1,value)
      if(playing&&before!==player.srcObject)void player.play().catch(()=>{})
    },
    close(){clearInterval(timer);reset();source.disconnect();activity(false)}
  }
}
