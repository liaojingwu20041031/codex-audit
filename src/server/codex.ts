import net from 'node:net';
import {readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {getAudit} from './audit';
import {getThread,proposalDelivery,saveProposalDelivery} from './sessions';
import {scanRecords,visibleRecord} from './jsonl';
import {redact} from './privacy';
import {prepareHandoff,checkHandoff}from'./proposal';
import {isoTime,type DeliveryState}from'../shared';
import {listAttachedSidechats}from'./attached';

// The installed Codex App Tools uses length-prefixed native IPC, not MCP stdio.
// shortcut: Windows Desktop pipe discovery; other hosts need a supplied official pipe.
async function pipes(){
  const supplied=process.env.CODEX_APP_TOOLS_PIPE_PATH;
  if(supplied){if(process.platform==='win32'&&!/^\\\\\.\\pipe\\codex-app-tools-[0-9a-f-]{36}$/i.test(supplied))throw new Error('只连接本机 Codex App Tools 命名管道。');return [supplied];}
  if(process.platform!=='win32')return [];
  const found=(await readdir('\\\\.\\pipe\\')).filter(n=>/^codex-app-tools-[0-9a-f-]{36}$/i.test(n));
  return found.map(n=>'\\\\.\\pipe\\'+n);
}
async function nativeRequest(pipe:string,method:'tools/list'|'tools/call',params:object,timeoutMs=8000):Promise<any>{
  return new Promise((resolve,reject)=>{
    const socket=net.connect(pipe);let buffer=Buffer.alloc(0),finished=false,requestWritten=false;
    const finish=(error?:Error,value?:unknown)=>{if(finished)return;finished=true;clearTimeout(timer);socket.destroy();error?reject(Object.assign(error,{requestWritten})):resolve(value);};
    const timer=setTimeout(()=>finish(Object.assign(new Error('Codex 连接超时，未自动重试；若已点击发送，请先检查目标侧聊。'),{code:'ETIMEDOUT'})),timeoutMs);
    socket.on('error',e=>finish(Object.assign(new Error('Codex App Tools 连接不可用，请确认桌面客户端已打开。'),{code:(e as NodeJS.ErrnoException).code})));
    socket.on('close',()=>{if(!finished)finish(new Error('Codex 连接已关闭，送达状态未知，请先检查侧聊。'));});
    socket.on('connect',()=>{const bytes=Buffer.from(JSON.stringify({jsonrpc:'2.0',id:1,method,params})),header=Buffer.alloc(4);header.writeUInt32LE(bytes.length);requestWritten=true;socket.write(Buffer.concat([header,bytes]));});
    socket.on('data',chunk=>{
      buffer=Buffer.concat([buffer,chunk]);if(buffer.length<4)return;
      const length=buffer.readUInt32LE(0);if(length>8*1024*1024)return finish(new Error('Codex 返回超过连接上限，已停止。'));
      if(buffer.length<length+4)return;
      try{const r=JSON.parse(buffer.subarray(4,4+length).toString('utf8'));if(r.jsonrpc!=='2.0'||r.id!==1)throw new Error('Codex 响应身份不匹配。');if(r.error)throw new Error('Codex 未接受此操作：'+String(r.error.message).slice(0,300));finish(undefined,r.result);}catch(e){finish(e instanceof Error?e:new Error('Codex 返回格式无效。'));}
    });
  });
}
async function appTool(pipe:string,threadId:string,tool:'read_thread'|'send_message_to_thread',args:object,timeoutMs=8000){
  const r=await nativeRequest(pipe,'tools/call',{namespace:'codex_app',tool,arguments:args,callerSource:'codex',hostId:'local',threadId,callId:'codex-audit-'+randomUUID(),turnId:'codex-audit-'+randomUUID()},timeoutMs);
  if(r?.success!==true||!Array.isArray(r.contentItems))throw Object.assign(new Error(tool==='read_thread'?'Codex 无法读取这个侧聊，它可能已关闭或不属于当前客户端；未发送提案。':'Codex 未确认发送成功，请先检查目标侧聊；未自动重发。'),{requestWritten:true});
  return r.contentItems.filter((x:any)=>x.type==='inputText'&&typeof x.text==='string').map((x:any)=>x.text).join('\n');
}
export async function probeCodexPipes(paths:string[],deadline=Date.now()+8000){
  const candidates:string[]=[];let checked=0,unverified=0;
  const bounded=paths.slice(0,32);
  for(let from=0;from<bounded.length&&Date.now()<deadline;from+=4){
    await Promise.all(bounded.slice(from,from+4).map(async pipe=>{
      if(Date.now()>=deadline)return;checked++;
      try{const catalog=await nativeRequest(pipe,'tools/list',{threadStartKind:'all'},Math.max(1,Math.min(750,deadline-Date.now())));
        if(!Array.isArray(catalog?.tools))throw new Error('管道未返回可核验的工具目录。');
        if(['read_thread','send_message_to_thread'].every(name=>catalog.tools.some((t:any)=>t.name===name&&t.namespace==='codex_app')))candidates.push(pipe);
      }catch(e){if(!['ENOENT','ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code??''))unverified++;}
    }));
  }
  return {candidates,checked,total:paths.length,unverified,complete:checked===paths.length&&unverified===0};
}
type SideTarget={threadId:string;title:string;evidence:string;lastTransfer?:string;summary:string;association:'attached'|'delegation'};
const selections=new Map<string,{pipe:string;targets:SideTarget[]}>();
export async function sidechatTargets(auditId:string){
  selections.delete(auditId);
  const a=getAudit(auditId),t=getThread(a.threadId,a.sourceId);
  const attached=await listAttachedSidechats(a.threadId).then(value=>({value,error:''}),e=>({value:undefined,error:redact(e instanceof Error?e.message:'关联查询失败。').text}));
  const p=attached.value?.threads.length?undefined:await scanRecords(t.file,{limit:30,accept:r=>visibleRecord(r)?.origin?.kind==='delegation'});
  const ids=new Map<string,{evidence:string;lastTransfer?:string;summary:string;association:SideTarget['association']}>();
  for(const thread of attached.value?.threads??[])ids.set(thread.id,{association:'attached',evidence:'Codex 官方关联 · attachedToThreadId='+a.threadId,lastTransfer:thread.updatedAt,summary:'与当前主线程直接关联，无需预先转交消息。'});
  for(const row of p?.records??[]){const v=visibleRecord(row.record)!,id=v.origin!.sourceThreadId!;if(id===a.threadId||ids.has(id))continue;
    let ordinary=false;try{getThread(id,a.sourceId);ordinary=true;}catch{/* Only host-linked sources absent from ordinary thread discovery are candidates. */}
    if(!ordinary)ids.set(id,{association:'delegation',evidence:'历史宿主转交 · 字节 '+row.offset,lastTransfer:isoTime(v.timestamp)??isoTime(v.origin!.createdAt),summary:redact(v.text).text.split(/[\r\n]/).find(line=>line.trim())?.trim().slice(0,140)??'转交正文无可用首句'});
  }
  const available=await pipes();if(!available.length)return {targets:[],available:false,note:'未连接 Codex 桌面 App Tools。请打开 Codex 后刷新；仍可复制定稿。'};
  const deadline=Date.now()+8000,probe=await probeCodexPipes(available,deadline);
  if(!probe.complete)return {targets:[],available:false,note:`管道核对覆盖不足（已探测 ${probe.checked}/${probe.total}，未确认 ${probe.unverified}）。请关闭多余或无响应的 Codex 窗口后刷新目标；未启用发送。`,probe};
  const connections:{pipe:string;targets:SideTarget[]}[]=[],failures:string[]=[];let checkedPipes=0,checkedCandidates=0;
  for(const pipe of probe.candidates){
    if(Date.now()>=deadline)break;checkedPipes++;
    try{
      const targets:SideTarget[]=[];
      for(const [id,evidence]of [...ids].slice(0,8)){
        if(Date.now()>=deadline)break;checkedCandidates++;
        try{const r=JSON.parse(await appTool(pipe,a.threadId,'read_thread',{threadId:id,includeTurns:false},Math.max(1,Math.min(2000,deadline-Date.now()))));if(r.thread?.id===id&&r.thread.hostId==='local'&&r.thread.kind==='codex')targets.push({threadId:id,title:redact(r.thread.title||'未命名的转交来源聊天').text,...evidence});}
        catch(e){failures.push(redact(e instanceof Error?e.message:'某个候选读取失败。').text);}
      }
      if(targets.length)connections.push({pipe,targets});
    }catch(e){failures.push(redact(e instanceof Error?e.message:'Codex 连接核对失败。').text);}
  }
  if(connections.length!==1||checkedPipes<probe.candidates.length||Date.now()>=deadline){return {targets:[],available:false,note:connections.length>1?'多个 Codex 客户端都返回此来源，无法唯一确认，未启用发送。':checkedPipes<probe.candidates.length||Date.now()>=deadline?'未在时限内完成客户端核对，请关闭多余窗口后刷新目标；未启用发送。':attached.error||'未找到当前客户端可读取的关联 GPT 侧聊，请在此主线程打开侧聊后刷新目标；未发送提案。',probe};}
  while(selections.size>=12)selections.delete(selections.keys().next().value!);selections.set(auditId,connections[0]);
  const partial=!!attached.error||attached.value?.complete===false||failures.length>0||ids.size>8||p?.coverage.complete===false||Date.now()>=deadline;
  return {targets:connections[0].targets,available:true,note:'已自动查找与当前主线程直接关联的 GPT 侧聊；历史转交仅作兼容来源。'+(partial?'部分历史或候选不可用，当前条目均已由桌面客户端核对。':''),partial,associationComplete:attached.value?.complete===true,associationNote:attached.error,coverage:p?.coverage,probe};
}
function selectionFor(auditId:string,targetId:string){const a=getAudit(auditId),selection=selections.get(auditId),target=selection?.targets.find(t=>t.threadId===targetId);if(!selection||!target||targetId===a.threadId)throw new Error('目标未由本次转交来源列表确认，拒绝发送到主线程或任意聊天。');return {a,selection,target};}
export async function previewSidechat(auditId:string,targetId:string,version:number,text:string){selectionFor(auditId,targetId);return prepareHandoff(auditId,targetId,version,text);}
const attempts=new Map<string,DeliveryState>();
export async function forwardToSidechat(auditId:string,targetId:string,version:number,text:string,previewId:string){
  let sending=false,accepted=false,key=getAudit(auditId).reviewId+'|'+version,locked=false;
  try{
    const {a,selection,target}=selectionFor(auditId,targetId);
    const previous=await proposalDelivery(a.reviewId,version);if(previous)throw Object.assign(new Error(previous.state==='sent'?'此版本已转发，请在目标侧聊查看，不重复发送。':'此版本上次送达未知，请先核对目标侧聊，不重复发送。'),{deliveryState:previous.state});
    if(attempts.has(key))throw Object.assign(new Error('此版本正在发送或已尝试发送，请检查目标侧聊，未重复转发。'),{deliveryState:attempts.get(key)});
    if(target.association==='attached'&&!(await listAttachedSidechats(a.threadId)).threads.some(t=>t.id===targetId))throw new Error('目标已不在当前主线程的关联侧聊中，请刷新目标后重新确认；未发送。');
    const current=JSON.parse(await appTool(selection.pipe,a.threadId,'read_thread',{threadId:targetId,includeTurns:false}));
    if(current.thread?.id!==targetId||current.thread.hostId!=='local')throw new Error('目标聊天身份变化，未发送。');
    await checkHandoff(previewId,auditId,targetId,version,text);
    if(attempts.has(key))throw Object.assign(new Error('此版本正在发送或已尝试发送，未重复转发。'),{deliveryState:attempts.get(key)});
    while(attempts.size>=60)attempts.delete(attempts.keys().next().value!);attempts.set(key,'unknown');locked=true;
    await saveProposalDelivery(a.reviewId,version,'unknown',targetId);sending=true;
    const reply=await appTool(selection.pipe,a.threadId,'send_message_to_thread',{threadId:targetId,prompt:text});accepted=true;attempts.set(key,'sent');await saveProposalDelivery(a.reviewId,version,'sent',targetId);
    return {sent:true,deliveryState:'sent',targetThreadId:targetId,title:target.title,version,reply:redact(reply).text.slice(0,1000)};
  }catch(e){const deliveryState=(e as {deliveryState?:DeliveryState}).deliveryState??(accepted?'sent':sending&&(e as {requestWritten?:boolean}).requestWritten!==false?'unknown':'not-sent');if(locked&&deliveryState==='not-sent'){attempts.delete(key);await saveProposalDelivery(getAudit(auditId).reviewId,version,undefined,targetId);}throw Object.assign(e instanceof Error?e:new Error('转发失败。'),{deliveryState});}
}
