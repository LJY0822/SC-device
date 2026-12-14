const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture() {
  const db = {characters:[], sessions:[], messages:[], masks:[], moments:[]}, kv = new Map(), calls = [];
  let seq = 0;
  const badge = {}, text = {}, bar = {}, button = {querySelector: () => text}, status = {};
  const nodes = {'moments-updatebar':bar, 'moments-refresh':button, 'moments-refresh-badge':badge, 'moments-refresh-result':status};
  const context = vm.createContext({
    console, Date, Math: Object.create(Math), CONFIG:{STORAGE_KEYS:{DEFAULT_MASK_ID:'mask'}},
    document:{getElementById:id => nodes[id] || null}, window:{dispatchEvent(){}}, CustomEvent:class{},
    State:{generateId:() => String(++seq)},
    Storage:{
      get:() => null, kvGet:async k => kv.get(k), kvSet:async(k,v) => kv.set(k,v),
      dbGetAll:async store => db[store], dbGet:async(store,id) => db[store].find(r=>r.id===id),
      dbAdd:async(store,row) => db[store].push(row)
    },
    SCAuxAPI:{ feature:async spec => {
      calls.push(spec);
      return {raw: JSON.stringify({text:'生活动态',imageDesc:''})};
    }}
  });
  for (const file of ['chat','ta','moments','chat-message-builder']) {
    vm.runInContext(fs.readFileSync('scripts/'+file+'.js','utf8'), context);
  }
  const run = s => vm.runInContext(s,context), moments = run('Moments');
  moments.renderList = async () => {};
  moments._notifyMomentEngagementResult = () => {};
  const char = id => ({id,name:id,description:'PROFILE '+id});
  const msg = (id,sid,age=0,extra={}) => ({id,sessionId:sid,role:'user',content:id,createdAt:Date.now()-age,...extra});
  return {db,kv,context,run,moments,bar,button,text,badge,calls,char,msg,status};
}
test('48h counts include low activity and legacy/offline sessions but exclude non-chat, pending, old and future rows',async()=>{
 const f=fixture();f.db.characters=['a','b','c','never'].map(f.char);f.kv.set('moments_generation_characters_v1',['a','b','c','never','deleted']);
 f.db.sessions=[{id:'sa',characterId:'a',mode:1},{id:'sb',participantCharacterIds:['b']}];const twoDays=48*3600000;
 f.db.messages=[f.msg('a1','sa'),f.msg('b1','sb'),f.msg('b2','sb',0,{role:'assistant'}),f.msg('old','sa',twoDays+1000),f.msg('future','sa',-60000),...['system','memory'].map(role=>f.msg(role,'sa',0,{role})),f.msg('pending','sa',0,{_pending:true}),f.msg('local','sa',0,{_localOnly:true})];
 await f.moments._syncMomentsUpdateButton();const rows=await f.moments._getGenerationCandidates();assert.deepEqual(Array.from(rows,r=>[r.characterId,r.newCount]),[['b',2],['a',1],['c',0],['never',0]]);assert.equal(f.button.disabled,false);assert.equal(f.badge.textContent,'3');
 await f.moments._syncMomentsUpdateButton();assert.equal((await f.moments._getGenerationCandidates())[0].characterId,'b','repeat refresh keeps active characters eligible');
});
test('zero selection prompts settings; saved selections survive reads and deleted characters are ignored',async()=>{
 const f=fixture();f.db.characters=['a','b'].map(f.char);await f.moments._syncMomentsUpdateButton();assert.equal(f.button.disabled,true);assert.match(f.text.textContent,/齿轮/);f.kv.set('moments_generation_characters_v1',['b','deleted']);assert.deepEqual(Array.from(await f.moments._getGenerationCharacters(),r=>r.selected),[false,true]);await f.moments._syncMomentsUpdateButton();assert.equal(f.button.disabled,false);assert.equal((await f.moments._getGenerationCandidates()).length,1);
});
test('top active characters win; inactive choices shuffle without mutating the roster; up to three returns everyone',()=>{
 const f=fixture(),rows=[{characterId:'a',newCount:1},{characterId:'b',newCount:4},{characterId:'c',newCount:0},{characterId:'d',newCount:0}];f.context.Math.random=()=>0;const first=f.moments._pickGenerationCandidates(rows);assert.deepEqual(Array.from(first,r=>r.characterId),['b','a','d']);f.context.Math.random=()=>.999;assert.deepEqual(Array.from(f.moments._pickGenerationCandidates(rows),r=>r.characterId),['b','a','c']);assert.deepEqual(rows.map(r=>r.characterId),['a','b','c','d']);assert.equal(f.moments._pickGenerationCandidates(rows.slice(0,2)).length,2);assert.equal(f.moments._pickGenerationCandidates([]).length,0);
});
test('inactive generation contains only profile and enabled summaries from related sessions, never raw chat or other-role memory',async()=>{
 const f=fixture();f.db.characters=['a'].map(f.char);f.db.sessions=[{id:'s',characterId:'a',memoryEnhanceEnabled:true,memoryEnhanceHistory:[{text:'ALLOWED_MEMORY',enabled:true},{text:'DISABLED_SECRET',enabled:false}]},{id:'off',characterId:'a',memoryEnhanceEnabled:false,memoryEnhanceHistory:[{text:'OFF_MEMORY'}]},{id:'other',characterId:'b',memoryEnhanceEnabled:true,memoryEnhanceHistory:[{text:'OTHER_SECRET'}]}];f.db.messages=[{sessionId:'s',content:'RAW_SECRET'}];
 f.kv.set('moments_generation_characters_v1',['a']);await f.moments.runMomentsUpdateFromChats();const prompt=f.calls[0].userMessage;assert.match(prompt,/PROFILE a/);assert.match(prompt,/ALLOWED_MEMORY/);assert.doesNotMatch(prompt,/RAW_SECRET|DISABLED_SECRET|OTHER_SECRET|OFF_MEMORY|ACTIVE_CHAT/);
});
test('inactive without memory uses profile; active uses only the latest private session within 48 hours', async () => {
  const f = fixture();
  f.db.characters = [f.char('a')];
  f.kv.set('moments_generation_characters_v1',['a']);
  await f.moments.runMomentsUpdateFromChats();
  assert.match(f.calls[0].userMessage, /暂无总结记忆/);
  f.db.sessions = [{id:'p',characterId:'a'}, {id:'old',characterId:'a'}, {id:'g',participantCharacterIds:['dm','a']}];
  f.db.messages = [f.msg('ACTIVE_CHAT','p',100), f.msg('OTHER_AU','old',200), f.msg('STALE','p',49*3600000),
    f.msg('GROUP_SECRET','g',20,{role:'assistant',characterId:'dm'}),
    f.msg('GROUP_ONLY','g',10,{role:'assistant',characterId:'a'})];
  await f.moments.runMomentsUpdateFromChats();
  assert.match(f.calls[1].userMessage, /ACTIVE_CHAT/);
  assert.doesNotMatch(f.calls[1].userMessage, /GROUP_SECRET|GROUP_ONLY|OTHER_AU|STALE/);
});
test('concurrent refresh requests run once; partial failure does not block other selected posts; button and lock recover',async()=>{
 const f=fixture();f.db.characters=['a','b'].map(f.char);f.kv.set('moments_generation_characters_v1',['a','b']);let release;const gate=new Promise(r=>release=r);let requested=[];f.moments._generateMomentForCharacter=async r=>{requested.push(r.characterId);await gate;if(r.characterId==='a')throw Error('simulated failure');return {text:'posted',publishTime:Date.now()};};
 const first=f.moments.runMomentsUpdateFromChats();const second=f.moments.runMomentsUpdateFromChats();release();await Promise.all([first,second]);assert.equal(requested.length,2);assert.equal(f.db.moments.length,1);assert.equal(f.moments._momentsUpdateInFlight,false);assert.equal(f.button.disabled,false);await f.moments.runMomentsUpdateFromChats();assert.equal(f.db.moments.length,2,'repeated refresh remains allowed');
});

