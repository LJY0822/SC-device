// Run with node tests/forum30.cjs. Real forum, task builder, scheduler and message insertion.
const fs=require('node:fs'), assert=require('node:assert/strict');
const src=['ta','chat','sc-scheduler','forum'].map(x=>fs.readFileSync('scripts/'+x+'.js','utf8')).join('\n');
const actors=['Horangi','König','Phillip Graves','Soap','Ghost'].map((name,i)=>({name,id:String(i+1)}));
const thread={id:'p',forumId:'f',isMine:true,title:'Hello',content:'Lunch?'};
const session={id:'s',participantCharacterIds:['3'],scProactiveEnabled:true,mode:0};
const db={characters:actors,threads:[thread],sessions:[session],messages:[]};
const local={forum_forums:[{id:'f',characterIds:actors.map(c=>c.id)}]},kv={};
const Storage={
 get:k=>local[k],set:(k,v)=>local[k]=v,kvGet:async k=>kv[k],kvSet:async(k,v)=>kv[k]=v,
 dbGet:async(k,id)=>db[k].find(r=>r.id===id),dbGetAll:async k=>db[k],
 dbAdd:async(k,v)=>db[k].push(v),dbPut:async()=>{}
};
let save;
const fields={'#yd-forum-edit-name':{},'#yd-forum-edit-worldbook':{},'#yd-forum-edit-save':{addEventListener:(_,fn)=>save=fn}};
const document={body:{appendChild(){}},getElementById(){},createElement:()=>({
 addEventListener(){},remove(){},querySelector:k=>fields[k],querySelectorAll:()=>[{value:'3'}]
})};
const data={document,Storage,State:{currentPage:'forum'},navigator:{},SCDaily:{isNewsForum:()=>false,newsContext:async()=>''},
 SCAuxAPI:{configured:()=>true},alert:msg=>{throw Error(msg)}};
const {Forum:F,Chat,TaPages:T,ProactiveScheduler:P}=new Function(...Object.keys(data),src+';return {Forum,Chat,TaPages,ProactiveScheduler}')( ...Object.values(data));
let cfg={enabled:false,dndStart:0,dndEnd:0},alerts=[],requests=0,script='',prompt;
P.loadConfig=async()=>cfg;
Chat._toast=m=>alerts.push(m);
Chat._increaseSessionUnreadIfNeeded=async()=>{};
Chat._enqueueChatIncomingNotification=()=>{};
Chat._scheduleChatListRefresh=()=>{};
T._buildFeatureContextForCharacter=async id=>{
 const character=await Storage.dbGet('characters',id);
 if(id==='3')throw Error('missing history');
 return {character,name:character.name};
};
Object.assign(F,{_ensureForums(){},_getForumSelfDisplayName:async()=>'me',_getDefaultMaskProfile:async()=>({}),
 _buildForumRoleSocialSignalsHintText:async()=>'',_buildUserForumBehaviorHintText:async()=>''});
data.SCAuxAPI.feature=async spec=>{prompt=spec;return {parsed:script}};
data.SCAuxAPI.request=async messages=>{requests++;return {choices:[{message:{content:script}}]}};
const fetchBatch=(extra=null)=>F._fetchCommentsFromApi(thread,8,0,'comment',[],extra);
(async()=>{
 F._syncHeaderForumButton=()=>{};
 local.forum_forums.push({id:'g',name:'G',characterIds:[]});
 await F._openForumEditor(local.forum_forums[1]); save();
 assert.deepEqual(local.forum_forums[1].characterIds,['3']);
 assert.ok(local.forum_forums[0].characterIds.includes('3'));
 const seen=new Set();
 for (let i=0;i<3;i++){
   script='<comment>visitor|hi</comment>\n<dm>1|do not send</dm>';
   assert.equal((await fetchBatch()).length,1);
   for(const m of prompt.userMessage.matchAll(/@R(\d+) =/g))seen.add(m[1]);
 }
 assert.equal(seen.size,5);assert.ok(alerts[0].includes('Graves'));assert.equal(db.messages.length,0);
 assert.ok(prompt.systemMessages.join('').includes('Phillip Graves'));
 kv.forum_comments_p=[{isMine:true,forumEventId:'c'}];
 const extra={forumEventId:'c',latestUserCommentText:'Lunch?',replyTarget:{type:'comment',targetName:'Phillip Graves'}};
 script='<comment>@R3|hello</comment>\n<dm>1|private</dm>';
 const comments=await fetchBatch(extra);
 assert.deepEqual(comments,[{username:'Phillip Graves',content:'hello'}]);
 await fetchBatch(extra);
 assert.equal(db.messages.length,1);assert.equal(db.messages[0].sessionId,'s');assert.equal(db.messages[0].content,'[消息]private');
 assert.equal(requests,0);
 for (const txt of ['NONE','<dm>2|unbound</dm>','<dm>1|[系统]bad</dm>','<dm>1|a</dm>\n<dm>1|b</dm>']){
   script=txt;await F._onForumPost(thread);assert.equal(db.messages.length,1);
 }
 script='<dm>1|post reaction</dm>';
 const n=requests;
 session.scProactiveEnabled=false;await F._onForumPost(thread);session.scProactiveEnabled=true;
 session.mode=1;await F._onForumPost(thread);session.mode=0;
 db.sessions.push({...session,id:'another'});await F._onForumPost(thread);db.sessions.pop();
 session.participantCharacterIds.push('1');await F._onForumPost(thread);session.participantCharacterIds.pop();
 cfg.dndStart=new Date().getHours();cfg.dndEnd=(cfg.dndStart+1)%24;await F._onForumPost(thread);cfg.dndEnd=cfg.dndStart;
 assert.equal(requests,n);
 const allowed=await F._forumRecipients('f');
 local.forum_forums[0].characterIds=['1'];
 await F._deliverForumPrivate(thread,'post',allowed,script);
 assert.equal(db.messages.length,1);
 local.forum_forums[0].characterIds=['3'];
 await Promise.all([F._onForumPost(thread),F._onForumPost(thread)]);
 assert.equal(db.messages.length,2);assert.equal(db.messages[1].characterId,'3');
 assert.equal(db.messages[1].content,'[消息]post reaction');
 console.log('PASS RP30 rotation, fallback, private routing, replay, DND, disabled, group, ambiguous, offline, stale binding and malformed responses');
})().catch(e=>{console.error(e);process.exitCode=1});
