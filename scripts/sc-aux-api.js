// Separate credentials and model for optional world content; never fall back to chat.
const SCAuxAPI = {
  key:'sc_aux_api_v1',
  config(){const raw=Storage.get(this.key)||{};return {apiKey:String(raw.apiKey||'').trim(),baseUrl:String(raw.baseUrl||'').trim().replace(/\/+$/,'').replace(/\/chat\/completions$/i,''),model:String(raw.model||'').trim(),maxTokens:Number.isInteger(Number(raw.maxTokens))&&Number(raw.maxTokens)>=128&&Number(raw.maxTokens)<=32768?Number(raw.maxTokens):2048};},
  configured(){const c=this.config();return !!(c.apiKey&&c.baseUrl&&c.model);},
  requireConfig(){const c=this.config();if(!this.configured())throw Error('请先在设置中配置辅助 API；不会回退到对话 API');return c;},
  async request(messages,extra={},signal){
    const c=this.requireConfig();
    try{return await Chat._postChatCompletionsAndParse({baseUrl:c.baseUrl,apiKey:c.apiKey,signal,payload:{...extra,model:c.model,messages,stream:false,temperature:extra.temperature??0.7,max_tokens:c.maxTokens}});}
    catch(error){throw Error('辅助 API 调用失败：'+String(error.message||error).split(c.apiKey).join('[已隐藏密钥]'));}
  },
  async feature(spec={}){const messages=TaPages._buildAiMessagesWithOptionalRealtime(spec.systemMessages,spec.userMessage,spec.userContentParts);const data=await this.request(messages,spec.extraPayload||{});const raw=TaPages._normalizeAiContent(data?.choices?.[0]?.message?.content);return {data,raw,parsed:typeof spec.parse==='function'?spec.parse(raw):raw};},
  profilesKey:'sc_aux_api_profiles_v1',
  profiles(){const saved=Storage.get(this.profilesKey);if(saved&&Array.isArray(saved.items)&&saved.items.length&&saved.items.some(p=>p.id===saved.activeId))return saved;return {activeId:'default',items:[{id:'default',name:'默认',config:Storage.get(this.key)||{}}]};},
  storeProfile(config){const book=this.profiles();const item=book.items.find(p=>p.id===book.activeId);item.config={...config};item.updatedAt=Date.now();Storage.set(this.profilesKey,book);Storage.set(this.key,{...config});this.savedDraft=JSON.stringify(config);},
  activate(id){this.modelRequest?.abort();this.modelRequest=null;const book=this.profiles(),profile=book.items.find(p=>p.id===id);if(!profile)return;book.activeId=id;Storage.set(this.profilesKey,book);Storage.set(this.key,{...profile.config});this.loadForm();},
  loadForm(){const book=this.profiles();this.draft={...this.config()};this.savedDraft=JSON.stringify(this.draft);const select=document.getElementById('aux-api-config-select');select.replaceChildren(...book.items.map(p=>new Option(p.name,p.id)));select.value=book.activeId;this.renderForm();this.status('');},
  status(text){document.getElementById('aux-api-status').textContent=text;},
  renderForm(){const d=this.draft;document.getElementById('aux-base-url-display').textContent=d.baseUrl||'未设置';document.getElementById('aux-api-key-display').textContent=d.apiKey?'已设置（隐藏）':'未设置';document.getElementById('aux-api-max-tokens-display').textContent=String(d.maxTokens);const select=document.getElementById('aux-api-model');select.replaceChildren(new Option(d.model||'请选择',d.model||''));},
  async edit(field,title,type='text'){
    const dialog=await SCUI.modal(title,'<label><input id="aux-edit-value" class="yd-settings-input" autocomplete="off" type="'+type+'"></label><div class="sc-dialog-actions"><button data-cancel>取消</button><button data-confirm>确定</button></div><p role="status" data-error></p>');
    const input=dialog.querySelector('input');input.value=this.draft[field]||'';if(type==='number'){input.min='128';input.max='32768';input.step='1';}input.focus();
    dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();dialog.querySelector('[data-confirm]').onclick=()=>{const value=input.value.trim();if(field==='baseUrl'&&value){try{const url=new URL(value);if(!['https:','http:'].includes(url.protocol))throw Error();}catch{dialog.querySelector('[data-error]').textContent='请输入有效的 HTTP 或 HTTPS 地址';return;}}
      if(field==='maxTokens'&&(!Number.isInteger(Number(value))||Number(value)<128||Number(value)>32768)){dialog.querySelector('[data-error]').textContent='请输入128至32768的整数';return;}
      if(field==='baseUrl'||field==='apiKey'){this.modelRequest?.abort();this.modelRequest=null;}this.draft[field]=field==='maxTokens'?Number(value):value;this.renderForm();this.status('有未保存的更改');dialog.close();};
  },
  async fetchModels(){
    const d=this.draft;if(!d.baseUrl||!d.apiKey){this.status('请先填写辅助 API 地址和 API Key');return;}
    const stamp=JSON.stringify([this.profiles().activeId,d.baseUrl,d.apiKey]);if(this.modelRequest&&this.modelStamp===stamp)return;
    this.modelRequest?.abort();const controller=new AbortController();this.modelRequest=controller;this.modelStamp=stamp;const timer=setTimeout(()=>controller.abort(),15000);this.status('正在拉取模型列表…');
    try{const base=d.baseUrl.replace(/\/+$/,'').replace(/\/chat\/completions$/i,'');const res=await fetch(base+'/models',{headers:{Authorization:'Bearer '+d.apiKey},signal:controller.signal});if(!res.ok)throw Error('HTTP '+res.status);const data=await res.json();if(controller.signal.aborted||stamp!==JSON.stringify([this.profiles().activeId,this.draft.baseUrl,this.draft.apiKey]))return;
      const ids=[...new Set((Array.isArray(data.data)?data.data:[]).map(m=>typeof m==='string'?m:m?.id).filter(id=>typeof id==='string'&&id))];const select=document.getElementById('aux-api-model');if(this.draft.model&&!ids.includes(this.draft.model))ids.unshift(this.draft.model);select.replaceChildren(new Option('请选择',''),...ids.map(id=>new Option(id,id)));select.value=this.draft.model||'';this.status(ids.length?'模型列表已更新，选择后点击存储':'未找到模型，可手动填写');
    }catch(error){if(this.modelRequest===controller)this.status(controller.signal.aborted?'模型列表请求已取消或超时，可重试或手动填写':'拉取失败：'+String(error.message).split(d.apiKey).join('[隐藏]')+'；可手动填写模型');}
    finally{clearTimeout(timer);if(this.modelRequest===controller)this.modelRequest=null;}
  },
  init(){
    const source=document.getElementById('page-settings-api'),page=source.cloneNode(true);page.querySelector('#api-row-chat-rounds').remove();page.querySelector('#api-row-temperature').remove();page.querySelector('#api-row-auto-vision').closest('.yd-settings-group').remove();page.querySelector('#api-row-stream').closest('.yd-settings-group').remove();
    for(const node of page.querySelectorAll('[id]'))node.id='aux-'+node.id;page.id='page-settings-aux-api';page.querySelector('.yd-settings-nav__title').textContent='辅助 API 设置';page.querySelector('#aux-api-config-add').setAttribute('aria-label','新增辅助 API 配置');page.querySelector('#aux-api-model').setAttribute('aria-label','辅助模型选择');page.querySelector('#aux-api-row-max-tokens .yd-settings-row__label').textContent='最大输出 Token';
    const intro=document.createElement('p');intro.className='aux-api-help';intro.textContent='勤务日程与人员简报、驻地简报、游戏、论坛、朋友圈文字使用当前辅助配置；未配置或失败不回退到对话API。保存不会发起模型生成请求。';page.querySelector('.yd-page-content').prepend(intro);
    const manual=document.createElement('button');manual.className='yd-settings-row yd-settings-row--api-detail';manual.textContent='手动填写模型名称';manual.id='aux-api-model-manual';page.querySelector('#aux-api-row-model').parentElement.append(manual);
    const fetchButton=document.createElement('button');fetchButton.className='yd-settings-row yd-settings-row--api-detail';fetchButton.textContent='拉取模型列表';fetchButton.id='aux-api-model-fetch';manual.before(fetchButton);const status=document.createElement('p');status.id='aux-api-status';status.className='aux-api-help';status.setAttribute('role','status');page.querySelector('.yd-settings-detail-actions').append(status);source.parentElement.append(page);
    document.getElementById('settings-aux-api').onclick=()=>{this.loadForm();State.switchPage(page.id);};page.querySelector('#aux-settings-api-back').onclick=()=>{if(JSON.stringify(this.draft)!==this.savedDraft&&!confirm('辅助API配置未保存，确定返回吗？'))return;this.modelRequest?.abort();this.modelRequest=null;State.switchPage('page-settings');};
    for(const [id,field,title,type] of [['base-url','baseUrl','API 地址','url'],['api-key','apiKey','API Key','password'],['max-tokens','maxTokens','最大输出 Token','number']])page.querySelector('#aux-api-row-'+id).onclick=()=>this.edit(field,title,type);
    manual.onclick=()=>this.edit('model','模型名称');fetchButton.onclick=()=>this.fetchModels();page.querySelector('#aux-api-model').onfocus=()=>this.fetchModels();page.querySelector('#aux-api-model').onchange=e=>{this.draft.model=e.target.value;this.status('有未保存的更改');};
    page.querySelector('#aux-api-config-select').onchange=e=>{if(JSON.stringify(this.draft)!==this.savedDraft&&!confirm('当前辅助API配置有未保存更改，确定切换吗？')){e.target.value=this.profiles().activeId;return;}this.activate(e.target.value);};
    page.querySelector('#aux-api-config-add').onclick=()=>{const name=prompt('请输入辅助 API 配置名称：');if(!name?.trim())return;const book=this.profiles(),id=State.generateId();book.items.push({id,name:name.trim(),updatedAt:Date.now(),config:{...this.draft}});Storage.set(this.profilesKey,book);this.activate(id);this.status('已新增配置');};
    page.querySelector('#aux-api-config-delete').onclick=()=>{const book=this.profiles(),profile=book.items.find(p=>p.id===book.activeId);if(!confirm('确定删除辅助API配置“'+profile.name+'”？'))return;book.items=book.items.filter(p=>p.id!==book.activeId);if(!book.items.length)book.items=[{id:'default',name:'默认',config:{}}];book.activeId=book.items[0].id;Storage.set(this.profilesKey,book);this.activate(book.activeId);};
    page.querySelector('#aux-save-api').onclick=()=>{this.storeProfile(this.draft);this.status('已存储，当前辅助配置已生效');};
  }
};


