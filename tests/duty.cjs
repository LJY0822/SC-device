// node tests/duty.cjs — real roster, terminal and chat context with in-memory stores.
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=['sc-roster','sc-roster-ui','sc-terminal'].map(n=>fs.readFileSync('scripts/'+n+'.js','utf8').replace('RosterPage.init();','').replace('SCTerminal.init();','')).join('\n');
function element(){
  const nodes=new Map();
  return {dataset:{},innerHTML:'',addEventListener(){},setAttribute(){},getBoundingClientRect:()=>({top:10}),
    querySelector(k){if(!nodes.has(k))nodes.set(k,element());return nodes.get(k)},
    querySelectorAll(k){return k==='[data-duty-task]'?[...this.innerHTML.matchAll(/data-duty-task="(\d+)"/g)].map(([,id])=>{
      const n=this.querySelector('task'+id);n.dataset.dutyTask=id;return n;
    }):[]}};
}
const card=element(),page=element(),modal=element();
const document={getElementById:id=>id==='terminal-feed-card'?card:page,querySelectorAll:()=>[],querySelector:()=>null};
const SystemActions={_routes:{}},State={currentPage:'page-homescreen',switchPage(p){this.currentPage=p}},
  Chat={_sanitizeAvatarSrc:()=>''},ChatMessageBuilder={_resolveCharacterTimezone:()=> 'UTC'},SCAuxAPI={configured:()=>false},
  SCUI={escape:s=>String(s??'').replaceAll('<','&lt;'),modal(title,html){modal.innerHTML=html;return modal}},
  db={characters:['A','B','C'].map(id=>({id,name:'Role '+id})),sessions:['A','B','C'].map(id=>({id,participantCharacterIds:[id]}))},
  kv={},Storage={dbGetAll:k=>db[k],dbGet:(k,id)=>db[k].find(r=>r.id===id),kvGet:k=>kv[k],get:()=>null,set(){}},
  focusIds=new Set(['A','B']),SCDaily={roles:cs=>new Map(cs.map(c=>[c.id,{focus:focusIds.has(c.id)}]))},
  SCSync={_allKeys:()=>Object.keys(kv)};
const {SCRoster,RosterPage,SCTerminal}=eval(src+'\n;({SCRoster,RosterPage,SCTerminal})');
(async()=>{
  Date.now=()=>Date.parse('2026-12-31T11:00Z');
  SCTerminal.category='duty';
  for(const id of ['A','B','C']){
    const tasks=[12,11,10,9,8,7,6].map(h=>({id:String(h),title:'task '+h,start_at:new Date(Date.UTC(2026,11,31,h)).toISOString(),
      end_at:new Date(Date.UTC(2026,11,31,h+1)).toISOString(),timezone:'UTC',schedule_date:'2026-12-31',is_private:h===11,show_in_base_feed:false,description:'SECRET'}));
    tasks.push({...tasks[1],deleted_at:1});
    kv[SCRoster.key(id,id,'2026-12-31')]={sessionId:id,characterId:id,date:'2026-12-31',tasks};
  }
  db.sessions[0].title='Role A';
  db.sessions.push({id:'alternate',title:'Other',participantCharacterIds:['A']});
  await RosterPage.refreshFeed();
  assert.deepEqual(RosterPage.feed.map(r=>r.title),['Role A','Role B']);
  assert.deepEqual(RosterPage.feed[0].tasks.map(r=>r.target.taskId),['6','7','8','9','10','11','12']);
  assert.doesNotMatch(card.innerHTML,/SECRET/);
  assert.match(card.innerHTML,/data-duty-task="5" aria-current="time"/);
  assert.doesNotMatch(await SCRoster.chatContext(db.sessions[0]),/task 11/);
  SCTerminal.step(1);assert.match(card.innerHTML,/Role B/);SCTerminal.step(-1);
  await card.querySelector('task5').onclick();
  assert.match(modal.innerHTML,/task 11/);
  assert.match(page.innerHTML,/data-generate/);
  assert.doesNotMatch(page.innerHTML,/CURRENT ASSIGNMENT|roster-current|NO ACTIVE ASSIGNMENT/);
  assert.equal((page.innerHTML.match(/aria-current="time"/g)||[]).length,1);
  assert.match(page.innerHTML,/data-state="IN_PROGRESS"/);
  assert.match(page.innerHTML,/data-state="SCHEDULED"/);
  assert.match(page.innerHTML,/data-session/);
  assert.doesNotMatch(page.innerHTML+modal.innerHTML,/data-report|data-audit|data-export|data-import|PERSONNEL COMMENT/);
  Date.now=()=>Date.parse('2026-12-31T12:00Z');await RosterPage.refreshFeed();
  assert.match(card.innerHTML,/data-duty-task="6" aria-current="time"/);
  const doc=kv[SCRoster.key('A','A','2026-12-31')];
  doc.tasks=[{...doc.tasks[0],title:'night',start_at:'2026-12-31T23:00Z',end_at:'2027-01-01T02:00Z'}];
  Date.now=()=>Date.parse('2027-01-01T01:00Z');await RosterPage.refreshFeed();
  assert.match(card.innerHTML,/night/);assert.match(card.innerHTML,/aria-current="time"/);
  await RosterPage.open({sessionId:'A',characterId:'A'});
  assert.match(page.innerHTML,/data-task-date="2026-12-31" aria-current="time"/);
  assert.equal((page.innerHTML.match(/night/g)||[]).length,1);
  doc.tasks=[];await RosterPage.refreshFeed();assert.match(card.innerHTML,/还没有已保存/);
  focusIds.clear();await RosterPage.refreshFeed();assert.match(card.innerHTML,/加入特别关注/);
  console.log('PASS duty feed, clock, overnight, focus, privacy, navigation, task details');
})().catch(err=>{console.error(err);process.exitCode=1});
