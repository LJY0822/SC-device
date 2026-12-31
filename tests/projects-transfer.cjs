// Offline regression. Exercise production serializers with in-memory IndexedDB stores.
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const names=['sessions','messages','characters','masks','album','kv'];
function memory(names){
  const data=Object.fromEntries(names.map(n=>[n,new Map()]));
  return {objectStoreNames:names,data,close(){},transaction(){
    const tx={addEventListener(){},objectStore:n=>{
      const table=data[n];
      const request=result=>{const r={result};queueMicrotask(()=>r.onsuccess?.());return r};
      return {
        clear:()=>table.clear(),put:(v,key)=>{table.set(key??v.key??v.id,structuredClone(v));return request(null)},
        get:k=>request(table.get(k)),getAll:()=>request([...table.values()]),getAllKeys:()=>request([...table.keys()]),
        delete:k=>table.delete(k),
        openCursor(range){
          const k=[...table.keys()].sort().find(key=>!range||key>range.start);
          return request(k===undefined?null:{key:k,primaryKey:k,value:table.get(k)});
        }
      }
    }};
    setImmediate(()=>tx.oncomplete?.());return tx;
  }};
}
const db=memory(names),kv=db.data.kv;
const Storage={db,kvGet:async k=>kv.get(k)?.value,kvSet:async(key,value)=>kv.set(key,{key,value}),
  get:()=>null,dbGet:async(n,k)=>db.data[n].get(k),gzipBlob:async()=>null};
const ctx=vm.createContext({Storage,Settings:{},State:{generateId:()=>crypto.randomUUID()},crypto,Blob,TextEncoder,
  console,structuredClone,localStorage:Object.create({clear(){},setItem(){}}),document:{querySelectorAll:()=>[]},
  IDBKeyRange:{lowerBound:start=>({start}),bound:(low,high,open)=>({low,high,open})},
  ProactiveScheduler:{_exclusive:f=>f()}});
for(const script of ['sc-backup','sc-backup-volumes','sc-projects','sc-sync'])
  vm.runInContext(fs.readFileSync('scripts/'+script+'.js','utf8'),ctx);
const [B,V,P,S]=vm.runInContext('[SCBackup,SCVolumes,SCProjects,SCSync]',ctx);
// Fake staging only. The actual snapshot, packing, validation and restore run unchanged.
V.temp=async()=>{const t=memory(['meta','entries','rows','volumes']);
  t.transaction=()=>({objectStore:()=>({openCursor:range=>{
    const r={};
    queueMicrotask(()=>{
      const [store,key=""]=range.low;
      const v=[...t.data.rows.values()].filter(v=>v.store===store&&v.key>key).sort((a,b)=>a.key<b.key?-1:1)[0];
      r.result=v?{value:v,key:[store,v.key]}:null;r.onsuccess();
    });return r;
  }})});return t};
V.put=async(t,n,v,k)=>t.data[n].set(k??(n==='rows'?JSON.stringify([v.store,v.key]):v.id??v.index),structuredClone(v));
V.get=async(t,n,k)=>structuredClone(t.data[n].get(Array.isArray(k)?JSON.stringify(k):k));
V.rows=async function*(t,n){yield* t.data[n].values()};
V.channel=()=>({run:fn=>fn(),stop(){}});
V.recoveryDB=async()=>memory(['meta']);
(async()=>{
const scope={sid:'s',cid:'c'};
for(const data of [{kind:'item',...scope,id:'i',state:'active',title:'车辆',log:[{text:'更换零件'}],visibility:'secret',invite:'周日？'},
 {kind:'item',...scope,id:'del',deleted:true},{kind:'inject',sid:'s',enabled:false},{kind:'prefs',...scope,auto:true}])await P.write(data);
const expected=[...kv.values()].map(r=>r.value);
function verify(){for(const v of expected)assert.deepEqual(structuredClone(kv.get(P.key(v)).value),structuredClone(v))}
const full=JSON.parse(JSON.stringify(await B.snapshot()));kv.clear();await B.importAll(full);verify();
const tmp=await V.temp();await V.snapshot(tmp);const m=await V.build(tmp);
const files=[new File([JSON.stringify(m)],'test.scmanifest.json'),...[...tmp.data.volumes.values()].map(v=>new File([v.blob],v.filename))];
const staged=await V.stageFiles(files);kv.clear();await V.restore(staged.db,'replace');verify();
S.STORES=[]; // Isolate the settings-only incremental case.
const delta=JSON.parse(JSON.stringify(await S.buildDelta()));kv.clear();await S.applyDelta(delta);verify();
const newer=await P.write({...expected[0],title:'新进展'});await S.applyDelta(delta);assert.equal(kv.get(P.key(newer)).value.title,'新进展');
await P.remove(newer);await S.applyDelta(delta);assert.equal(kv.get(P.key(newer)).value.deleted,true);
console.log('PASS full, split files, settings-only delta, stale import and deletion');
})().catch(e=>{console.error(e);process.exitCode=1});
