class Capture extends AudioWorkletProcessor {
 constructor(options){
  super();this.buffer=options.processorOptions.buffer;this.block=new Float32Array(480);this.i=0;this.q=[];this.p=0;this.live=false
  this.port.onmessage=({data})=>{
   this.q.push(...data)
   if(this.q.length-this.p>9600){this.p=this.q.length-3840;this.port.postMessage('overflow')}
   if(this.q.length-this.p>=this.buffer)this.live=true
  }
 }
 process([input],[[out]]){
  if(!input[0])return true
  for(let j=0;j<out.length;j++){
   this.block[this.i++]=input[0][j]
   if(this.i===480){this.port.postMessage(this.block);this.i=0}
   if(this.live&&this.p===this.q.length){this.live=false;this.port.postMessage('underflow')}
   if(this.live)out[j]=this.q[this.p++]
  }
  if(this.p>4096){this.q.splice(0,this.p);this.p=0}
  return true
 }
}
registerProcessor('capture',Capture)
