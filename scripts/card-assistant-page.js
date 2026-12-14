// 身份与模块配置：先选择固定模块，再进入制卡对话。
const CardAssistantPage = {
  _DEFAULT_ASSISTANT_ID: 'default',
  _PRESET_IDS: ['default', 'personnel_registration', 'ai_assistant_request', 'narrative_controller'],
  _drafts: {},
  _sending: false,
  _selecting: false,
  _ready: false,

  // 制卡助手：会话历史（存 IndexedDB/kv），每次打开加载该助手对应历史
  _sessionHistoryKey() {
    return 'card_assistant_sessions_v1';
  },

  _maxTurnsToLoad() {
    return 20;
  },

  _extractConversationFromApiMessages() {
    return this._conversationOnly(this._apiMessages);
  },

  _conversationOnly(messages) {
    return (Array.isArray(messages) ? messages : [])
      .filter((m) => m && ['user', 'assistant'].includes(m.role))
      .map((m) => ({ role: m.role, content: String(m.content || ''),
        ...(m.scTools ? {scTools:m.scTools} : {}), ...(m.scShowCode ? {scShowCode:true} : {}) }));
  },

  _trimConversationByUserTurns(messages, maxTurns) {
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) return [];
    const userIdx = [];
    for (let i = 0; i < list.length; i++) {
      if (String(list[i]?.role || '') === 'user') userIdx.push(i);
    }
    if (!userIdx.length) {
      // 没有 user 时，按末尾保留一定数量
      const keep = Math.min(list.length, maxTurns * 2);
      return list.slice(-keep);
    }
    if (userIdx.length <= maxTurns) return list;
    // 保留最后 maxTurns 次 user（以及这些 user 之后的 assistant）
    const startUserIndex = userIdx[userIdx.length - maxTurns];
    return list.slice(Math.max(0, startUserIndex));
  },

  async _loadConversationForAssistant(assistantId) {
    const raw = await Storage.kvGet(this._sessionHistoryKey());
    const messages = raw?.[assistantId]?.messages;
    return this._trimConversationByUserTurns(this._conversationOnly(messages), this._maxTurnsToLoad());
  },

  async _saveConversationForAssistant(assistantId, messages) {
    const entry = {
      updatedAt: Date.now(),
      messages: this._trimConversationByUserTurns(this._conversationOnly(messages), this._maxTurnsToLoad())
    };
    // 更新单个模块时保留其他模块历史；读取失败时不得用空对象覆盖。
    await new Promise((resolve, reject) => {
      const tx = Storage.db.transaction('kv', 'readwrite');
      const store = tx.objectStore('kv');
      const req = store.get(this._sessionHistoryKey());
      req.onsuccess = () => {
        const map = req.result?.value || {};
        store.put({ key: this._sessionHistoryKey(), value: { ...map, [assistantId]: entry } });
      };
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('无法保存制卡历史'));
    });
  },

  async _clearConversationForAssistant(assistantId) {
    await this._saveConversationForAssistant(assistantId, []);
  },

  _outputsKey() {
    return 'card_assistant_outputs';
  },

  _storageSelectedKey() {
    try {
      return (CONFIG && CONFIG.STORAGE_KEYS && CONFIG.STORAGE_KEYS.CARD_ASSISTANT_SELECTED_ID)
        ? CONFIG.STORAGE_KEYS.CARD_ASSISTANT_SELECTED_ID
        : 'card_assistant_selected_id';
    } catch (e) {
      return 'card_assistant_selected_id';
    }
  },

  init() {
    const backHome = () => State.backToHome();
    document.getElementById('card-assistant-back')?.addEventListener('click', backHome);
    document.getElementById('configuration-services-back')?.addEventListener('click', backHome);
    document.getElementById('card-assistant-send')?.addEventListener('click', () => void this.handleSend());
    document.getElementById('card-assistant-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.handleSend();
      }
    });
    document.getElementById('card-assistant-picker-btn')?.addEventListener('click', () => this.openConfiguration());
    document.getElementById('card-assistant-new-chat')?.addEventListener('click', () => void this._onNewChatClicked());
    document.getElementById('configuration-services-retry')?.addEventListener('click', () => void this.onConfigurationShow());
    window.addEventListener('yd:pagechange', (e) => {
      if (e.detail?.from === 'page-card-assistant') this._rememberDraft();
      if (e.detail?.to === 'page-configuration-services') void this.onConfigurationShow();
      if (e.detail?.to === 'page-card-assistant') {
        // 兼容旧桌面图标；所有入口都必须先选择模块。
        if (this._enterFromConfiguration) this._enterFromConfiguration = false;
        else State.switchPage('page-configuration-services');
      }
    });
  },

  _notify(message) {
    if (typeof Chat !== 'undefined' && Chat._toast) Chat._toast(message);
  },

  _rememberDraft() {
    if (this._currentAssistantId) {
      this._drafts[this._currentAssistantId] = document.getElementById('card-assistant-input')?.value || '';
    }
  },

  _updateBusyUi() {
    document.querySelectorAll('[data-configuration-preset], #card-assistant-picker-btn, #card-assistant-new-chat')
      .forEach((button) => { button.disabled = this._sending || this._selecting; });
    const send = document.getElementById('card-assistant-send');
    if (send) send.disabled = this._sending || this._selecting || !this._ready;
  },

  async _loadAssistantList() {
    if (!this._presetsPromise) {
      this._presetsPromise = (async () => {
        const response = await fetch('prompts/configuration-services.json');
        if (!response.ok) throw new Error('配置文件加载失败，请重试');
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length !== this._PRESET_IDS.length ||
            !this._PRESET_IDS.every((id, i) => rows[i]?.id === id &&
              typeof rows[i]?.content === 'string' && rows[i].content.trim())) {
          throw new Error('配置文件不完整，请更新程序后重试');
        }
        return rows;
      })().catch((error) => { this._presetsPromise = null; throw error; });
    }
    return this._presetsPromise;
  },

  openConfiguration() {
    if (this._sending || this._selecting) return this._notify('请等待当前生成结束');
    this._rememberDraft();
    State.switchPage('page-configuration-services');
  },

  async onConfigurationShow() {
    const status = document.getElementById('configuration-services-status');
    const retry = document.getElementById('configuration-services-retry');
    const container = document.getElementById('configuration-services-list');
    if (!container) return;
    container.replaceChildren();
    status.textContent = '正在载入配置模块…';
    retry.hidden = true;
    try {
      this._currentAssistantList = await this._loadAssistantList();
      const selected = this._getSelectedAssistantId();
      this._currentAssistantList.forEach((row, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sc-configuration-option';
        button.dataset.configurationPreset = row.id;
        button.setAttribute('aria-label', row.title + ' · ' + row.englishTitle);
        const number = document.createElement('span');
        number.className = 'sc-configuration-option__number';
        number.textContent = String(index + 1).padStart(2, '0');
        const info = document.createElement('span');
        info.className = 'sc-configuration-option__info';
        const en = document.createElement('small');
        en.textContent = row.englishTitle;
        const title = document.createElement('strong');
        title.textContent = row.title;
        const description = document.createElement('span');
        description.textContent = row.description;
        info.append(en, title, description);
        const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        arrow.setAttribute('viewBox', '0 0 24 24');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = '<path d="m9 18 6-6-6-6"/>';
        button.append(number, info, arrow);
        if (row.id === selected) button.classList.add('is-selected');
        button.addEventListener('click', () => void this.selectAssistant(row.id));
        container.appendChild(button);
      });
      status.textContent = this._sending ? '当前模块正在生成，请等待结束后选择。' : '选择一个模块，开始或继续配置。';
      this._updateBusyUi();
    } catch (error) {
      status.textContent = error.message || '配置模块加载失败';
      retry.hidden = false;
    }
  },

  async selectAssistant(assistantId) {
    if (this._sending || this._selecting) return;
    if (!this._PRESET_IDS.includes(assistantId)) return;
    this._selecting = true;
    this._updateBusyUi();
    try {
      this._currentAssistantList = await this._loadAssistantList();
      await this._resetPageForAssistant(assistantId);
      this._setSelectedAssistantId(assistantId);
      document.getElementById('card-assistant-picker-btn-name').textContent = this._getAssistantTitle(assistantId, this._currentAssistantList);
      this._enterFromConfiguration = true;
      State.switchPage('page-card-assistant');
    } catch (error) {
      document.getElementById('configuration-services-status').textContent = error.message || '无法读取模块历史，请重试';
    } finally {
      this._selecting = false;
      this._updateBusyUi();
    }
  },

  _getSelectedAssistantId() {
    try {
      const id = Storage.get(this._storageSelectedKey());
      return this._PRESET_IDS.includes(id) ? id : this._DEFAULT_ASSISTANT_ID;
    } catch (e) { return this._DEFAULT_ASSISTANT_ID; }
  },

  _setSelectedAssistantId(id) {
    Storage.set(this._storageSelectedKey(), id);
  },

  _getAssistantTitle(assistantId, list) {
    return list?.find((row) => row.id === assistantId)?.title || '身份与模块配置';
  },

  _buildSystemPrompt(assistantId, list) {
    const prompt = list?.find((row) => row.id === assistantId)?.content;
    if (!prompt) throw new Error('请先选择配置模块');
    return prompt;
  },

  _getOuterScrollWrap() {
    return document.getElementById('card-assistant-messages');
  },

  _getScrollEl() {
    return document.getElementById('card-assistant-scroll');
  },

  _scrollToBottom() {
    const wrap = this._getOuterScrollWrap();
    if (!wrap) return;
    requestAnimationFrame(() => {
      try {
        wrap.scrollTop = wrap.scrollHeight;
      } catch (e) {}
    });
  },

  _appendMarkdownBlock(raw) {
    const scroll = this._getScrollEl();
    if (!scroll) return null;

    const node = document.createElement('div');
    node.className = 'yd-message__plain yd-message__plain--md';

    const text = String(raw ?? '');
    if (typeof MarkdownPlain !== 'undefined' && typeof MarkdownPlain.renderAssistantPlainMarkdown === 'function') {
      try {
        node.innerHTML = MarkdownPlain.renderAssistantPlainMarkdown(text).html;
      } catch (e) {
        node.textContent = text;
      }
    } else {
      node.textContent = text;
    }

    scroll.appendChild(node);
    this._scrollToBottom();
    return node;
  },

  _renderMarkdownHtml(raw, open = false) {
    const text = String(raw ?? '');
    if (typeof MarkdownPlain !== 'undefined' && typeof MarkdownPlain.renderAssistantPlainMarkdown === 'function') {
      try {
        return String(MarkdownPlain.renderAssistantPlainMarkdown(text, open).html || '');
      } catch (e) {}
    }
    const esc = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
    return esc.replace(/\n/g, '<br>');
  },

  _renderAssistantReplyHtml(raw, meta = {}) {
    const cards = meta.scTools ? MarkdownPlain.toolCards(meta).outerHTML : '';
    return cards + this._renderMarkdownHtml('**配置助手：**\n\n' + String(raw || ''), !!meta.scShowCode);
  },

  _appendAssistantBlock(raw, meta) {
    const scroll = this._getScrollEl();
    if (!scroll) return null;
    const node = document.createElement('div');
    node.className = 'yd-message__plain yd-message__plain--md';
    node.innerHTML = this._renderAssistantReplyHtml(raw, meta);
    scroll.appendChild(node);
    this._scrollToBottom();
    return node;
  },

  _renderLoading() {
    return this._appendMarkdownBlock('**配置助手：**\n正在生成中…');
  },

  _replaceNodeText(node, raw) {
    if (!node) return;
    const text = String(raw ?? '');
    if (typeof MarkdownPlain !== 'undefined' && typeof MarkdownPlain.renderAssistantPlainMarkdown === 'function') {
      try {
        node.innerHTML = MarkdownPlain.renderAssistantPlainMarkdown(text).html;
        return;
      } catch (e) {}
    }
    node.textContent = text;
  },

  _replaceAssistantNode(node, raw, meta) {
    if (!node) return;
    node.innerHTML = this._renderAssistantReplyHtml(raw, meta);
  },

  _generateOutputId() {
    try {
      if (State && typeof State.generateId === 'function') return String(State.generateId());
    } catch (e) {}
    return `out_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  },

  _hashStringFNV1a(str) {
    const s = String(str || '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  },

  _stableOutputId(respText, assistantId) {
    const t = String(respText || '').trim();
    const aid = String(assistantId || this._currentAssistantId || this._DEFAULT_ASSISTANT_ID).trim();
    if (!t) return '';
    return `out_${aid}_${this._hashStringFNV1a(t).slice(0, 10)}`;
  },

  async _saveAssistantOutput(outputId, respText) {
    const key = this._outputsKey();
    const text = String(respText || '').trim();
    if (!outputId || !text) return;

    const existing = await (typeof Storage?.kvGet === 'function' ? Storage.kvGet(key) : null);
    const list = Array.isArray(existing) ? existing : [];

    if (list.some((x) => x && String(x.id) === String(outputId))) {
      if (typeof Chat !== 'undefined' && typeof Chat._toast === 'function') Chat._toast('已保存');
      return;
    }

    const entry = {
      id: String(outputId),
      createdAt: Date.now(),
      assistantId: String(this._currentAssistantId || this._DEFAULT_ASSISTANT_ID),
      content: text
    };
    const next = [...list, entry].slice(-100); // 只保留最近 100 条，避免无限增长
    await Storage.kvSet(key, next);

    if (typeof Chat !== 'undefined' && typeof Chat._toast === 'function') Chat._toast('已保存');
  },

  async _copyTextToClipboard(text) {
    const t = String(text || '');
    if (!t.trim()) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(t);
        return true;
      }
    } catch (e) {}

    try {
      const textarea = document.createElement('textarea');
      textarea.value = t;
      textarea.setAttribute('readonly', 'readonly');
      textarea.style.position = 'fixed';
      textarea.style.top = '-1000px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = !!document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch (e) {
      return false;
    }
  },

  _appendSaveButtonAfterNode(node, outputId, respText) {
    if (!node || !node.parentNode) return null;
    const parent = node.parentNode;

    // 避免重复插入（同一个 node 可能被二次触发）
    const next = node.nextSibling;
    if (next && next.nodeType === 1 && next.classList && next.classList.contains('yd-card-assistant-save-btn')) return next;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'yd-card-assistant-save-btn';
    btn.textContent = '复制本次内容';
    btn.dataset.outputId = String(outputId || '');
    btn.dataset.content = String(respText || '');

    btn.addEventListener('click', async () => {
      try {
        const ok = await this._copyTextToClipboard(respText);
        if (typeof Chat !== 'undefined' && typeof Chat._toast === 'function') {
          Chat._toast(ok ? '已复制' : '复制失败，请手动复制');
        }
      } catch (e) {
        if (typeof Chat !== 'undefined' && typeof Chat._toast === 'function') {
          Chat._toast('复制失败，请手动复制');
        }
      }
    });

    parent.insertBefore(btn, node.nextSibling);
    return btn;
  },

  _resetApiMessages(assistantId) {
    this._apiMessages = [{ role: 'system', content: this._buildSystemPrompt(assistantId, this._currentAssistantList) }];
  },

  async _resetPageForAssistant(assistantId) {
    this._ready = false;
    const history = await this._loadConversationForAssistant(assistantId);
    this._currentAssistantId = assistantId;
    this._resetApiMessages(assistantId);
    this._apiMessages.push(...history);
    const input = document.getElementById('card-assistant-input');
    if (input) input.value = this._drafts[assistantId] || '';
    this._getScrollEl()?.replaceChildren();
    history.forEach((m) => {
      if (m.role === 'user') this._appendMarkdownBlock('**用户：**\n' + m.content);
      else {
        const node = this._appendAssistantBlock(m.content, m);
        this._appendSaveButtonAfterNode(node, this._stableOutputId(m.content, assistantId), m.content);
      }
    });
    if (!history.length) this._appendMarkdownBlock('已选择「' + this._getAssistantTitle(assistantId, this._currentAssistantList) + '」。请输入你的配置需求；点击上方标题可切换模块。');
    this._ready = true;
    this._scrollToBottom();
  },

  _extractAssistantContent(data) {
    try {
      return String(
        data?.choices?.[0]?.message?.content ??
        data?.choices?.[0]?.text ??
        data?.output?.text ??
        ''
      ).trim();
    } catch (e) {
      return '';
    }
  },

  async handleSend() {
    if (this._sending || this._selecting || !this._ready) return;
    const input = document.getElementById('card-assistant-input');
    const text = String(input?.value || '').trim();
    if (!text) return;
    this._sending = true;
    this._updateBusyUi();
    const assistantId = this._currentAssistantId;
    input.value = '';
    this._drafts[assistantId] = '';
    this._apiMessages.push({ role: 'user', content: text });
    this._appendMarkdownBlock('**用户：**\n' + text);
    const loadingNode = this._renderLoading();
    try {
      await this._saveConversationForAssistant(assistantId, this._extractConversationFromApiMessages());
      // 选中模块的原文只放入一次；历史中保存的 system 消息不会再次注入。
      this._apiMessages = [
        { role: 'system', content: this._buildSystemPrompt(assistantId, this._currentAssistantList) },
        ...this._trimConversationByUserTurns(this._extractConversationFromApiMessages(), this._maxTurnsToLoad())
      ];
      const data = await Chat.requestChatCompletions(this._apiMessages.map(({role,content})=>({role,content})));
      const {content, meta} = typeof ChatTools !== 'undefined' ? ChatTools.read(data,text)
        : {content:this._extractAssistantContent(data),meta:{}};
      const respText = content.trim();
      if (!respText && !meta.scTools) throw new Error('未得到有效回复');
      this._apiMessages.push({ role: 'assistant', content: respText, ...meta });
      this._replaceAssistantNode(loadingNode, respText, meta);
      this._appendSaveButtonAfterNode(loadingNode, this._stableOutputId(respText, assistantId), respText);
      try {
        await this._saveConversationForAssistant(assistantId, this._extractConversationFromApiMessages());
      } catch (error) { this._notify('回复已生成，但历史保存失败，请复制内容后重试'); }
    } catch (error) {
      this._replaceNodeText(loadingNode, '**错误：**' + (error.message || '生成失败'));
    } finally {
      this._sending = false;
      this._updateBusyUi();
      this._scrollToBottom();
      if (State.currentPage === 'page-configuration-services') {
        document.getElementById('configuration-services-status').textContent = '生成已结束，可以继续选择模块。';
      }
    }
  },

  async _onNewChatClicked() {
    if (this._sending || this._selecting || !this._ready) return;
    const aid = this._currentAssistantId;
    const title = this._getAssistantTitle(aid, this._currentAssistantList);
    if (!window.confirm('新建配置会覆盖「' + title + '」的制卡对话历史。是否继续？')) return;
    this._selecting = true;
    this._updateBusyUi();
    try {
      await this._clearConversationForAssistant(aid);
      this._drafts[aid] = '';
      const input = document.getElementById('card-assistant-input');
      if (input) input.value = '';
      this._apiMessages = [];
      this._getScrollEl()?.replaceChildren();
      this._ready = false;
      State.switchPage('page-configuration-services');
    } catch (error) {
      this._notify('历史清空失败，已保留当前对话，请重试');
    } finally {
      this._selecting = false;
      this._updateBusyUi();
    }
  },

};

CardAssistantPage.init();

