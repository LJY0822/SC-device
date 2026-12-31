// Node 22+. Exercise real package encoding / decoding, simulated IDB and two devices.
const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['sc-backup','sc-sync','sc-context'].map(n=>fs.readFileSync('scripts/'+n+'.js','utf8')).join('\n');
function device(){
  const tables={},local=new Map(),kv=new Map(),state={accept:true};
  const table=n=>tables[n]??=new Map();
  const ls={getItem:k=>local.get(k)??null,setItem:(k,v)=>{
    if(state.quota&&k.startsWith('sc_rp02_')){state.quota=false;throw Error('quota');}local.set(k,v);
  },removeItem:k=>local.delete(k)};
  const Storage={
    dbGetAll:async n=>[...table(n).values()],dbGet:async(n,k)=>table(n).get(k),
    dbPut:async(n,r)=>table(n).set(r.id||r.key,r),dbDelete:async(n,k)=>table(n).delete(k),
    kvSet:async(k,v)=>kv.set(k,v),kvGet:async k=>kv.get(k),get:()=>null,
    db:{transaction(n,mode){
      const tx={objectStore:()=>({
        put:r=>{if(state.abort)throw Error('abort');table(n).set(r.id,structuredClone(r));},
        getAllKeys:()=>{const req={result:[...table(n).keys()]};queueMicrotask(()=>req.onsuccess());return req;}
      }),abort(){this.failed=true;}};
      if(mode==='readwrite')queueMicrotask(()=>tx.failed?tx.onabort():tx.oncomplete());
      return tx;
    }}
  };
  const [sync,context]=new Function('Storage','Settings','localStorage','confirm','prompt','location',src+'\nreturn [SCSync,SCContext]')(
    Storage,{},ls,()=>state.accept,()=>1,{reload(){}});
  kv.set(sync.KV.CURSOR,Date.now());
  return {sync,context,state,local,kv,s:table('sessions'),copies:table('kv')};
}
(async()=>{
  const a=device(),b=device(),id='a';
  const history=Array.from({length:95},(_,i)=>({id:String(i),text:'记忆'+i,userRoundTo:i+1,enabled:true}));
  const groups=a.context.batches(history);
  const stages=groups.map(({id,sources},i)=>({id,sources,text:'手写'+i,enabled:i!==2}));
  const items=['P0','P1','P2'].map((priority,i)=>({priority,text:'条目'+i,enabled:i!==1}));
  const plan=a.context.normalize({custom:true,layers:{items,stages,enabled:true,stage:'补充',budget:8000,recall:3,recent:10},off:['forum']});
  const [key,draft]=a.sync.memoryKeys(id);
  a.s.set(id,{id,updatedAt:1,memoryEnhanceEnabled:true,memoryEnhanceHistory:history});
  a.s.set('b',{id:'b',updatedAt:1});
  a.local.set(key,JSON.stringify(plan));a.local.set('private','EXCLUDED');
  a.local.set(draft,JSON.stringify({[groups[0].id]:{stage:'草稿',facts:['候选',items[0]]}}));
  assert.equal((await a.sync.preview()).memory,1);
  const pack=async dev=>JSON.parse(JSON.stringify(await dev.sync.buildDelta()));
  const pkg=await pack(a);
  assert.equal(pkg.data.sessions.length,1);assert(!JSON.stringify(pkg).includes('EXCLUDED'));
  assert.equal((await b.sync.applyDelta(pkg)).memory.applied,1);
  assert.deepEqual(b.context.load(id),plan);assert.equal(b.local.get(draft),a.local.get(draft));
  assert.deepEqual(b.s.get(id).memoryEnhanceHistory,history);
  assert.equal((await b.sync.applyDelta(pkg)).memory.applied,0);
  assert.equal(b.copies.size,0);
  plan.layers.items[0].text='只改核心';a.local.set(key,JSON.stringify(plan));
  const next=await pack(a);
  b.state.accept=false;
  assert.equal((await b.sync.applyDelta(next)).memory.kept,1);
  assert.notEqual(b.local.get(key),a.local.get(key));assert.equal(b.copies.size,1);
  b.state.accept=true;await b.sync.restoreMemory();assert.deepEqual(b.context.load(id),plan);
  assert.equal(b.copies.size,2);
  const prior=b.local.get(key);
  for(const flag of ['quota','abort']){
    b.state[flag]=true;await assert.rejects(b.sync.applyDelta(pkg));b.state[flag]=false;
    assert.equal(b.local.get(key),prior);assert.equal(b.local.get(draft),a.local.get(draft));
  }
  await b.sync.applyDelta(pkg);assert.notEqual(b.local.get(key),prior);
  await b.sync.applyDelta({...pkg,memory:undefined});assert.equal(b.local.get(key),pkg.memory[0].plan);
  await assert.rejects(b.sync.applyDelta({...pkg,memory:[{id,plan:'{',review:null}]}));
  const c=device();await c.sync.applyDelta(await pack(b));assert.deepEqual(c.context.load(id),b.context.load(id));
  a.context.clearLayers(id);await c.sync.applyDelta(await pack(a));
  assert.equal(c.local.has(draft),false);assert.equal(c.context.load(id).layers.items.length,0);
  console.log('RP-02.2 PASS: snapshots, 95 sources, P0-P2, draft, replay, conflicts, restore, rollback, legacy, relay, clear');
})().catch(e=>{console.error(e);process.exitCode=1});
