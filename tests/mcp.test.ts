import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, appendFile, rm, realpath, rename } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {redact}from'../src/server/privacy';
import type { Audit } from '../src/shared';

test('按需审核：工作区自动绑定、只读工具不串线程、脱敏、Git、短指令主动提交', {timeout:30000},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-mcp-')),clients:Client[]=[];
  const project=path.join(root,'project'),codex=path.join(root,'codex'),messages: any[]=[];
  let fail=false,getStatus=200,getDelay=0,createStatus=200,createDelay=0,nextId=0;const sessions=new Set<string>(),deliveries:any[]=[];
  const host=createServer(async(req,res)=>{
    const chunks=[];for await(const c of req) chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.headers['x-antigravity-csrf-token'],'synthetic-local-token');
    if(req.url?.endsWith('CreateConversation')) {messages.push(body);if(createDelay)await new Promise(r=>setTimeout(r,createDelay));res.statusCode=fail?429:createStatus;const id='synthetic-review-'+(++nextId);if(res.statusCode===200)sessions.add(id);res.end(JSON.stringify(res.statusCode===200?{conversation:{id}}:{}));}
    else if(req.url?.endsWith('GetConversation')){if(getDelay)await new Promise(r=>setTimeout(r,getDelay));res.statusCode=getStatus===200&&!sessions.has(body.conversationId)?404:getStatus;res.end(JSON.stringify({conversation:{id:body.conversationId}}));}
    else if(req.url==='/agentapi-send'){deliveries.push(body);res.statusCode=fail?429:200;res.end('{}');}
    else res.end(JSON.stringify({conversations:[]}));
  });
  await new Promise<void>(r=>host.listen(0,'127.0.0.1',r));
  try {
    await mkdir(path.join(codex,'sessions','2026','11','26'),{recursive:true});await mkdir(project);
    const msg=(text:string,role='user')=>({timestamp:'2026-11-26T10:00:00Z',type:'response_item',payload:{type:'message',role,content:[{type:'input_text',text}]}});
    const file=path.join(codex,'sessions','2026','11','26','rollout-a.jsonl');
    const base=(id:string,parent?:string)=>({type:'session_meta',payload:{id,cwd:project,base_instructions:id==='main-a'?'synthetic '.repeat(18000):undefined,source:parent?{subagent:{thread_spawn:{parent_thread_id:parent}}}:'vscode'}});
    const secret='sk-proj-'+'S'.repeat(30);
    const candidateProject=path.join(root,'candidate-project');await mkdir(candidateProject);
    const metadata=base('main-a');metadata.payload.cwd=path.join(root,'old-workspace');
    await writeFile(file,[metadata,{type:'turn_context',payload:{cwd:project}},msg('实现可复现的数值求解器，保留 GPU 保护。'),msg('纠正：先验证单位与评价指标。'),msg(`Codex 当前方案：算法 A。凭证 ${secret}`,'assistant'),{type:'response_item',payload:{type:'reasoning',summary:[{text:'隐藏推理不得返回'}]}},{type:'response_item',payload:{type:'function_call',name:'exec',arguments:'失败路线：这是不应返回的工具调用脚本'}},{type:'response_item',payload:{type:'custom_tool_call',name:'exec',input:`text(await tools.exec_command({cmd:"synthetic-candidate-command",workdir:${JSON.stringify(candidateProject)}}));`}}].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await writeFile(path.join(path.dirname(file),'rollout-b.jsonl'),[base('main-b'),msg('完全不同的任务 B，不可混入')].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await writeFile(path.join(path.dirname(file),'rollout-c.jsonl'),[base('child-a','main-a'),msg('派发：核对单位与数值误差'),{type:'response_item',payload:{type:'function_call',call_id:'child-check',name:'exec_command',arguments:'{"cmd":"synthetic-check"}'}},{type:'response_item',payload:{type:'function_call_output',call_id:'child-check',output:JSON.stringify({exit_code:2,output:'synthetic child stack'})}},msg('子代理实验：误差 0.01','assistant'),{type:'event_msg',payload:{type:'task_complete'}}].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await writeFile(path.join(project,'solver.ts'),'export const tolerance = 0.1;');
    execFileSync('git',['init','--quiet',project]);execFileSync('git',['-C',project,'add','solver.ts']);
    execFileSync('git',['-C',project,'-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','commit','--quiet','-m','synthetic baseline']);
    await writeFile(path.join(project,'solver.ts'),`export const tolerance = 0.01; // ${secret}`);
    await writeFile(path.join(project,'.env'),'SYNTHETIC_SECRET=do_not_read');
    const preload=path.join(root,'fake-agentapi.cjs');await writeFile(preload,`if(process.argv.some(a=>require('node:path').basename(a)==='agentapi')&&process.argv.includes('send-message')){const i=process.argv.indexOf('send-message'),payload={id:process.argv[i+1],text:process.argv[i+2]};const mod=require('node:module'),resolve=mod._resolveFilename;mod._resolveFilename=function(request,...rest){return request.endsWith('agentapi')?__filename:resolve.call(this,request,...rest)};fetch('http://'+process.env.ANTIGRAVITY_LS_ADDRESS+'/agentapi-send',{method:'POST',headers:{'Content-Type':'application/json','x-antigravity-csrf-token':process.env.ANTIGRAVITY_CSRF_TOKEN},body:JSON.stringify(payload)}).then(r=>{console.log(JSON.stringify(r.ok?{ok:true}:{error:true}));process.exit(r.ok?0:1)}).catch(()=>process.exit(1));}`);
    const env={...Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>typeof entry[1]==='string')),ANTIGRAVITY_AGENTAPI_EXE:process.execPath,NODE_OPTIONS:'--require='+JSON.stringify(preload),CODEX_HOME:codex,CODEX_AUDIT_DATA:path.join(root,'data'),PLUGIN_ROOT:path.resolve('dist-plugin'),ANTIGRAVITY_LS_ADDRESS:`127.0.0.1:${(host.address() as {port:number}).port}`,ANTIGRAVITY_CSRF_TOKEN:'synthetic-local-token'};
    async function client(ui:boolean){
      const c=new Client({name:ui?'antigravity-test':'plain-cli',version:'test'},{capabilities:ui?{extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},'com.google.antigravity/ui':{entrypoints:['aux_pane']}}}:{}});
      await c.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve('dist-plugin/server.cjs')],env,stderr:'pipe'}));clients.push(c);return c;
    }
    const cli=await client(false);assert.deepEqual((await cli.listTools()).tools.map(t=>t.name),['open_audit']);
    assert.equal((await cli.callTool({name:'read_codex_thread',arguments:{auditId:crypto.randomUUID()}})).isError,true);
    const c=await client(true),tools=(await c.listTools()).tools;
    for(const name of ['list_codex_threads','read_codex_thread','read_project_diff','read_codex_subagent']) assert.deepEqual((tools.find(t=>t.name===name)?._meta?.ui as any).visibility,['model','app']);
    assert.deepEqual((tools.find(t=>t.name==='audit_dispatch')?._meta?.ui as any).visibility,['app']);
    async function call<T=any>(name:string,args:Record<string,unknown>={}){const r=await c.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));assert.ok(!JSON.stringify(r).includes(secret));return (r._meta as {audit:T}).audit;}
    const listed=await call('list_codex_threads');assert.equal(listed.threads.filter((t:any)=>t.sourceId==='local-0').length,2);
    const all=await call('list_codex_threads',{includeChildren:true});assert.equal(all.threads.find((t:any)=>t.id==='child-a').parentId,'main-a');
    assert.equal(messages.length,0);
    const bound=await call('audit_select',{threadId:'main-a'});assert.equal(bound.available,true);assert.equal(bound.root,await realpath(project));
    assert.equal(bound.confirmed,false);assert.ok(bound.candidates.some((c:any)=>c.root===candidateProject));assert.ok(!(await call('audit_status')).settings.projects.includes(candidateProject),'日志中的候选不能自动获得授权');
    const denied=await c.callTool({name:'read_codex_thread',arguments:{auditId:crypto.randomUUID()}});assert.equal(denied.isError,true);
    await appendFile(file,JSON.stringify({timestamp:'2026-11-27T05:45:00Z',type:'response_item',payload:{type:'function_call_output',name:'send_message_to_thread',namespace:'codex_app',output:'<codex_delegation><source_thread_id>11111111-1111-4111-8111-111111111111</source_thread_id><input>授权转交：暂停公开发布，继续核对数值定义。</input></codex_delegation>',internal_chat_message_metadata_passthrough:{turn_id:'synthetic-turn',create_time:'2026-11-27T05:45:00Z'}}})+'\n');
    const before=await readFile(file,'utf8');
    const a=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress',opinion:'先检查单位，再核对约束。'});assert.equal(a.reviewMode,'full');assert.ok(a.prompt.length<2000);assert.ok(a.prompt.includes('先检查单位，再核对约束。'));
    assert.ok(!a.prompt.includes('算法 A'));assert.equal(messages.length,0,'准备审核范围不调用模型');
    const thread=await call('read_codex_thread',{auditId:a.id});const text=JSON.stringify(thread);assert.ok(thread.sections[0].label.includes('授权转交'));assert.ok(thread.sections[0].source.includes('11111111-1111-4111-8111-111111111111'));const userPage=await call('read_codex_thread',{auditId:a.id,view:'users'});assert.equal(userPage.sections.filter((s:any)=>s.text.startsWith('授权转交：')).length,1);
    assert.equal(thread.subagents[0].id,'child-a');assert.equal(thread.subagents[0].observedErrors,1);assert.equal(thread.subagents[0].state,'本轮已结束');
    const child=await call('read_codex_subagent',{auditId:a.id,childId:'child-a'});assert.ok(JSON.stringify(child).includes('synthetic-check'));assert.ok(JSON.stringify(child).includes('synthetic child stack'));
    assert.equal((await c.callTool({name:'read_codex_subagent',arguments:{auditId:a.id,childId:'main-b'}})).isError,true);
    assert.ok(text.includes('数值求解器'));assert.ok(text.includes('单位与评价指标'));assert.ok(text.includes('算法 A'));assert.ok(!text.includes('完全不同的任务 B'));assert.ok(!text.includes('隐藏推理不得返回'));
    assert.ok(!text.includes('不应返回的工具调用脚本'));
    assert.ok(!text.includes('synthetic-candidate-command'));
    assert.ok(!JSON.stringify(await call('read_codex_thread',{auditId:a.id,historyQuery:'失败路线'})).includes('不应返回的工具调用脚本'));
    const p=await call('read_project_diff',{auditId:a.id,files:['solver.ts','.env','../outside.txt']});
    assert.ok(p.head);assert.ok(p.sections.some((s:any)=>s.id==='git-diff'));assert.ok(!JSON.stringify(p).includes('do_not_read'));assert.ok(p.excluded.includes('.env'));assert.ok(p.excluded.includes('../outside.txt'));
    assert.equal(await readFile(file,'utf8'),before);
    await appendFile(file,JSON.stringify(msg('刚追加的真实进展','assistant'))+'\n');
    assert.ok(JSON.stringify(await call('read_codex_thread',{auditId:a.id})).includes('刚追加的真实进展'),'按需读取最新进展，不沿用旧快照');
    const sent=await call<Audit>('audit_dispatch',{auditId:a.id});assert.equal(sent.conversationId,'synthetic-review-1');assert.equal(messages.length,1);assert.equal(messages[0].prompt[0].text,a.prompt);
    assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:a.id}})).isError,true);assert.equal(messages.length,1);
    const innovation=await call<Audit>('audit_start',{threadId:'main-a',mode:'innovation'});
    assert.equal(innovation.reviewMode,'incremental');await call('audit_dispatch',{auditId:innovation.id});assert.equal(deliveries.at(-1).id,sent.conversationId);assert.equal(messages.length,1,'切模式复用同会话');
    const other=await call<Audit>('audit_start',{threadId:'main-b',mode:'progress'});assert.ok(!JSON.stringify(await call('read_codex_thread',{auditId:other.id})).includes('算法 A'));
    const sentB=await call<Audit>('audit_dispatch',{auditId:other.id});assert.notEqual(sentB.conversationId,sent.conversationId);
    const back=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});await call('audit_dispatch',{auditId:back.id});assert.equal(deliveries.at(-1).id,sent.conversationId);assert.equal(messages.length,2,'A-B-A 不串线');
    const opinion='人工判断：'+ '检查边界条件。'.repeat(700);const longOpinion=opinion.slice(0,4000);
    const manual=await call<Audit>('audit_start',{threadId:'main-a',mode:'innovation',opinion:longOpinion});assert.ok(manual.prompt.includes(longOpinion));assert.ok(manual.prompt.includes('独立核验或反驳'));
    assert.equal((await c.callTool({name:'audit_start',arguments:{threadId:'main-a',mode:'progress',opinion:'x'.repeat(4001)}})).isError,true);
    const sendsBefore=messages.length+deliveries.length;
    const saved=await call('submit_audit_proposal',{auditId:manual.id,text:'待核验：solver.ts:1 的误差假设。反例：零输入；最小实验：两组边界。'});assert.equal(saved.sent,false);
    const candidate=await call('audit_get_proposal',{threadId:'main-a',sourceId:'local-0'});assert.equal(candidate.delivery,'confirm-forward');assert.ok(candidate.proposal.text.includes(longOpinion));
    const revised=await call('audit_stage_proposal',{auditId:manual.id,text:'修订后的独立假设与最小实验',expectedVersion:saved.version});
    const confirm={auditId:manual.id,version:revised.version,text:revised.text,confirmation:'用户确认当前定稿仅复制，不发送'};
    assert.equal((await c.callTool({name:'audit_confirm_export',arguments:{...confirm,version:saved.version}})).isError,true);
    assert.equal((await c.callTool({name:'audit_confirm_export',arguments:{...confirm,text:revised.text+'改动'}})).isError,true);
    assert.equal((await call('audit_confirm_export',confirm)).sent,false);assert.equal(messages.length+deliveries.length,sendsBefore,'候选/修订/确认导出不能发送');
    getStatus=429;const failed=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});const beforeFailure=messages.length;
    assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:failed.id}})).isError,true);assert.equal(messages.length,beforeFailure,'429 不当会话删除');getStatus=200;const retryBefore=await call('audit_dispatch',{auditId:failed.id});assert.equal(retryBefore.conversationId,sent.conversationId,'只读前置429后，同audit修正后可重试');
    for(const status of [401,500]){getStatus=status;const bad=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:bad.id}})).isError,true);assert.equal(messages.length,beforeFailure);}getStatus=200;
    getDelay=2200;const timeout=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:timeout.id}})).isError,true);assert.equal(messages.length,beforeFailure,'超时不能重建会话');getDelay=0;
    sessions.delete(sent.conversationId!);const deleted=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});const recoveredSession=await call<Audit>('audit_dispatch',{auditId:deleted.id});assert.equal(recoveredSession.reviewMode,'full');assert.notEqual(recoveredSession.conversationId,sent.conversationId);
    createDelay=150;const concurrent1=await call<Audit>('audit_start',{threadId:'main-b',mode:'progress',replaceSession:true}),concurrent2=await call<Audit>('audit_start',{threadId:'main-b',mode:'progress',replaceSession:true});
    const creations=messages.length;const concurrent=await Promise.all([c.callTool({name:'audit_dispatch',arguments:{auditId:concurrent1.id}}),c.callTool({name:'audit_dispatch',arguments:{auditId:concurrent2.id}})]);assert.equal(concurrent.filter(x=>!x.isError).length,1);assert.equal(messages.length,creations+1);createDelay=0;
    createStatus=500;const uncertain=await call<Audit>('audit_start',{threadId:'main-b',mode:'progress',replaceSession:true});assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:uncertain.id}})).isError,true);const uncertainCount=messages.length;createStatus=200;
    const uncertainAgain=await call<Audit>('audit_start',{threadId:'main-b',mode:'progress'});assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:uncertainAgain.id}})).isError,true);assert.equal(messages.length,uncertainCount,'不确定结果不能自动二次创建');
    const sourcePinned=await call<Audit>('audit_start',{threadId:'main-a',mode:'progress'});
    const copyHome=path.join(root,'copy-home');await mkdir(path.join(copyHome,'sessions'),{recursive:true});
    await writeFile(path.join(copyHome,'sessions','copy.jsonl'),[base('main-a'),msg('另一个来源中的副本，不应与主线程混合')].map(x=>JSON.stringify(x)).join('\n')+'\n');
    await call('audit_add_home',{home:copyHome});await call('list_codex_threads',{refresh:true});
    assert.equal((await c.callTool({name:'audit_start',arguments:{threadId:'main-a',mode:'progress'}})).isError,true,'重复 ID 必须明确来源');
    const scoped=await call<Audit>('audit_start',{threadId:'main-a',sourceId:'local-0',mode:'progress'});
    assert.ok(!JSON.stringify(await call('read_codex_thread',{auditId:scoped.id})).includes('另一个来源中的副本'));
    assert.ok(JSON.stringify(await call('read_codex_thread',{auditId:sourcePinned.id})).includes('算法 A'),'已有审核不会因新发现的副本改变来源');
    const longUser='全部约束原话：'+ '保留数学定义与硬约束。'.repeat(4000),correction='最新纠偏：暂停发布，先修取证。'+'约束'.repeat(1560);
    const flood={type:'response_item',payload:{type:'function_call_output',output:'synthetic output '.repeat(2500)}};
    await appendFile(file,[msg(longUser),msg(correction),...Array(90).fill(flood)].map(x=>JSON.stringify(x)).join('\n')+'\n');
    const corrected=await call('read_codex_thread',{auditId:scoped.id});
    assert.equal(corrected.sections[0].text,correction);assert.ok(corrected.notes.some((n:string)=>n.includes('未完整返回')));
    let next:any={},recovered='',longId='';for(let i=0;i<10;i++){
      const page=await call('read_codex_thread',{auditId:scoped.id,view:'users',...next});
      for(const s of page.sections){if(s.text.startsWith('全部约束原话：'))longId=s.id;if(s.id===longId)recovered+=s.text;}
      if(!page.next)break;next=page.next;
    }
    assert.equal(recovered,longUser,'超预算用户原话必须能分页完整取回');
    const rawLong=('约束A '+secret+' 后文不可漏字。').repeat(2000);await appendFile(file,JSON.stringify(msg(rawLong))+'\n');const redactedLong=redact(rawLong).text;const short=await call('read_codex_thread',{auditId:scoped.id});const first=short.sections[0];assert.ok(first.continuation);const omittedEarly=short.omitted.find((x:any)=>x.id==='early-task');assert.ok(omittedEarly?.continuation,'预算挤出开篇时仍保留定位');const earlyPage=await call('read_codex_thread',{auditId:scoped.id,...omittedEarly.continuation});assert.ok(earlyPage.sections[0].text.includes('数值求解器'));let resumed=first.text,nextPart=first.continuation;
    for(let i=0;i<12&&resumed.length<redactedLong.length;i++){const page=await call('read_codex_thread',{auditId:scoped.id,...nextPart});for(const section of page.sections)if(section.id===first.id)resumed+=section.text;if(!page.next)break;nextPart={view:'users',direction:'backward',...page.next};}assert.equal(resumed,redactedLong,'摘要与续读必须在同一脱敏坐标上，无漏字和重复');
    const unborn=path.join(root,'unborn'),plain=path.join(root,'plain');await mkdir(unborn);await mkdir(plain);
    execFileSync('git',['init','--quiet',unborn]);await writeFile(path.join(unborn,'fresh.ts'),'export const fresh = true;');await mkdir(path.join(unborn,'src'));await writeFile(path.join(unborn,'src','nested.ts'),'export const nested = true;');await writeFile(path.join(plain,'plan.md'),'非 Git 方案');
    const u=await call<Audit>('audit_start',{threadId:'main-a',sourceId:'local-0',mode:'progress',root:unborn});
    const up=await call('read_project_diff',{auditId:u.id,files:['fresh.ts']});assert.equal(up.gitState,'unborn');assert.equal(up.head,undefined);assert.ok(up.sections.some((s:any)=>s.id==='git-status'&&s.text.includes('?? fresh.ts')));assert.ok(!up.sections.some((s:any)=>['git-diff','git-staged'].includes(s.id)));
    assert.ok(up.sections.some((s:any)=>s.id==='git-status'&&s.text.includes('src/nested.ts')),'无首次提交时也必须返回目录内未跟踪文件名，供模型按需选择');
    const n=await call<Audit>('audit_start',{threadId:'main-a',sourceId:'local-0',mode:'progress',root:plain});const np=await call('read_project_diff',{auditId:n.id,files:['plan.md']});assert.equal(np.gitState,'non-git');assert.ok(JSON.stringify(np).includes('非 Git 方案'));
    assert.equal((await c.callTool({name:'audit_start',arguments:{threadId:'main-a',sourceId:'local-0',mode:'progress',root:path.join(root,'does-not-exist')}})).isError,true);
    const remembered=await call<Audit>('audit_start',{threadId:'main-a',sourceId:'local-0',mode:'progress'});assert.equal(remembered.projectRoot,await realpath(plain));assert.equal(remembered.workspaceConfirmed,true);
    const deltaFile=path.join(path.dirname(file),'rollout-delta.jsonl');const initial=[base('delta-main'),msg('始终保留用户硬约束'),msg('基线进展','assistant')].map(x=>JSON.stringify(x)).join('\n')+'\n';await writeFile(deltaFile,initial);await call('list_codex_threads',{refresh:true});
    const d=await call<Audit>('audit_start',{threadId:'delta-main',mode:'progress',root:project});assert.equal(d.reviewMode,'full');const firstRead=await call('read_codex_thread',{auditId:d.id});const firstProject=await call('read_project_diff',{auditId:d.id});await call('audit_dispatch',{auditId:d.id});
    const appended=JSON.stringify(msg('完整追加后才可见的新进展','assistant'));const half=Math.floor(appended.length/2);await appendFile(deltaFile,appended.slice(0,half));
    const d2=await call<Audit>('audit_start',{threadId:'delta-main',mode:'progress'});assert.equal(d2.reviewMode,'incremental');const partial=await call('read_codex_thread',{auditId:d2.id});assert.equal(partial.evidenceBaseline.end,firstRead.evidenceBaseline.end);assert.ok(JSON.stringify(partial).includes('始终保留用户硬约束'));await call('audit_dispatch',{auditId:d2.id});
    await appendFile(deltaFile,appended.slice(half)+'\n');await call('read_codex_thread',{auditId:d2.id});const state=await call('audit_status');const b=Object.values(state.settings.baselines).find((b:any)=>b.auditId===d2.id) as any;assert.equal(b.frame.end,firstRead.evidenceBaseline.end,'同轮多次取证不能推进基线');
    const d3=await call<Audit>('audit_start',{threadId:'delta-main',mode:'progress'});assert.equal(d3.reviewMode,'incremental');assert.ok(JSON.stringify(await call('read_codex_thread',{auditId:d3.id})).includes('完整追加后才可见的新进展'));
    await writeFile(path.join(project,'solver.ts'),'export const tolerance = 0.005;');const currentProject=await call('read_project_diff',{auditId:d3.id});assert.equal(currentProject.head,firstProject.head);assert.ok(currentProject.notes.some((n:string)=>n.includes('HEAD 相同')));assert.ok(JSON.stringify(currentProject).includes('0.005'));
    await writeFile(deltaFile,JSON.stringify(base('delta-main'))+'\n'+JSON.stringify(msg('截断后的任务'))+'\n');const reset=await call<Audit>('audit_start',{threadId:'delta-main',mode:'progress'});assert.equal(reset.reviewMode,'full');assert.ok(reset.baselineNote.includes('截断')||reset.reviewMode==='full');
    await rename(deltaFile,deltaFile+'.old');await writeFile(deltaFile,initial);const replaced=await call<Audit>('audit_start',{threadId:'delta-main',mode:'progress'});assert.equal(replaced.reviewMode,'full');
    fail=true;const failedRead=await call('read_codex_thread',{auditId:replaced.id});assert.ok(failedRead);assert.equal((await c.callTool({name:'audit_dispatch',arguments:{auditId:replaced.id}})).isError,true);
    const afterFailure=await call('audit_status');assert.ok(!Object.values(afterFailure.settings.baselines).some((b:any)=>b.auditId===replaced.id),'失败提交不生成已成功取证/提交基线');
  }finally{for(const c of clients)await c.close();await new Promise<void>(r=>host.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
