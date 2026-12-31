const ProjectPage={
  serial:0,
  async open(){
    this.back=State.currentPage||'page-homescreen';
    this.page=document.getElementById('page-projects');
    State.switchPage('page-projects');
    await this.render();
  },
  async render(){
    const n=++this.serial,root=this.page,e=v=>SCUI.escape(String(v??'')),P=SCProjects;
    const last=Storage.get('sc_project_selection')||{};
    try{
      const [sessions,chars]=await Promise.all([Storage.dbGetAll('sessions'),Storage.dbGetAll('characters')]);
      const choices=sessions.flatMap(s=>SCRoster.ids(s).map(cid=>{
        const c=chars.find(a=>a.id===cid);
        if(!c)return null;
        const label=s.name||s.title||s.sessionName||s.id;
        return {sid:s.id,cid,name:c.name+' · '+label};
      }).filter(Boolean));
      let idx=choices.findIndex(x=>x.sid===last.sid&&x.cid===last.cid);
      if(idx<0)idx=Math.max(0,choices.findIndex(x=>x.sid===Chat.currentSessionId));
      const selected=choices[idx],sid=selected?.sid,cid=selected?.cid;
      const scope={kind:'prefs',sid,cid};
      const [rows,prefs]=selected?await Promise.all([P.list(sid,cid),P.read(scope)]):[[],null];
      if(n!==this.serial)return;
      const active=P.active(rows),closed=p=>['archived','completed','cancelled'].includes(p.state);
      const card=p=>{
        const secret=p.visibility==='secret',pending=p.state==='candidate';
        const button=(action,title)=>`<button data-act="${action}">${title}</button>`;
        return `<details data-item="${rows.indexOf(p)}">
          <summary><small>${e(P.states[p.state])} · ${secret?'未透露':e(p.category||'个人生活')}${p.invite?' · 有邀请':''}</small>
          <strong>${secret?'未公开事项':e(p.title)}</strong>
          ${secret?'<span>展开查看，不改变知情状态</span>':`<span>${e((p.current||p.goal||'').slice(0,90))}</span>`}</summary>
          <section>
          ${secret?'<h3>'+e(p.title)+'</h3>':''}
          ${[['目标',p.goal],['现状',p.current],['下一步',p.next],['下次检查',p.due],['关联日程',p.scheduleDate],['公开摘要',p.publicText],['邀请回复',p.answer]].filter(a=>a[1]).map(([label,v])=>`<p><b>${label}</b>　${e(v)}</p>`).join('')}
          ${p.finishSuggested?'<p>角色建议结项，请确认结果。</p>':''}
          ${p.invite?`<blockquote>${e(p.invite)}</blockquote>${button('yes','接受邀请')}${button('no','婉拒')}`:''}
          ${(p.log||[]).slice().reverse().map(v=>`<p><small>${e(new Date(v.at).toLocaleDateString())}</small>　${e(v.text)}</p>`).join('')}
          <footer>${button('edit','编辑 / 记录进展')}
          ${pending?button('activate','确认创建'):closed(p)?button('activate','重新开始'):
            (p.state==='paused'?button('activate','恢复'):button('pause','暂停'))+button('done','完成')}
          ${active.includes(p)?button('schedule','安排日程'):''}
          ${p.state==='completed'?button('archive','归档'):''}
          ${button('delete',pending?'忽略':'删除')}</footer>
          </section></details>`;
      };
      root.innerHTML=`<header class="yd-page-header"><button aria-label="返回" data-back>‹</button><h2>个人事项</h2><span aria-hidden="true"></span></header>
      <main class="yd-page-content"><small>OPERATIONS　/　PERSONAL PROJECTS</small>
      ${!selected?'<p>请先与角色建立会话。</p>':`
      <select aria-label="角色与会话" data-person>${choices.map((x,i)=>`<option value="${i}" ${idx===i?'selected':''}>${e(x.name)}</option>`).join('')}</select>
      <section class="pp-controls">
        <label>允许注入聊天上下文<input type="checkbox" role="switch" data-inject disabled></label>
        <small>与本会话的上下文检查器同步，立即生效。</small>
        <label>自主创建与推进<input type="checkbox" role="switch" data-auto ${prefs?.auto?'checked':''}></label>
        <small>按角色开启，每日最多一次。辅助 API 会读取角色、事项和勤务授权资料，关闭注入时暂停自动推进。</small>
      </section>
      <footer><button data-act="new">＋ 新增事项</button><button data-act="ai">AI 构思</button><button data-act="refresh">刷新</button></footer>
      <p role="status"></p>
      <h3>进行中　${active.length} / 5</h3>
      ${rows.filter(p=>!closed(p)).map(card).join('')||'<p>还没有个人事项。可以手动添加，或让角色构思。</p>'}
      ${rows.some(closed)?'<h3>已结束与归档</h3>'+rows.filter(closed).map(card).join(''):''}`}</main>`;
      const $=s=>root.querySelector(s);
      $('[data-back]').onclick=()=>{this.serial++;State.switchPage(this.back);};
      root.onclick=null;
      if(!selected)return;
      P.bindToggle($('[data-inject]'),sid);
      $('[data-person]').onchange=ev=>{
        const x=choices[Number(ev.target.value)];
        Storage.set('sc_project_selection',{sid:x.sid,cid:x.cid});
        void this.render();
      };
      const status=$('[role=status]');
      $('[data-auto]').onchange=async ev=>{
        const box=ev.target;box.disabled=true;
        try{
          const enabled=box.checked;
          if(enabled&&!SCAuxAPI.configured())throw Error('请先配置辅助 API');
          await P.write({...await P.read(scope),...scope,auto:enabled});
          if(enabled){
            status.textContent='正在检查事项…';
            await P.run(sid,cid);
          }
          if(n===this.serial)await this.render();
        }catch(err){status.textContent=err.message;box.checked=!!(await P.read(scope))?.auto;}
        finally{box.disabled=false;}
      };
      root.onclick=async ev=>{
        const b=ev.target.closest('[data-act]');
        if(!b||b.disabled)return;
        const act=b.dataset.act,p=rows[b.closest('details')?.dataset.item];
        b.disabled=true;
        try{
          if(act==='new'||act==='edit')return this.edit(p||{sid,cid,state:'active',visibility:'shared'},n);
          if(act==='schedule')return this.schedule(p,n);
          if(act==='ai'){
            const hint=prompt('构思一个跨日事项。可指定主题，留空则由角色决定。将使用辅助 API 读取角色设定、勤务授权资料及现有事项标题。','');
            if(hint===null)return;
            status.textContent='正在构思…';await P.run(sid,cid,true,hint);
          }else if(act==='delete'){
            if(!confirm('移除这项事务？已有日程和聊天记录将保留。'))return;
            await P.remove(p);
          }else if(act==='yes'||act==='no'){
            const answer=act==='yes'?'已接受':'已婉拒';
            const saved=await P.save(p,{answer,invite:''},answer+'邀请：'+p.invite);
            if(act==='yes'&&n===this.serial){
              await this.render();
              if(confirm('现在为这次邀请安排日程吗？'))this.schedule(saved,this.serial);
              return;
            }
          }else if(p){
            const state=({activate:'active',done:'completed',pause:'paused',archive:'archived'})[act];
            if(state)await P.save(p,{state,finishSuggested:false},P.states[state]);
          }
          if(n===this.serial)await this.render();
        }catch(err){status.textContent=err.message;Chat._toast(err.message);}
        finally{b.disabled=false;}
      };
    }catch(err){Chat._toast(err.message);if(n===this.serial)State.switchPage(this.back);}
  },
  dialog(title,fields,save,n){
    const d=document.createElement('dialog');d.className='pp-dialog';
    d.innerHTML=`<form><h2>${title}</h2>${fields}<p role="alert"></p><footer><button type="button">取消</button><button>保存</button></footer></form>`;
    document.body.append(d);d.onclose=()=>d.remove();
    d.querySelector('button').onclick=()=>d.close();
    d.querySelector('form').onsubmit=async ev=>{
      ev.preventDefault();
      const form=ev.target,b=form.querySelector('button:last-child');b.disabled=true;
      try{
        await save(Object.fromEntries(new FormData(form)));
        d.close();if(this.serial===n)await this.render();
      }catch(err){d.querySelector('[role=alert]').textContent=err.message;b.disabled=false;}
    };
    d.showModal();
  },
  edit(p,n){
    const e=v=>SCUI.escape(String(v||''));
    const area=(k,t)=>`<label>${t}<textarea name="${k}" maxlength="600">${e(p[k])}</textarea></label>`;
    this.dialog(p.id?'编辑事项':'新增事项',`
      <label>名称<input required name="title" maxlength="100" value="${e(p.title)}"></label>
      <label>分类<input name="category" maxlength="30" value="${e(p.category||'个人生活')}"></label>
      ${area('goal','背景与目标')}${area('current','当前情况')}${area('next','下一步')}${area('progress','本次进展')}
      <label>下次检查日期<input type="date" name="due" value="${e(p.due)}"></label>
      <label>可见范围<select name="visibility">${[['secret','未透露 · 默认折叠'],['shared','私下分享'],['public','允许公开摘要']].map(([k,t])=>`<option value="${k}" ${k===p.visibility?'selected':''}>${t}</option>`).join('')}</select></label>
      ${area('publicText','公开摘要（仅选允许公开时使用）')}
      <label><input type="checkbox" name="locked" ${p.locked?'checked':''}> 锁定，禁止自动推进</label>`,
      ({progress,locked,...data})=>SCProjects.save(p,{...data,locked:!!locked},progress||(!p.id?'手动创建':'')),n);
  },
  schedule(p,n){
    this.dialog('安排勤务日程',`<label>日期（驻地时间）<input required type="date" name="date"></label>
      <label>开始<input required type="time" name="start_time"></label>
      <label>结束<input required type="time" name="end_time"></label>`,async({date,...times})=>{
      const base=await SCRoster.get(p.sid,p.cid,date);
      if(SCRoster.live(base.tasks).some(t=>t.projectId===p.id))throw Error('该阶段当日已有安排');
      await SCRoster.saveTask(base,{...times,title:p.title,projectId:p.id,projectVersion:p.version,category:'PERSONAL',is_private:true});
      await SCProjects.save(p,{scheduleDate:date},'已安排勤务日程 · '+date+' '+times.start_time);
    },n);
  }
};
window.addEventListener('load',()=>setTimeout(()=>void SCProjects.tick(),5000));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void SCProjects.tick();});
setInterval(()=>void SCProjects.tick(),3600000);
