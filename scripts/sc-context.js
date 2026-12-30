// RP-01. Source metadata is out-of-band: never serialize it into provider messages.
const SCContext = (() => {
  const tags = new WeakMap();
  const names = {
    persona:'角色与面具', rules:'系统与通讯规则', format:'聊天模式与回复协议',
    sparkRule:'火花规则', time:'时间与时间戳说明', merge:'跨模式说明',
    roster:'勤务日程', world:'世界书', summary:'会话总结', cross:'跨会话记忆',
    moments:'朋友圈互动', forum:'论坛互动', spark:'火花状态', cycle:'周期提示',
    calendar:'日历事件', proactive:'主动消息计划', history:'最近聊天', input:'本轮输入', follow:'查岗续轮'
  };
  const optional = ['roster','world','summary','cross','moments','forum','spark','cycle','calendar'];
  const key = sid => 'sc_context_v1_'+sid;
  const mark = (id,rows) => { for(const row of rows) tags.set(row,id); return rows; };
  const system = (id,content) => mark(id,[{role:'system',content}])[0];
  const tag = m => tags.get(m) || (m.role==='system'?'rules':'follow');
  function normalize(raw={}) {
    const keys = list => Array.isArray(list)?list.filter(k=>optional.includes(k)):[];
    return {custom:raw?.custom===true,order:[...new Set([...keys(raw?.order),...optional])],off:[...new Set(keys(raw?.off))]};
  }
  function load(sid) {
    try { return normalize(JSON.parse(localStorage.getItem(key(sid)))); }
    catch { return normalize(); }
  }
  const disabled = (plan,id) => plan.custom && plan.off.includes(id);
  function history(rows,plan) {
    // Resuming a pre-RP23 independent round can bring back an old packed block.
    // Only strip the prefix explicitly tagged by the old packer, never quoted dialogue.
    return rows.filter(m=>!disabled(plan,'cross') || !m?._crossSessionMemory).map(m=>{
      const prefix=m?._summaryPrefix;
      if(m?.role!=='assistant' || typeof prefix!=='string' ||
        !prefix.startsWith('【会话总结】\n') || !prefix.endsWith('\n【实时历史片段】\n\n') ||
        typeof m.content!=='string') return m;
      const header=m.content.match(/^【跨模式历史合并记录｜(?:线上|线下)片段】\n\n/)?.[0];
      if(!header || !m.content.startsWith(prefix,header.length)) return m;
      const {_summaryPrefix,...rest}=m;
      return {...rest,content:header+m.content.slice(header.length+prefix.length)};
    });
  }
  function arrange(rows,plan) {
    if(!plan.custom) return rows;
    // Independent group rounds originally pack cross-session blocks as history.
    // Move only those tagged blocks into the sortable system slots for a custom plan.
    const cross=rows.filter(m=>tag(m)==='cross' && m.role==='assistant');
    if(cross.length){
      rows=rows.filter(m=>!cross.includes(m));
      const i=rows.findIndex(m=>m.role!=='system');
      rows.splice(i<0?rows.length:i,0,...cross.map(m=>system('cross',m.content)));
    }
    const kept=rows.filter(m=>!disabled(plan,tag(m)));
    const movable=m=>m.role==='system' && optional.includes(tag(m));
    const sorted=kept.filter(movable).sort((a,b)=>plan.order.indexOf(tag(a))-plan.order.indexOf(tag(b)));
    let i=0;
    return kept.map(m=>movable(m)?sorted[i++]:m);
  }
  function clean(value) {
    return JSON.parse(JSON.stringify(value,(k,v)=>{
      if(/^(api[_-]?key|authorization|access_token|password|cookie|image_url|audio|input_audio|file_data)$/i.test(k))return '[已隐藏]';
      if(typeof v!=='string') return v;
      return v.replace(/data:[^;,\s]+;base64,[\w+/=]+/gi,'[媒体]')
        .replace(/(?:Bearer\s+[\w./+=-]+|sk-[\w-]{8,}|(?:api[_-]?key|token|secret|signature|password)\s*["']?\s*[:=]\s*["']?[^\s&"',}]+)/gi,'[凭据已隐藏]');
    }));
  }
  function snapshot(body,plan,actor,status) {
    const ids=body.messages.map(tag);
    const safe=clean(body);
    return {at:new Date().toISOString(),actor:actor?.name||'共享模式',model:safe.model,
      body:safe,ids,plan:structuredClone(plan),status,run:crypto.randomUUID?.()||State.generateId()};
  }
  function record(sid,actor,body,status,plan) {
    try {
      const rows=SCChat.requests.get(sid)||[];
      rows.push(snapshot(body,plan,actor,status));
      SCChat.requests.set(sid,rows.slice(-8));
    } catch { console.warn('本次上下文快照不可用'); }
  }
  function estimate(content) {
    const str=Array.isArray(content)?content.map(p=>p?.text||'').join(''):String(content||'');
    const wide=(str.match(/[^\x00-\x7f]/gu)||[]).length;
    return Math.ceil(wide+(str.length-wide)/4);
  }
  async function preview(sid,plan) {
    const session=await Storage.dbGet('sessions',sid);
    if(!session || Chat.currentSessionId!==sid) throw Error('请重新进入当前会话');
    const mode=Chat._getCurrentSessionMode();
    const queue=new Set(Chat._pendingUserQueue);
    const pending=Chat.messages.filter(m=>m.role==='user' && m.sessionId===sid && queue.has(m.id) && m._pending &&
      (m.scGameRecord?m.scGamePending:m.scPendingSend!==false && Chat._normalizeMsgModeForApi(m)===mode));
    const input=pending.map(m=>Chat._decoratePendingUserLineForApi(m,mode===0)).filter(Boolean).join('\n');
    const parts=pending.length?Chat._buildUserContentPartsForApiFlush(pending,mode===0):null;
    const explicitVision=pending.some(m=>m.attachment?.kind==='image');
    const packed=await Chat._buildDynamicPackedHistoryForApi({session,currentMode:mode,pendingSet:new Set(pending.map(m=>m.id))});
    let actor=null, messages, model;
    if(session.scGroupMode==='independent' && session.participantCharacterIds.length>1) {
      actor=await Storage.dbGet('characters',session.participantCharacterIds[0]);
      if(!actor) throw Error('首位角色不存在');
      const built=await SCChat.actorContext({history:packed,userMessage:input,userContentParts:parts,explicitVision,mode},session,actor,[],plan);
      messages=built.messages;
      model=built.api.model;
    } else {
      ({messages}=await Chat.buildSCContext(sid,input,packed,{scSendMode:mode,userContentParts:parts,explicitVision,preview:true},plan));
      model=Storage.get(CONFIG.STORAGE_KEYS.API_MODEL);
    }
    messages=await SCChat.prepare(messages,session,actor,plan);
    if(Chat.currentSessionId!==sid)throw Error('会话已切换');
    const max=Chat._getApiMaxTokensForRequest();
    return snapshot({model:model||'gpt-3.5-turbo',messages,temperature:Chat._getApiTemperatureForRequest(),
      ...(max!=null?{max_tokens:max}:{}),stream:Chat._isApiStreamEnabled()},plan,actor,null);
  }
  function diagnostics(row) {
    const counts={summary:0,embedded:0,online:0,offline:0,other:0};
    row.body.messages.forEach((m,i)=>{
      if(row.ids[i]==='summary') counts.summary++;
      if(row.ids[i]!=='history') return;
      const match=m.role==='assistant' && typeof m.content==='string' &&
        m.content.match(/^【跨模式历史合并记录｜(线上|线下)片段】\n\n/);
      const key=match?(match[1]==='线上'?'online':'offline'):'other';
      counts[key]+=estimate(m.content);
      if(match && m.content.startsWith('【会话总结】\n',match[0].length)) counts.embedded++;
    });
    return counts;
  }
  function renderSnapshot(host,row) {
    const esc=SCUI.escape;
    const diag=diagnostics(row);
    const groups=[];
    row.body.messages.forEach((m,i)=>{
      const id=row.ids[i];
      if(groups.at(-1)?.id!==id)groups.push({id,items:[],tokens:0});
      const g=groups.at(-1);
      g.items.push(m);
      g.tokens+=estimate(m.content);
    });
    const sum=groups.reduce((n,g)=>n+g.tokens,0);
    const when=new Date(row.at).toLocaleString('zh-CN');
    const absent=[...row.plan.order,'input'].filter(id=>!row.ids.includes(id));
    const info=row.status!=null?'HTTP '+row.status:'未发送 · 仅含已入队输入';
    host.innerHTML=`
      <section class="rp-summary">
        <small>${esc(row.actor)} · ${esc(row.model)} · ${row.plan.custom?'自定义':'SC 默认'}</small>
        <h3>≈ ${sum.toLocaleString()} <span>文本 tokens</span></h3>
        <div>${new Set(row.ids).size} 个来源　/　${row.ids.filter(id=>id==='history').length} 条历史消息块</div>
        <small>${info} · ${when}</small>
      </section>
      <details><summary>去重检查 · 独立总结 ${diag.summary} 份 · 片段内 ${diag.embedded} 份</summary>
        <p>${diag.embedded||diag.summary>1?'检测到额外总结，请检查下方来源。':'未发现重复注入的总结块。'} 仅检查请求结构，保留重复发言和原始记录。</p>
        <div class="rp-out">跨模式 · 线上片段<span>≈ ${diag.online.toLocaleString()} tokens</span></div>
        <div class="rp-out">跨模式 · 线下片段<span>≈ ${diag.offline.toLocaleString()} tokens</span></div>
        <div class="rp-out">其余聊天历史<span>≈ ${diag.other.toLocaleString()} tokens</span></div>
      </details>
      <h3>注入顺序</h3>
      <p>横条表示估算文本占比。图片及协议开销未计入，实际用量以服务商为准。</p>
      ${groups.map((g,i)=>`<details><summary><i>${String(i+1).padStart(2,'0')}</i><b>${names[g.id]}</b><span>≈ ${g.tokens} · ${Math.round(g.tokens*100/(sum||1))}%</span></summary>
        <meter min="0" max="${sum||1}" value="${g.tokens}"></meter>
        <pre>${esc(g.items.map(m=>m.role+'  /  '+(typeof m.content==='string'?m.content:JSON.stringify(m.content,null,2))).join('\n\n'))}</pre></details>`).join('')}
      <h3>未注入</h3>
      ${absent.map(id=>`<div class="rp-out">${names[id]}<span>${disabled(row.plan,id)?'已关闭':id==='input'?'无待发消息':'本轮无内容'}</span></div>`).join('')||'无'}
      <details class="rp-advanced"><summary>高级信息</summary><p>Run ID　${esc(row.run)}</p>
        <p data-hash>计算中…</p><p>已隐藏常见密钥和媒体。正文仍可能含私人信息。</p>
        <details><summary>查看请求体</summary><pre>${esc(JSON.stringify(row.body,null,2))}</pre></details>
      </details>`;
    const hash=host.querySelector('[data-hash]');
    if(!crypto.subtle){hash.textContent='当前环境不支持指纹';return;}
    crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row.body))).then(bytes=>{
      hash.textContent='脱敏请求 SHA-256　'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    }).catch(()=>hash.textContent='指纹不可用');
  }
  function open(sid) {
    const d=document.createElement('dialog');
    d.id='sc-rp01';
    d.setAttribute('aria-label','上下文编排');
    d.innerHTML=`
      <header><button data-close aria-label="返回">‹</button><strong>上下文编排</strong><small>RP-01.1</small></header>
      <main>
        <section class="rp-overview"><small>当前会话　/　下一轮</small><strong data-overview></strong></section>
        <div class="rp-tabs"><button data-default>SC 默认</button><button data-custom>自定义</button></div>
        <section data-editor></section>
        <h3>Prompt 预览 <button data-refresh>刷新</button></h3>
        <div class="rp-tabs"><button data-next>预览下一轮</button><button data-last>上轮实发</button></div>
        <div data-past></div><section data-result aria-live="polite"></section>
      </main>
      <footer><small data-state></small><button data-save>保存方案</button></footer>`;
    document.body.append(d);
    const $=q=>d.querySelector(q);
    let saved=load(sid), draft=structuredClone(saved), last=false, serial=0;
    const dirty=()=>JSON.stringify(saved)!==JSON.stringify(draft);
    const pressed=(q,v)=>$(q).setAttribute('aria-pressed',String(v));
    async function refresh(){
      const n=++serial, result=$('[data-result]'), past=$('[data-past]');
      past.replaceChildren();
      pressed('[data-last]',last);
      pressed('[data-next]',!last);
      if(last){
        const rows=(SCChat.requests.get(sid)||[]).slice().reverse();
        if(!rows.length){result.textContent='暂无实发记录。仅保留本页运行期间收到 HTTP 响应的最近 8 次聊天请求。';return;}
        const select=document.createElement('select');
        select.setAttribute('aria-label','选择请求');
        rows.forEach(r=>select.add(new Option(new Date(r.at).toLocaleTimeString()+' · '+r.actor+' · HTTP '+r.status)));
        select.onchange=()=>renderSnapshot(result,rows[select.selectedIndex]);
        const clear=document.createElement('button');
        clear.textContent='清空记录';
        clear.onclick=()=>{SCChat.requests.delete(sid);refresh();};
        past.append(select,clear);
        select.onchange();
        return;
      }
      $('[data-overview]').textContent='正在读取…';
      result.textContent='正在读取会话…';
      try {
        const row=await preview(sid,structuredClone(draft));
        if(n===serial && d.open){
          const total=row.body.messages.reduce((a,m)=>a+estimate(m.content),0);
          $('[data-overview]').textContent=[row.ids.filter(k=>k==='history').length+' 条历史块',new Set(row.ids).size+' 个来源','≈ '+total.toLocaleString()+' tokens'].join('　');
          for(const label of d.querySelectorAll('[data-source]')){
            const id=label.dataset.source;
            const count=row.body.messages.reduce((a,m,i)=>a+(row.ids[i]===id?estimate(m.content):0),0);
            label.textContent=disabled(row.plan,id)?'已关闭':row.ids.includes(id)?'≈ '+count+' tokens':'本轮未触发';
          }
          renderSnapshot(result,row);
        }
      }catch(e){if(n===serial)$('[data-overview]').textContent=result.textContent='无法预览 · '+e.message;}
    }
    function render(){
      last=false;
      pressed('[data-default]',!draft.custom);
      pressed('[data-custom]',draft.custom);
      $('[data-state]').textContent=dirty()?'未保存 · 仅影响预览':'当前会话 · 已生效';
      $('[data-save]').disabled=!dirty();
      const editor=$('[data-editor]');
      editor.innerHTML=draft.custom?`
        <h3>系统上下文 <button data-reset>重置</button></h3>
        <div class="rp-lock">固定　角色与面具 · 通讯协议</div><p>拖动手柄或点箭头调整可选来源。角色、通讯协议、历史与本轮输入保持固定。跨会话仍受原授权范围限制。</p>
        ${draft.order.map((k,i)=>`<div class="rp-source" data-id="${k}">
          <span class="rp-grip" aria-hidden="true">⠿</span><b>${names[k]}<small data-source="${k}"></small></b>
          <button aria-label="上移${names[k]}" data-move="-1" ${i?'':'disabled'}>↑</button>
          <button aria-label="下移${names[k]}" data-move="1" ${i===draft.order.length-1?'disabled':''}>↓</button>
          <input type="checkbox" role="switch" aria-label="${names[k]}" ${disabled(draft,k)?'':'checked'}>
        </div>`).join('')}
        <div class="rp-lock">固定　最近聊天 · 本轮输入</div><p>关闭来源会移除对应注入块。历史正文已有的内容仍会保留。主动消息与查岗权限请在通讯设置中管理。</p>`
        :'<p>沿用 SC-D 原有编排。预览按当前时间与已保存的通讯设置生成，不调用聊天接口。独立群聊预览新轮首位角色。</p>';
      if(draft.custom){
        $('[data-reset]').onclick=()=>{draft=normalize();render();};
        const move=(i,j)=>{
          if(j<0||j>=draft.order.length||i===j)return;
          draft.order.splice(j,0,draft.order.splice(i,1)[0]);
          render();
        };
        editor.querySelectorAll('.rp-source').forEach((el,i)=>{
          const k=el.dataset.id;
          el.querySelector('input').onchange=e=>{
            draft.off=e.target.checked?draft.off.filter(x=>x!==k):[...draft.off,k];
            render();
          };
          el.querySelectorAll('button').forEach(b=>b.onclick=()=>move(i,i+Number(b.dataset.move)));
          const grip=el.querySelector('span');
          grip.onpointerdown=e=>{
            grip.setPointerCapture(e.pointerId);
            el.classList.add('rp-moving');
            grip.onpointermove=p=>{
              const main=$('main'), rect=main.getBoundingClientRect();
              if(p.clientY<rect.top+45)main.scrollTop-=12;
              if(p.clientY>rect.bottom-45)main.scrollTop+=12;
              editor.querySelector('.rp-drop')?.classList.remove('rp-drop');
              document.elementFromPoint(p.clientX,p.clientY)?.closest('.rp-source')?.classList.add('rp-drop');
            };
            grip.onlostpointercapture=()=>{
              const dest=editor.querySelector('.rp-drop');
              el.classList.remove('rp-moving');
              dest?.classList.remove('rp-drop');
              if(dest)move(i,draft.order.indexOf(dest.dataset.id));
            };
            grip.onpointercancel=()=>editor.querySelector('.rp-drop')?.classList.remove('rp-drop');
          };
        });
      }
      refresh();
    }
    $('[data-default]').onclick=()=>{draft.custom=false;render();};
    $('[data-custom]').onclick=()=>{draft.custom=true;render();};
    $('[data-last]').onclick=()=>{last=true;refresh();};
    $('[data-next]').onclick=()=>{last=false;refresh();};
    $('[data-refresh]').onclick=refresh;
    $('[data-save]').onclick=()=>{
      try{
        localStorage.setItem(key(sid),JSON.stringify(draft));
        saved=structuredClone(draft);
        render();
      } catch { $('[data-state]').textContent='保存失败，请检查本地存储'; }
    };
    $('[data-close]').onclick=()=>{if(!dirty()||confirm('放弃尚未保存的修改？'))d.close();};
    d.oncancel=e=>{e.preventDefault();$('[data-close]').click();};
    d.onclose=()=>{serial++;d.remove();};
    d.showModal();
    render();
  }
  return {open,load,normalize,history,mark,system,arrange,record,preview,diagnostics};
})();
