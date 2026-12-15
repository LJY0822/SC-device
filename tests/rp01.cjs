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
      const block=Chat._buildDynamicMergedAssistantBlock([{role:'assistant',content:'abc'}],1,'u',()=> 'a',false,'secret');
      const filtered=SCContext.history([block],{custom:true,off:['summary']});
      if(filtered[0].content.includes('secret')||!filtered[0].content.includes('abc'))throw Error('summary');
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
    
`+'})');
run(window,localStorage).then(()=>console.log('RP-01 PASS'));
