const RosterPage = {
  state:null,returnPage:'page-homescreen',run:0,
  e:value=>SCUI.escape(value),
  async open(options={}){
    if(State.currentPage!=='page-ta-experience')this.returnPage=State.currentPage||'page-homescreen';
    const last=Storage.get('sc_roster_last_v1')||{};this.state={sessionId:options.sessionId||last.sessionId||'',characterId:options.characterId||last.characterId||'',date:options.date||'',taskId:options.taskId||''};
    if(this.state.characterId){const recent=Storage.get('sc_roster_recent_v1')||[];Storage.set('sc_roster_recent_v1',[this.state.characterId,...recent.filter(id=>id!==this.state.characterId)].slice(0,30));}
    State.switchPage('page-ta-experience');await this.render();
  },
  async render(){
    const run=++this.run,page=document.getElementById('page-ta-experience'),e=this.e;
    try{
      const [characters,sessions]=await Promise.all([Storage.dbGetAll('characters'),Storage.dbGetAll('sessions')]);if(run!==this.run)return;
      this.characters=characters;this.sessions=sessions;const state=this.state||{},character=characters.find(c=>c.id===state.characterId);
      const choices=sessions.filter(s=>SCRoster.ids(s).includes(state.characterId));if(!choices.some(s=>s.id===state.sessionId))state.sessionId=choices[0]?.id||'';
      this.state=state;const prefs=character&&state.sessionId?await SCRoster.prefs(state.sessionId,character.id):null;if(run!==this.run)return;
      if(prefs&&!state.date)state.date=SCRoster.date(Date.now(),prefs.timezone);
      const base=prefs?await SCRoster.get(state.sessionId,character.id,state.date):null;if(run!==this.run)return;
      this.base=base;this.prefs=prefs;Storage.set('sc_roster_last_v1',{sessionId:state.sessionId,characterId:state.characterId});
      const current=base?SCRoster.current([...base.tasks,...(await SCRoster.get(state.sessionId,character.id,SCRoster.shift(base.date,-1))).tasks,...(await SCRoster.get(state.sessionId,character.id,SCRoster.shift(base.date,-2))).tasks]):[];if(run!==this.run)return;
      page.innerHTML=`<header class="yd-page-header"><button class="yd-header-btn" data-back aria-label="返回原页面">‹</button><h2>查日程</h2><button class="yd-header-btn" data-settings aria-label="日程设置" ${prefs?'':'disabled'}>⚙</button></header><div class="yd-page-content roster-page"><header class="roster-system"><small>SHADOW COMPANY // PERSONNEL OPERATIONS</small><h1>DUTY ROSTER</h1><p>人员勤务日程</p><time data-clock></time></header><button class="roster-person" data-person>${character?`<img src="${e(Chat._sanitizeAvatarSrc(character.avatar)||'assets/default-role-avatar.svg')}" alt="${e(character.name)}"><span><small>SELECTED PERSONNEL</small><strong>${e(character.name)}</strong><small>${e([character.callsign,character.rank,character.organization].filter(Boolean).join(' / '))}</small><small>${current.length?e(SCRoster.statuses[SCRoster.status(current[0])]):'NO ACTIVE ASSIGNMENT'}</small></span>`:'<span><strong>选择人员</strong><small>从现有角色库查询</small></span>'}<span>›</span></button>${character?`<label class="roster-field">剧情会话<select data-session aria-label="剧情会话">${choices.map(s=>`<option value="${e(s.id)}" ${s.id===state.sessionId?'selected':''}>${e(s.title||'未命名会话')}</option>`).join('')}</select></label>`:''}${!base?`<section class="roster-card"><h2>${character?'尚无关联会话':'请选择一位角色'}</h2><p>${character?'请先与该角色建立聊天会话，日程按会话隔离。':'不同剧情的安排分别保存，不会自动生成或混合。'}</p>${character?'<button data-start-chat>与此角色开始对话</button>':''}</section>`:`<nav class="roster-dates" aria-label="日期选择"><button data-day="-1" aria-label="前一天">‹</button><input type="date" data-date aria-label="查询日期" value="${e(base.date)}"><button data-day="1" aria-label="后一天">›</button><button data-today>今天</button></nav><p class="roster-zone">${e(prefs.timezone)} · 任务使用各自保存的时区</p><div class="roster-tools"><button data-add>＋ 新建任务</button><button data-generate>生成日程</button></div><section class="roster-card roster-current"><small>CURRENT ASSIGNMENT / 当前任务</small>${current.length?current.map((t,i)=>`<button data-task="${e(t.id)}" data-task-date="${e(t.schedule_date)}"><strong>${e(t.title)}</strong><span>${i?'并行 · ':''}${e(SCRoster.statuses[SCRoster.status(t)])} · ${e(SCRoster.clock(t.start_at,t.timezone))}–${e(SCRoster.clock(t.end_at,t.timezone))}</span></button>`).join(''):`<h2>NO ACTIVE ASSIGNMENT</h2><p>当前没有已确认的执行任务，不推测角色去向。</p>${this.nextTask(base)}`}</section><section><div class="roster-heading"><h2>DAILY ASSIGNMENTS</h2><span>${e(base.date)}</span></div>${this.timeline(base)}</section>${base.proposals?.length?`<section class="roster-card"><h2>待确认的剧情建议</h2>${base.proposals.map(p=>`<article><strong>${e(p.task.title)}</strong><p>${e(p.reason)}</p><p>${e(SCRoster.clock(p.task.start_at,p.task.timezone))}–${e(SCRoster.clock(p.task.end_at,p.task.timezone))}</p><button data-proposal="${e(p.id)}">查看并确认</button><button data-dismiss="${e(p.id)}">忽略</button></article>`).join('')}</section>`:''}`}<p role="status" class="roster-status" data-page-status></p></div>`;
      page.querySelector('[data-back]').onclick=()=>{this.run++;State.switchPage(this.returnPage);};page.querySelector('[data-person]').onclick=()=>this.choose();
      page.querySelector('[data-settings]').onclick=()=>this.settings();page.querySelector('[data-start-chat]')?.addEventListener('click',()=>Character.startChatWithCharacter(character.id));
      page.querySelector('[data-session]')?.addEventListener('change',event=>{state.sessionId=event.target.value;state.date='';this.render();});
      if(base){
        page.querySelector('[data-date]').onchange=event=>{if(SCRoster.validDate(event.target.value)){state.date=event.target.value;this.render();}};
        page.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{state.date=SCRoster.shift(base.date,Number(b.dataset.day));this.render();});page.querySelector('[data-today]').onclick=()=>{state.date=SCRoster.date(Date.now(),prefs.timezone);this.render();};
        page.querySelector('[data-add]').onclick=()=>this.editor(base);
        page.querySelector('[data-generate]').onclick=()=>this.action(()=>this.generate(base));
        page.querySelectorAll('[data-task]').forEach(b=>b.onclick=async()=>{try{const source=b.dataset.taskDate?await SCRoster.get(base.sessionId,base.characterId,b.dataset.taskDate):base;await this.detail(source,b.dataset.task);}catch(err){this.error(err);}});
        page.querySelectorAll('[data-proposal]').forEach(b=>b.onclick=()=>this.proposal(base,b.dataset.proposal));page.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=()=>this.action(async()=>{await SCRoster.mutate(base,d=>{d.proposals=d.proposals.filter(p=>p.id!==b.dataset.dismiss);});await this.render();}));
      }
      this.clock();if(state.taskId&&base){const id=state.taskId;state.taskId='';await this.detail(base,id);}
    }catch(error){if(run!==this.run)return;page.innerHTML=`<header class="yd-page-header"><button class="yd-header-btn" data-back>‹ 返回</button><h2>查日程</h2></header><div class="yd-page-content roster-page"><p role="alert">${e(error.message)}</p><button data-person>重新选择人员</button></div>`;page.querySelector('[data-back]').onclick=()=>State.switchPage(this.returnPage);page.querySelector('[data-person]').onclick=()=>this.choose();}
  },
  error(err){const el=document.querySelector('#page-ta-experience [data-page-status]');if(el)el.textContent=err.message||String(err);else Chat._toast(err.message||String(err));},
  async action(fn){try{await fn();}catch(e){this.error(e);}},
  nextTask(base){const t=SCRoster.live(base.tasks).filter(t=>Date.parse(t.start_at)>Date.now()&&t.status_override!=='CANCELLED').sort((a,b)=>Date.parse(a.start_at)-Date.parse(b.start_at))[0];return t?`<p>下一项：${this.e(t.title)} · ${this.e(SCRoster.clock(t.start_at,t.timezone))}</p>`:'';},
  timeline(base){const rows=SCRoster.live(base.tasks).sort((a,b)=>Date.parse(a.start_at)-Date.parse(b.start_at));return rows.length?`<div class="roster-timeline">${rows.map(t=>`<button class="roster-task ${SCRoster.current([t]).length?'is-current':''}" data-task="${this.e(t.id)}"><time>${this.e(SCRoster.clock(t.start_at,t.timezone))}–${this.e(SCRoster.clock(t.end_at,t.timezone))}${SCRoster.date(Date.parse(t.end_at),t.timezone)!==base.date?' +跨日':''}</time><strong>${this.e(t.title)} ${t.is_locked?'🔒':''}</strong><span>${this.e(SCRoster.categories[t.category]||t.category)} · ${this.e(SCRoster.statuses[SCRoster.status(t)])}</span>${t.description?`<p>${this.e(t.description)}</p>`:''}${t.is_private?'<small>受限任务</small>':''}</button>`).join('')}</div>`:'<div class="roster-card roster-empty"><h3>当日尚无日程</h3><p>可以手动新建，或请求生成候选日程。历史日期也不会自动补建。</p></div>';},
  clock(){const el=document.querySelector('#page-ta-experience [data-clock]');if(el){const zone=this.prefs?.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone;el.textContent=SCRoster.date(Date.now(),zone)+' · '+SCRoster.clock(Date.now(),zone)+' · '+zone;}},
  async choose(){
    const characters=await Storage.dbGetAll('characters'),sessions=await Storage.dbGetAll('sessions'),e=this.e,last=Storage.get('sc_roster_recent_v1')||[];characters.sort((a,b)=>(last.indexOf(a.id)<0?999:last.indexOf(a.id))-(last.indexOf(b.id)<0?999:last.indexOf(b.id)));
    const d=await SCUI.modal('选择人员','<input type="search" data-search placeholder="搜索姓名或别名" aria-label="搜索角色"><div data-results></div>');
    const fill=()=>{const term=d.querySelector('input').value.toLowerCase();const matches=characters.filter(c=>(c.name+' '+(c.nickname||c.alias||c.aliases||'')).toLowerCase().includes(term));d.querySelector('[data-results]').innerHTML=matches.map(c=>`<button class="roster-person" data-cid="${e(c.id)}"><img src="${e(Chat._sanitizeAvatarSrc(c.avatar)||'assets/default-role-avatar.svg')}" alt=""><span><strong>${e(c.name)}</strong><small>${e(c.nickname||c.alias||'')} · ${sessions.filter(s=>SCRoster.ids(s).includes(c.id)).length} 个会话</small></span></button>`).join('')||'<p>没有匹配角色，请先在角色模块创建或导入。</p>';d.querySelectorAll('[data-cid]').forEach(b=>b.onclick=()=>{this.state={characterId:b.dataset.cid,sessionId:'',date:''};Storage.set('sc_roster_recent_v1',[b.dataset.cid,...last.filter(id=>id!==b.dataset.cid)].slice(0,30));d.close();this.render();});};d.querySelector('input').oninput=fill;fill();
  },
  async settings(){const base=this.base,prefs=this.prefs,e=this.e;if(!base)return;const d=await SCUI.modal('日程设置',`<p>每个会话分别保存。时区修改只影响新任务，既有任务保留原时区。</p><label class="roster-field">驻地时区<input data-zone value="${e(prefs.timezone)}" placeholder="Asia/Shanghai"></label><label class="roster-check"><input type="checkbox" data-context ${prefs.allowContext?'checked':''}>使用本会话最近24小时最多十条文字</label><label class="roster-check"><input type="checkbox" data-memory ${prefs.allowMemory?'checked':''}>允许使用本会话已启用的总结记忆</label><p>超过24小时没有新对话时，停用聊天情境与记忆，保留已有安排。</p><p>生成日程仅使用辅助 API。特别关注角色的任务时间和标题会显示在本机首页，包括受限任务。</p><button data-save>保存设置</button><p role="status" data-error></p>`);d.querySelector('[data-save]').onclick=async()=>{try{await Storage.kvSet(SCRoster.prefKey(base.sessionId,base.characterId),{timezone:SCRoster.zone(d.querySelector('[data-zone]').value.trim()),allowContext:d.querySelector('[data-context]').checked,allowMemory:d.querySelector('[data-memory]').checked});d.close();this.state.date='';await this.render();}catch(err){d.querySelector('[data-error]').textContent=err.message;}};},
  taskForm(base,t={}){
    const e=this.e,zone=t.timezone||this.prefs?.timezone||'UTC',start=t.start_at?SCRoster.clock(t.start_at,zone):'09:00',end=t.end_at?SCRoster.clock(t.end_at,zone):'10:00';
    return `<div class="roster-form"><label>任务名称<input name="title" required maxlength="180" value="${e(t.title)}"></label><label>日期<input type="date" name="date" value="${e(base.date)}" readonly></label><div class="roster-form-pair"><label>开始<input type="time" name="start_time" required value="${e(start)}"></label><label>结束<input type="time" name="end_time" required value="${e(end)}"></label></div><label>结束日期<input type="date" name="end_date" value="${e(t.end_at?SCRoster.date(Date.parse(t.end_at),zone):base.date)}" required></label><label>时区<input name="timezone" value="${e(zone)}" required></label><label>任务类型<input name="category" list="roster-categories" value="${e(t.category||'OTHER')}" maxlength="40"><datalist id="roster-categories">${Object.entries(SCRoster.categories).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</datalist></label><label>地点<input name="location" value="${e(t.location)}"></label><label>参与人员<input name="participants" value="${e(t.participants)}"></label><label>任务说明<textarea name="description" maxlength="2000">${e(t.description)}</textarea></label><label>备注<textarea name="notes" maxlength="2000">${e(t.notes)}</textarea></label><label>已确认剧情 / 事件<textarea name="event" maxlength="1000">${e(t.event)}</textarea></label><label>优先级<select name="priority">${[['high','高'],['normal','普通'],['low','低']].map(([k,v])=>`<option value="${k}" ${t.priority===k||!t.priority&&k==='normal'?'selected':''}>${v}</option>`).join('')}</select></label><label>显式状态<select name="status_override"><option value="">按时间自动计算</option>${Object.entries(SCRoster.statuses).map(([k,v])=>`<option value="${k}" ${t.status_override===k?'selected':''}>${v}</option>`).join('')}</select></label>${[['primary','主要任务'],['allow_overlap','允许与其他任务并行'],['is_locked','锁定任务'],['is_private','受限任务（不提供给聊天，特别关注时首页仍显示标题和时间）']].map(([k,v])=>`<label class="roster-check"><input type="checkbox" name="${k}" ${t[k]?'checked':''}>${v}</label>`).join('')}<label>开始前提醒（分钟，空白为关闭）<input type="number" name="remindMinutes" min="0" max="10080" value="${Number.isFinite(t.remindMinutes)?t.remindMinutes:''}"></label><p>提醒由现有“定时”处理；应用关闭时不会在后台准时触发，重新打开后补提醒。</p></div>`;
  },
  readForm(form){const data=Object.fromEntries(new FormData(form));for(const key of ['primary','allow_overlap','is_locked','is_private'])data[key]=form.elements[key].checked;data.remindMinutes=data.remindMinutes===''?null:Number(data.remindMinutes);return data;},
  async editor(base,task=null,onCandidate=null){
    const d=await SCUI.modal(task?'编辑任务':'新建任务',`<form data-editor>${this.taskForm(base,task||{})}<button type="submit">保存任务</button><p role="alert" data-error></p></form>`);d.querySelector('form').onsubmit=async event=>{event.preventDefault();const button=d.querySelector('[type=submit]');button.disabled=true;try{const raw=this.readForm(d.querySelector('form'));if(onCandidate){const prefs=await SCRoster.prefs(base.sessionId,base.characterId),next=SCRoster.normalize(raw,{...base,timezone:prefs.timezone,source:'ai_suggestion'});onCandidate(next);d.close();return;}await SCRoster.saveTask(base,raw,task?.id);d.close();await this.render();}catch(err){d.querySelector('[data-error]').textContent=err.message;}finally{button.disabled=false;}};
  },
  async detail(base,id){
    const t=SCRoster.live(base.tasks).find(t=>t.id===id),e=this.e;if(!t)throw Error('任务不存在或已删除');
    const d=await SCUI.modal('任务详情',`<article class="roster-detail"><small>${e(SCRoster.statuses[SCRoster.status(t)])} · ${e(SCRoster.categories[t.category]||t.category)}</small><h2>${e(t.title)}</h2><p>${e(t.schedule_date)} ${e(SCRoster.clock(t.start_at,t.timezone))} → ${e(SCRoster.date(Date.parse(t.end_at),t.timezone))} ${e(SCRoster.clock(t.end_at,t.timezone))}<br>${e(t.timezone)}</p>${[['地点',t.location],['参与人员',t.participants],['任务说明',t.description],['备注',t.notes],['关联剧情',t.event]].filter(([,v])=>v).map(([k,v])=>`<h3>${k}</h3><p>${e(v)}</p>`).join('')}<p>${t.is_locked?'已锁定 · ':''}${t.is_private?'受限任务 · 不提供给聊天':''}</p><div class="roster-tools"><button data-edit ${t.is_locked?'disabled':''}>编辑</button><button data-lock>${t.is_locked?'解锁':'锁定'}任务</button><button data-delete ${t.is_locked?'disabled':''}>删除</button><button data-contact>联系角色</button></div><p role="status" data-status></p></article>`);
    const safe=fn=>async()=>{try{await fn();}catch(err){d.querySelector('[data-status]').textContent=err.message;}};
    d.querySelector('[data-edit]').onclick=safe(async()=>{const fresh=await SCRoster.get(base.sessionId,base.characterId,base.date);d.close();await this.editor(fresh,fresh.tasks.find(item=>item.id===id));});d.querySelector('[data-lock]').onclick=safe(async()=>{const fresh=await SCRoster.get(base.sessionId,base.characterId,base.date);await SCRoster.mutate(fresh,doc=>{const item=doc.tasks.find(item=>item.id===id);item.is_locked=!item.is_locked;item.updated_at=Date.now();item.version++;});d.close();await this.render();});
    d.querySelector('[data-delete]').onclick=safe(async()=>{if(!confirm('删除此任务？'))return;await SCRoster.removeTask(await SCRoster.get(base.sessionId,base.characterId,base.date),id);d.close();await this.render();});
    d.querySelector('[data-contact]').onclick=safe(async()=>{if(!t.is_private)await Storage.kvSet(SCRoster.prefix+'viewed_'+base.sessionId+'_'+base.characterId,{date:base.date,id,at:Date.now()});d.close();await Chat.openSession(base.sessionId);});
  },
  async generate(base){
    const d=await SCUI.modal('生成候选日程',`<p>仅使用辅助 API。生成后需确认保存才会应用；已开始、已完成和锁定任务保留。</p><label class="roster-field">规划方式<select data-mode><option value="fill">补充空白时间</option><option value="replan">重新规划未锁定的未来任务</option><option value="alternative">生成替代方案（确认前不应用）</option></select></label><label class="roster-field">特殊安排 / 已确认事实<textarea data-special maxlength="2000" placeholder="例如：下午需要留出两小时休息"></textarea></label><p role="status" aria-live="polite" class="roster-generation-status" data-status>点击“生成预览”开始编排，最长等待60秒。</p><div class="roster-generation-actions"><button type="button" data-generate>生成预览</button><button type="button" data-cancel hidden>取消生成</button></div><div data-preview></div>`);
    const button=d.querySelector('[data-generate]'),cancel=d.querySelector('[data-cancel]'),status=d.querySelector('[data-status]'),preview=d.querySelector('[data-preview]');let request=null;
    d.addEventListener('close',()=>request?.abort(),{once:true});
    cancel.onclick=()=>request?.abort();
    button.onclick=async()=>{
      if(request)return;
      const controller=new AbortController();request=controller;
      button.disabled=true;button.textContent='正在生成…';cancel.hidden=false;
      d.querySelector('[data-mode]').disabled=true;d.querySelector('[data-special]').disabled=true;
      preview.replaceChildren();preview.setAttribute('aria-busy','true');status.setAttribute('role','status');
      const started=Date.now(),progress=()=>{status.textContent='正在编排候选日程（已等待'+Math.floor((Date.now()-started)/1000)+'秒，最长60秒），可取消。';};
      progress();status.scrollIntoView({block:'nearest'});const timer=setInterval(progress,1000);
      try{
        const proposal=await SCRoster.candidate(base,d.querySelector('[data-mode]').value,d.querySelector('[data-special]').value,controller.signal);
        if(!d.isConnected)return;if(controller.signal.aborted)throw Error('已取消生成');
        const conflicts=await SCRoster.checkConflicts(base,SCRoster.combine(base,proposal));
        if(!d.isConnected)return;if(controller.signal.aborted)throw Error('已取消生成');
        status.textContent=proposal.contextMode+'。'+(proposal.skippedPastCount?'已忽略'+proposal.skippedPastCount+'项已开始或过期的候选，仅保留未来安排。':'')+(conflicts.length?'存在时间冲突，请修改或移除候选：'+conflicts.map(c=>c.join(' / ')).join('；'):'生成成功，请检查候选后确认保存。');
        this.preview(d,base,proposal);preview.scrollIntoView({block:'start'});
      }catch(err){
        if(d.isConnected){status.setAttribute('role','alert');status.textContent=controller.signal.aborted?'已取消生成，原日程保持不变。':(err.message||'生成失败')+'；可点击下方按钮重试。';status.scrollIntoView({block:'nearest'});}
      }finally{
        clearInterval(timer);request=null;preview.removeAttribute('aria-busy');
        button.disabled=false;button.textContent=preview.children.length?'重新生成预览':'重试生成预览';cancel.hidden=true;
        d.querySelector('[data-mode]').disabled=false;d.querySelector('[data-special]').disabled=false;
      }
    };
  },
  preview(dialog,base,proposal){
    const box=dialog.querySelector('[data-preview]'),e=this.e;box.innerHTML=proposal.tasks.map((t,i)=>`<article class="roster-card"><strong>${e(t.title)}</strong><p>${e(SCRoster.clock(t.start_at,t.timezone))}–${e(SCRoster.clock(t.end_at,t.timezone))} ${e(t.timezone)}</p><p>${e(t.description)}</p><button data-edit="${i}">修改</button><button data-remove="${i}">移除</button></article>`).join('')+'<button data-confirm>确认保存候选日程</button>';
    box.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>this.editor(base,proposal.tasks[+b.dataset.edit],t=>{proposal.tasks[+b.dataset.edit]=t;this.preview(dialog,base,proposal);}));box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{proposal.tasks.splice(+b.dataset.remove,1);this.preview(dialog,base,proposal);});
    box.querySelector('[data-confirm]').onclick=async()=>{const b=box.querySelector('[data-confirm]');b.disabled=true;try{await SCRoster.accept(base,proposal);dialog.close();await this.render();}catch(err){dialog.querySelector('[data-status]').textContent=err.message;}finally{b.disabled=false;}};
  },
  async proposal(base,id){const p=base.proposals.find(p=>p.id===id),old=base.tasks.find(t=>t.id===p.task.id);if(!old||old.version!==p.baseVersion)return this.error(Error('原任务已变更，请忽略此过期建议'));const d=await SCUI.modal('剧情变更建议',`<p>${this.e(p.reason)}</p><p>任务：${this.e(old.title)}</p><p>原安排：${this.e(SCRoster.clock(old.start_at,old.timezone))}–${this.e(SCRoster.clock(old.end_at,old.timezone))}</p><p>建议：${this.e(p.task.title)} · ${this.e(SCRoster.clock(p.task.start_at,p.task.timezone))}–${this.e(SCRoster.clock(p.task.end_at,p.task.timezone))}</p><p>${old.is_locked?'任务已锁定，请先主动解锁。':SCRoster.protected(old)?'任务已经发生，请在手动编辑中核对历史，不自动应用。':'只有点击确认才会修改。'}</p><button data-confirm ${SCRoster.protected(old)?'disabled':''}>确认变更</button><p role="status"></p>`);d.querySelector('[data-confirm]').onclick=async()=>{try{const tasks=base.tasks.map(t=>t.id===old.id?p.task:t),conflicts=await SCRoster.checkConflicts(base,tasks);if(conflicts.length)throw Error('建议存在时间冲突，请手动调整');await SCRoster.mutate(base,doc=>{doc.tasks=tasks;doc.proposals=doc.proposals.filter(r=>r.id!==id);},'ai_suggestion');d.close();await this.render();}catch(err){d.querySelector('[role=status]').textContent=err.message;}};},
  feedRun:0,
  async refreshFeed(){
    const run=++this.feedRun,now=Date.now();
    const characters=await Storage.dbGetAll('characters');
    const roles=await SCDaily.roles(characters);
    const focused=characters.filter(c=>roles.get(c.id)?.focus===true);
    const rows=[];
    if(focused.length){
      const sessions=await Storage.dbGetAll('sessions');
      // Saved tasks retain their own timezone and can last up to 48 hours.
      const dates=[-3,-2,-1,0,1].map(n=>SCRoster.shift(SCRoster.date(now,'UTC'),n));
      const keys=(await SCSync._allKeys('kv')).filter(k=>String(k).startsWith(SCRoster.prefix)&&dates.some(d=>String(k).endsWith(d)));
      const docs=await Promise.all(keys.map(k=>Storage.kvGet(k)));
      for(const c of focused){
        const choices=sessions.filter(s=>SCRoster.ids(s).includes(c.id));
        for(const session of choices){
          const roster={sessionId:session.id,characterId:c.id};
          const tasks=[];
          for(const doc of docs){
            if(doc?.characterId!==c.id||doc.sessionId!==session.id||!Array.isArray(doc.tasks))continue;
            for(const t of SCRoster.live(doc.tasks)){
              const current=SCRoster.current([t],now).length>0;
              if(!current&&SCRoster.date(now,t.timezone)!==t.schedule_date)continue;
              tasks.push({start:Date.parse(t.start_at),title:t.title,current,
                time:SCRoster.clock(t.start_at,t.timezone)+'–'+SCRoster.clock(t.end_at,t.timezone),
                overnight:SCRoster.date(Date.parse(t.end_at),t.timezone)!==t.schedule_date,
                status:SCRoster.statuses[SCRoster.status(t,now)],zone:t.timezone,
                target:{...roster,date:doc.date,taskId:t.id}});
            }
          }
          tasks.sort((a,b)=>a.start-b.start);
          if(tasks.length)rows.push({title:c.name+(choices.length>1&&session.title?' · '+session.title:''),roster,tasks});
        }
      }
      if(!rows.length)rows.push({title:focused[0].name,roster:{characterId:focused[0].id},tasks:[]});
    }
    if(run!==this.feedRun)return;
    const changed=JSON.stringify(rows)!==JSON.stringify(this.feed);
    this.feed=rows;
    if(changed&&typeof SCTerminal!=='undefined'&&SCTerminal.category==='duty')SCTerminal.renderFeed();
  },
  feedTimeline(tasks){
    const e=this.e;
    if(!tasks.length)return '<p>特别关注的角色今天还没有已保存的日程。</p>';
    return '<div class="duty-list">'+tasks.map((t,i)=>`<button type="button" data-duty-task="${i}" ${t.current?'aria-current="time"':''}>
      <time title="${e(t.zone)}">${e(t.time)}${t.overnight?' 跨日':''}</time>
      <strong>${e(t.title)}</strong><small>${t.current?'当前 · ':''}${e(t.status)}</small>
    </button>`).join('')+'</div>';
  },
  init(){
    const characterButton=document.createElement('button');characterButton.type='button';characterButton.className='yd-btn yd-btn--secondary';characterButton.id='roster-character-entry';characterButton.textContent='DUTY ROSTER · 查看该角色日程';characterButton.onclick=()=>this.open({characterId:Character.currentEditingId});document.getElementById('char-name')?.closest('.yd-page-content')?.prepend(characterButton);
    window.addEventListener('yd:pagechange',event=>{if(event.detail.to==='page-homescreen')void this.refreshFeed().catch(console.error);if(event.detail.to==='page-character-edit')characterButton.hidden=!Character.currentEditingId;});
    window.addEventListener('sc:roster-changed',()=>{void this.refreshFeed().catch(console.error);if(State.currentPage==='page-ta-experience')void this.render();});
    window.addEventListener('focus',()=>{void this.refreshFeed().catch(console.error);if(State.currentPage==='page-ta-experience')void this.render();});
    window.addEventListener('visibilitychange',()=>{if(!document.hidden&&State.currentPage==='page-homescreen')void this.refreshFeed().catch(console.error);if(!document.hidden&&State.currentPage==='page-ta-experience')void this.render();});
    const tick=()=>{
      setTimeout(tick,60000-Date.now()%60000);
      if(document.hidden)return;
      this.clock();
      if(State.currentPage==='page-ta-experience'&&!document.querySelector('dialog[open]'))void this.render();
      if(State.currentPage==='page-homescreen')void this.refreshFeed().catch(console.error);
    };
    setTimeout(tick,60000-Date.now()%60000);
  }
};
RosterPage.init();
