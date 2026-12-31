// Run from the repository root with node tests/projects-rp02.cjs.
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const db=new Map(),switches=[];
let seq=0,calls=0;
const Storage={get:()=>null,kvGet:async k=>db.get(k)?.value,dbGet:async (name,k)=>db.get(k),db:{transaction(){
  const tx={objectStore:()=>store,abort(){tx.aborted=true;tx.onabort()}};
  function request(result){const r={result};queueMicrotask(()=>{r.onsuccess();if(!tx.aborted)tx.oncomplete?.()});return r;}
  const store={get:k=>request(db.get(k)),getAll:([a,b])=>request([...db.values()].filter(r=>r.key>=a&&r.key<=b)),put:r=>db.set(r.key,r)};
  return tx;
}}};
const ctx=vm.createContext({Storage,State:{generateId:()=>String(++seq)},localStorage:{getItem:()=>null},structuredClone,
  IDBKeyRange:{bound:(a,b)=>[a,b]},console,document:{querySelectorAll:()=>switches},SystemActions:{_routes:{}},
  SCAuxAPI:{configured:()=>true},Chat:{},setTimeout,clearTimeout});
for(const file of ['sc-roster','sc-projects','sc-context','sc-sync','sc-chat']){
  let src=fs.readFileSync('scripts/'+file+'.js','utf8');
  if(file==='sc-chat')src=src.split('SCChat.original=')[0];
  vm.runInContext(src,ctx);
}
const [P,R,C,S,H]=vm.runInContext('[SCProjects,SCRoster,SCContext,SCSync,SCChat]',ctx);
S._allKeys=async()=>[...db.keys()];
Object.assign(R,{scope:async()=>({}),prefs:async()=>({timezone:'UTC'}),get:async()=>({tasks:[]}),aiContext:async()=>({}),chatContext:async()=>'',ai:async(_,input)=>{
  calls++;return {value:{create:{title:'修车'},updates:input.due.map(p=>({id:p.id,progress:'已到货',invite:'一起去吗'}))}};
}});
(async()=>{
const sid='s',cid='c',scope={sid,cid},session={id:sid,participantCharacterIds:[cid]};
const add=(title,visibility='shared')=>P.save(scope,{title,visibility,state:'active',publicText:'公开的零件信息'});
let work=await add('维修'),privateItem=await add('秘密礼物','secret');
const preview=()=>H.prepare([{role:'system',content:'rules'}],session,null,C.normalize());
assert((await preview()).some(m=>m.content.includes('维修')));
assert(!(await preview()).some(m=>m.content.includes('秘密礼物')));
assert.equal(await P.context({...session,id:'elsewhere'},null,[]),'');
assert.equal(await P.context({...session,participantCharacterIds:['c','d']},null,[]),'');
for(let i=0;i<2;i++){switches.push({dataset:{}});await P.bindToggle(switches[i],sid);}
switches[0].checked=false;await switches[0].onchange();assert(!switches[1].checked);
assert(!(await preview()).some(m=>m.content.includes('维修')));
switches[1].checked=true;await switches[1].onchange();assert(switches[0].checked);
assert(C.normalize({order:['world','roster','cross']}).order.join().startsWith('world,roster,projects,cross'));
assert.equal((await P.forum(cid)).summary,'');
await P.write({...scope,kind:'prefs',auto:true});
await P.run(sid,cid);await P.run(sid,cid);assert.equal(calls,1);
const rows=await P.list(sid,cid);assert.equal(rows.length,3);
assert(rows.find(p=>p.title==='维修').invite);assert(!rows.find(p=>p.title==='秘密礼物').invite);
await assert.rejects(P.save(work,{current:'stale'}));
await add('公开活动','public');assert.equal((await P.forum(cid)).summary,'公开的零件信息');
const fifth=await add('第五项');
await assert.rejects(add('第六项'),/5/);
const peer={...fifth,id:'six',title:'six',modified:fifth.modified+1,version:'peer'};
assert(await P.merge({key:P.key(peer),value:peer}));
assert.equal(P.active(await P.list(sid,cid)).length,5);assert.equal((await P.list(sid,cid)).length,6);
await P.remove(fifth);
assert(!await P.merge({key:P.key(fifth),value:fifth}));
assert(!await P.merge({key:P.key(peer),value:peer}));
assert(!(await P.list(sid,cid)).some(p=>p.id===fifth.id));
const delta=await S.settingsSnapshot(Date.now()+7*86400000);
assert(delta.kv.some(r=>r.value.deleted));assert(delta.kv.some(r=>r.value.kind==='inject'));
assert(delta.kv.some(r=>r.value.kind==='prefs'));
assert(fs.readFileSync('scripts/sc-terminal.js','utf8').includes("['projects','个人事项'"));
assert(fs.readFileSync('index.html','utf8').includes('id="page-projects"'));
console.log('PASS navigation, switch parity, injection, privacy, forum, autonomy, invitations, cap, delta, stale edits and tombstones');
})().catch(e=>{console.error(e);process.exitCode=1});
