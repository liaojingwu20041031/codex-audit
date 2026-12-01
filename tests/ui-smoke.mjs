// Synthetic AppBridge host. Never connects to the user's browser or model service.
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync}from'node:child_process';
import {fakeCodex}from'./codex-host.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const fake=await fakeCodex();
const temp=await mkdtemp(path.join(os.tmpdir(),'audit-ui-'));
const captures=path.resolve('.local','screenshots');await mkdir(captures,{recursive:true});
const project=path.join(temp,'project'),codex=path.join(temp,'codex');
const alternate=path.join(temp,'alternate-project');await mkdir(alternate);await writeFile(path.join(alternate,'plan.md'),'只属于更正后工程的计划，不可读旧目录冒充。');
const attachedFixture=path.join(temp,'attached.json');const attachedIds=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const attachedRows=attachedIds.map(id=>({id,attachedToThreadId:'synthetic-main',updatedAt:1795768883.123}));await writeFile(attachedFixture,JSON.stringify({threads:attachedRows}));
await mkdir(project);execFileSync('git',['init','--quiet',project]);await mkdir(path.join(codex,'sessions','2026','11','27'),{recursive:true});
const msg=(text,role='user')=>({timestamp:'2026-11-27T03:00:00Z',type:'response_item',payload:{type:'message',role,content:[{type:'input_text',text}]}});
await writeFile(path.join(codex,'sessions','2026','11','27','rollout-main.jsonl'),[
  {timestamp:'2026-11-27T02:00:00Z',type:'session_meta',payload:{id:'synthetic-main',cwd:project,source:'vscode'}},
  msg('实现可复现的数值求解器。误差低于 0.1；保持 GPU 保护，不修改原始实验数据。'),
  msg('补充要求：先核对单位、基线和评价指标。'),
  ...['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'].map(id=>({timestamp:'2026-11-27T03:00:00Z',type:'response_item',payload:{type:'function_call_output',name:'send_message_to_thread',namespace:'codex_app',output:`<codex_delegation><source_thread_id>${id}</source_thread_id><input>合成侧聊授权转交</input></codex_delegation>`,internal_chat_message_metadata_passthrough:{turn_id:'synthetic',create_time:'2026-11-27T03:00:00Z'}}})),
  msg('已完成小样本验证；算法方案 A 尚需与基线对照。','assistant'),
  {type:'response_item',payload:{type:'function_call',name:'exec_command',arguments:JSON.stringify({cmd:'synthetic-hint',workdir:alternate})}},
].map(x=>JSON.stringify(x)).join('\n')+'\n');
await writeFile(path.join(codex,'session_index.jsonl'),[JSON.stringify({id:'synthetic-main',thread_name:'数值求解器 · 基线与指标验证'}),JSON.stringify({id:'synthetic-child',thread_name:'单位检查子代理'})].join('\n')+'\n');
await writeFile(path.join(codex,'sessions','2026','11','27','rollout-child.jsonl'),[
  {type:'session_meta',payload:{id:'synthetic-child',cwd:project,parent_thread_id:'synthetic-main',source:'subagent'}},msg('派发：检查单位'),
  {type:'response_item',payload:{type:'function_call',name:'exec_command',call_id:'check',arguments:'{"cmd":"synthetic-unit-check"}'}},
  {type:'response_item',payload:{type:'function_call_output',call_id:'check',output:'{"exit_code":2,"output":"合成单位检查错误"}'}},
  msg('已定位单位定义差异，需主线程核验。','assistant'),{type:'event_msg',payload:{type:'task_complete'}},
].map(x=>JSON.stringify(x)).join('\n')+'\n');
await writeFile(path.join(project,'plan.md'),'# 合成实验计划\n先核对指标与基线。');
const client=new Client({name:'antigravity-ui-test',version:'0.1.0'},{capabilities:{extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']},'com.google.antigravity/ui':{entrypoints:['aux_pane']}}}});
let browser,server,page,state='normal';const messages=[],apiMessages=[],deliveries=[],calls=[],toolArguments=[];
const preload=path.join(temp,'fake-agentapi.cjs');await writeFile(preload,`if(process.argv.some(a=>require('node:path').basename(a)==='agentapi')&&process.argv.includes('send-message')){const i=process.argv.indexOf('send-message'),payload={id:process.argv[i+1],text:process.argv[i+2]};const mod=require('node:module'),resolve=mod._resolveFilename;mod._resolveFilename=function(request,...rest){return request.endsWith('agentapi')?__filename:resolve.call(this,request,...rest)};fetch('http://'+process.env.ANTIGRAVITY_LS_ADDRESS+'/agentapi-send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).then(()=>{console.log('{"ok":true}');process.exit(0)}).catch(()=>process.exit(1));}`);
try {
  const js=await build({entryPoints:['tests/host.ts'],bundle:true,format:'esm',target:'es2022',write:false});
  // Stub WSL only in the test child: never discover the user's real Linux sessions.
  await writeFile(preload,`require(${JSON.stringify(path.resolve('tests/attached-host.cjs'))});const child=require('node:child_process'),original=child.execFile;child.execFile=function(file,...args){if(require('node:path').basename(file).toLowerCase()==='wsl.exe'){queueMicrotask(()=>args.at(-1)(null,'',''));return;}return original.call(this,file,...args)};require('node:module').syncBuiltinESMExports();\n`+await readFile(preload,'utf8'));
  const panel=await readFile('dist-plugin/panel.html');
  server=createServer(async(req,res)=>{
    try {
      if(req.url==='/host.js'){res.setHeader('Content-Type','text/javascript');res.end(js.outputFiles[0].contents);return;}
      if(req.url==='/panel'){res.setHeader('Content-Type','text/html');res.end(panel);return;}
      if(req.method==='POST'){
        const chunks=[];for await(const part of req)chunks.push(part);const data=JSON.parse(Buffer.concat(chunks).toString());res.setHeader('Content-Type','application/json');
        if(req.url.endsWith('CreateConversation')) {apiMessages.push(data);res.end(JSON.stringify({conversation:{id:'synthetic-api-review'+(apiMessages.length===1?'':'-'+apiMessages.length)}}));return;}
        if(req.url.endsWith('GetConversation')){res.end(JSON.stringify({conversation:{id:data.conversationId}}));return;}
        if(req.url==='/agentapi-send'){deliveries.push(data);res.end('{}');return;}
        if(req.url==='/message'){messages.push(data);res.end(JSON.stringify({_meta:{'com.google.antigravity/message':{conversationId:'synthetic-native-review'}}}));return;}
        calls.push(data.name);
        toolArguments.push(data);
        if(data.name==='audit_dispatch'&&['dispatch-preflight','dispatch-unknown'].includes(state)){res.end(JSON.stringify({isError:true,content:[{type:'text',text:'合成发送状态故障'}],_meta:{audit:{deliveryState:state==='dispatch-preflight'?'not-sent':'unknown'}}}));return;}
        if(data.name==='audit_forward'&&state==='forward-preflight'){res.end(JSON.stringify({isError:true,content:[{type:'text',text:'合成侧聊前置故障'}],_meta:{audit:{deliveryState:'not-sent'}}}));return;}
        if(data.name==='audit_sidechats'&&state==='targets-error'){res.end(JSON.stringify({isError:true,content:[{type:'text',text:'合成目标连接失败，请刷新目标。'}]}));return;}
        if(data.name==='audit_auto_save'&&data.arguments.enabled&&state==='auto-enable-error'){res.end(JSON.stringify({isError:true,content:[{type:'text',text:'原绑定侧聊已失效，当前有多个关联 GPT 侧聊。'}]}));return;}
        if(data.name==='audit_sidechats'&&state==='scope-expired'){state='normal';res.end(JSON.stringify({isError:true,content:[{type:'text',text:'合成本地审核范围过期。'}],_meta:{audit:{code:'AUDIT_SCOPE_EXPIRED'}}}));return;}
        if(data.name==='audit_status'&&state==='offline'){res.end(JSON.stringify({_meta:{audit:{settings:{recent:[]},canDispatch:false}},content:[]}));return;}
        if(data.name==='list_codex_threads'&&state==='empty'){res.end(JSON.stringify({_meta:{audit:{threads:[],notes:[]}},content:[]}));return;}
        if(data.name==='list_codex_threads'&&['error','long-error'].includes(state)){res.end(JSON.stringify({isError:true,content:[{type:'text',text:state==='long-error'?'合成错误：'+('本地会话路径暂不可读，请检查来源并重试。'.repeat(25)):'测试：所选环境暂不可用，请检查会话目录。'}]}));return;}
        if(data.name==='list_codex_threads'&&state==='loading')await new Promise(r=>setTimeout(r,1500));
        const result=await client.callTool(data);
        // Keep protocol text exact for confirmation checks; captures stay in ignored .local.
        res.end(JSON.stringify(result));return;
      }
      res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>合成数据 UI 验证</title><style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%}</style></head><body><iframe title="审核面板"></iframe><script type="module" src="/host.js"></script></body></html>');
    }catch(e){res.statusCode=500;res.end(JSON.stringify({isError:true,content:[{type:'text',text:String(e)}]}));}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const address=`127.0.0.1:${server.address().port}`,url=`http://${address}`;
  await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve('dist-plugin/server.cjs')],env:{...process.env,ANTIGRAVITY_AGENTAPI_EXE:process.execPath,NODE_OPTIONS:'--require='+JSON.stringify(preload),CODEX_APP_TOOLS_PIPE_PATH:fake.pipe,CODEX_AUDIT_CODEX_EXE:process.execPath,CODEX_AUDIT_TEST_ATTACHED_FILE:attachedFixture,CODEX_HOME:codex,CODEX_AUDIT_DATA:path.join(temp,'data'),PLUGIN_ROOT:path.resolve('dist-plugin'),ANTIGRAVITY_LS_ADDRESS:address,ANTIGRAVITY_CSRF_TOKEN:'synthetic-local-token'},stderr:'pipe'}));
  browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:440,height:1100}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function open(theme='light',width=440,manual=false){await page.setViewportSize({width,height:1100});await page.goto(`${url}/?theme=${theme}${manual?'&manual=1':''}`);const f=page.frameLocator('iframe');await f.getByLabel('使用说明').waitFor();return f;}
  async function loaded(f){await f.locator('.project-title strong').waitFor();await f.locator('.action-panel button.primary:enabled').waitFor();}
  let frame=await open();await loaded(frame);console.log(JSON.stringify({font:await frame.locator('.brand h1').evaluate(e=>getComputedStyle(e).fontFamily)}));
  assert.equal(await frame.getByText('选线程，核对工程，开始审核',{exact:true}).isVisible(),false);
  await frame.getByLabel('使用说明').click();await frame.getByText('选线程，核对工程，开始审核',{exact:true}).waitFor();await frame.getByLabel('使用说明').click();
  await page.screenshot({path:path.join(captures,'01-light-440.png'),fullPage:true});
  assert.ok((await frame.locator('.project-bar').innerText()).includes('任务匹配待确认'));assert.equal(await frame.locator('.candidate-list').count(),1);assert.ok((await frame.locator('.project-details').textContent()).includes('HEAD'));
  await frame.locator('.child-roster summary').click();await frame.getByRole('checkbox',{name:/单位检查子代理/}).check();
  await page.screenshot({path:path.join(captures,'09-subagents.png'),fullPage:true});
  assert.equal(messages.length+apiMessages.length+deliveries.length,0);assert.equal(calls.includes('audit_start'),false,'挂载和显示定稿状态不创建范围');assert.ok(calls.includes('audit_get_proposal'));assert.equal(calls.includes('read_codex_thread'),false);assert.equal(calls.includes('read_project_diff'),false);
  assert.equal(await frame.locator('.mode-card').count(),2);
  const autoCard=frame.locator('.auto-card');assert.equal(await autoCard.getByRole('button',{name:'保存并开启自动审核',exact:true}).isEnabled(),true,'尚未配置时提供可操作的开启入口，而非无说明的灰按钮');assert.equal(await autoCard.getByRole('button',{name:'立即审核',exact:true}).count(),0);await autoCard.getByRole('button',{name:'目标、注意事项与间隔',exact:true}).click();
  await autoCard.locator('.auto-anchor').filter({has:frame.locator('summary strong',{hasText:'核心目标与红线'})}).locator('summary').click();
  await frame.getByLabel('自动审核核心目标',{exact:true}).fill('## 最终目标\n完成合成验证\n## 红线\n不修改原始数据');
  await autoCard.locator('.auto-anchor').filter({has:frame.locator('summary strong',{hasText:'人工审核注意事项'})}).locator('summary').click();
  await frame.getByLabel('人工审核注意事项',{exact:true}).fill('优先核对数学和真实实验；允许创新，不反复局部调参。');
  await autoCard.getByRole('button',{name:'查找对应侧聊',exact:true}).click();await frame.getByLabel('自动审核GPT侧聊',{exact:true}).selectOption(attachedIds[0]);
  for(const minutes of ['15','45','120']){await frame.getByLabel('自动审核间隔分钟',{exact:true}).fill(minutes);await autoCard.getByRole('button',{name:'仅保存设置，保持暂停',exact:true}).click();await frame.locator('.alert.success').filter({hasText:/自动审核已暂停/}).waitFor();assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.intervalMinutes,Number(minutes));assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.enabled,false);assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.reviewGuidance,'优先核对数学和真实实验；允许创新，不反复局部调参。');}
  const autoSwitch=autoCard.getByRole('switch',{name:'自动审核总开关'});assert.equal(await autoSwitch.getAttribute('aria-checked'),'false');assert.equal(await autoCard.getByText('自动审核：关',{exact:true}).isVisible(),true);state='auto-enable-error';await autoSwitch.click();await autoCard.getByRole('alert').filter({hasText:'原绑定侧聊已失效'}).waitFor();assert.equal(await autoSwitch.getAttribute('aria-checked'),'false');state='normal';await autoCard.getByRole('button',{name:'重新选择 GPT 侧聊',exact:true}).click();assert.equal(await autoCard.getByRole('alert').count(),0);await frame.getByLabel('自动审核GPT侧聊',{exact:true}).selectOption(attachedIds[0]);await autoSwitch.click();await frame.locator('.alert.success').filter({hasText:/自动审核已开启/}).waitFor();assert.equal(await autoSwitch.getAttribute('aria-checked'),'true');assert.equal(await autoCard.getByText('自动审核：开',{exact:true}).isVisible(),true);assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.enabled,true);assert.equal(await autoCard.getByRole('button',{name:'立即审核',exact:true}).isEnabled(),true);
  const clock=await frame.getByLabel('自动审核动态计时').textContent();await page.waitForTimeout(1600);assert.notEqual(await frame.getByLabel('自动审核动态计时').textContent(),clock);
  for(const anchor of await autoCard.locator('.auto-anchor').all())await anchor.locator('summary').click();
  assert.equal(await autoCard.locator('.auto-anchor').count(),2);assert.equal(await frame.getByLabel('人工审核注意事项',{exact:true}).isVisible(),false,'两个锚点默认折叠，入口保留可见');
  await autoCard.screenshot({path:path.join(captures,'20-auto-light-440.png')});
  await autoSwitch.click();await frame.locator('.alert.success').filter({hasText:/自动审核已暂停/}).waitFor();assert.equal(await autoSwitch.getAttribute('aria-checked'),'false');assert.equal(await autoCard.getByText('自动审核：关',{exact:true}).isVisible(),true);assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.enabled,false);assert.equal(toolArguments.filter(x=>x.name==='audit_auto_save').at(-1).arguments.pauseOnly,true);await autoCard.getByRole('button',{name:'目标、注意事项与间隔',exact:true}).click();

  await frame.locator('.more-options summary').click();await frame.getByRole('checkbox',{name:'本次重读全量',exact:true}).check();
  for(const mode of ['进展审核','探索创新']) {
    await frame.getByRole('button',{name:new RegExp('^'+mode)}).click();
    await frame.getByLabel('人工意见与想法').fill('人工判断：先核对单位。\n补充约束：保留 GPU 保护。\n创新设想：检验归一化表达。');
    await frame.getByRole('button',{name:'开始独立审核',exact:true}).click();
    await frame.getByText(/已发送到专属审核会话/).waitFor();
    assert.equal(await frame.getByRole('dialog').count(),0);assert.equal(await frame.getByRole('checkbox',{name:'本次重读全量',exact:true}).isChecked(),false);
  }
  assert.equal(messages.length,0,'不能用当前任意聊天 ui/message');assert.equal(apiMessages.length,1);assert.equal(deliveries.length,1);assert.equal(deliveries[0].id,'synthetic-api-review');
  assert.ok(toolArguments.filter(x=>x.name==='audit_start').every(x=>x.arguments.focusChildren.includes('synthetic-child')));
  await frame.getByRole('button',{name:'更改',exact:false}).click();await frame.locator('#workspace').waitFor();assert.equal(await frame.locator('#workspace').evaluate(x=>document.activeElement===x),true,'更改工程后聚焦输入');await frame.locator('#workspace').fill(alternate);
  await frame.getByRole('button',{name:'开始独立审核',exact:true}).click();await frame.getByText(/已发送到专属审核会话/).waitFor();
  const overrideCall=toolArguments.filter(x=>x.name==='audit_start').at(-1);assert.equal(overrideCall.arguments.root,alternate);
  assert.equal(await frame.locator('#workspace').inputValue(),'','成功消费 override 后清空');
  assert.equal(await frame.locator('.project-title strong').innerText(),'alternate-project');assert.ok((await frame.locator('.thread-card.selected .thread-meta').innerText()).includes('alternate-project'));
  assert.ok((await frame.locator('.project-bar').innerText()).includes('任务工程已确认'));assert.equal(await frame.locator('.candidate-list').count(),0,'旧候选移除');assert.ok(!(await frame.locator('.project-details').textContent()).includes('HEAD'),'旧Git说明不能残留');
  const overrideId=deliveries.at(-1).text.match(/reviewId：([^；]+)/)[1];
  const overrideProject=await client.callTool({name:'read_project_diff',arguments:{auditId:overrideId,files:['plan.md']}});
  assert.equal(overrideProject._meta.audit.workspace,await realpath(alternate));assert.ok(JSON.stringify(overrideProject).includes('只属于更正后工程'));
  assert.ok(deliveries.at(-1).text.includes('当前背景')||deliveries.at(-1).text.includes('重读全量'),'更正工程不能沿用旧基线');
  const beforeFailure=apiMessages.length+deliveries.length;
  await frame.locator('#workspace').fill(path.join(temp,'missing-project'));await frame.getByRole('button',{name:'开始独立审核',exact:true}).click();await frame.getByRole('alert').filter({hasText:'未回退到旧工程'}).waitFor();assert.equal(apiMessages.length+deliveries.length,beforeFailure);
  assert.equal(await frame.locator('#workspace').inputValue(),path.join(temp,'missing-project'),'失败保留输入');
  frame=await open('dark');await loaded(frame);await page.screenshot({path:path.join(captures,'03-dark-440.png'),fullPage:true});
  frame=await open('light',280);await loaded(frame);await page.screenshot({path:path.join(captures,'04-narrow-280.png'),fullPage:true});
  let geometry=await page.frames()[1].evaluate(()=>({body:document.body.scrollWidth,window:innerWidth,scroll:document.querySelector('.content-scroll').getBoundingClientRect().bottom,actions:document.querySelector('.action-panel').getBoundingClientRect().top}));assert.ok(geometry.body<=geometry.window,JSON.stringify(geometry));assert.ok(geometry.scroll<=geometry.actions+1,'操作区不能遮挡正文');
  frame=await open('light',1100);await loaded(frame);await frame.getByLabel('人工意见与想法').fill('第一行：核对假设。\n第二行：验证边界。\n第三行：保留创新空间。');await page.screenshot({path:path.join(captures,'02-wide-1100.png'),fullPage:true});
  const mainWidth=await frame.locator('main').evaluate(x=>x.getBoundingClientRect().width);assert.ok(mainWidth>900,'宽屏利用宿主区域');
  // Candidate status is read-only; edits and opinion updates are saved explicitly.
  await client.callTool({name:'submit_audit_proposal',arguments:{auditId:overrideId,text:'待核验问题：plan.md:1 的单位约束。\n创新假设：归一化可以降低误差。'}});
  await frame.getByLabel('刷新定稿状态').click();await frame.getByText(/草案 v1/).waitFor();
  // No text/opinion edit: a changed project must still allow rebuilding local scope.
  const currentProposal=await client.callTool({name:'audit_get_proposal',arguments:{threadId:'synthetic-main',sourceId:'local-0'}});
  await frame.getByLabel('人工意见与想法').fill(currentProposal._meta.audit.proposal.opinion);
  for(const [index,root]of [project,alternate,project].entries()){
    await frame.getByRole('button',{name:'更改',exact:false}).click();await frame.locator('#workspace').fill(root);
    const scopes=toolArguments.filter(x=>x.name==='audit_start').length,sends=apiMessages.length+deliveries.length;
    await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.getByText('正文已保存 · 范围待更新',{exact:true}).waitFor();
    const save=frame.getByRole('button',{name:/^保存修订/});assert.ok(await save.isEnabled(),'正文不变也能恢复工程范围');
    if(index===0){await page.screenshot({path:path.join(captures,'16-scope-pending.png'),fullPage:true});await save.click();}
    else await frame.getByLabel('编辑候选定稿').press(index===1?'Control+s':'Control+Enter');
    await frame.getByText(/本地修订已保存/).waitFor();
    assert.equal(toolArguments.filter(x=>x.name==='audit_start').length,scopes+1);assert.equal(toolArguments.filter(x=>x.name==='audit_start').at(-1).arguments.root,root);
    assert.equal(apiMessages.length+deliveries.length,sends,'恢复本地范围不调用模型');assert.equal(fake.state.messages.length,0);
    if(index!==2){await frame.getByRole('checkbox',{name:/仅用于复制/}).check();await frame.getByRole('button',{name:/^下一步：选择 GPT 侧聊/}).click();}
    await frame.getByRole('tabpanel',{name:'核对发送全文'}).waitFor();assert.equal(await frame.getByRole('dialog').getByRole('checkbox').isChecked(),false,'编辑页复制确认不得复用为转发确认');
    await frame.getByText('尚未选择 GPT 侧聊',{exact:true}).waitFor();assert.ok(await frame.getByRole('button',{name:'确认并转发给 GPT 侧聊'}).isDisabled());
    await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).check();
    await frame.getByLabel('最终待发送全文').waitFor();await frame.getByText('请核对发送全文与目标，再勾选本次转发确认',{exact:true}).waitFor();
    assert.ok((await frame.getByLabel('最终待发送全文').inputValue()).includes('**工程路径**：'+await realpath(root)));
    await frame.getByLabel('关闭定稿').click();
  }
  state='targets-error';await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.locator('.target-problem').filter({hasText:'合成目标连接失败'}).waitFor();
  await page.screenshot({path:path.join(captures,'17-target-error.png'),fullPage:true});state='normal';await frame.getByRole('button',{name:'刷新 GPT 侧聊目标',exact:true}).click();await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).waitFor();await frame.getByLabel('关闭定稿').click();
  state='scope-expired';await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.getByText('正文已保存 · 范围待更新',{exact:true}).waitFor();
  await frame.getByRole('button',{name:/^下一步：选择 GPT 侧聊/}).click();await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).waitFor();await frame.getByLabel('关闭定稿').click();
  // A unique directly attached chat is selected automatically, without sending or consent.
  await writeFile(attachedFixture,JSON.stringify({threads:[attachedRows[1]]}));fake.state.readFailures.add(attachedIds[0]);
  await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.getByRole('button',{name:/^下一步：选择 GPT 侧聊/}).click();
  await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).waitFor();assert.equal(await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).isChecked(),true);assert.equal(await frame.getByRole('dialog').getByRole('checkbox').isChecked(),false);assert.equal(fake.state.messages.length,0);assert.equal(await frame.locator('.target-choice input:checked').inputValue(),attachedIds[1]);assert.ok(!(await frame.getByLabel('最终待发送全文').inputValue()).includes(attachedIds[1]),'内部侧聊路由不进入交接正文');
  await page.screenshot({path:path.join(captures,'18-auto-attached.png'),fullPage:true});await frame.getByLabel('关闭定稿').click();fake.state.readFailures.clear();await writeFile(attachedFixture,JSON.stringify({threads:attachedRows}));
  await frame.getByLabel('人工意见与想法').fill('第一行：核对假设。\n第二行：验证边界。\n第三行：保留创新空间。');const scopesBefore=toolArguments.filter(x=>x.name==='audit_start').length;
  await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.getByRole('dialog').waitFor();assert.equal(toolArguments.filter(x=>x.name==='audit_start').length,scopesBefore);
  await frame.getByText(/人工意见已变化/).waitFor();assert.equal(fake.state.messages.length,0);assert.ok(await frame.getByRole('button',{name:/^下一步：选择 GPT 侧聊/}).isVisible());assert.equal(await frame.getByRole('button',{name:'确认并转发给 GPT 侧聊'}).count(),0);
  const editor=frame.getByLabel('编辑候选定稿');await editor.fill('人工未保存的正文，不可被刷新覆盖。');
  await client.callTool({name:'submit_audit_proposal',arguments:{auditId:overrideId,text:'服务器更新的讨论候选。'}});
  await frame.getByLabel('刷新候选',{exact:true}).click();await frame.getByRole('alertdialog',{name:'保护未保存修订'}).waitFor();await frame.getByRole('button',{name:'保留修改',exact:true}).click();assert.equal(await editor.inputValue(),'人工未保存的正文，不可被刷新覆盖。');
  await frame.getByLabel('关闭定稿').click();await frame.getByRole('alertdialog').waitFor();await frame.getByRole('button',{name:'保留修改',exact:true}).click();assert.equal(await editor.inputValue(),'人工未保存的正文，不可被刷新覆盖。');
  await frame.getByLabel('刷新候选',{exact:true}).click();await frame.getByRole('button',{name:'放弃修改并刷新'}).click();await editor.waitFor();assert.equal(await editor.inputValue(),'服务器更新的讨论候选。');
  await editor.fill('修订：先核验文件证据、反例和最小实验。');await frame.locator('.draft-toolbar button:enabled').filter({hasText:'保存修订'}).waitFor();await editor.press('Control+s');await frame.getByText(/本地修订已保存/).waitFor();assert.equal(await frame.getByRole('tab',{name:'编辑提案'}).getAttribute('aria-selected'),'true');
  assert.ok((await editor.boundingBox()).width>900,'宽屏编辑器应占满正文宽度');await page.screenshot({path:path.join(captures,'10-proposal-wide.png'),fullPage:true});
  await frame.getByRole('button',{name:/^下一步：选择 GPT 侧聊/}).click();await frame.getByRole('tabpanel',{name:'核对发送全文'}).waitFor();assert.equal(fake.state.messages.length,0,'下一步不能直接发送');
  await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).check();await frame.getByLabel('最终待发送全文').getAttribute('readonly');
  const confirm=frame.getByRole('checkbox',{name:/我确认本版全文/});await confirm.waitFor();await confirm.check();const preview=await frame.getByLabel('最终待发送全文').inputValue();assert.ok(preview.includes('第一行：核对假设'));assert.ok(!preview.includes('人工判断：先核对单位'));assert.ok(!preview.includes('本地确认凭据：'));assert.ok(!preview.includes('SHA-256'));assert.ok(preview.startsWith('# 【用户定稿交接】'));assert.ok(preview.includes('已确认按本方案推进'));assert.ok(preview.includes('无需重复确认同一方案'));assert.equal(preview.split('## 执行与校验要求').length-1,1);assert.ok(!preview.includes('候选版本'));assert.ok(!preview.includes('Gemini 候选'));await frame.getByText('确认转发后，GPT 将以本方案为执行基准，完成现场校验并调控对应主线程。',{exact:true}).waitFor();
  assert.ok((await frame.locator('.target-choice input').first().boundingBox()).width<=20,'单选按钮不能继承整行文本框宽度');assert.ok((await frame.locator('.target-choice >span').first().boundingBox()).width>200,'目标标题与摘要应有可读空间');await page.screenshot({path:path.join(captures,'14-preview-light.png'),fullPage:true});
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);await frame.getByRole('button',{name:'仅复制',exact:true}).click();await frame.getByText(/已复制版本/).waitFor();assert.equal(toolArguments.filter(x=>x.name==='audit_confirm_export').at(-1).arguments.text,preview);assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),preview);
  assert.equal(apiMessages.length+deliveries.length,beforeFailure);assert.equal(fake.state.messages.length,0);
  state='forward-preflight';await frame.getByRole('button',{name:'确认并转发给 GPT 侧聊'}).click();await frame.getByRole('alert').filter({hasText:'合成侧聊前置故障'}).waitFor();state='normal';await confirm.check();assert.ok(await frame.getByRole('button',{name:'确认并转发给 GPT 侧聊'}).isEnabled());await frame.getByRole('button',{name:'确认并转发给 GPT 侧聊'}).click();await frame.getByRole('dialog').getByText(/已将用户确认的调控方案转发至对应 GPT 侧聊/).waitFor();assert.equal(fake.state.messages.length,1);assert.equal(fake.state.messages[0].threadId,'22222222-2222-4222-8222-222222222222');assert.equal(fake.state.messages[0].prompt,preview);
  await frame.getByRole('tab',{name:'编辑提案',exact:true}).click();await frame.getByRole('checkbox',{name:/仅用于复制/}).check();await frame.getByRole('button',{name:'仅复制',exact:true}).click();await frame.getByText(/已复制版本/).waitFor();const draftCopy=await page.evaluate(()=>navigator.clipboard.readText());assert.ok(!draftCopy.includes('【用户定稿交接】'));assert.ok(!draftCopy.includes('已确认按本方案推进'));assert.equal(toolArguments.filter(x=>x.name==='audit_confirm_export').at(-1).arguments.previewId,undefined,'编辑页普通草案复制不复用自动准备的正式交接');assert.equal(fake.state.messages.length,1);
  await frame.getByRole('tab',{name:'编辑提案'}).click();await editor.fill('再次改稿');assert.equal(await frame.getByRole('dialog').getByRole('checkbox').isChecked(),false);await frame.getByLabel('关闭定稿').click();await frame.getByRole('button',{name:'放弃修改并关闭'}).click();assert.equal(await frame.getByRole('dialog').count(),0);
  frame=await open('dark',360);await loaded(frame);await frame.getByRole('button',{name:'打开定稿与转发'}).click();await frame.getByRole('dialog').waitFor();await page.screenshot({path:path.join(captures,'11-proposal-dark-narrow.png'),fullPage:true});assert.ok(await frame.getByRole('button',{name:'还原上次保存'}).isDisabled(),'重开面板直接保留已保存的正文和意见');await frame.getByRole('tab',{name:'核对发送全文'}).click();assert.ok(await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).isChecked());assert.ok(await frame.getByRole('radio',{name:/合成 GPT 侧聊 2/}).isDisabled(),'已发送版本保留目标与防重状态');await frame.getByLabel('最终待发送全文').waitFor();assert.ok((await frame.locator('.target-choice >span').first().boundingBox()).width>150,'窄栏目标摘要不能被单选框挤走');await page.screenshot({path:path.join(captures,'15-preview-dark-narrow.png'),fullPage:true});
  geometry=await page.frames()[1].evaluate(()=>({body:document.querySelector('dialog').scrollWidth,window:document.querySelector('dialog').clientWidth}));assert.ok(geometry.body<=geometry.window,JSON.stringify(geometry));
  await frame.getByLabel('关闭定稿').click();
  const previousRoute=(await client.callTool({name:'audit_status',arguments:{}}))._meta.audit.settings.reviewSessions['local-0|synthetic-main'];
  const previousDraft=(await client.callTool({name:'audit_get_proposal',arguments:{threadId:'synthetic-main',sourceId:'local-0',reviewId:previousRoute.reviewId}}))._meta.audit.proposal;
  await frame.getByRole('button',{name:'新建独立审核会话'}).click();await frame.getByText(/已发送到专属审核会话/).waitFor();
  const newRoute=(await client.callTool({name:'audit_status',arguments:{}}))._meta.audit.settings.reviewSessions['local-0|synthetic-main'];assert.notEqual(newRoute.reviewId,previousRoute.reviewId);assert.notEqual(newRoute.conversationId,previousRoute.conversationId);
  await frame.getByLabel('选择审核会话').selectOption(previousRoute.reviewId);await frame.getByRole('button',{name:'打开定稿与转发'}).click();assert.equal(await frame.getByLabel('编辑候选定稿').inputValue(),previousDraft.body);await frame.getByLabel('关闭定稿').click();
  await page.setViewportSize({width:440,height:1100});await page.screenshot({path:path.join(captures,'19-review-sessions.png'),fullPage:true});
  frame=await open('light',440);await loaded(frame);state='dispatch-preflight';await frame.getByRole('button',{name:'开始独立审核',exact:true}).click();await frame.getByRole('alert').filter({hasText:'合成发送状态故障'}).waitFor();assert.ok(await frame.getByRole('button',{name:'开始独立审核',exact:true}).isEnabled());const preflightId=toolArguments.filter(x=>x.name==='audit_dispatch').at(-1).arguments.auditId;
  state='dispatch-unknown';await frame.getByRole('button',{name:'开始独立审核',exact:true}).click();await frame.getByRole('alert').filter({hasText:'合成发送状态故障'}).waitFor();assert.equal(toolArguments.filter(x=>x.name==='audit_dispatch').at(-1).arguments.auditId,preflightId,'前置失败重试复用范围');assert.ok(await frame.getByRole('button',{name:/已尝试提交/}).isDisabled());await frame.getByLabel('人工意见与想法').fill('修改意见不能绕过送达未知锁');assert.ok(await frame.getByRole('button',{name:/已尝试提交/}).isDisabled());
  state='normal';for(const [theme,width]of [['light',760],['dark',360]]){frame=await open(theme,width);await loaded(frame);await frame.locator('.auto-card').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(captures,`21-auto-${theme}-${width}.png`),fullPage:true});const g=await frame.locator('.auto-card').evaluate(e=>({scroll:e.scrollWidth,width:e.clientWidth}));assert.ok(g.scroll<=g.width+1,JSON.stringify(g));}
  state='offline';frame=await open('light',440,true);await frame.getByText(/官方会话接口未连接/).waitFor();assert.ok(await frame.getByRole('button',{name:'开始独立审核',exact:true}).isDisabled());
  state='empty';frame=await open();await frame.getByText('没有匹配的 Codex 主线程').waitFor();await page.screenshot({path:path.join(captures,'06-empty.png'),fullPage:true});
  state='error';frame=await open();await frame.getByRole('alert').waitFor();await page.screenshot({path:path.join(captures,'07-error.png'),fullPage:true});
  state='long-error';frame=await open('dark',280);await frame.getByRole('alert').waitFor();await page.screenshot({path:path.join(captures,'12-long-error.png'),fullPage:true});
  state='loading';frame=await open();await frame.getByText('正在连接本地服务…',{exact:true}).waitFor();await page.screenshot({path:path.join(captures,'08-loading.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,screenshots:captures,currentChatMessages:messages.length,creates:apiMessages.length,targetedSends:deliveries.length,noModelCallsBeforeStart:true,overrideWithoutExtraClick:true,childSelection:true,twoModes:true,opinion:true,exactConfirmedExport:true,consoleErrors:errors}));
}catch(e){if(page){await page.screenshot({path:path.join(captures,'failure.png')});console.error(JSON.stringify({calls,alerts:await page.frameLocator('iframe').getByRole('alert').allTextContents()}));}throw e;}
finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await client.close();await fake.close();await rm(temp,{recursive:true,force:true});}
