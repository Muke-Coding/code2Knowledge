/** 合成Claude CLI的SDK输入桥；测试用JSONL控制协议，无模型请求，不读取个人账号，不进入生产分发。 */
/**
 * 将合成业务逻辑接到真实Claude SDK输入协议，用于共享编排与工作进程测试。
 * @param script 本次测试创建的CommonJS CLI源码，允许包含版本探测与同步产物生成
 * @returns 带控制握手和SDK事件封套的测试脚本，不伪装真实模型质量
 */
export function claudeSdkFixture(script: string): string {
  if (!script.startsWith('#!') || script.includes('C2K_SYNTHETIC_SDK_BRIDGE')) return script;
  const offset = script.indexOf('\n');
  return (
    script.slice(0, offset + 1) +
    String.raw`
if (!process.argv.includes('--version')) {
// C2K_SYNTHETIC_SDK_BRIDGE：仅合成CLI使用，所有输入均来自当前受控SDK。
const _c2kData = [], _c2kEnd = [], _c2kOn = process.stdin.on.bind(process.stdin);
const _c2kWrite = process.stdout.write.bind(process.stdout);
const _c2kSession = 'synthetic-session'; let _c2kBuffer = '';
/** 发送单项SDK协议事件；不打印测试密钥。 */
function _c2kSend(value) { _c2kWrite(JSON.stringify(value) + '\n'); }
/** 将合成业务返回值转为SDK正文和结束事件。 */
function _c2kResult(value) {
  if (process.env.C2K_KNOWLEDGE_WORKSPACE && Array.isArray(value.files)) {
    const fs = require('node:fs'), path = require('node:path');
    const workspace = JSON.parse(fs.readFileSync(process.env.C2K_KNOWLEDGE_WORKSPACE, 'utf8'));
    for(const file of value.files) if(workspace.outputs.includes(file.path)) fs.writeFileSync(path.join(workspace.output, file.path), file.content);
    for(const file of workspace.paths) fs.appendFileSync(workspace.reads, JSON.stringify({path:file,start:1,end:1000000}) + '\n');
  }
  if (process.env.C2K_KNOWLEDGE_WORKSPACE && Array.isArray(value.files)) value = '知识产物已写入';
  const text = JSON.stringify(value);
  for(const event of [
    {type:'message_start',message:{id:'synthetic-message',type:'message',role:'assistant',model:'synthetic',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:1,output_tokens:0}}},
    {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
    {type:'content_block_delta',index:0,delta:{type:'text_delta',text}},
    {type:'content_block_stop',index:0},
    {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:1}},
    {type:'message_stop'}
  ]) _c2kSend({type:'stream_event',event,parent_tool_use_id:null,session_id:_c2kSession,uuid:require('node:crypto').randomUUID()});

  _c2kSend({type:'assistant',uuid:require('node:crypto').randomUUID(),session_id:_c2kSession,message:{id:'synthetic-message',type:'message',role:'assistant',model:'synthetic',content:[{type:'text',text:JSON.stringify(value)}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}});
  _c2kSend({type:'result',subtype:'success',is_error:false,result:JSON.stringify(value),duration_ms:1,duration_api_ms:1,num_turns:1,total_cost_usd:0,session_id:_c2kSession,uuid:require('node:crypto').randomUUID(),usage:{input_tokens:1,output_tokens:1},permission_denials:[]});
}
console.log = (text) => {
  let value; try {value = JSON.parse(text);} catch { _c2kResult(text); return; }
  if (value.structured_output) _c2kResult(value.structured_output);
  else if(value.type === 'assistant') {
    // 旧业务夹具的进度转为SDK思考增量，既不混入最终JSON，也经过真实ACP适配器。
    for (const part of value.message.content ?? []) {
      _c2kSend({type:'stream_event',event:{type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},session_id:_c2kSession,parent_tool_use_id:null,uuid:require('node:crypto').randomUUID()});
      _c2kSend({type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:part.text ?? ''}},session_id:_c2kSession,parent_tool_use_id:null,uuid:require('node:crypto').randomUUID()});
      _c2kSend({type:'stream_event',event:{type:'content_block_stop',index:0},session_id:_c2kSession,parent_tool_use_id:null,uuid:require('node:crypto').randomUUID()});
    }
  }
  else if(value.type === 'result' && value.is_error) _c2kSend({...value,session_id:_c2kSession,uuid:require('node:crypto').randomUUID()});
  else _c2kSend(value);
};
process.stdin.on = (event, listener) => { if(event === 'data') _c2kData.push(listener); else if(event === 'end') _c2kEnd.push(listener); else _c2kOn(event,listener); return process.stdin; };
_c2kOn('data', bytes => {
  _c2kBuffer += bytes.toString(); let end;
  while((end = _c2kBuffer.indexOf('\n')) >= 0) {
    const line = _c2kBuffer.slice(0,end); _c2kBuffer = _c2kBuffer.slice(end+1); if(!line.trim()) continue;
    const value = JSON.parse(line);
    if(value.type === 'control_request') {
      _c2kSend({type:'control_response',response:{subtype:'success',request_id:value.request_id,response:{commands:[],models:[],agents:[],account:{}}}});
    } else if(value.type === 'user') {
      const content = value.message.content;
      const rawPrompt = typeof content === 'string' ? content : content.filter(x => x.type === 'text').map(x => x.text).join('\n');
      const prompt = rawPrompt.split('\n最终只返回单个纯JSON对象')[0];
      for(const callback of _c2kData) callback(Buffer.from(prompt));
      for(const callback of _c2kEnd) callback();
    }
  }
});
}
` +
    script.slice(offset + 1)
  );
}
