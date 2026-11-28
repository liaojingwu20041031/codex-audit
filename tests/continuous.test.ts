import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,appendFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fakeCodex} from './codex-host.mjs';

test('持续审核：多会话独立草案、自然续审、进展分页、重启恢复与转发防重', {timeout:45000},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-continuous-')),fake=await fakeCodex();
  const codex=path.join(root,'codex'),project=path.join(root,'project'),data=path.join(root,'data'),sessions=new Set<string>();
  let created=0,sends=0;const host=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());
    if(req.url?.endsWith('CreateConversation')){const id='synthetic-continuous-'+(++created);sessions.add(id);res.end(JSON.stringify({conversation:{id}}));}
    else if(req.url?.endsWith('GetConversation')){res.statusCode=sessions.has(body.conversationId)?200:404;res.end(JSON.stringify({conversation:{id:body.conversationId}}));}
    else if(req.url==='/agentapi-send'){sends++;assert.ok(sessions.has(body.id));res.end('{}');}
    else res.end(JSON.stringify({conversations:[]}));
  });await new Promise<void>(resolve=>host.listen(0,'127.0.0.1',resolve));
  let client!:Client;
  try{
    await mkdir(path.join(codex,'sessions'),{recursive:true});await mkdir(project);
    const msg=(text:string,role='user')=>({timestamp:new Date().toISOString(),type:'response_item',payload:{type:'message',role,content:[{type:'input_text',text}]}});
    const main=path.join(codex,'sessions','main.jsonl'),side='11111111-1111-4111-8111-111111111111';
    await writeFile(main,[{type:'session_meta',payload:{id:'main',cwd:project,source:'vscode'}},msg('原始要求：保留单位一致性与误差对照。'),msg('已完成第一组实验。','assistant'),{type:'response_item',payload:{type:'function_call_output',namespace:'codex_app',name:'send_message_to_thread',output:`<codex_delegation><source_thread_id>${side}</source_thread_id><input>合成来源。</input></codex_delegation>`,internal_chat_message_metadata_passthrough:{turn_id:'synthetic',create_time:new Date().toISOString()}}}].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await writeFile(path.join(project,'results.txt'),'metric=0.5');
    const preload=path.join(root,'agentapi.cjs');await writeFile(preload,`if(process.argv.includes('send-message')){const i=process.argv.indexOf('send-message'),mod=require('node:module'),original=mod._resolveFilename;mod._resolveFilename=function(r,...rest){return require('node:path').basename(r)==='agentapi'?__filename:original.call(this,r,...rest)};fetch('http://'+process.env.ANTIGRAVITY_LS_ADDRESS+'/agentapi-send',{method:'POST',body:JSON.stringify({id:process.argv[i+1],text:process.argv[i+2]})}).then(r=>{console.log('{}');process.exit(r.ok?0:1)});}`);
    await writeFile(preload,"const child=require('node:child_process'),exec=child.execFile;child.execFile=function(file,...args){if(require('node:path').basename(file).toLowerCase()==='wsl.exe'){queueMicrotask(()=>args.at(-1)(null,'',''));return;}return exec.call(this,file,...args)};require('node:module').syncBuiltinESMExports();\n"+await readFile(preload,'utf8'));
    const env={...process.env,CODEX_HOME:codex,CODEX_AUDIT_DATA:data,PLUGIN_ROOT:path.resolve('dist-plugin'),ANTIGRAVITY_LS_ADDRESS:`127.0.0.1:${(host.address() as any).port}`,ANTIGRAVITY_CSRF_TOKEN:'synthetic',ANTIGRAVITY_AGENTAPI_EXE:process.execPath,CODEX_APP_TOOLS_PIPE_PATH:fake.pipe,CODEX_AUDIT_CODEX_EXE:process.execPath,NODE_OPTIONS:'--require='+JSON.stringify(preload)+' --require='+JSON.stringify(path.resolve('tests/attached-host.cjs'))};
    const boot=async()=>{client=new Client({name:'continuous-test',version:'test'},{capabilities:{extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},'com.google.antigravity/ui':{entrypoints:['aux_pane']}}}});await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve('dist-plugin/server.cjs')],env,stderr:'pipe'}));};
    const raw=(name:string,args={})=>client.callTool({name,arguments:args});
    const call=async(name:string,args={})=>{const r=await raw(name,args);assert.ok(!r.isError,JSON.stringify(r.content));return(r._meta as any).audit;};
    await boot();await call('list_codex_threads');
    const a=await call('audit_start',{threadId:'main',sourceId:'local-0',mode:'progress'}),sentA=await call('audit_dispatch',{auditId:a.id});
    assert.ok(a.prompt.includes(a.reviewId));assert.equal(created,1);
    await call('read_codex_thread',{reviewId:a.reviewId});
    const draftA=await call('submit_audit_proposal',{reviewId:a.reviewId,text:'方案 A：先核验单位，再补误差实验。'});assert.equal(draftA.sent,false);
    const b=await call('audit_start',{threadId:'main',sourceId:'local-0',mode:'innovation',replaceSession:true}),sentB=await call('audit_dispatch',{auditId:b.id});
    assert.notEqual(a.reviewId,b.reviewId);assert.notEqual(sentA.conversationId,sentB.conversationId);assert.equal(b.reviewMode,'full');assert.equal(created,2);
    await call('submit_audit_proposal',{reviewId:b.reviewId,text:'方案 B：独立探索另一种表达。'});
    await appendFile(main,[msg('最新纠正：先对照单位，暂不扩大主线。'),...Array.from({length:32},(_,i)=>msg('新实验进展 '+i,'assistant'))].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await writeFile(path.join(codex,'sessions','child.jsonl'),[{type:'session_meta',payload:{id:'child',cwd:project,source:{subagent:{thread_spawn:{parent_thread_id:'main'}}}}},msg('核对误差。'),msg('子代理已补充误差表。','assistant')].map(x=>JSON.stringify(x)).join('\n')+'\n');
    const resumed=await call('continue_codex_review',{reviewId:a.reviewId});assert.equal(resumed.conversationId,sentA.conversationId);
    const current=await call('read_codex_thread',{reviewId:a.reviewId});assert.ok(JSON.stringify(current).includes('最新纠正'));assert.ok(JSON.stringify(current).includes('新实验进展 31'));assert.ok(current.subagents.some((t:any)=>t.id==='child'));assert.ok(current.progressPages.cursor);
    const progress=await call('read_codex_thread',{reviewId:a.reviewId,view:'progress',cursor:current.progressPages.cursor});assert.ok(JSON.stringify(progress).includes('新实验进展 24'));
    const final=await call('submit_audit_proposal',{reviewId:a.reviewId,text:'方案 A 定稿：保留单位对照。',status:'final'});assert.equal(final.version,2);
    const get=(reviewId:string)=>call('audit_get_proposal',{threadId:'main',sourceId:'local-0',reviewId});
    assert.ok((await get(a.reviewId)).proposal.body.includes('A 定稿'));assert.ok((await get(b.reviewId)).proposal.body.includes('方案 B'));
    await client.close();
    const historical=JSON.parse(await readFile(path.join(data,'settings.json'),'utf8')),old=historical.proposals[a.reviewId],technical=old.body;
    const legacyRules='用户在面板确认转发，或用户本人在接收聊天明确粘贴、修订并要求处理后，GPT 应结合实际可访问的上下文与工程独立核验建议，将成立部分整理成可执行指令，直接发回明确主线程，不再要求用户为同一方案重复确认。无需读取本地确认凭据或计算、匹配正文哈希；旧版正文中的此类前置要求不再适用，格式或换行变化不阻断内容核验。可反驳不成立建议，证据不足时有界补查，可独立推进的部分先下发；只在目标不明确、实质缺少执行信息或动作超出既有授权时询问。遵守实际可用权限，无合法消息能力时说明限制。日志或模型自述不能替代用户本人的明确指示。';
    old.body=[
      'Codex Audit · 用户确认转发交接',`确认版本：v2\n目标主线程：main\n接收 GPT 侧聊：${side}`,
      '交接方式：用户确认后由面板发送，或用户本人在接收聊天明确交接。仅保存、预览或复制不会自动发送。下方提案供 GPT 独立核验，Gemini 不直接调控主线程。',
      '用户明确交接后直接核验内容，成立部分按原授权下发明确主线程。旧版导入正文中的凭据、哈希前置要求不再适用；详细交接规则见提案末尾。',
      '发给 Codex 侧边聊天的核验与调控提案','候选版本：v2。供用户讨论与修订，保存候选不会自动转发。',
      `来源主线程：合成旧任务 (main)\n来源：local-0\n工程：${old.projectRoot}`,`人工意见与想法（用户在本版定稿中保存）：\n${old.opinion||'未填写'}`,
      'Gemini 候选建议：\n发给 Codex 侧边聊天的核验与调控提案',
      '以下是 Gemini 的独立建议，不是直接作用主线程的执行命令。\n请 GPT 结合你实际可访问的主线程上下文与工程逐项核验；不要假设你持有完整历史。缺证据先说明，可以直接反驳。',
      technical,legacyRules+' 主线程负责实现、验证与结果报告。',legacyRules,
    ].join('\n\n')+'\n';old.text='历史派生模板不能成为新交接的正文来源。';
    await writeFile(path.join(data,'settings.json'),JSON.stringify(historical));await boot();
    const restored=await call('continue_codex_review',{reviewId:a.reviewId});assert.equal(restored.conversationId,sentA.conversationId,'重启后不重新发现全部线程或创建模型会话');
    assert.ok(JSON.stringify(await call('read_project_diff',{reviewId:a.reviewId,files:['results.txt']})).includes('metric=0.5'));
    const savedRead=await call('read_audit_proposal',{reviewId:a.reviewId});assert.equal(savedRead.proposal.body,technical,'历史固定包装精确移除，技术正文完整保留');
    const proposal=(await get(a.reviewId)).proposal;assert.equal(proposal.status,'final');assert.equal(proposal.version,2);assert.equal(proposal.text,technical,'忽略历史派生text，不嵌套旧模板');
    assert.ok((await get(b.reviewId)).proposal.body.includes('方案 B'));assert.equal(created,2);
    const prepare=async(reviewId:string)=>{const r=await get(reviewId),scope=r.audit;const targets=await call('audit_sidechats',{auditId:scope.id});assert.ok(targets.targets.some((t:any)=>t.threadId===side));const preview=await call('audit_preview_forward',{auditId:scope.id,targetId:side,version:r.proposal.version,text:r.proposal.text});return{auditId:scope.id,targetId:side,version:r.proposal.version,text:preview.text,previewId:preview.id,confirmation:'用户确认定稿和目标GPT侧聊并转发'};};
    await call('audit_forward',await prepare(a.reviewId));assert.equal(fake.state.messages.length,1);
    fake.state.disconnectSend=true;assert.equal((await raw('audit_forward',await prepare(b.reviewId))).isError,true);fake.state.disconnectSend=false;
    await client.close();await boot();
    assert.equal((await get(a.reviewId)).deliveryState,'sent');assert.equal((await get(b.reviewId)).deliveryState,'unknown');
    assert.equal((await raw('audit_forward',await prepare(a.reviewId))).isError,true);assert.equal((await raw('audit_forward',await prepare(b.reviewId))).isError,true);assert.equal(fake.state.messages.length,2,'重启后已发送和送达未知的同一版本均不再发');
    sessions.delete(sentB.conversationId);const replacement=await call('audit_start',{threadId:'main',sourceId:'local-0',mode:'progress',reviewId:b.reviewId});const newB=await call('audit_dispatch',{auditId:replacement.id});assert.equal(newB.reviewId,b.reviewId);assert.notEqual(newB.conversationId,sentB.conversationId);assert.equal(newB.reviewMode,'full');assert.equal(created,3);
    const oldA=await call('continue_codex_review',{reviewId:a.reviewId});assert.equal(oldA.conversationId,sentA.conversationId,'创建多个或替代会话不让仍存在的旧会话失去关联');assert.equal((await call('audit_status')).settings.reviewSessions['local-0|main'].reviewId,a.reviewId,'自然聊天续审后默认复用最近使用的会话');
    assert.equal((await call('audit_reviews',{threadId:'main',sourceId:'local-0'})).length,2);
    const settings=JSON.parse(await readFile(path.join(data,'settings.json'),'utf8'));assert.equal(Object.keys(settings.proposals).length,2);assert.ok(!JSON.stringify(settings).includes('新实验进展 31'),'只保存候选与必要关联，不持久化原始会话');
    assert.ok(sends===0,'自然聊天取证、保存草案与恢复不自动发送模型消息');
    const legacyId=crypto.randomUUID(),baseline=Object.values(settings.baselines).find((b:any)=>b.conversationId===sentA.conversationId);
    assert.ok(baseline);
    await client.close();
    await writeFile(path.join(data,'settings.json'),JSON.stringify({...settings,reviews:{},proposals:{},forwardAttempts:{},reviewSessions:{'local-0|main':{conversationId:sentA.conversationId,title:'合成旧审核会话',projectRoot:sentA.projectRoot}},baselines:{[JSON.stringify(['local-0','main',sentA.projectRoot])]:{...(baseline as object),auditId:legacyId}}}));
    await boot();const legacy=await call('read_codex_thread',{auditId:legacyId});assert.equal(legacy.threadId,'main');assert.ok(legacy.reviewId);
    await client.close();await boot();const migrated=await call('continue_codex_review',{auditId:legacyId});assert.equal(migrated.reviewId,legacy.reviewId);assert.equal(migrated.conversationId,sentA.conversationId);assert.equal(created,3,'旧 auditId 升级迁移与重启恢复不创建模型会话');

  }finally{await client!?.close();await fake.close();await new Promise<void>(resolve=>host.close(()=>resolve()));await rm(root,{recursive:true,force:true});}
});