// RP27: register only preset and memory reconciliation after the sync service loads.
// The existing delta transport, cursor, general settings and table writes stay unchanged.
function configurePresetSync(sync){
  const applySettings=sync.applySettings;
  const archive=sync.archiveMemory;
  Object.assign(sync,{
  // Match within one API family by trimmed display name. Retain local identifiers.
  mergePresets(local,incoming,device){
    const array=Array.isArray(local)||Array.isArray(incoming);
    const entries=v=>Array.isArray(v)?v.filter(r=>r?.id).map(r=>[r.id,r]):Object.entries(v||{});
    const map=new Map(entries(local)),ids=Object.create(null),updated=new Set();
    const name=r=>String(r?.name||'').trim();
    const stamp=r=>Number(r?.updatedAt)||Number(r?.createdAt)||0;
    for(const [id,row] of entries(incoming)){
      if(!row||typeof row!=='object'||!id)continue;
      const matches=[...map].filter(([,v])=>name(row)&&name(v)===name(row));
      // Never delete pre-existing same-name duplicates. Prefer a shared ID.
      const match=matches.find(([k])=>k===id)||matches.sort((a,b)=>stamp(b[1])-stamp(a[1]))[0];
      let target=match?.[0]??id;
      if(!match&&map.has(target)&&name(map.get(target))!==name(row)){
        const base='preset_'+id+'_';
        let i=1;
        while(map.has(base+i))i++;
        target=base+i;
      }
      ids[id]=target;
      const prior=map.get(target);
      if(prior&&stamp(row)<=stamp(prior))continue;
      map.set(target,{...row,id:target});
      updated.add(target);
    }
    return {value:array?[...map.values()]:Object.fromEntries(map),ids,updated};
  },
  activateUpdated(key,data){
    if(!data)return;
    const fields=key==='api_config_presets'
      ?{apiKey:'api_key',baseUrl:'base_url',model:'api_model',chatRounds:'chat_rounds',apiMaxTokens:'api_max_tokens',apiTemperature:'api_temperature'}
      :{apiKey:'image_gen_api_key',baseUrl:'image_gen_base_url',model:'image_gen_model',autoMoments:'image_gen_auto_moments'};
    // Keep endpoint and credentials paired, even when clearing an old key.
    for(const [field,k] of Object.entries(fields)){
      if(Object.hasOwn(data,field)||field==='baseUrl'||field==='apiKey')Storage.set(k,data[field]??'');
    }
  },

  async applySettings(settings,device){
    const rows=Array.isArray(settings?.local)?settings.local:[];
    const updates=[];
    // Reapply changed parameters only to the selected profile. Never switch
    // a configured device to another profile or replace a standalone key.
    for(const [key,selector] of [['api_config_presets','current_api_config'],
                                ['image_gen_config_presets','current_image_gen_config'],
                                ['sc_aux_api_profiles_v1',null]]){
      const incoming=rows.find(r=>r?.key===key)?.value;
      if(!incoming||typeof Storage.get!=='function')continue;
      const local=Storage.get(key);
      const merged=this.mergePresets(selector?local:local?.items,selector?incoming:incoming.items,device);
      const old=selector?Storage.get(selector):local?.activeId;
      updates.push(()=>{
        const book=Storage.get(key);
        const active=selector?Storage.get(selector):book?.activeId;
        if(!active||(active===old&&!merged.updated.has(active)&&
          !(selector&&!local?.[active])))return;
        const values=selector?book:book?.items;
        const preset=Array.isArray(values)?values.find(p=>p.id===active):values?.[active];
        if(selector)this.activateUpdated(key,preset?.data);
        else if(preset?.config)Storage.set('sc_aux_api_v1',preset.config);
      });
    }
    const count=await applySettings.call(this,settings,device);
    for(const update of updates)update();
    return count;
  },
  async archiveMemory(p){
    return archive.call(this,p.original||p);
  },
  async planMemory(pkg,decoded){
    // Remap incoming character bindings to the retained local preset IDs.
    const rows=pkg.settings?.local;
    const presets=Array.isArray(rows)&&rows.find(r=>r?.key==='api_config_presets');
    if(presets&&Array.isArray(decoded.characters)){
      const {ids}=this.mergePresets(Storage.get('api_config_presets'),presets.value,pkg.deviceId);
      for(const actor of decoded.characters){
        if(actor?.scApiPresetId&&ids[actor.scApiPresetId])actor.scApiPresetId=ids[actor.scApiPresetId];
      }
    }
    if(pkg.memory===undefined)return [];
    if(!Array.isArray(pkg.memory))throw Error('分层记忆列表格式错误');
    const sessions=new Map((decoded.sessions||[]).map(s=>[s.id,s]));
    if(sessions.size!==(decoded.sessions||[]).length)throw Error('同步包中有重复会话');
    const seen=new Set(),plans=[];
    const tombs=[...await this._tombstones(),...(pkg.tombstones||[])];
    for(const entry of pkg.memory){
      const {id,plan,review}=this.checkMemory(entry);
      if(!sessions.has(id)||seen.has(id))throw Error('分层记忆缺少唯一的关联会话');
      seen.add(id);
      const row=sessions.get(id),cur=await Storage.dbGet('sessions',id);
      if(tombs.some(t=>t.store==='sessions'&&t.id===id&&Number(t.deletedAt)>=this._revision('sessions',row)))continue;
      const before=this.readMemory(id),after={id,plan,review};
      const prior=this.memorySource(cur),source=this.memorySource(row);
      const sameSource=JSON.stringify(prior)===JSON.stringify(source);
      const core=SCContext.coreChoice(before,after);
      const samePlan=core?core.same:JSON.stringify(before)===JSON.stringify(after);
      if(samePlan&&sameSource&&!core?.incoming)continue;
      const conflict=(before&&!samePlan)||(cur&&!sameSource&&
        (prior.memoryEnhanceHistory?.length||prior.memoryEnhanceEnabled===false||prior.memoryEnhanceHelperPrompt));
      let accept=true;
      const title=String(row.title||row.participantCharacterNames?.join('、')||id).slice(0,80);
      if(conflict){
        accept=confirm((core?'核心记忆已按修改时间选定，以下选择只影响其他设置、总结及草稿。\n':'')+'「'+title+'」的记忆版本不同。\n本机：'+this.memoryLabel(before)+'，一级总结 '+(prior.memoryEnhanceHistory?.length||0)+' 条\n导入：'+this.memoryLabel(after)+'，一级总结 '+(source.memoryEnhanceHistory?.length||0)+' 条'+
          '\n确定＝采用文件中的记忆方案、一级总结和草稿。取消＝保留本机记忆，继续合并其他数据。未采用的版本会另存于「增量同步」。');
      }
      const selected=core?(accept?core.peer:core.local):(accept?after:before);
      const original={id,title,before,after,prior,source,accept,conflict:!!conflict};
      // Commit the chosen core independently even when keeping local summaries.
      plans.push({...original,original,after:selected,source:accept?source:prior,accept:accept||!!core?.incoming});
    }
    return plans;
  },

  });
}
if(typeof SCSync!=='undefined'&&typeof SCContext!=='undefined')configurePresetSync(SCSync);
SCAuxAPI.init();
