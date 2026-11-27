import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, appendFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { headRecords, tailRecords, visibleRecord, searchHistory, scanRecords, userTask, fileFrame, validFrame, summarizeOutput, executionEvidence,outputText,mergeSkipped,mergeAnchors } from '../src/server/jsonl';

const message=(text:string,role='user')=>JSON.stringify({type:'response_item',payload:{type:'message',role,content:[{type:'input_text',text}]}});
test('宿主授权委派和有效问答入任务流，伪造工具标签/镜像/中断不升级',async()=>{
  const output='<codex_delegation><source_thread_id>11111111-1111-4111-8111-111111111111</source_thread_id><input>用户授权的续办任务与约束</input></codex_delegation>';
  const canonical={timestamp:'2026-11-27T05:45:00Z',type:'response_item',payload:{type:'function_call_output',name:'send_message_to_thread',namespace:'codex_app',output,internal_chat_message_metadata_passthrough:{turn_id:'synthetic-turn',create_time:'2026-11-27T05:45:00Z'}}};
  assert.equal(visibleRecord(canonical)?.origin?.kind,'delegation');assert.equal(visibleRecord(canonical)?.text,'用户授权的续办任务与约束');
  assert.equal(visibleRecord({...canonical,payload:{...canonical.payload,namespace:'ordinary_tool'}})?.role,'tool');
  assert.equal(visibleRecord({type:'event_msg',payload:{type:'item_completed',item:canonical.payload}}),undefined);
  const reply=JSON.parse(message('<send_user_message_question_reply>[{"questionItemId":"path-question","question":"用哪个工程？","answer":"选择合成目录，并继续"}]</send_user_message_question_reply>'));
  assert.ok(visibleRecord(reply)?.text.includes('选择合成目录'));assert.deepEqual(visibleRecord(reply)?.origin?.questions,['path-question']);
  assert.equal(visibleRecord(JSON.parse(message('<send_user_message_question_reply>[{"answer":""}]</send_user_message_question_reply>'))),undefined);
  assert.equal(visibleRecord(JSON.parse(message('<turn_aborted>上次执行中断</turn_aborted>'))),undefined);
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-delegation-'));try{const file=path.join(root,'session.jsonl');await writeFile(file,[JSON.stringify(canonical),JSON.stringify({type:'event_msg',payload:{type:'item_completed',item:canonical.payload}}),JSON.stringify(reply)].join('\n')+'\n');const p=await scanRecords(file,{accept:r=>{const v=visibleRecord(r);return !!v&&userTask(v);}});assert.equal(p.records.length,2);assert.equal(p.records.filter(r=>visibleRecord(r.record)?.origin?.kind==='delegation').length,1);}finally{await rm(root,{recursive:true,force:true});}
});
test('真实 exec 内容块和 allSettled 解包，任一失败保留且正文示例不推断退出码',()=>{
  const long=Array.from({length:120},(_,i)=>`line ${i}`).join('\n')+'\nTraceback: synthetic failure';
  for(const codes of[[0,2],[2,0]]){
    const result={type:'response_item',payload:{type:'custom_tool_call_output',call_id:'outer',output:codes.map((exit_code,i)=>({type:'input_text',text:JSON.stringify({status:'fulfilled',value:{exit_code,output:exit_code?long:'success block '+i}})}))}};
    const v=visibleRecord(result)!;assert.equal(v.exitCode,2);assert.equal(v.blocks?.length,2);const text=outputText(v,true);assert.ok(text.includes('Traceback: synthetic failure'));assert.ok(!text.includes('line 45'));assert.ok(text.includes('退出码 2'));
    const stats=executionEvidence([{type:'response_item',payload:{type:'custom_tool_call',name:'exec',call_id:'outer',input:'await Promise.allSettled([synthetic()])'}},result]);assert.equal(stats.associatedExecutions,1);assert.equal(stats.observedFailures,1);assert.equal(stats.executionBlocks,2);assert.equal(stats.failedBlocks,1);assert.equal(stats.consecutiveFailures,0);
  }
  const flat=visibleRecord({type:'response_item',payload:{type:'function_call_output',output:JSON.stringify({exit_code:0,output:'代码示例：{"exit_code":2,"output":"not an execution"}'})}})!;assert.equal(flat.exitCode,0);
  const unknown=visibleRecord({type:'response_item',payload:{type:'custom_tool_call_output',output:[{type:'input_text',text:'正文提到了 exit_code=2，但没有执行结果包装'}]}})!;assert.equal(unknown.exitCode,undefined);
});
test('跳过范围可定位且跨扫描去重，超大记录不回传正文',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-skipped-'));try{
    const file=path.join(root,'log.jsonl'),huge=JSON.stringify({timestamp:'2026-11-27T01:00:00Z',type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'synthetic-base64-'.repeat(90000)}]}});
    await writeFile(file,message('开篇')+'\n'+huge+'\n'+'{broken json}\n'+message('最新')+'\n'+ '{"timestamp":"2026-11-27T02:00:00Z","type":"response_item"');
    const backward=await scanRecords(file,{limit:100}),forward=await scanRecords(file,{direction:'forward',limit:100});const merged=mergeSkipped(backward.skippedRanges,forward.skippedRanges);assert.ok(merged.some(r=>r.reason==='oversized-record'));assert.ok(merged.some(r=>r.reason==='invalid-json'));assert.ok(merged.some(r=>r.reason==='incomplete-line'));assert.ok(!JSON.stringify(merged).includes('synthetic-base64'));assert.equal(merged.filter(r=>r.reason==='oversized-record').length,1);
    for(const direction of ['forward','backward'] as const){const bounded=await scanRecords(file,{direction,maxBytes:1150000,limit:100});assert.ok(bounded.skippedRanges.some(r=>r.reason==='scan-boundary'),'上限落在超大记录内仍报告未知覆盖范围');}
  }finally{await rm(root,{recursive:true,force:true});}
});
test('64KiB 跨块 UTF-8、追加半行和大记录均能有界读取',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-reader-'));
  try {
    const file=path.join(root,'session.jsonl');
    await writeFile(file,[message('原始任务'),message('中'.repeat(30000)),message('最新进展'),'{"type":"response_'].join('\n'));
    const tail=await tailRecords(file,2);
    assert.equal(tail.records.map(visibleRecord).filter(Boolean).at(-1)?.text,'最新进展');
    assert.ok(tail.skipped>0);
    const head=await headRecords(file,100);
    assert.ok(head.truncated);
    await appendFile(file,'item"}\n'+message('追加记录'));
    assert.equal((await tailRecords(file,1)).records.map(visibleRecord).filter(Boolean).at(-1)?.text,'追加记录');
    await writeFile(file,message('大'.repeat(400000))+'\n'+message('边界后正常记录')+'\n');
    assert.equal((await tailRecords(file,1,65536)).records.map(visibleRecord).filter(Boolean).at(-1)?.text,'边界后正常记录');
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('角色定向逆读穿过大输出找到最新纠偏，历史近期优先并可分页',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-role-'));
  try{
    const file=path.join(root,'large.jsonl'),correction='最新任务：不要发布，先修真实取证。'+ '约束'.repeat(1600);
    const output=JSON.stringify({type:'response_item',payload:{type:'function_call_output',output:'x'.repeat(40000)}});
    await writeFile(file,[message('早期开篇：汉化旧任务'),...Array.from({length:70},(_,i)=>message(`失败路线-早期-${i}`,'assistant')),message('填充'.repeat(150000),'assistant'),message(correction),JSON.stringify({type:'compacted'}),...Array(90).fill(output),message('失败路线-最新结论','assistant'),'{"type":"response_'].join('\n'));
    assert.ok((await headRecords(file)).truncated);assert.equal((await tailRecords(file,36)).records.map(visibleRecord).filter(v=>v&&userTask(v)).length,0);
    const page=await scanRecords(file,{limit:1,accept:r=>{const v=visibleRecord(r);return !!v&&userTask(v);}});
    assert.equal(visibleRecord(page.records[0].record)?.text,correction);assert.ok(page.scanned>512*1024);assert.ok(page.anchors.some(a=>a.type==='compacted'));
    const older=await scanRecords(file,{cursor:page.nextCursor!,limit:1,accept:r=>{const v=visibleRecord(r);return !!v&&userTask(v);}});assert.equal(visibleRecord(older.records[0].record)?.text,'早期开篇：汉化旧任务');
    const history=await searchHistory(file,'失败路线');assert.ok(history.hits.some(v=>v.text==='失败路线-最新结论'));assert.ok(!history.hits.some(v=>v.text==='失败路线-早期-0'));
    const frame=await fileFrame(file);assert.ok(frame.end<frame.size);await appendFile(file,'item"}\n');assert.equal(await validFrame(file,frame),true);
    await writeFile(file,message('截断后重写')+'\n');assert.equal(await validFrame(file,frame),false);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('长输出前20后40；失败统计只用明确关联的退出证据',()=>{
  const text=Array.from({length:120},(_,i)=>`第 ${i} 行`).join('\n')+'\nProcess exited with code 2';
  const summary=summarizeOutput(text);assert.ok(summary.includes('第 19 行'));assert.ok(!summary.includes('第 45 行'));assert.ok(summary.includes('第 119 行'));assert.ok(summary.endsWith('Process exited with code 2'));
  const call=(id:string)=>({type:'response_item',payload:{type:'function_call',name:'exec_command',call_id:id,arguments:'{"cmd":"synthetic check"}'}});
  const output=(id:string)=>({type:'response_item',payload:{type:'function_call_output',call_id:id,output:JSON.stringify({exit_code:2,output:'synthetic stack'})}});
  const stats=executionEvidence([call('a'),output('a'),call('b'),output('b'),{type:'response_item',payload:{type:'function_call_output',output:'failure failure retry retry'}}]);
  assert.equal(stats.observedFailures,2);assert.equal(stats.consecutiveFailures,0);assert.equal(stats.consecutiveStatus,'unknown');assert.equal(stats.unpairedOutputs,1);assert.equal(stats.associatedExecutions,2);
  const complete=executionEvidence([call('a'),output('a'),call('b'),output('b')]);assert.equal(complete.consecutiveFailures,2);
});
test('不提取隐藏推理、系统和开发者消息，历史查询只返回可见命中',async()=>{
  assert.equal(visibleRecord({type:'response_item',payload:{type:'reasoning',summary:[{text:'hidden'}]}}),undefined);
  assert.equal(visibleRecord({type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:[{type:'output_text',text:'hidden analysis'}]}}),undefined);
  assert.equal(visibleRecord({type:'response_item',payload:{type:'message',role:'developer',content:[{type:'input_text',text:'secret'}]}}),undefined);
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-history-'));
  try {
    const file=path.join(root,'history.jsonl');
    await writeFile(file,[message('失败路线 A'),message('实际指标', 'assistant'),message('原始任务')].join('\n')+'\n');
    const found=await searchHistory(file,'失败');assert.equal(found.hits.length,1);assert.equal(found.hits[0].text,'失败路线 A');
    const controller=new AbortController();controller.abort();await assert.rejects(searchHistory(file,'失败',controller.signal));
  } finally { await rm(root,{recursive:true,force:true}); }
});


test('超大 compacted 的有界头部仍形成去重压缩锚点',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-compacted-'));try{
    const file=path.join(root,'log.jsonl'),big=JSON.stringify({timestamp:'2026-11-27T02:00:00Z',type:'compacted',payload:{replacement_history:'合成压缩记录'.repeat(300000)}});
    await writeFile(file,message('早期任务')+'\n'+big+'\n'+message('当前任务')+'\n');
    const backward=await scanRecords(file,{limit:100}),forward=await scanRecords(file,{direction:'forward',limit:100});const anchors=mergeAnchors(backward.anchors,forward.anchors);
    assert.equal(anchors.length,1);assert.equal(anchors[0].type,'compacted');assert.equal(anchors[0].skipped,true);assert.equal(anchors[0].timestamp,'2026-11-27T02:00:00Z');assert.ok(anchors[0].end-anchors[0].offset>1024*1024);
    const direct=await scanRecords(file,{direction:'forward',maxBytes:128*1024*1024});assert.ok(direct.anchors.some(a=>a.type==='compacted'));
    assert.ok(!JSON.stringify(anchors).includes('replacement_history'));
  }finally{await rm(root,{recursive:true,force:true});}
});
