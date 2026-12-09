const { chromium } = require(process.env.SC_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const presets = JSON.parse(fs.readFileSync('prompts/configuration-services.json', 'utf8'));

(async () => {
  const browser = await chromium.launch(process.env.SC_CHROMIUM_PATH
    ? { executablePath: process.env.SC_CHROMIUM_PATH, headless: true }
    : { channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const choose = async id => {
      await page.locator('[data-configuration-preset="' + id + '"]').click();
      await page.waitForFunction(id => State.currentPage === 'page-card-assistant' && CardAssistantPage._currentAssistantId === id && !CardAssistantPage._selecting, id);
    };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:4173/');
    await page.waitForFunction(() => window.__ydAppReady);
    await page.evaluate(async () => {
      Storage.set('chat_reply_style_global', { mode: 'lively' });
      Storage.set('card_assistant_default_prompt', 'RETIRED_OVERRIDE');
      Storage.set('card_assistant_selected_id', 'beautify_default');
      await Storage.kvSet('card_assistant_sessions_v1', {
        default: { messages: [{ role: 'system', content: 'RETIRED_SYSTEM' }, { role: 'user', content: 'GENERAL_HISTORY' }] },
        personnel_registration: { messages: [{ role: 'user', content: 'PERSONNEL_HISTORY' }] },
        beautify_default: { messages: [{ role: 'user', content: 'OLD_BEAUTY_HISTORY' }] }
      });
      await Storage.kvSet('card_assistant_outputs', [{ id: 'keep', content: 'SAVED_CARD' }]);
      await Storage.dbPut('characters', { id: 'qa-config-character', name: '配置测试', description: '原有人设' });
      await Storage.dbPut('sessions', { id: 'qa-config-chat', participantCharacterIds: ['qa-config-character'], title: '普通角色聊天' });
      await Storage.dbPut('messages', { id: 'qa-keep-message', sessionId: 'qa-config-chat', role: 'user', content: 'ORDINARY_CHAT', createdAt: Date.now() });
      window.qaRequests = [];
      Chat.requestChatCompletions = async messages => {
        window.qaRequests.push(structuredClone(messages));
        if (window.qaHold) return new Promise(resolve => { window.qaComplete = resolve; });
        return { choices: [{ message: { content: '配置完成。' } }] };
      };
      State.switchPage('page-card-assistant');
    });
    await page.waitForSelector('[data-configuration-preset="default"]');
    assert.equal(await page.evaluate(() => State.currentPage), 'page-configuration-services');
    assert.equal(await page.locator('[data-configuration-preset]').count(), 4);
    assert.equal(await page.locator('text=美化的预设').count(), 0);
    fs.mkdirSync('qa', { recursive: true });
    await page.screenshot({ path: 'qa/rp15-configuration-day.png' });

    await choose('default');
    await page.waitForSelector('#page-card-assistant.yd-page--active');
    assert.match(await page.locator('#card-assistant-scroll').innerText(), /GENERAL_HISTORY/);
    assert.doesNotMatch(await page.locator('#card-assistant-scroll').innerText(), /RETIRED_SYSTEM/);
    await page.locator('#card-assistant-input').fill('保留草稿');
    await page.locator('#card-assistant-picker-btn').click();
    await choose('personnel_registration');
    assert.match(await page.locator('#card-assistant-scroll').innerText(), /PERSONNEL_HISTORY/);
    await page.locator('#card-assistant-picker-btn').click();
    await choose('default');
    assert.equal(await page.locator('#card-assistant-input').inputValue(), '保留草稿');

    // An in-flight request blocks double Enter, module switching and history clearing.
    await page.evaluate(() => { window.qaHold = true; });
    await page.locator('#card-assistant-send').click();
    await page.waitForFunction(() => window.qaRequests.length === 1);
    await page.locator('#card-assistant-input').fill('下一轮草稿');
    await page.locator('#card-assistant-input').press('Enter');
    assert.equal(await page.locator('#card-assistant-picker-btn').isDisabled(), true);
    assert.equal(await page.locator('#card-assistant-new-chat').isDisabled(), true);
    await page.evaluate(() => {
      window.qaHold = false;
      window.qaComplete({ choices: [{ message: { content: '配置完成。' } }] });
    });
    await page.waitForFunction(() => !CardAssistantPage._sending);
    assert.equal(await page.locator('#card-assistant-input').inputValue(), '下一轮草稿');
    assert.equal(await page.evaluate(() => window.qaRequests.length), 1);

    // Cancellation and storage failure must leave the current history intact.
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#card-assistant-new-chat').click();
    assert.equal(await page.evaluate(() => State.currentPage), 'page-card-assistant');
    await page.evaluate(() => {
      window.qaClear = CardAssistantPage._clearConversationForAssistant;
      CardAssistantPage._clearConversationForAssistant = async () => { throw new Error('QA storage failure'); };
    });
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#card-assistant-new-chat').click();
    await page.waitForFunction(() => !CardAssistantPage._selecting);
    assert.match(await page.locator('#card-assistant-scroll').innerText(), /GENERAL_HISTORY/);
    assert.equal(await page.evaluate(() => State.currentPage), 'page-card-assistant');
    await page.evaluate(() => { CardAssistantPage._clearConversationForAssistant = window.qaClear; });

    // A confirmed new conversation clears only this module and returns to configuration.
    page.once('dialog', dialog => { assert.match(dialog.message(), /覆盖.*通用角色/); return dialog.accept(); });
    await page.locator('#card-assistant-new-chat').click();
    await page.waitForSelector('#page-configuration-services.yd-page--active [data-configuration-preset]');
    const retained = await page.evaluate(async () => ({
      histories: await Storage.kvGet('card_assistant_sessions_v1'),
      output: await Storage.kvGet('card_assistant_outputs'),
      message: await Storage.dbGet('messages', 'qa-keep-message'),
      character: await Storage.dbGet('characters', 'qa-config-character')
    }));
    assert.equal(retained.histories.default.messages.length, 0);
    assert.equal(retained.histories.personnel_registration.messages[0].content, 'PERSONNEL_HISTORY');
    assert.equal(retained.histories.beautify_default.messages[0].content, 'OLD_BEAUTY_HISTORY');
    assert.equal(retained.output[0].content, 'SAVED_CARD');
    assert.equal(retained.message.content, 'ORDINARY_CHAT');
    assert.equal(retained.character.description, '原有人设');

    for (const preset of presets) {
      await choose(preset.id);
      await page.locator('#card-assistant-input').fill('测试当前模块');
      await page.locator('#card-assistant-send').click();
      await page.waitForFunction(() => !CardAssistantPage._sending);
      const request = await page.evaluate(() => window.qaRequests.at(-1));
      assert.equal(request.filter(m => m.role === 'system').length, 1);
      assert.equal(request[0].content, preset.content);
      assert.doesNotMatch(JSON.stringify(request), /RETIRED_OVERRIDE|RETIRED_SYSTEM|OLD_BEAUTY_HISTORY/);
      await page.locator('#card-assistant-picker-btn').click();
    }

    // Both themes and small phone widths must remain readable without horizontal overflow.
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['day', 'night']) {
        await page.evaluate(mode => document.documentElement.setAttribute('data-sc-mode', mode), mode);
        assert.ok(await page.locator('.sc-configuration-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await choose('personnel_registration');
        assert.ok(await page.locator('#card-assistant-picker-btn').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        if (width === 390 && mode === 'night') await page.screenshot({ path: 'qa/rp15-conversation-night.png' });
        await page.locator('#card-assistant-picker-btn').click();
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'qa/rp15-configuration-night.png' });

    // Opening a normal/new role conversation has no forced style dialog or settings row.
    await page.evaluate(async () => { await Chat.openSession('qa-config-chat'); });
    assert.equal(await page.locator('.yd-reply-style-modal').count(), 0);
    await page.evaluate(async () => { await Chat.openSessionSettings(); });
    assert.equal(await page.locator('#yd-chat-settings-reply-style').count(), 0);

    // A failed preset download shows an explicit retry, then recovers to the same four choices.
    await page.route('**/prompts/configuration-services.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await page.evaluate(() => { CardAssistantPage._presetsPromise = null; State.switchPage('page-configuration-services'); });
    await page.waitForSelector('#configuration-services-retry:visible');
    assert.equal(await page.locator('[data-configuration-preset]').count(), 0);
    await page.unroute('**/prompts/configuration-services.json');
    await page.locator('#configuration-services-retry').click();
    await page.waitForSelector('[data-configuration-preset]');
    assert.equal(await page.locator('[data-configuration-preset]').count(), 4);
    assert.deepEqual(errors, []);
    console.log('PASS configuration services: four modules, exact prompts, legacy entry, histories, drafts, busy guards, clear/cancel/failure isolation, themes, mobile widths, style removal, fetch retry.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
