const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const names=['Phillip Graves','S.C.A.R.','P.R.I.M.','Scribe','Oz','Horangi','König','Other','Oz'];
const characters=names.map((name,i)=>({name,id:String(i)}));
const sessions=characters.slice(0,6).map(c=>({id:'s'+c.id,participantCharacterIds:[c.id]}));
const messages=sessions.flatMap((s,i)=>Array.from({length:i===0?80:1},()=>({
  sessionId:s.id,createdAt:Date.now()-5000,role:'user',content:'private-'+i
})));
const records=new Map(),kv=new Map();
const Storage={dbGetAll:async n=>({characters,sessions,messages})[n],kvGet:async k=>kv.get(k),kvSet:async(k,v)=>kv.set(k,v),
  dbGet:async(n,id)=>records.get(id),dbPut:async(n,m)=>records.set(m.id,m)};
let seed=12,calls=0,post,reply='all';
const rng=Object.create(Math);
rng.random=()=>((seed=(seed*16807)%2147483647)/2147483647);
const ctx=vm.createContext({console,Storage,Math:rng,Chat:{_getSessionParticipantIdsForCrossMemory:s=>s.participantCharacterIds},
  SCProjects:{forum:async id=>({restricted:id==='0'})},
  TaPages:{_compactMessageForTaContext:x=>x,_buildAiFeatureSpec:x=>x,_runAiFeatureTask(){}},
  SCAuxAPI:{feature:async spec=>{
    calls++;
    assert(!spec.systemMessages.join('').includes('private-0'));
    assert(!spec.systemMessages.join('').includes('不得遗漏'));
    const actors=[...spec.systemMessages[2].matchAll(/^\d+\. 角色名：(.+)$/gm)].map(x=>x[1]);
    assert(actors.length>=1&&actors.length<=5);
    assert.equal(actors.length,new Set(actors).size);
    return {raw:reply==='none'?'NONE':actors.map(n=>'[朋友圈评论]'+post.id+'|'+n+'|hello').join('\n')};
  }}});
const M=vm.runInContext(fs.readFileSync('scripts/moments.js','utf8')+'\nMoments',ctx);
const send=async (text='hello')=>{
  post={id:String(records.size),text,comments:[],likes:[]};records.set(post.id,post);
  await M._runMomentEngagementAi(post);return post.comments.map(c=>c.name);
};
(async()=>{
  const key=M._MOMENTS_SELECTION_KEY;
  for(let i=0;i<8;i++)assert((await send()).every(n=>names.slice(0,6).includes(n)));
  kv.set(key,[]);await send();assert.equal(calls,8);
  kv.set(key,['6']);assert.deepEqual(await send(),['König']);
  kv.set(key,['0','1','2','3','4','5','6','8']);
  const sets=new Set(),first=new Set(),all=new Set(),sizes=new Set();
  for(let i=0;i<50;i++){
    const out=await send();first.add(out[0]);out.forEach(n=>all.add(n));sizes.add(out.length);sets.add(out.slice().sort().join('|'));
  }
  assert(!all.has('Other'));assert.equal(all.size,7);assert(first.size>3&&sets.size>5&&sizes.size>1);
  assert.equal((await send('Graves 你今天值班吗？'))[0],names[0]);
  reply='none';assert.equal((await send()).length,0);
  assert.equal(calls,61);
  console.log('PASS 50 posts:',all.size,'roles,',first.size,'first voices,',sets.size,'lineups, sizes', [...sizes]);
})().catch(e=>{console.error(e);process.exitCode=1});
