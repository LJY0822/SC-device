"""Run from repository root with Python Playwright and Chromium. No external API."""
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport={'width':375,'height':810},has_touch=True)
    page.set_default_timeout(3000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda route:route.fulfill(body='<html lang="zh"><body></body></html>',content_type='text/html'))
    page.goto('http://localhost/')
    for name in ['sc-context','chat-message-builder','chat','sc-ui','sc-chat']:
        page.add_script_tag(path='scripts/'+name+'.js')
    page.add_style_tag(path='styles/sc-context.css')
    print(errors)
    page.add_script_tag(content="""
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
    SCContext.open('a');
    """)
    print(page.locator('body').inner_text()[:200],errors)
    page.wait_for_selector('.rp-summary')
    assert page.evaluate('wire===undefined')
    page.click('[data-custom]')
    page.click('[data-id=forum] [data-move="-1"]')
    page.click('[data-id=cross] input')
    assert page.evaluate("!SCContext.load('a').custom")
    page.click('[data-save]')
    assert page.evaluate("SCContext.load('a').off.includes('cross')&&!SCContext.load('b').custom")
    assert page.evaluate("document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth")
    page.evaluate("""async()=>{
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
      const independent=await SCContext.preview('a',plan);
      if(independent.actor!=='Test'||!independent.ids.includes('input'))throw Error('actor');
    }""")
    page.click('[data-last]')
    page.wait_for_selector('[data-past] select')
    page.click('[data-past] button')
    assert page.evaluate("!SCChat.requests.has('a')&&SCChat.requests.has('b')")
    page.evaluate("session.memoryEnhanceEnabled=true;session.memoryEnhanceHistory=[{text:'苹果',userRoundTo:1}]")
    page.click('[data-next]')
    page.click('[data-layers] summary')
    page.check('[data-layer=enabled]')
    page.click('[data-add]')
    page.fill('[data-items] textarea','核心测试')
    page.select_option('[data-layer=budget]','8000')
    page.wait_for_selector('.rp-layer-report')
    assert page.evaluate("!SCContext.load('a').layers.enabled")
    assert page.evaluate("document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth")
    page.add_script_tag(content="""const SCAuxAPI={configured:()=>true,requireConfig:()=>({model:'mock'}),
        request:async()=>({choices:[{message:{content:JSON.stringify({stage:'阶段草稿',facts:['测试候选']})}}]})};""")
    page.click('[data-ai] > summary')
    page.once('dialog',lambda dialog:dialog.accept())
    page.click('[data-run]')
    page.wait_for_selector('[data-review] summary')
    page.click('[data-review] > details > summary')
    assert page.locator('[data-items] textarea').first.input_value()=='核心测试'
    page.get_by_text('确认加入核心记忆',exact=True).click()
    assert page.locator('[data-items] textarea').last.input_value()=='测试候选'
    page.click('[data-save]')
    page.click('[data-close]')
    page.evaluate("SCContext.open('a')")
    page.click('[data-layers] summary')
    assert page.locator('[data-items] textarea').last.input_value()=='测试候选'
    assert page.input_value('[data-layer=budget]')=='8000'
    page.uncheck('[data-layer=enabled]')
    page.click('[data-save]')
    assert page.evaluate("!SCContext.load('a').layers.enabled && !SCContext.load('b').layers.enabled")
    assert not errors,errors
    browser.close()
    print('RP-01 PASS')
