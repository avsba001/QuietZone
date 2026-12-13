const fs=require('node:fs'),assert=require('node:assert/strict')
const mod=new WebAssembly.Module(fs.readFileSync('lab/rn.wasm'))
const wasi={}
for(const f of WebAssembly.Module.imports(mod))wasi[f.name]=()=>8
const w=new WebAssembly.Instance(mod,{wasi_snapshot_preview1:wasi}).exports
w._initialize?.()
const ptr=w.init()
let peak=0
for(let n=0;n<20;n++){
 const frame=new Float32Array(w.memory.buffer,ptr,480)
 for(let j=0;j<480;j++)frame[j]=Math.sin((480*n+j)*.08)*8192
 w.run()
 peak=Math.max(peak,...new Float32Array(w.memory.buffer,ptr,480))
}
assert(peak>0&&Number.isFinite(peak))
console.log('RNNoise OK')