test('heavy private history and a shared DM group use a bounded prompt and the selected author even for surname responses', async () => {
  const f = fixture();
  f.db.characters = [{id:'g', data:{name:'Phillip Graves', description:'{{char}}认识{{user}}'+'设定'.repeat(15000)}}, f.char('dm')];
  f.kv.set('moments_generation_characters_v1',['g']);
  f.db.masks = [{id:'mask',name:'当前面具',detail:'PRIVATE_MASK_DETAIL'}];
  f.db.sessions = [{id:'p',characterId:'g',maskId:'mask'}, {id:'g1',participantCharacterIds:['g','dm']}];
  f.db.messages = Array.from({length:500}, (_,i) => f.msg('line'+i,'p',5000-i,{
    content:'最近消息'+i+'，'+'模拟聊天。'.repeat(100),role:i%2?'assistant':'user'
  }));
  f.db.messages.push(f.msg('base64','p',100,{content:'[图片]data:image/png;base64,'+'a'.repeat(100000)}),
    f.msg('dm','g1',20,{role:'assistant',characterId:'dm',content:'[消息|dm]DM_SECRET'}));
  let prompt;
  f.context.SCAuxAPI.feature = async spec => {
    prompt = spec.userMessage;
    return {raw:'<think>analysis</think>说明：'+JSON.stringify({
      characterName:'Graves', text:'今天的咖啡是她选的。', imageDesc:'Full scene\nsecond line',publishTime:'2020-01-01 12:00'
    })};
  };
  const start = Date.now();
  await f.moments.runMomentsUpdateFromChats();
  assert.ok(prompt.length < 9600);
  assert.match(prompt,/Phillip Graves认识当前面具/);
  assert.match(prompt,/最近消息499/);
  assert.doesNotMatch(prompt,/最近消息100|DM_SECRET|base64|PRIVATE_MASK_DETAIL/);
  assert.ok((prompt.match(/最近消息/g) || []).length <= 24);
  assert.equal(f.db.moments.length,1);
  assert.equal(f.db.moments[0].authorName,'Phillip Graves');
  assert.equal(f.db.moments[0].scImageCharacterIds[0],'g');
  assert.ok(f.db.moments[0].createdAt >= start);
  assert.equal(f.db.moments[0].text,'今天的咖啡是她选的。\n配图：Full scene second line');
});
test('group fallback accepts identified speech alone, and never uses another speaker or group summaries', async () => {
  const f = fixture();
  f.db.characters = ['a','dm'].map(f.char);
  f.kv.set('moments_generation_characters_v1',['a']);
  f.db.sessions = [{id:'g',participantCharacterIds:['a','dm'],memoryEnhanceEnabled:true,
    memoryEnhanceHistory:[{text:'GROUP_MEMORY',enabled:true}]}];
  f.db.messages = [f.msg('USER_SECRET','g'),f.msg('UNKNOWN','g',1,{role:'assistant'}),
    f.msg('other','g',2,{role:'assistant',characterId:'a',content:'[消息|dm]CROSS_ROLE'}),
    f.msg('multi','g',3,{role:'assistant',content:'[消息|a]FIRST\n[消息|dm]NEXT'}),
    f.msg('own','g',4,{role:'assistant',content:'[消息|a]AUTHOR_TEXT'})];
  const [candidate] = await f.moments._getGenerationCandidates();
  assert.equal(candidate.newCount,1);
  await f.moments.runMomentsUpdateFromChats();
  assert.match(f.calls[0].userMessage,/AUTHOR_TEXT/);
  assert.doesNotMatch(f.calls[0].userMessage,/GROUP_MEMORY|CROSS_ROLE|FIRST|NEXT|UNKNOWN|USER_SECRET/);
  f.db.messages = [];
  await f.moments.runMomentsUpdateFromChats();
  assert.doesNotMatch(f.calls[1].userMessage,/GROUP_MEMORY/);
});
test('refresh reports individual failures, rejects another author and still publishes valid JSON exactly once', async () => {
  const f = fixture();
  f.db.characters = ['a','b','c'].map(f.char);
  f.kv.set('moments_generation_characters_v1',['a','b','c']);
  f.context.SCAuxAPI.feature = async spec => {
    if (spec.userMessage.startsWith('characterName: a')) return {raw:'{"text":"',data:{choices:[{finish_reason:'length'}]}};
    if (spec.userMessage.startsWith('characterName: b')) return {raw:'{"text":"wrong","characterName":"dm"}'};
    return {raw:'{"text":"ok"}'};
  };
  await f.moments.runMomentsUpdateFromChats();
  assert.equal(f.db.moments.length,1);
  assert.equal(f.db.moments[0].authorName,'c');
  assert.match(f.status.textContent,/a · .*被截断/);
  assert.match(f.status.textContent,/b · .*其他角色/);
  assert.equal(f.button.disabled,false);
});
test('refresh accepts real line breaks in a caption but rejects truncated JSON', () => {
  const {moments} = fixture();
  const parsed = moments._safeParseJson('说明：{\n"text":"第一句\n第二句",\n"imageDesc":"light\tand shade"}');
  assert.equal(parsed.text, '第一句\n第二句');
  assert.equal(parsed.imageDesc, 'light\tand shade');
  assert.equal(moments._safeParseJson('{"text":"没有结束'), null);
});
test('the chat action guide requests context-specific captions and detailed English image descriptions', () => {
  const f = fixture();
  for (const group of [true,false]) {
    const guide = f.run('ChatMessageBuilder')._buildMessageFormatGuide(group);
    assert.match(guide,/本次会话最近的一个具体细节/);
    assert.match(guide,/60 至 100 词的英文/);
    assert.doesNotMatch(guide,/周末碎片|晚霞天空/);
  }
});
