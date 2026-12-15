const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const message = (id,mode,role,content,extra={}) => ({
  id,sessionId:'s',mode,role,content,createdAt:Number(id)*1000,...extra
});

function fixture(rows,mode=1) {
  const context=vm.createContext({console,CONFIG:{STORAGE_KEYS:{}},Storage:{
    dbGetAll:async name=>name==='messages'?structuredClone(rows):[],
    dbGet:async (_,id)=>structuredClone(rows.find(row=>row.id===id)),
    dbPut:async (_,row)=>{rows[rows.findIndex(r=>r.id===row.id)]=structuredClone(row);},
    get:()=>null
  }});
  vm.runInContext(fs.readFileSync('scripts/chat.js','utf8'),context);
  const chat=vm.runInContext('Chat',context);
  Object.assign(chat,{currentSessionId:'s',currentSession:{id:'s',mode},_isTimeAwarenessEnabled:()=>false,
    _resolveUserDisplayNameForApi:async()=>'用户',_buildCharacterNameResolverForApi:async()=>()=>'角色',
    _getCrossSessionMemorySettings:()=>({enabled:false})});
  return chat;
}
test('first online turn following offline RP stays online and enters only a read-only background card',async()=>{
  const rows=[message('1',1,'assistant','[对白]昨晚的剧情'),message('2',0,'user','第一条'),
    message('3',0,'user','第二条'),message('4',0,'assistant','[消息]回复')];
  const original=structuredClone(rows),chat=fixture(rows);
  for(const mode of [1,0,1]){
    const visible=rows.filter(m=>chat._shouldShowMessageInCurrentMode(m,chat.currentSession,mode));
    assert.deepEqual(visible.map(m=>m.id),mode===1?['1']:['2','3','4']);
    assert.equal(chat._pendingIdsForMode(rows,mode).size,0);
    const history=await chat._buildDynamicPackedHistoryForApi({currentMode:mode});
    const display=chat._composeDisplayMessagesWithDynamicMemoryCards(visible,history,mode);
    const cards=display.filter(m=>m._dynamicMemory);
    assert.equal(cards.length,1);
    assert.equal(chat._isBulkDeleteEligibleMessage(cards[0]),false);
    if(mode===1) {
      assert.match(cards[0].content,/第一条[\s\S]*第二条[\s\S]*回复/);
      assert.equal(history.filter(m=>m.role==='user').length,0);
    }
  }
  assert.deepEqual(rows,original);
});
test('even previously mistagged user rows followed by an online reply cannot be requeued offline',()=>{
  const rows=[message('1',1,'user','过去的原文'),message('2',0,'assistant','[消息]早上好')];
  assert.equal(fixture(rows)._pendingIdsForMode(rows,1).size,0);
});
test('draft and sent states survive intervening replies, missing replies and cross-mode history packing',async()=>{
  const rows=[message('1',0,'user','未发草稿',{scPendingSend:true}),message('2',0,'assistant','定时消息'),
    message('3',1,'user','已发',{scPendingSend:false}),message('4',1,'user','线下新输入',{scPendingSend:true})];
  const chat=fixture(rows);
  assert.deepEqual([...chat._pendingIdsForMode(rows,0)],['1']);
  assert.deepEqual([...chat._pendingIdsForMode(rows,1)],['4']);
  for(const mode of [0,1]){
    const history=await chat._buildDynamicPackedHistoryForApi({currentMode:mode});
    assert.doesNotMatch(JSON.stringify(history),/未发草稿|线下新输入/);
    assert.match(JSON.stringify(history),/已发/);
  }
  assert.equal(chat._pendingIdsForMode(rows.slice(0,3),1).size,0);
});
test('mode metadata wins over dialogue-like user text and pending game records still follow the next send',()=>{
  const rows=[message('1',0,'user','[对白]示例',{scPendingSend:false}),message('2',0,'user','对局',{scGameRecord:true,scGamePending:true})];
  const chat=fixture(rows);
  assert.equal(chat._shouldShowMessageInCurrentMode(rows[0],{},1),false);
  assert.equal(chat._normalizeMsgModeForApi(message('3',undefined,'assistant','[对白]旧版')),1);
  assert.deepEqual([...chat._pendingIdsForMode(rows,1)],['2']);
  assert.deepEqual([...chat._pendingIdsForMode(rows,0)],['2']);
});
