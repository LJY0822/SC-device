const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const presets = JSON.parse(fs.readFileSync('prompts/configuration-services.json', 'utf8'));

function fixture(extra = {}) {
  const ctx = vm.createContext({
    console, fetch: async () => ({ ok: true, json: async () => structuredClone(presets) }),
    document: { getElementById: () => null }, window: { addEventListener() {} },
    Storage: { get: () => 'beautify_default', kvGet: async () => null }, ...extra
  });
  vm.runInContext(fs.readFileSync('scripts/card-assistant-page.js', 'utf8'), ctx);
  return vm.runInContext('CardAssistantPage', ctx);
}

test('only the four supplied modules are selectable, with one exact standalone system prompt', async () => {
  const page = fixture();
  const list = await page._loadAssistantList();
  assert.equal(list.length, 4);
  assert.equal(page._getSelectedAssistantId(), 'default');
  for (const preset of presets) {
    page._currentAssistantList = list;
    page._resetApiMessages(preset.id);
    assert.equal(page._apiMessages.length, 1);
    assert.equal(page._apiMessages[0].role, 'system');
    assert.equal(page._apiMessages[0].content, preset.content);
  }
  assert.throws(() => page._buildSystemPrompt('beautify_default', list), /选择配置模块/);
});

test('configuration load failure permits retry and never falls back to retired prompts', async () => {
  let calls = 0;
  const page = fixture({ fetch: async () => ++calls === 1
    ? { ok: false } : { ok: true, json: async () => presets } });
  await assert.rejects(page._loadAssistantList(), /加载失败/);
  assert.equal((await page._loadAssistantList()).length, 4);
  assert.equal(calls, 2);
});

test('legacy saved system prompts are excluded without rewriting user or assistant history', async () => {
  const page = fixture({ Storage: { kvGet: async () => ({ default: { messages: [
    { role: 'system', content: 'RETIRED_TEMPLATE' },
    { role: 'user', content: '原样保留用户的角色要求。' },
    { role: 'assistant', content: '<人设>原样保留</人设>' },
    { role: 'tool', content: 'UNEXPECTED_ROLE' }
  ] } }) } });
  const history = await page._loadConversationForAssistant('default');
  assert.deepEqual(JSON.parse(JSON.stringify(history)), [
    { role: 'user', content: '原样保留用户的角色要求。' },
    { role: 'assistant', content: '<人设>原样保留</人设>' }
  ]);
});

test('repeated sends and module switching cannot mix requests or overwrite an in-flight conversation', async () => {
  const input = { value: '制作角色', addEventListener() {} };
  let complete, calls = 0, saved;
  const request = new Promise(resolve => { complete = resolve; });
  const page = fixture({
    document: { getElementById: id => id === 'card-assistant-input' ? input : null, querySelectorAll: () => [] },
    Chat: { requestChatCompletions: async messages => {
      calls++;
      assert.equal(messages.filter(m => m.role === 'system').length, 1);
      assert.equal(messages[0].content, presets[2].content);
      return request;
    } }, State: { currentPage: 'page-card-assistant', switchPage: () => assert.fail('must remain in current module') }
  });
  page._currentAssistantList = presets;
  page._currentAssistantId = presets[2].id;
  page._resetApiMessages(presets[2].id);
  page._ready = true;
  page._appendMarkdownBlock = page._renderLoading = page._replaceAssistantNode = page._appendSaveButtonAfterNode = page._scrollToBottom = () => {};
  page._saveConversationForAssistant = async (id, messages) => { saved = { id, messages }; };
  const first = page.handleSend();
  input.value = '下一轮草稿';
  await page.handleSend();
  await page.selectAssistant('default');
  page.openConfiguration();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  complete({ choices: [{ message: { content: '完成配置' } }] });
  await first;
  assert.equal(saved.id, presets[2].id);
  assert.equal(saved.messages.at(-1).content, '完成配置');
  assert.equal(input.value, '下一轮草稿');
  assert.equal(page._sending, false);
});

test('online and offline chat ignore legacy lively-style preferences', () => {
  const ctx = vm.createContext({ console, ReplyStyle: { getMode: () => assert.fail('retired preference must not be read') } });
  vm.runInContext(fs.readFileSync('scripts/chat-message-builder.js', 'utf8'), ctx);
  const builder = vm.runInContext('ChatMessageBuilder', ctx);
  for (const key of ['_buildPersonaSystem', '_buildChatModeSystem', '_buildSparkStreakGuideSystem',
    '_buildCurrentTimeSystem', '_buildOnlineApiTimestampHintSystem', '_buildCrossModeMergedHistoryHintSystem',
    '_buildWorldBookSystem', '_buildHistoryMessages']) builder[key] = () => [];
  for (const conversationMode of [0, 1]) {
    const messages = builder.buildChatMessages({ conversationMode, userInput: '你好。' });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].content, '你好。');
  }
});
