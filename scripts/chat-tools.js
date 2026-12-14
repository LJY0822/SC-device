// Tool data is display-only. Never replay it as instructions or execute it.
const ChatTools = {
  wantsCode(input) {
    const text = String(input || '').split('\n').filter(line => !line.startsWith('[撤回]')).join('\n');
    if (/(?:不用|不要|无需|别|不需要).{0,8}(?:代码|源码|脚本|计算过程)|\b(?:no|without) code\b/i.test(text)) return false;
    return /(?:写|展示|提供|生成)(?:一个|一份|一段|一下)?\s*(?:python|javascript|sql)\b|(?:展示|显示|附上|输出|给我|写|生成|提供|看看|贴出|列出|返回|打印|发我).{0,25}(?:代码|源码|脚本|程序|计算过程|执行结果)|(?:代码|源码|脚本|计算过程).{0,8}(?:展示|贴出来|给我|发我)|\b(?:show|give|print|write|generate|include)\b.{0,35}\b(?:code|script|source|tool output)\b/i.test(text);
  },

  // Combine delta fragments by tool index. Arguments can split anywhere, even inside JSON strings.
  stream() {
    const parts = [], calls = new Map(), results = new Map();
    function merge(map, key, delta) {
      const item = map.get(key) || {};
      for (const [k, value] of Object.entries(delta)) {
        if (k === 'function' && value) {
          const args = typeof value.arguments === 'string'
            ? (item.function?.arguments || '') + value.arguments
            : value.arguments ?? item.function?.arguments;
          item.function = { ...item.function, ...value, arguments:args };
        } else if (typeof value === 'string' && ['arguments','output','content','code','text'].includes(k)) {
          item[k] = (item[k] || '') + value;
        } else if (['name','id','type','status','is_error','tool_call_id','language','index','result','outcome','input','output','content','arguments'].includes(k)) {
          item[k] = value;
        }
      }
      map.set(key,item);
    }
    return {
      add(delta) {
        if (typeof delta.content === 'string') {
          if (parts.at(-1)?.type === 'text') parts.at(-1).text += delta.content;
          else parts.push({type:'text',text:delta.content});
        } else if (Array.isArray(delta.content)) parts.push(...delta.content);
        const list = delta.tool_calls || (delta.function_call ? [{function:delta.function_call}] : []);
        if (Array.isArray(list)) list.forEach((call,i) => { if (call) merge(calls,call.index ?? i,call); });
        const outputs = delta.tool_results ?? (delta.tool_result != null ? [delta.tool_result] : []);
        if (Array.isArray(outputs)) outputs.forEach((item,i) => {
          const row = typeof item === 'string' ? {content:item} : item;
          if (row) merge(results,row.index ?? row.tool_call_id ?? i,row);
        });
      },
      finish() {
        return {
          content: parts.every(p => p?.type === 'text') ? parts.map(p => p.text).join('') : parts,
          ...(calls.size ? {tool_calls:[...calls.values()]} : {}),
          ...(results.size ? {tool_results:[...results.values()]} : {})
        };
      }
    };
  },

  read(data, input) {
    const choice = data?.choices?.[0] || {}, message = choice.message || {};
    const tools = [];
    const add = (kind, item) => {
      if (item == null) return;
      const f = item.function || item.code_interpreter || item;
      const value = kind === 'result'
        ? item.output ?? item.content ?? item.result ?? item.text ?? item
        : f.arguments ?? f.input ?? f.code ?? f.text ?? f;
      const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      const status = String(item.status ?? item.outcome ?? '').toLowerCase();
      const state = item.is_error === true || /^(?:failed|error|outcome_failed|outcome_deadline_exceeded)$/.test(status) ? 'failed'
        : item.is_error === false || /^(?:success|succeeded|outcome_ok)$/.test(status) ? 'success' : '';
      tools.push({kind, name:String(f.name || f.language || item.type || ''), raw, state});
    };
    const content = message.role === 'tool' ? '' : Array.isArray(message.content) ? message.content.map(p => {
      if (typeof p === 'string') return p;
      if (!p) return '';
      if (p.executableCode || p.executable_code) add('call',p.executableCode || p.executable_code);
      else if (p.codeExecutionResult || p.code_execution_result) add('result',p.codeExecutionResult || p.code_execution_result);
      else if (/^(?:tool_use|server_tool_use|tool_call|function_call|code_interpreter_call|executable_code|code_execution)$/.test(p.type)) add('call',p);
      else if (/^(?:tool_result|tool_output|function_call_output|code_execution_result|code_execution_tool_result|code_interpreter_result)$/.test(p.type)) add('result',p);
      else return typeof p.text === 'string' ? p.text : typeof p.content === 'string' ? p.content : '';
      return '';
    }).join('') : String(message.content ?? choice.text ?? data?.output?.text ?? '');
    if (message.role === 'tool') add('result',message);
    const list = x => x == null ? [] : Array.isArray(x) ? x : [x];
    for (const call of list(message.tool_calls ?? message.function_call ?? choice.tool_calls)) {
      add('call',call);
      if (call?.output != null || call?.result != null) add('result',call);
    }
    for (const result of list(message.tool_results ?? message.tool_result ?? choice.tool_results ?? choice.tool_result ?? data?.tool_results ?? data?.tool_result)) add('result',result);
    return {content, meta:{
      ...(tools.length ? {scTools:tools} : {}),
      ...(this.wantsCode(input) ? {scShowCode:true} : {})
    }};
  },

  // Shield literal examples from chat protocols, including [系统] lines and their side effects.
  protect(raw) {
    const source = String(raw ?? ''), blocks = [];
    let marker = '\uE000SC';
    while (source.includes(marker)) marker += 'X';
    const text = source.replace(/^( {0,3})(```+|~~~+)[^\n]*\n[\s\S]*?(?:^ {0,3}\2[^\S\n]*(?=\n|$)|(?![\s\S]))|(`+)[^\n]*?\3/gm,
      (match, space, fence, inline, index) => {
        if (fence && /(?:\[css美化[^\]]*\]|【css美化】)[^\n]*\s*$/.test(source.slice(Math.max(0,index-120),index))) return match;
        return marker + (blocks.push(match)-1) + '\uE001';
      });
    const token = new RegExp(marker + '(\\d+)\\uE001','g');
    return {text,restore:value => blocks.length && typeof value === 'string' ? value.replace(token,(_,i)=>blocks[i]) : value};
  }
};
