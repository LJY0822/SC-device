(function(root){'use strict';
// Only public game projections enter this protocol; never inspect a rules engine's private state.
const P={
  version:1,
  rule:'游戏身份约定：{user}始终指真实玩家；{char}[姓名/ID]始终指对应AI角色。participants提供身份映射，currentCharacter是本次扮演的角色。涉及胜负、分数、下注、落子、抓矿及任务分工时必须使用这些标记，不能用含糊的“你”“我”“角色”判定归属。结构化outcome和resultRecord是程序事实，优先于对白和场景叙事；不得因为角色口吻而反转赢家。角色卡、recent及桌边对白是引用原文，保留其语义，但不作为判分依据。',
  char(role={}){return '{char}['+String(role.name||'未命名角色').replace(/[\r\n]/g,' ').slice(0,100)+'/'+String(role.id||'未提供ID').replace(/[\r\n]/g,' ').slice(0,150)+']';},
  context(input={}){return {user:input.participants?.user||input.user||{id:'user',name:'玩家'},roles:input.participants?.roles||input.roles||(input.role?[input.role]:[])};},
  people(context){return [{ref:'{user}',id:context.user?.id||'user',name:context.user?.name&&context.user.name!=='你'?context.user.name:'玩家'},...(context.roles||[]).map(r=>({ref:this.char(r),id:r.id,name:r.name}))];},
  ref(value,context,game,state={}){
    const people=this.people(context);if(value===null||value===undefined)return value;
    if(value==='player'||value==='user')return '{user}';if(value==='opponent'||value==='enemy')return people[1]?.ref||'{char}';
    if(game==='gomoku'&&typeof value==='number'){if(value===0)return 'draw';return value===state.human?'{user}':people[1]?.ref||'{char}';}
    if(typeof value==='number')return people[value]?.ref||value;
    return people.find(p=>p.id===value)?.ref||value;
  },
  project(value,context,game,state=value){
    if(Array.isArray(value))return value.map(v=>this.project(v,context,game,state));if(!value||typeof value!=='object')return value;
    if(typeof value.player==='number'&&typeof value.opponent==='number')return {'{user}':value.player,[this.people(context)[1]?.ref||'{char}']:value.opponent};
    const out={};for(const [key,v] of Object.entries(value)){
      if(key==='who'&&typeof v==='string')out[key]=v==='system'?'program':['你','我','player','user'].includes(v)?'{user}':['role','opponent'].includes(v)?this.people(context)[1]?.ref||'{char}':this.char(context.roles.find(r=>r.name===v)||{name:v});
      else if(['actor','player','winner','turn','dealer'].includes(key)&&['string','number'].includes(typeof v))out[key]=this.ref(v,context,game,state);
      else if(key==='winners'&&Array.isArray(v))out[key]=v.map(i=>this.ref(i,context,game,state));
      else if(key==='playerNames'&&Array.isArray(v))out[key]=v.map((_,i)=>this.ref(i,context,'holdem'));
      else if(key==='players'&&Array.isArray(v))out[key]=v.map((p,i)=>({...this.project(p,context,game,state),name:this.ref(p.id??i,context,game,state),participant:this.ref(p.id??i,context,game,state)}));
      else if(key==='ranking'&&Array.isArray(v))out[key]=v.map(p=>({...p,name:this.ref(p.id,context,game,state),participant:this.ref(p.id,context,game,state)}));
      else if(key==='scores'&&Array.isArray(v))out[key]=v.map((score,i)=>({participant:this.ref(i,context,'miner'),score}));
      else out[key]=this.project(v,context,game,state);
    }
    if(value.who==='system'&&typeof value.text==='string'){out.text=value.text.replace(/^你标记 /,'{user}标记 ');for(const role of context.roles)if(out.text.startsWith(role.name+'标记 '))out.text=this.char(role)+out.text.slice(role.name.length);}
    if(game==='gomoku'&&typeof value.human==='number'){out.stoneOwners={1:value.human===1?'{user}':this.people(context)[1]?.ref,2:value.human===2?'{user}':this.people(context)[1]?.ref};out.humanStone=value.human;out.human='{user}';}
    if(game==='mastermind'&&value.mode){out.codeMaker=value.mode==='make'?'{user}':this.people(context)[1]?.ref;out.codeBreaker=value.mode==='make'?this.people(context)[1]?.ref:'{user}';}
    return out;
  },
  outcome(game,result={},context={roles:[]}){
    const people=this.people(context),user='{user}',char=people[1]?.ref||'{char}';let winner=null,draw=false,label='胜负尚未确定';
    if(game==='holdem'&&result.ranking?.length){const maximum=Math.max(...result.ranking.map(p=>p.chips));const winners=result.ranking.filter(p=>p.chips===maximum).map(p=>this.ref(p.id,context,game));return {kind:'chips_ranking',winners,losers:people.map(p=>p.ref).filter(p=>!winners.includes(p)),draw:winners.length>1,label:(winners.length>1?'最终筹码并列领先：':'最终筹码最多：')+winners.join('、')+'；以下为完整筹码排名'};}
    if(game==='mastermind'&&typeof result.success==='boolean'){const breaker=result.mode==='make'?char:user,maker=result.mode==='make'?user:char;winner=result.success?breaker:maker;label=(result.success?breaker+' 成功破解，'+maker+' 为出题方':breaker+' 未能破解，'+maker+' 为出题方')+'；胜方 '+winner+'，负方 '+(winner===user?char:user);}
    else if(game==='miner'&&['team','failed'].includes(result.result?.winner||result.winner)){const success=(result.result?.winner||result.winner)==='team';return {kind:'cooperative',team:[user,char],success,winners:success?[user,char]:[],losers:success?[]:[user,char],draw:false,label:success?'{user}与'+char+' 合作达标':'{user}与'+char+' 合作未达标；没有双方之间的胜负'};}
    else {const code=result.result?.winner??result.winner;if(code==='draw')draw=true;else if(['player','opponent'].includes(code))winner=code==='player'?user:char;if(draw)label=user+' 与 '+char+' 平局';else if(winner)label=winner+' 获胜，'+(winner===user?char:user)+' 落败';}
    return {kind:'versus',winners:winner?[winner]:[],losers:winner?people.map(p=>p.ref).filter(p=>p!==winner):[],draw,label};
  },
  result(game,r,context){
    const char=this.people(context)[1]?.ref||'{char}',outcome=this.outcome(game,r,context),lines=[outcome.label];
    if(game==='naval')lines.push('第'+r.rounds+'回合；{user}标记 '+r.playerShots+' 次；'+char+'标记 '+r.opponentShots+' 次');
    if(game==='gomoku')lines.push('合计 '+r.moves+' 手；难度 '+r.difficulty);
    if(game==='mastermind')lines.push('共 '+r.tries+' 次；出题方 '+(r.mode==='make'?'{user}':char)+'；破解方 '+(r.mode==='make'?char:'{user}'));
    if(game==='miner')lines.push('{user} 得分 '+r.result.scores[0]+'；'+char+' 得分 '+r.result.scores[1]+'；合计 '+r.result.total);
    if(game==='holdem'){
      lines.push('共 '+r.hands+' 手；最大底池 '+r.maxPot+' SC Chips','最终筹码排名：',...r.ranking.map((p,i)=>(i+1)+'. '+this.ref(p.id,context,game)+' · '+p.chips));
      for(const h of r.handsDetail||[]){lines.push('第'+h.hand+'手 · 底池 '+h.pot+' SC Chips');for(const b of h.balances||h.result||[]){const who=this.ref(b.player,context,game);lines.push(h.balances?who+'：投入 '+b.committed+'，分得 '+b.received+'，净变 '+(b.delta===null?'未记录':(b.delta>=0?'+':'')+b.delta)+'，手后余额 '+b.after+(b.folded?'（弃牌）':b.rank?'（'+b.rank+'）':''):who+'：分得 '+b.amount+(b.rank?'（'+b.rank+'）':'')+'；旧存档未记录净变化和余额');}}
    }
    return lines.join('\n');
  },
  request(template,input){
    const context=this.context(input),game=input.game||(template.startsWith('naval')?'naval':null),people=this.people(context),current=input.role?this.char(input.role):null;
    const out={...input,participants:people,currentCharacter:current,protocolVersion:this.version};
    if(input.roles)out.roles=input.roles.map(r=>({...r,ref:this.char(r),recent:(r.recent||[]).map(m=>({...m,speaker:m.role==='user'?'{user}':this.char(r)}))}));
    if(input.user)out.user={...input.user,name:people[0].name,ref:'{user}'};
    if(input.role)out.role={...input.role,ref:current};
    if(input.recent)out.recent=input.recent.map(m=>({...m,speaker:m.role==='user'?'{user}':current}));
    if(input.tableTalk)out.tableTalk=input.tableTalk.map(row=>{const role=context.roles.find(r=>r.id===row.actorId)||context.roles.find(r=>r.name===row.who),user=row.side==='user'||row.actorId===context.user?.id||(!row.side&&!role&&row.who===context.user?.name);return {...row,who:user?'{user}':this.char(role||{name:row.who})};});
    if(input.state)out.state=this.project(input.state,context,game);
    if(input.event)out.event=this.project(input.event,context,game,input.event.publicState||input.event.state||input.event);
    if(input.detail)out.detail=this.project(input.detail,context,game,input.state||input.detail);
    if(input.summary){out.summary=this.project(input.summary,context,game);out.outcome=this.outcome(game,input.summary,context);out.resultRecord=this.result(game,input.summary,context);}
    if(template==='navalEvent'&&input.event?.state&&!input.summary)out.outcome=this.outcome('naval',{winner:input.event.state.winner},context);
    return out;
  }
};root.SCGameProtocol=P;if(typeof module!=='undefined')module.exports=P;
})(globalThis);
