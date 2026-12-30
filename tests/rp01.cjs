// Run from the repository root with Node 22+.
const fs = require('node:fs');
const vm = require('node:vm');
const window=globalThis;
const data=new Map();
const localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
const source=['sc-context','chat-message-builder','chat','sc-ui','sc-chat'].map(name=>fs.readFileSync('scripts/'+name+'.js','utf8')).join('\n');
const run=vm.runInThisContext('(async (window, localStorage)=>{'+source+'\n'+`

    const session={id:'a',mode:0,participantCharacterIds:['1']};
    const actor={id:'1',name:'Test',description:'A short description'};
    const CONFIG={STORAGE_KEYS:{}};
    const Storage={get:()=>null,dbGet:async t=>t==='sessions'?session:actor,
      worldbookGlobalGet:async()=>[],dbGetAll:async()=>[],kvGet:async()=>null};
    const ChatTools={read:d=>d.choices[0].message,protect:t=>({text:t})};
    const SCRoster={chatContext:async()=>'roster text'};
    const pack=Chat._buildDynamicPackedHistoryForApi.bind(Chat);
    const memory=Chat._buildSessionMemorySummarySystemForApi.bind(Chat);
    Object.assign(Chat,{currentSessionId:'a',currentSession:session,
      _getCurrentSessionMode:()=>session.mode,_pendingUserQueue:['q'],
      messages:[{id:'q',sessionId:'a',role:'user',content:'hello',_pending:true,mode:0}],
      getCharacterMap:async()=>new Map([['1',actor]]),_getAlbumStickers:async()=>[],
      _getEffectiveMaskForSession:async()=>null,_isSuggestedReplyEnabledGlobal:()=>false,
      _buildSessionMemorySummarySystemForApi:()=>'summary text',
      _buildMomentsContextAssistantForSession:async()=>'moments text',
      _buildForumContextSystemForSession:async()=>'forum text',
      _buildSparkContextSystemForApi:()=>'',_isApiStreamEnabled:()=>false,
      _buildDynamicPackedHistoryForApi:async()=>[{role:'assistant',content:'past'},
        {role:'assistant',content:'【跨会话记忆｜x】other',_crossSessionMemory:true}]});
    SCChat.proactivePrompt=async()=>'proactive';
    let wire;
    window.fetch=async(url,init)=>{wire=JSON.parse(init.body);return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'Content-Type':'application/json'}})};

    const sanitized=SCContext.normalize({custom:true,off:['persona','input','history','world','world'],order:['input','forum','forum']});
    if(sanitized.off.join()!=='world'||sanitized.order.length!==9||sanitized.order[0]!=='forum')throw Error('locked sources');
    const plan0=SCContext.normalize({custom:true,order:['forum','moments'],off:['cross']});
    localStorage.setItem('sc_context_v1_a',JSON.stringify(plan0));
    if(SCContext.load('b').custom)throw Error('session scope');
    const original=[SCContext.system('moments','a'),SCContext.system('forum','b')];
    if(SCContext.arrange(original,SCContext.load('b'))!==original)throw Error('default order');

      const plan=SCContext.load('a');
      const projected=await SCContext.preview('a',plan);
      const {messages}=await Chat.buildSCContext('a','[消息]hello',await Chat._buildDynamicPackedHistoryForApi(),{preview:true},plan);
      const {stream,...payload}=projected.body;
      await SCChat.complete({baseUrl:'https://example.invalid',apiKey:'fake',payload:{...payload,messages}},session);
      const sent=SCChat.requests.get('a')[0];
      if(JSON.stringify(sent.body)!==JSON.stringify(wire))throw Error('capture mismatch');
      if(JSON.stringify(projected.body.messages)!==JSON.stringify(wire.messages))throw Error('preview mismatch '+JSON.stringify([projected.body.messages.at(-2),wire.messages.at(-2)]));
      if(JSON.stringify(wire).includes('other')||sent.ids.indexOf('forum')>sent.ids.indexOf('moments'))throw Error('order/filter');
      const safe={messages:[{role:'user',content:[{type:'image_url',image_url:{url:'private'}},{text:'Bearer test-key'}]}]};
      SCContext.record('b',null,safe,200,plan);
      if(/private|test-key/.test(JSON.stringify(SCChat.requests.get('b'))))throw Error('redaction');
      session.mode=1;
      await SCContext.preview('a',plan);
      Chat.messages[0].mode=1;
      session.scGroupMode='independent';session.participantCharacterIds.push('2');
      Chat.messages[0].mode=0;
      const empty=await SCContext.preview('a',plan);
      if(empty.ids.includes('input'))throw Error('phantom input');
      Chat.messages[0].mode=1;
      const oldQueue=Chat._pendingUserQueue;
      Chat._pendingUserQueue=[];
      const noInput=await SCContext.preview('a',plan);
      if(noInput.ids.includes('input'))throw Error('empty queue');
      Chat._pendingUserQueue=oldQueue;
      const enabled=await SCContext.preview('a',SCContext.normalize({custom:true,order:['cross']}));
      if(enabled.ids.indexOf('cross')<0||enabled.ids.indexOf('cross')>enabled.ids.indexOf('forum'))throw Error('independent source order');
      for(let n=0;n<10;n++)SCContext.record('b',null,{messages:[{role:'user',content:String(n)}]},400,plan);
      const recent=SCChat.requests.get('b');
      if(recent.length!==8||recent[0].body.messages[0].content!=='2')throw Error('retention');
      const independent=await SCContext.preview('a',plan);
      if(independent.actor!=='Test'||!independent.ids.includes('input'))throw Error('actor');
    

    Object.assign(Chat,{
      _buildDynamicPackedHistoryForApi:pack,_buildSessionMemorySummarySystemForApi:memory,
      _resolveUserDisplayNameForApi:async()=>'User',_buildCharacterNameResolverForApi:async()=>()=>actor.name,
      _getCrossSessionMemorySettings:()=>({enabled:false}),_isTimeAwarenessEnabled:()=>false
    });
    session.memoryEnhanceEnabled=true;
    session.memoryEnhanceHistory=[{userRoundFrom:1,userRoundTo:3,text:'记忆标记'+'旧'.repeat(129000)},
      {text:'隐藏标记',enabled:false}];
    const prefix='【会话总结】\\n旧版标记\\n\\n【实时历史片段】\\n\\n';
    const header='【跨模式历史合并记录｜线下片段】\\n\\n';
    const legacy={role:'assistant',content:header+prefix+'User：原话',_summaryPrefix:prefix};
    const originalJSON=JSON.stringify(legacy);
    for(const custom of [false,true]){
      const clean=SCContext.history([legacy],SCContext.normalize({custom}))[0];
      if(clean.content!==header+'User：原话'||JSON.stringify(legacy)!==originalJSON)throw Error('legacy block');
      if(SCContext.history([{role:'assistant',content:legacy.content}],SCContext.normalize({custom}))[0].content!==legacy.content)throw Error('quotation');
    }
    let cases=0;
    for(const mode of [0,1])for(const segments of [0,1,3])for(const group of ['single','shared','independent']){
      session.mode=mode;session.scGroupMode=group;
      session.participantCharacterIds=group==='single'?['1']:['1','2'];
      const records=Array.from({length:2*segments+1},(_,i)=>({
        id:'m'+i,sessionId:'a',mode:i%2?1-mode:mode,createdAt:i+1,role:'assistant',content:'重复原话'
      }));
      const before=JSON.stringify(records);
      Storage.dbGetAll=async table=>table==='messages'?records:[];
      const packed=await pack({session,currentMode:mode,pendingSet:new Set()});
      if(JSON.stringify(packed).includes('记忆标记'))throw Error('summary in history');
      for(const cfg of [{},{custom:true},{custom:true,off:['summary']}]){
        const plan=SCContext.normalize(cfg);
        const preview=await SCContext.preview('a',plan);
        const expected=cfg.off?0:1;
        const diag=SCContext.diagnostics(preview);
        const body=JSON.stringify(preview.body);
        if(diag.summary!==expected||diag.embedded||body.split('记忆标记').length-1!==expected||body.includes('隐藏标记'))throw Error('summary count');
        if(body.split('重复原话').length-1!==records.length)throw Error('lost repeated speech');
        if(Boolean(mode?diag.online:diag.offline)!==Boolean(segments))throw Error('mode diagnostics');
        if(JSON.stringify(records)!==before)throw Error('history mutated');
        cases++;
      }
    }
    const hist=Array.from({length:95},(_,i)=>({userRoundFrom:i+1,userRoundTo:i+1,
      text:(i===0?'苹果忌口':i===1?'隐藏苹果':'普通')+'记录'+i+'字'.repeat(1300),enabled:i!==1}));
    const unchanged=JSON.stringify(hist);
    const layered=SCContext.normalize({layers:{enabled:true,core:'核心标记',stage:'阶段标记'}});
    const choose=(input,opts={})=>SCContext.selectMemory(hist,{...layered.layers,...opts},input);
    const chosen=choose('苹果');
    if(chosen.stats.recent!==5||chosen.stats.recall!==1||!chosen.content.includes('苹果忌口')||chosen.content.includes('隐藏苹果'))throw Error('recall');
    if(choose('').stats.recall||choose('苹果',{recall:0}).stats.recall||choose('',{recent:0}).stats.recent)throw Error('limits');
    const small=choose('苹果',{budget:4000});
    if(small.content.length>4000||!small.stats.skipped||!small.content.includes('记录94'))throw Error('budget');
    if(JSON.stringify(hist)!==unchanged||SCContext.load('b').layers.enabled)throw Error('mutation');
    session.memoryEnhanceHistory=hist;
    session.memoryEnhanceEnabled=false;
    if(SCContext.memory(session,layered,'苹果'))throw Error('master disabled');
    session.memoryEnhanceEnabled=true;
    if(SCContext.memory(session,{...layered,custom:true,off:['summary']},'苹果'))throw Error('source disabled');
    Chat.messages=[{id:'q',sessionId:'a',role:'user',content:'苹果',_pending:true,mode:0}];
    Chat._pendingUserQueue=['q'];
    session.mode=0;
    for(const group of ['single','shared','independent']){
      session.scGroupMode=group;
      session.participantCharacterIds=group==='single'?['1']:['1','2'];
      const snap=await SCContext.preview('a',layered);
      const built=group==='independent'?await SCChat.actorContext({mode:0,userMessage:'苹果',history:[]},session,actor,[],layered)
        :await Chat.buildSCContext('a','苹果',[],{preview:false},layered);
      await SCChat.complete({baseUrl:'https://example.invalid',apiKey:'fake',payload:{messages:built.messages}},session,null,layered);
      const block=snap.body.messages[snap.ids.indexOf('summary')]?.content;
      if(block!==chosen.content||wire.messages.filter(m=>m.content===block).length!==1||snap.layers.recall!==1)throw Error('wire '+group);
      if(JSON.stringify(snap.plan).includes('核心标记'))throw Error('notes leaked');
    }
    if(!SCContext.memory(session,SCContext.normalize(),'').includes('记录22'))throw Error('legacy');
    const all=hist.map(x=>({...x,enabled:true}));
    const groups=SCContext.batches(all);
    if(groups.length!==10||groups[9].sources.length!==5||SCContext.batches(hist)[9].sources.length!==4)throw Error('batches');
    let calls=0;
    const SCAuxAPI={request:async(messages,opts,signal)=>{
      if(signal?.aborted)throw Error('cancelled');
      if(messages.length!==2||!messages[1].content.includes('记录0'))throw Error('input');
      calls++;
      return {choices:[{message:{content:calls===1?JSON.stringify({stage:'海边旅行',facts:['喜欢海鲜','喜欢海鲜']}):'bad response'}}]};
    }};
    const result=await SCContext.extract(groups[0]);
    if(result.facts.length!==1||layered.layers.items.some(f=>f.text==='喜欢海鲜'))throw Error('automatic write');
    await SCContext.extract(groups[0]).then(()=>{throw Error('accepted invalid response')},()=>{});
    const cfg={...layered.layers,budget:24000,stages:groups.map((g,i)=>({id:g.id,sources:g.sources,text:'阶段内容'+i}))};
    const sample=SCContext.selectMemory(all,cfg,'');
    if(sample.stats.stages!==3||sample.content.includes('阶段内容9')||sample.content.includes('阶段内容5')||!sample.content.includes('阶段内容8'))throw Error('decay and recent exclusion');
    const migrated=SCContext.normalize({layers:{enabled:true,core:'订婚日期\\n手工编辑',stages:cfg.stages}});
    if(migrated.layers.items.map(x=>x.text).join('|')!=='订婚日期|手工编辑'||migrated.layers.items.some(x=>x.priority!=='P0'))throw Error('legacy core');
    if(JSON.stringify(SCContext.normalize(JSON.parse(JSON.stringify(migrated))))!==JSON.stringify(migrated))throw Error('roundtrip');
    const cards=[{text:'刺绣卫衣',priority:'P2'},{text:'常用称呼',priority:'P1'},{text:'订婚日期',priority:'P0'},{text:'不应发送',enabled:false,priority:'P0'}];
    const levels=SCContext.normalize({layers:{enabled:true,items:cards}}).layers;
    const noMatch=SCContext.selectMemory([],levels,'散步'),match=SCContext.selectMemory([],levels,'卫衣');
    if(noMatch.content.includes('刺绣')||match.content.includes('不应发送')||!match.content.includes('刺绣')||match.content.indexOf('订婚')>match.content.indexOf('常用'))throw Error('priorities');
    if(SCContext.selectMemory([],{...levels,recall:0},'卫衣').content.includes('刺绣'))throw Error('recall switch');
    if(!SCContext.selectMemory([],{...levels,budget:1},'').stats.urgent)throw Error('P0 budget');
    const cache=Object.fromEntries(groups.map(g=>[g.id,{stage:'已生成',facts:[]}]));
    const added=Array.from({length:10},(_,i)=>({text:'增量'+i,userRoundFrom:i+96,userRoundTo:i+96}));
    for(const n of [0,1,5,9,10]){
      const future=all.concat(added.slice(0,n));
      for(const plan of [SCContext.batches(future,cfg.stages),SCContext.batches(future,[],cache)]){
        const report=SCContext.maintenance(plan);
        if(report.pending!==n||report.ready!==(n===10)||plan[9].id!==groups[9].id||report.total!==95+n)throw Error('boundary '+n);
        if(n&&plan[10].sources.length!==n)throw Error('re-sent sources');
      }
    }
    const edited=all.map((e,i)=>i===2?{...e,text:'更新'}:e);
    if(SCContext.maintenance(SCContext.batches(edited,cfg.stages,cache)).pending!==10)throw Error('invalidation');
    const previous=SCAuxAPI.request;
    SCAuxAPI.request=async()=>({choices:[{message:{content:JSON.stringify({stage:'阶段',facts:cards.slice(0,3)})}}]});
    const levelsOut=await SCContext.extract(groups[0]);
    if(levelsOut.facts.map(f=>f.priority).join()!=='P2,P1,P0')throw Error('AI classification');
    SCAuxAPI.request=previous;
    console.log('RP-02.1 PASS: migration, levels, budget warning, batches 95/96/100/104/105, invalidation, AI levels');
    all[81].enabled=false;
    if(SCContext.selectMemory(all,cfg,'').content.includes('阶段内容8'))throw Error('stale');
    all[81].enabled=true;all[81].text='更正';
    if(SCContext.selectMemory(all,cfg,'').content.includes('阶段内容8'))throw Error('edit');
    if(!SCContext.selectMemory(all,cfg,'苹果').content.includes('苹果忌口'))throw Error('older recall');
    console.log('RP-02 PASS: 10 batches, candidate isolation, invalid JSON, decay, source edits and exclusions');
    console.log('RP-02 PASS: 95 summaries, limits, disabled sources, isolation, preview and mock requests');
    console.log('RP-01.1 PASS',cases,'cases + legacy and quote checks');
`+'})');
run(window,localStorage).then(()=>console.log('RP-01 PASS'));
