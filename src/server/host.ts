import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { command } from './commands';
import { getAudit, markSent,fullReview } from './audit';
import { reviewSession,saveReviewSession,reviewContext,saveReviewContext } from './sessions';
import {threadKey}from'../shared';

type Connection={address:string;token:string};
function loopback(address: string) {return /^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(address);}
async function rpc(c: Connection, method: 'ListConversations'|'CreateConversation'|'GetConversation', body: object) {
  if(!loopback(c.address)) throw new Error('宿主地址不是本机回环地址，未发送。');
  const response=await fetch(`http://${c.address}/product.v1.ConversationService/${method}`,{
    method:'POST',headers:{'Content-Type':'application/json','Connect-Protocol-Version':'1','x-antigravity-csrf-token':c.token},
    body:JSON.stringify(body),signal:AbortSignal.timeout(method==='CreateConversation'?20000:2000),redirect:'error',
  });
  if(!response.ok) throw Object.assign(new Error(`宿主接口返回 HTTP ${response.status}；不会自动重试。`),{status:response.status});
  return await response.json();
}
export async function hostConnection(): Promise<Connection|undefined> {
  const envAddress=process.env.ANTIGRAVITY_LS_ADDRESS,envToken=process.env.ANTIGRAVITY_CSRF_TOKEN;
  if(envAddress&&envToken) {
    if(!loopback(envAddress)) return;
    return {address:envAddress,token:envToken};
  }
  // MCP processes in App 2.35.2 lack shell env; use the host's local daemon discovery files.
  const dir=path.join(os.homedir(),'.gemini','antigravity','daemon');
  let names: string[];
  try {names=(await readdir(dir)).filter(n=>/^hub_\d+\.json$/.test(n));}
  catch(e) {if((e as NodeJS.ErrnoException).code==='ENOENT') return;throw e;}
  const entries=await Promise.all(names.map(async name=>({name,time:(await stat(path.join(dir,name))).mtimeMs})));
  for(const e of entries.sort((a,b)=>b.time-a.time).slice(0,12)) {
    try {
      const h=JSON.parse(await readFile(path.join(dir,e.name),'utf8'));
      if(!Number.isInteger(h.pid)||!Number.isInteger(h.httpPort)||h.httpPort<1||h.httpPort>65535||typeof h.csrfToken!=='string') continue;
      process.kill(h.pid,0);
      const c={address:`127.0.0.1:${h.httpPort}`,token:h.csrfToken};
      const response=await rpc(c,'ListConversations',{pageSize:1});
      if(Array.isArray(response.conversations)) return c;
    } catch { /* Stale daemon records are expected after a host restart. */ }
  }
}
const routing=new Set<string>();
export async function dispatchAudit(id: string,reviewPrompt?:string,canSend:()=>boolean|Promise<boolean>=()=>true) {
  const a=getAudit(id);
  if(a.dispatching||a.submitted||a.attempted) throw Object.assign(new Error('这次审核已尝试提交，请先查看审核会话，避免重复发送。'),{deliveryState:a.submitted?'sent':'unknown'});
  const key=threadKey({id:a.threadId,sourceId:a.sourceId});
  if(routing.has(key))throw new Error('此主线程已有审核正在提交，未重复创建专属会话。');
  routing.add(key);a.dispatching=true;let sending=false,accepted=false;
  try {
    const c=await hostConnection();if(!c)throw new Error('未连接到运行中的 Antigravity，请打开客户端。');
    const bound=await reviewContext(a.reviewId);
    let session=bound?{reviewId:bound.id,conversationId:bound.conversationId,title:bound.title,projectRoot:bound.projectRoot,uncertain:bound.uncertain}:await reviewSession(key);
    const saveSession=async(value:NonNullable<typeof session>)=>{const context=await reviewContext(a.reviewId);if(!context)throw new Error('持续关联无法读取，未切换到其他会话。');await saveReviewContext({...context,...value,updatedAt:new Date().toISOString()});await saveReviewSession(key,{...value,reviewId:a.reviewId});};
    if(session?.uncertain&&!a.replaceSession)throw Object.assign(new Error('上次新建会话的送达状态不确定。请先检查 Antigravity 列表；确认后点击“新建独立审核会话”，未自动重复创建。'),{deliveryState:'unknown'});
    if(session?.conversationId&&!a.replaceSession){
      if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,149}$/.test(session.conversationId))throw new Error('保存的审核会话 ID 无效，请明确新建独立审核会话。');
      try{const data=await rpc(c,'GetConversation',{conversationId:session.conversationId});if((data.conversation?.id??data.id)!==session.conversationId)throw new Error('宿主未确认映射会话身份，未发往其他会话。');}
      catch(e){if((e as {status?:number}).status===404){session=undefined;fullReview(id,'原专属审核会话已明确不存在，本次新建替代会话并重读全量。');}else throw e;}
    }else session=undefined;
    if(session?.conversationId){
      if(session.projectRoot!==a.projectRoot||a.baseline?.conversationId!==session.conversationId)fullReview(id,'工程更正或专属会话基线不匹配，本次重读全量；既有会话历史仍保留。');
      const exe=process.env.ANTIGRAVITY_AGENTAPI_EXE || (process.platform==='win32'?path.join(process.env.LOCALAPPDATA??path.join(os.homedir(),'AppData','Local'),'Programs','antigravity','resources','bin','language_server.exe'):'agentapi');
      if(!await canSend())throw Object.assign(new Error('自动审核已暂停或目标已修改，未发起旧轮次。'),{deliveryState:'not-sent'});
      a.attempted=true;sending=true;
      const reply=await command(exe,[...(process.env.ANTIGRAVITY_AGENTAPI_EXE||process.platform==='win32'?['agentapi']:[]),'send-message',session.conversationId,reviewPrompt??a.prompt],{
        timeout:20000,max:16384,env:{ANTIGRAVITY_LS_ADDRESS:c.address,ANTIGRAVITY_CSRF_TOKEN:c.token},
      });
      if(reply.text.trim()){const body=JSON.parse(reply.text);if(body.error||body.isError)throw new Error('官方 Agent API 未接受指定会话续发。');}
      accepted=true;
      session={...session,projectRoot:a.projectRoot};await saveSession(session);
    } else {
      fullReview(id,a.replaceSession?'用户主动新建独立审核会话，本次重读全量。':a.baselineNote);
      const title=`Codex 审核 · ${a.title.slice(0,60)}`;
      await saveSession({reviewId:a.reviewId,title,projectRoot:a.projectRoot,conversationId:undefined,uncertain:true});
      if(!await canSend()){await saveSession({reviewId:a.reviewId,title,projectRoot:a.projectRoot,conversationId:undefined,uncertain:false});throw Object.assign(new Error('自动审核已暂停或目标已修改，未创建旧轮次。'),{deliveryState:'not-sent'});}
      a.attempted=true;sending=true;
      const r=await rpc(c,'CreateConversation',{title:`Codex 审核 · ${a.title.slice(0,60)}`,model:'pro',prompt:[{text:reviewPrompt??a.prompt}]});
      const conversationId=r.conversation?.id;
      if(typeof conversationId!=='string'||!conversationId) throw new Error('宿主没有返回审核会话 ID，请检查对话列表，避免重复发送。');
      accepted=true;
      session={reviewId:a.reviewId,conversationId,title,projectRoot:a.projectRoot,uncertain:false};await saveSession(session);
    }
    a.reviewSession=session;return await markSent(id,session.conversationId);
  } catch(e) {
    const beforeLaunch=['ENOENT','EACCES'].includes((e as {code?:string}).code??'');
    const deliveryState=(e as {deliveryState?:string}).deliveryState??(accepted?'sent':sending&&!beforeLaunch?'unknown':'not-sent');
    if(deliveryState==='not-sent')a.attempted=false;
    if(deliveryState==='unknown'&&sending){try{const bound=await reviewContext(a.reviewId);if(bound)await saveReviewContext({...bound,uncertain:true});const session=await reviewSession(key);if(session?.reviewId===a.reviewId)await saveReviewSession(key,{...session,uncertain:true});}catch{throw Object.assign(new Error('送达未知，且未能保存防重发状态；请先核对目标会话，未自动重发。'),{deliveryState:'unknown'});}}
    throw Object.assign(new Error(`${e instanceof Error?e.message:'未能确认审核是否送达。'} ${deliveryState==='not-sent'?'前置检查未通过，确定未发送；修正后可再次点击。':deliveryState==='sent'?'消息已被宿主接受，后续本地记录失败；不要重复提交。':'请先检查目标会话；送达未确认时不会自动重发。'}`),{deliveryState});
  }
  finally {a.dispatching=false;routing.delete(key);}
}

export async function reviewRunState(reviewId:string){
  const review=await reviewContext(reviewId);if(!review?.conversationId)return {idle:true,exists:false};
  const c=await hostConnection();if(!c)throw new Error("未连接到运行中的地平线。");
  const r=await rpc(c,"GetConversation",{conversationId:review.conversationId}),v=r.conversation??r;
  if(v.id!==review.conversationId)throw new Error("审核会话身份未确认。");
  const state=v.state?.runState;if(state!=="RUN_STATE_IDLE"&&state!=="RUN_STATE_RUNNING")throw new Error("宿主未返回可识别的模型运行状态，不能认定审核结束。");
  return {idle:state==="RUN_STATE_IDLE",exists:true};
}
