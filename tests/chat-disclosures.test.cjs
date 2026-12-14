const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const marked = require('../vendor/marked.min.js');

function fixture() {
  const ctx = vm.createContext({ marked, console, TextDecoder, CONFIG:{STORAGE_KEYS:{}}, Storage:{get:()=>null} });
  for (const name of ['sc-ui','chat-tools','markdown-plain','chat-message-builder','chat']) {
    vm.runInContext(fs.readFileSync('scripts/'+name+'.js','utf8'),ctx);
  }
  return vm.runInContext('({Chat, ChatTools, MarkdownPlain, ChatMessageBuilder, Storage})',ctx);
}

test('online recall preserves queued text and generates only a protocol tag for the API', async () => {
  const {Chat,ChatMessageBuilder,Storage} = fixture();
  const msg = {id:'a',sessionId:'s',mode:0,role:'user',content:'刚才的话',_pending:true};
  let row = {...msg};
  delete row._pending;
  Storage.dbGet = async () => row;
  Storage.dbPut = async (table,value) => {row=value;};
  Chat.currentSessionId='s';
  Chat.currentSession={mode:0};
  Chat.renderMessages=async()=>{};
  Chat._scheduleChatListRefresh=()=>{};
  Chat._pendingUserQueue=['a','b'];
  assert.equal(Chat._canRecall(msg),true);
  for (const patch of [{role:'assistant'},{_pending:false},{mode:1},{sessionId:'other'},{id:'other'},{scGameRecord:true}]) {
    assert.equal(!!Chat._canRecall({...msg,...patch}),false);
  }
  Chat._pendingFlushIds = new Set(['a']);
  assert.equal(Chat._canRecall(msg),false);
  Chat._pendingFlushIds = new Set(['b']);
  assert.equal(Chat._canRecall(msg),true);
  Chat.currentSession.mode=1;
  assert.equal(Chat._canRecall(msg),false);
  Chat.currentSession.mode=0;
  await Chat._recallPending(msg);
  assert.equal(row.content,'刚才的话');
  assert.equal(row._pending,undefined);
  assert.equal(row.scRecalled,true);
  assert.deepEqual(Chat._pendingUserQueue,['a','b']);
  assert.equal(Chat._canRecall(msg),false);
  assert.equal(Chat._decoratePendingUserLineForApi(msg,true),'[撤回]刚才的话');
  assert.equal(ChatMessageBuilder.userApiContentFromStoredMessage(row),'[撤回]刚才的话');
  const image={...row,content:'[图片]图',attachment:{kind:'image'},imageDataUrl:'https://example.com/image.png'};
  assert.equal(ChatMessageBuilder.userApiContentFromStoredMessage(image)[0].text,'[撤回][图片]图');
});

test('private Marked instance disables Setext only, preserving ATX, rules, inline code and GFM', () => {
  const parser=fixture().MarkdownPlain._parser();
  const plain=parser.parse('第一行\n第二行\n---\n下一段\n===\n\n> 引用\n> ---');
  assert.doesNotMatch(plain,/<h[1-6]>/);
  assert.equal(plain.match(/<hr>/g).length,2);
  for(let i=1;i<=6;i++)assert.match(parser.parse('#'.repeat(i)+' 标题'),new RegExp('<h'+i+'>标题'));
  assert.match(parser.parse('a|b\n---|---\n1|2'),/<table>/);
  assert.match(parser.parse('示例 ' + String.fromCharCode(96) + '---' + String.fromCharCode(96)),/<code>---<\/code>/);
  assert.match(parser.parse('~~~txt\n# test\n---\n$\\times$\n~~~'),/# test\n---\n\$\\times\$/);
  assert.match(marked.parse('默认\n---'),/<h2>/);
});

test('flattened calculations require strong signals and leave following prose and headings alone',()=>{
  const parser=fixture().MarkdownPlain._parser();
  const source='# Example\nx = 1\ny = {\n"n": 2,\n}\nprint("Result:", y)\n\nResult: {\'n\': 2}\n\n结论正常。\n---\n# 正文';
  const html=parser.parse(source);
  assert.match(html,/language-python/);
  assert.match(html,/language-text/);
  assert.match(parser.parse("~~~python\nprint(x)\n~~~\n\na: {'x':1}\nb: {'x':2}\n\n结论"),/language-text/);
  assert.match(html,/<p>结论正常。<\/p>/);
  assert.match(html,/<h1>正文<\/h1>/);
  assert.doesNotMatch(html,/执行成功|执行失败|工具调用/);
  assert.doesNotMatch(parser.parse('# 标题\nx = 1\ny = 2\n\n正文'),/<pre>/);
});

test('literal message tags in code cannot enter the system action parser',()=>{
  const {ChatTools}=fixture();
  const source='例子\n~~~python\n[系统]发朋友圈|title|body\n\n    [消息]文字\n~~~\n[消息]结束';
  const guarded=ChatTools.protect(source);
  assert.doesNotMatch(guarded.text,/发朋友圈|文字/);
  assert.match(guarded.text,/结束/);
  assert.equal(guarded.restore(guarded.text),source);
});

test('tool metadata survives streamed argument fragments and a final event without a newline',async()=>{
  const {Chat,ChatTools}=fixture();
  const frames=[{tool_calls:[{index:0,id:'c',function:{name:'python',arguments:'{"code":'}}]},
    {tool_calls:[{index:0,function:{arguments:'"print(1)"}'}}]},
    {tool_results:[{tool_call_id:'c',output:'1',status:'success'}]}, {content:'结论'}];
  const response=new Response(frames.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})).join('\n\n'));
  const data=await Chat._parseChatCompletionsResponse(response,true);
  const {content,meta}=ChatTools.read(data,'请展示代码');
  assert.equal(content,'结论');
  assert.equal(meta.scShowCode,true);
  assert.equal(meta.scTools[0].raw,'{"code":"print(1)"}');
  assert.equal(meta.scTools[0].state,'');
  assert.equal(meta.scTools[1].state,'success');
  assert.equal(meta.scTools[1].raw,'1');
});

test('typed tool results stay out of chat text and unstructured snippets have no invented status',()=>{
  const {ChatTools}=fixture();
  const reply=ChatTools.read({choices:[{message:{content:[
    {type:'tool_use',name:'python',input:{code:'print(1)'}},
    {type:'tool_result',content:'[系统]测试',is_error:true},
    {type:'text',text:'说明'}
  ]}}]},'不要展示代码');
  assert.equal(reply.content,'说明');
  assert.equal(reply.meta.scShowCode,undefined);
  assert.equal(reply.meta.scTools[1].raw,'[系统]测试');
  assert.equal(reply.meta.scTools[1].state,'failed');
  assert.equal(ChatTools.read({choices:[{message:{content:'~~~python\nprint(1)\n~~~'}}]}).meta.scTools,undefined);
  assert.equal(ChatTools.read({choices:[{message:{content:null,tool_result:'42'}}]}).meta.scTools[0].state,'');
});
