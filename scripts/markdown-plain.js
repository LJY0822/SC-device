/**
 * 助手 plain 段：Markdown → HTML，经 DOMPurify 白名单消毒。
 * 使用项目内置的 Marked 和 DOMPurify。
 */
const MarkdownPlain = {
  _escape(t) {
    return String(t ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  hasCodeBlock(text) {
    return /^ {0,3}(?:`{3}|~{3})|^print\(.*\)\s*$/m.test(text);
  },

  _parser() {
    if (this._marked) return this._marked;
    // Keep the global parser untouched. An undefined result consumes no heading;
    // returning false would delegate to Marked's Setext tokenizer.
    this._marked = new marked.Marked({
      async: false, gfm: true, breaks: true,
      tokenizer: { lheading() { return undefined; } },
      walkTokens(token) {
        if (token.type === 'text' && !token.tokens) token.text = SCUI.normalizeMath(token.text);
      },
      renderer: {
        code({text, lang}) {
          const language = String(lang || '').match(/^[\w.+#-]{1,30}/)?.[0] || '';
          return '<pre><code class="language-' + language + '">' + MarkdownPlain._escape(text) + '</code></pre>\n';
        }
      },
      extensions: [{
        // Some relays flatten Python and printed dictionaries into unmarked text.
        // Require both multiple assignments and print(), never infer execution.
        name:'scCalculation', level:'block',
        tokenizer(src) {
          const tokens = this.lexer.tokens;
          const previous = tokens.at(-1)?.type === 'space' ? tokens.at(-2) : tokens.at(-1);
          if (previous?.type === 'code' && /^py(?:thon3?)?$/i.test(previous.lang || '')) {
            const printed = src.match(/^(?:[^:\n]{1,64}: +\{['"][^{}\n]+\}[ \t]*(?:\n|$)){2,}/);
            if (printed) return {type:'scCalculation',raw:printed[0],output:printed[0].replace(/\n$/,'')};
          }
          if (!/^(?:# |[a-zA-Z_]\w* *=[^=])/.test(src)) return;
          const lines = src.slice(0, 30000).split('\n');
          let assignments = 0, end = 0;
          for (let i=0; i<lines.length; i++) {
            const line = lines[i].trim();
            if (/^[a-zA-Z_]\w* *= *[^=]/.test(line)) assignments++;
            else if (/^print\(.*\)$/.test(line)) end = i+1;
            else if (!/^(?:# |["'][^"']+["']\s*:|[}\]])/.test(line)) break;
          }
          if (assignments < 2 || !end) return;
          let next = end;
          while (next < lines.length && !lines[next].trim()) next++;
          let last = next;
          while (last < lines.length && /^[^:\n]{1,64}: +\{['"][^{}]+\}\s*$/.test(lines[last])) last++;
          const stop = last > next ? last : end;
          const raw = lines.slice(0,stop).join('\n');
          if (src.length > raw.length && src[raw.length] !== '\n') return;
          return {type:'scCalculation',raw, code:lines.slice(0,end).join('\n'), output:lines.slice(next,last).join('\n')};
        },
        renderer(token) {
          const block = (str,lang) => '<pre><code class="language-' + lang + '">' +
            MarkdownPlain._escape(str) + '</code></pre>\n';
          return (token.code ? block(token.code,'python') : '') + (token.output ? block(token.output,'text') : '');
        }
      }]
    });
    return this._marked;
  },

  _codeCard(title, text, open = false, state = '') {
    const card = document.createElement('details');
    card.className = 'sc-tool-card';
    card.open = open;
    card.innerHTML = '<summary><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.5" y="3" width="17" height="14" rx="2"/><path d="m5 7 3 3-3 3m5 0h5"/></svg>' +
      '<span></span><small></small></summary><div><button type="button" data-sc-copy>复制</button><pre tabindex="0"><code></code></pre></div>';
    card.querySelector('span').textContent = title;
    card.querySelector('small').textContent = state === 'success' ? '执行成功' : state === 'failed' ? '执行失败' : '';
    card.querySelector('code').textContent = text;
    return card;
  },

  toolCards(message) {
    const group = document.createElement('div');
    group.className = 'sc-tool-group';
    group.dataset.msgId = message.id || '';
    for (const tool of message.scTools || []) {
      const title = tool.kind === 'result' ? '工具执行结果' :
        /python/i.test(tool.name) ? 'Python 数据计算' : '工具调用' + (tool.name ? ' · ' + tool.name : '');
      group.append(this._codeCard(title,tool.raw,!!message.scShowCode,tool.state));
    }
    return group;
  },

  _foldCode(html, open) {
    if (!/<pre\b/i.test(html) || typeof document === 'undefined') return html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    for (const code of tpl.content.querySelectorAll('pre > code')) {
      const lang = code.className.match(/\blanguage-([\w.+#-]+)/)?.[1] || '';
      const label = /^(py|python3?)$/i.test(lang) ? 'Python 代码' :
        /^(?:text|output|stdout|plaintext)$/i.test(lang) ? '文本片段' : lang ? lang + ' 代码' : '代码片段';
      code.parentElement.replaceWith(this._codeCard(label, code.textContent, open));
    }
    return tpl.innerHTML;
  },

  _isQuoteBeautifyEnabled() {
    try {
      if (typeof Storage === 'undefined' || typeof CONFIG === 'undefined') return false;
      const raw = Storage.get(CONFIG.STORAGE_KEYS.CHAT_QUOTE_BEAUTIFY_ENABLED);
      if (raw == null) return true;
      const s = String(raw).toLowerCase();
      return s === '1' || s === 'true';
    } catch (e) {
      return false;
    }
  },

  _beautifyQuotesInHtml(html) {
    const src = String(html || '');
    if (!src || typeof document === 'undefined') return src;
    const tpl = document.createElement('template');
    tpl.innerHTML = src;
    const blockedTags = new Set(['PRE', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA']);
    const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
    const toPatch = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node || !node.parentElement) continue;
      if (blockedTags.has(node.parentElement.tagName)) continue;
      if (node.parentElement.closest && node.parentElement.closest('pre, code, script, style, textarea')) continue;
      const text = String(node.nodeValue || '');
      if (!/[“”"]/.test(text)) continue;
      toPatch.push(node);
    }
    toPatch.forEach((node) => {
      const text = String(node.nodeValue || '');
      const pairRe = /“[^”]+”|"[^"]+"/g;
      let m;
      let last = 0;
      let hasAny = false;
      const frag = document.createDocumentFragment();
      while ((m = pairRe.exec(text)) !== null) {
        hasAny = true;
        const start = m.index;
        const end = start + m[0].length;
        if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
        const span = document.createElement('span');
        span.className = 'yd-quote-beautify';
        span.textContent = m[0];
        frag.appendChild(span);
        last = end;
      }
      if (!hasAny) return;
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode?.replaceChild(frag, node);
    });
    return tpl.innerHTML;
  },

  _enhanceSoftBreaksInHtml(html) {
    const src = String(html || '');
    if (!src || typeof document === 'undefined') return src;
    const tpl = document.createElement('template');
    tpl.innerHTML = src;
    const brs = Array.from(tpl.content.querySelectorAll('br'));
    brs.forEach((br) => {
      if (!br) return;
      // 避免影响代码块/预格式化区域
      const p = br.parentElement;
      if (!p) return;
      if (p.closest && p.closest('pre, code, script, style, textarea')) return;
      const sp = document.createElement('span');
      sp.className = 'yd-md-softbreak';
      // 使用空高元素来模拟“段落感”的软换行间距
      // （比直接给 br 设置 margin 更稳定，也避免一些 CSS 校验警告）
      br.replaceWith(sp);
    });
    return tpl.innerHTML;
  },

  /**
   * @param {string} raw 原始正文（不进 _formatMessageLineBreaksForDisplay，以免破坏列表/代码块换行）
   * @returns {{ html: string }}
   */
  renderAssistantPlainMarkdown(raw, open = false) {
    const s = String(raw ?? '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    const __dbg = (() => {
      try { return !!(typeof window !== 'undefined' && window.__YD_DEBUG_MD_RENDER); } catch (e) { return false; }
    })();

    if (__dbg) {
      try {
        const pick = (x) => {
          const t = String(x || '').replace(/\s+/g, ' ').trim();
          return t.length > 180 ? `${t.slice(0, 180)}…` : t;
        };
        console.log('[md-plain] input', {
          len: s.length,
          hasFence: /```/.test(s),
          hasHtmlTag: /<html\b/i.test(s),
          hasStyleTag: /<style\b/i.test(s),
          preview: pick(s)
        });
      } catch (e) {}
    }

    if (typeof marked === 'undefined') {
      return { html: `<p>${MarkdownPlain._escape(s).replace(/\n/g, '<br>')}</p>` };
    }

    try {
      // 当内容本身就是 HTML 模板（且非 fenced code）时，绕过 Markdown 解析，
      // 避免 marked 将大段缩进/样式片段误识别为 <pre><code> 代码块。
      const looksLikeHtmlTemplate = (() => {
        const t = s.trim();
        if (!t) return false;
        if (MarkdownPlain.hasCodeBlock(t)) return false;
        if (t[0] !== '<') return false;
        return /<([a-zA-Z][\w:-]*)(\s[^>]*)?>/.test(t);
      })();

      const dirty =
        looksLikeHtmlTemplate
          ? s
          : (typeof marked.parse === 'function'
              ? this._parser().parse(s)
              : String(s));
      if (__dbg) {
        try {
          console.log('[md-plain] marked', {
            bypassedMarked: looksLikeHtmlTemplate,
            hasPreCode: /<pre><code/i.test(String(dirty || '')),
            hasHtmlTag: /<html\b/i.test(String(dirty || '')),
            hasStyleTag: /<style\b/i.test(String(dirty || ''))
          });
        } catch (e) {}
      }

      // Sanitize model HTML before adding trusted controls.
      let decoded = typeof DOMPurify !== 'undefined' ? DOMPurify.sanitize(String(dirty || '')) : MarkdownPlain._escape(s);
      // 双引号美化仅作用于“正文 Markdown 渲染路径”，不处理原生 HTML 模板输入。
      if (!looksLikeHtmlTemplate && MarkdownPlain._isQuoteBeautifyEnabled()) {
        decoded = MarkdownPlain._beautifyQuotesInHtml(decoded);
      }
      // soft line break（<br>）增加一点段落感：仅 Markdown 路径
      if (!looksLikeHtmlTemplate) {
        decoded = MarkdownPlain._enhanceSoftBreaksInHtml(decoded);
        decoded = MarkdownPlain._foldCode(decoded, open);
      }
      if (__dbg) {
        try {
          console.log('[md-plain] out', {
            hasPreCode: /<pre><code/i.test(String(decoded || '')),
            hasStyleTag: /<style\b/i.test(String(decoded || '')),
            preview: String(decoded || '').slice(0, 180)
          });
        } catch (e) {}
      }
      return { html: decoded && decoded.trim() ? decoded : `<p>${MarkdownPlain._escape(s)}</p>` };
    } catch (e) {
      return { html: `<p>${MarkdownPlain._escape(s)}</p>` };
    }
  }
};

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', async event => {
    const button = event.target.closest?.('.sc-tool-card [data-sc-copy]');
    if (!button) return;
    const code = button.closest('details').querySelector('pre code');
    if (!code) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code.textContent);
      else {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand('copy')) throw Error('copy');
        selection.removeAllRanges();
      }
      button.textContent = '已复制';
    } catch { button.textContent = '请手动复制'; }
    setTimeout(() => { button.textContent = '复制'; }, 1800);
  });
}
