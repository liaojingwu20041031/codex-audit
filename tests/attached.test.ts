import {test}from'node:test';import assert from'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm}from'node:fs/promises';import os from'node:os';import path from'node:path';
import {Client}from'@modelcontextprotocol/sdk/client/index.js';import {StdioClientTransport}from'@modelcontextprotocol/sdk/client/stdio.js';
import {fakeCodex}from'./codex-host.mjs';
import {selectDesktopCodexExecutable}from'../src/server/attached';

test('无需历史转交：按主线程关联发现新侧聊，重开后更新，发送前再核对归属',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-attached-')),fake=await fakeCodex(),client=new Client({name:'antigravity-attached-test',version:'test'},{capabilities:{extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},'com.google.antigravity/ui':{entrypoints:['aux_pane']}}}});
  const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
  try{
    const codex=path.join(root,'codex'),fixture=path.join(root,'attached.json');await mkdir(path.join(codex,'sessions'),{recursive:true});
    await writeFile(path.join(codex,'sessions','main.jsonl'),JSON.stringify({type:'session_meta',payload:{id:'main',cwd:root,source:'vscode'}})+'\n');
    const set=async(threads:object[])=>writeFile(fixture,JSON.stringify({threads}));
    await set([{id:ids[0],attachedToThreadId:'main',updatedAt:1795768883.123},{id:ids[1],attachedToThreadId:'other'},{id:'main',attachedToThreadId:'main'},{id:'agent',attachedToThreadId:'main',parentThreadId:'main'}]);
    await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve('dist-plugin/server.cjs')],env:{...process.env,CODEX_HOME:codex,CODEX_AUDIT_DATA:path.join(root,'data'),CODEX_APP_TOOLS_PIPE_PATH:fake.pipe,CODEX_AUDIT_CODEX_EXE:process.execPath,CODEX_AUDIT_TEST_ATTACHED_FILE:fixture,NODE_OPTIONS:'--require='+JSON.stringify(path.resolve('tests/attached-host.cjs'))},stderr:'pipe'}));
    const call=async(name:string,args={})=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));return(r._meta as any).audit;};
    await call('list_codex_threads');const a=await call('audit_start',{threadId:'main',mode:'progress'});
    const first=await call('audit_sidechats',{auditId:a.id});assert.equal(first.targets.length,1);assert.equal(first.targets[0].threadId,ids[0]);assert.equal(first.targets[0].association,'attached');assert.equal(first.associationComplete,true);assert.equal(fake.state.messages.length,0);
    await set([{id:ids[1],attachedToThreadId:'main',updatedAt:1795768884}]);
    const second=await call('audit_sidechats',{auditId:a.id});assert.deepEqual(second.targets.map((t:any)=>t.threadId),[ids[1]],'新侧聊不依赖旧JSONL，且不沿用旧目标');
    await call('submit_audit_proposal',{auditId:a.id,text:'合成独立建议，验证边界。'});const p=(await call('audit_get_proposal',{threadId:'main',sourceId:'local-0'})).proposal;
    const preview=await call('audit_preview_forward',{auditId:a.id,targetId:ids[1],version:p.version,text:p.text});const args={auditId:a.id,targetId:ids[1],version:p.version,text:preview.text,previewId:preview.id,confirmation:'用户确认定稿和目标GPT侧聊并转发'};
    await set([{id:ids[1],attachedToThreadId:'other'}]);const stale=await client.callTool({name:'audit_forward',arguments:args});assert.equal(stale.isError,true);assert.equal((stale._meta as any).audit.deliveryState,'not-sent');assert.equal(fake.state.messages.length,0);
    await set([{id:ids[1],attachedToThreadId:'main'}]);await call('audit_forward',args);assert.equal(fake.state.messages.length,1);assert.equal(fake.state.messages[0].threadId,ids[1]);assert.equal(fake.state.messages[0].prompt,preview.text);
  }finally{await client.close();await fake.close();await rm(root,{recursive:true,force:true});}
});


test('桌面 CLI 定位：VS Code 同时运行不产生歧义，不使用扩展或查询子进程冒充桌面后端',()=>{
  const desktop={ExecutablePath:'C:\\Apps\\Codex\\resources\\codex.exe',ParentExecutablePath:'C:\\Apps\\Codex\\ChatGPT.exe'};
  const extension={ExecutablePath:'C:\\Editors\\extensions\\openai.chatgpt\\bin\\codex.exe',ParentExecutablePath:'C:\\Editors\\Code.exe'};
  const query={...desktop,ParentExecutablePath:'C:\\Tools\\node.exe'};
  assert.equal(selectDesktopCodexExecutable([extension,desktop,query]),path.win32.normalize(desktop.ExecutablePath));
  assert.equal(selectDesktopCodexExecutable([desktop,{ExecutablePath:desktop.ExecutablePath.toLowerCase(),ParentExecutablePath:desktop.ParentExecutablePath.toLowerCase()}]).toLowerCase(),path.win32.normalize(desktop.ExecutablePath).toLowerCase());
  assert.throws(()=>selectDesktopCodexExecutable([extension,query]),/没有识别到运行中的 Codex 桌面后端/);
  assert.throws(()=>selectDesktopCodexExecutable([{...desktop,ParentExecutablePath:'C:\\Other\\ChatGPT.exe'}]),/没有识别到/);
  assert.throws(()=>selectDesktopCodexExecutable([desktop,{ExecutablePath:'D:\\Apps\\Codex\\resources\\codex.exe',ParentExecutablePath:'D:\\Apps\\Codex\\Codex.exe'}]),/多个不同安装位置/);
  assert.throws(()=>selectDesktopCodexExecutable(null),/没有识别到/);
  assert.throws(()=>selectDesktopCodexExecutable([{ExecutablePath:42},{}]),/没有识别到/);
});
