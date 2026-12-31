// Node 22+. Exercise real package encoding / decoding, simulated IDB and two devices.
const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['sc-backup','sc-sync','sc-context','sc-aux-api'].map(n=>fs.readFileSync('scripts/'+n+'.js','utf8').replace('SCAuxAPI.init();','')).join('\n');
function device(){
  const tables={},local=new Map(),kv=new Map(),settings=new Map(),state={accept:true,prompts:0};
  const table=n=>tables[n]??=new Map();
  const ls={getItem:k=>local.get(k)??null,setItem:(k,v)=>{
    if(state.quota&&k.startsWith('sc_rp02_')){state.quota=false;throw Error('quota');}local.set(k,v);
  },removeItem:k=>local.delete(k)};
  const Storage={
    dbGetAll:async n=>[...table(n).values()],dbGet:async(n,k)=>table(n).get(k),
    dbPut:async(n,r)=>table(n).set(r.id||r.key,r),dbDelete:async(n,k)=>table(n).delete(k),
    kvSet:async(k,v)=>kv.set(k,v),kvGet:async k=>kv.get(k),get:k=>settings.get(k)??null,set:(k,v)=>settings.set(k,v),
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
    Storage,{},ls,()=>{state.prompts++;return state.accept},()=>1,{reload(){}});
  kv.set(sync.KV.CURSOR,Date.now());
  return {settings,actors:table('characters'),sync,context,state,local,kv,s:table('sessions'),copies:table('kv')};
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
  const pc=device(),phone=device();
  const preset=(id,name,updatedAt,model)=>({id,name,updatedAt,data:{apiKey:'test',baseUrl:'https://example.invalid',model}});
  const base=preset('home','hajimi',1,'old');
  const remote=preset('office','hajimi',2,'new');
  const legacy=preset('copy','hajimi（同步）',1,'copy');
  phone.settings.set('api_config_presets',{home:base,copy:legacy});
  phone.settings.set('current_api_config','home');
  phone.settings.set('api_key','existing');
  pc.settings.set('api_config_presets',{office:remote});
  pc.settings.set('current_api_config','office');
  pc.actors.set('actor',{id:'actor',updatedAt:Date.now(),scApiPresetId:'office'});
  const incoming=await pack(pc);
  await phone.sync.applyDelta(incoming);
  assert.equal(phone.actors.get('actor').scApiPresetId,'home');
  assert.equal(phone.settings.get('api_model'),'new');
  assert.equal(phone.settings.get('current_api_config'),'home');
  assert.equal(phone.settings.get('api_config_presets').home.id,'home');
  for(let i=0;i<3;i++){
    await pc.sync.applyDelta(await pack(phone));
    await phone.sync.applyDelta(await pack(pc));
  }
  assert.deepEqual(Object.keys(phone.settings.get('api_config_presets')),['home','copy']);
  assert.deepEqual(phone.settings.get('api_config_presets').copy,legacy);
  assert.equal(pc.settings.get('api_config_presets').office.data.model,'new');
  const names=phone.sync.mergePresets({home:base},{home:preset('home','other',3,'different')});
  assert.equal(Object.keys(names.value).length,2);
  assert.equal(names.value[names.ids.home].name,'other');
  assert.equal(phone.sync.mergePresets({office:remote},{home:base}).value.office.data.model,'new');
  const aux=(id,name,updatedAt)=>({id,name,updatedAt,config:{apiKey:'test',baseUrl:'example.invalid',model:String(updatedAt)}});
  phone.settings.set('sc_aux_api_profiles_v1',{activeId:'local',items:[aux('local','aux',1)]});
  phone.settings.set('sc_aux_api_v1',aux('local','aux',1).config);
  phone.settings.set('image_gen_config_presets',{home:base});
  await phone.sync.applySettings({local:[
    {key:'sc_aux_api_profiles_v1',value:{activeId:'remote',items:[aux('remote','aux',2)]}},
    {key:'image_gen_config_presets',value:{office:remote}}]});
  assert.equal(phone.settings.get('sc_aux_api_v1').model,'2');
  assert.equal(phone.settings.get('sc_aux_api_profiles_v1').activeId,'local');
  assert.equal(phone.settings.get('image_gen_config_presets').home.data.model,'new');
  const start=pc.context.normalize({layers:{enabled:true,items}});
  const edit=structuredClone(start);
  edit.layers.items.push({text:'4',enabled:true,priority:'P0'});
  pc.context.stampCore(start,edit);
  assert(edit.layers.coreAt>0);
  const budget=structuredClone(edit);budget.layers.budget=4000;
  pc.context.stampCore(edit,budget);
  assert.equal(budget.layers.coreAt,edit.layers.coreAt);
  for(const dev of [pc,phone])dev.s.set(id,{id,updatedAt:1});
  pc.local.set(key,JSON.stringify(edit));phone.local.set(key,JSON.stringify(start));
  phone.state.accept=false;
  const four=await pack(pc);
  await phone.sync.applyDelta(four);
  assert.deepEqual(phone.context.load(id),edit);
  assert.equal(phone.state.prompts,0);
  const five=structuredClone(edit);five.layers.items.at(-1).text='5';
  phone.context.stampCore(edit,five);
  phone.local.set(key,JSON.stringify(five));
  await phone.sync.applyDelta(four);
  assert.deepEqual(phone.context.load(id),five);
  await pc.sync.applyDelta(await pack(phone));
  assert.deepEqual(pc.context.load(id),five);
  const six=structuredClone(five);six.layers.items=[];six.layers.stage='other';
  pc.context.stampCore(five,six);pc.local.set(key,JSON.stringify(six));
  await phone.sync.applyDelta(await pack(pc));
  assert.equal(phone.context.load(id).layers.items.length,0);
  assert.equal(phone.context.load(id).layers.stage,'');
  assert.equal(phone.state.prompts,1);
  console.log('RP27 PASS: named presets, active and role IDs, repeated roundtrips, core-only clock, deletion, stale packets and independent stage conflict');
  console.log('RP-02.2 PASS: snapshots, 95 sources, P0-P2, draft, replay, conflicts, restore, rollback, legacy, relay, clear');
})().catch(e=>{console.error(e);process.exitCode=1});
