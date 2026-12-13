const assert=require('node:assert/strict'),WS=require('../ws')
const ca=require('fs').readFileSync(process.argv[2])
const peers=[]
function dial(pin){
 const s=new WS('wss://127.0.0.1:8444/control',{ca,origin:'https://127.0.0.1:8444'})
 peers.push(s)
 return new Promise((resolve,reject)=>{
  s.on('open',()=>s.send(JSON.stringify({pin,direct:true})))
  s.on('error',reject)
  s.on('message',raw=>{const m=JSON.parse(raw);if(m.id)s.identity=m.id;if(m.list){s.list=m.list;resolve(s)}})
  s.on('close',code=>resolve(code))
 })
}
async function until(check){
 for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,20))}
 throw Error('Roster timeout')
}
async function main(){
 assert.equal(await dial('wrong'),4001)
 const owner=await dial(process.env.ADMIN)
 for(let i=1;i<10;i++)await dial(process.env.PIN)
 const all=peers.slice(1)
 await until(()=>all.every(s=>s.list?.length===10))
 for(const s of all)assert.equal(s.list.filter(x=>x.session).length,8)
 assert.equal(await dial(process.env.PIN),4001)
 owner.send(JSON.stringify({to:all[1].identity,block:true}))
 await until(()=>all[1].list.every(x=>!x.session))
 console.log('Room limits and admin policy OK')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>peers.forEach(s=>s.terminate()))
