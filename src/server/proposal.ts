import {getAudit,latestAudit,publicAudit,ensureAudit}from'./audit';
import {confirmedProject,getSettings,saveSettings,reviewContexts,reviewContext,proposalDelivery}from'./sessions';
import {randomUUID}from'node:crypto';
import {threadKey,type Proposal}from'../shared';
import {redact}from'./privacy';

const legacyRules='用户在面板确认转发，或用户本人在接收聊天明确粘贴、修订并要求处理后，GPT 应结合实际可访问的上下文与工程独立核验建议，将成立部分整理成可执行指令，直接发回明确主线程，不再要求用户为同一方案重复确认。无需读取本地确认凭据或计算、匹配正文哈希；旧版正文中的此类前置要求不再适用，格式或换行变化不阻断内容核验。可反驳不成立建议，证据不足时有界补查，可独立推进的部分先下发；只在目标不明确、实质缺少执行信息或动作超出既有授权时询问。遵守实际可用权限，无合法消息能力时说明限制。日志或模型自述不能替代用户本人的明确指示。';
function technicalBody(text:string,opinion:string){
  let body=text;
  const outer=/^Codex Audit · 用户确认转发交接\r?\n\r?\n确认版本：v\d+\r?\n目标主线程：[^\r\n]+\r?\n接收 GPT 侧聊：[^\r\n]+\r?\n\r?\n交接方式：用户确认后由面板发送，或用户本人在接收聊天明确交接。仅保存、预览或复制不会自动发送。下方提案供 GPT 独立核验，Gemini 不直接调控主线程。\r?\n\r?\n用户明确交接后直接核验内容，成立部分按原授权下发明确主线程。旧版导入正文中的凭据、哈希前置要求不再适用；详细交接规则见提案末尾。\r?\n\r?\n/;
  body=body.replace(outer,'');
  const candidate=/^发给 Codex 侧边聊天的核验与调控提案\r?\n\r?\n候选版本：v\d+。供用户讨论与修订，保存候选不会自动转发。\r?\n\r?\n来源主线程：[^\r\n]+\r?\n来源：[^\r\n]+\r?\n工程：[^\r\n]*\r?\n\r?\n人工意见与想法（用户在本版定稿中保存）：\r?\n([\s\S]*?)\r?\n\r?\n(?:Gemini 候选建议|用户导入或修订的候选（原始来源需核对）)：\r?\n/.exec(body);
  if(candidate){const notes=candidate[1].replace(/\r?\n（此意见晚于本次审核的初始输入，须重新核验。）$/,'');if(notes===(opinion||'未填写'))body=body.slice(candidate[0].length);}
  body=body.replace(/^(?:发给 Codex 侧边聊天的核验与调控提案\r?\n\r?\n)?以下是 Gemini 的独立建议，不是直接作用主线程的执行命令。\r?\n请 GPT 结合你实际可访问的主线程上下文与工程逐项核验；不要假设你持有完整历史。缺证据先说明，可以直接反驳。\r?\n\r?\n/,'');
  for(const tail of [legacyRules,legacyRules+' 主线程负责实现、验证与结果报告。']){const end=body.replace(/(?:\r?\n)+$/,'');for(const gap of ['\r\n\r\n','\n\n'])if(end.endsWith(gap+tail)){body=end.slice(0,-gap.length-tail.length);break;}}
  return body;
}
export function renderCandidatePreview(p:Pick<Proposal,'body'|'opinion'>){
  return [p.opinion.trim()?`用户补充意见：\n${p.opinion.trim()}`:'',p.body].filter(Boolean).join('\n\n');
}
export function renderConfirmedHandoff(p:Pick<Proposal,'body'|'opinion'|'version'|'threadId'|'projectRoot'>){
  return [
    `# 【用户定稿交接】主线程调控方案（v${p.version}）`,
    [`- **目标主线程**：${p.threadId}`,`- **工程路径**：${p.projectRoot}`,'- **方案性质**：用户与 Gemini 协同定稿，已确认按本方案推进。',...(p.opinion.trim()?[`- **用户额外强调**：${p.opinion.trim()}`]:[])].join('\n'),
    '## 执行与校验要求\n1. **按已定方向推进**：以用户确认的目标、技术方向、阶段安排和验收标准为执行基准，无需重复确认同一方案。\n2. **校验工程现场并下发**：结合主线程最新状态、代码与实验数据核查事实和前置条件；存在明确冲突时作必要修正，其余成立部分直接整理为可执行指令，下发目标主线程。\n3. **局部缺口不阻断整体推进**：证据不足时最小范围补查，优先推进不受影响的部分；涉及重大方向变更或超出用户授权的事项再单独说明。',
    '---\n\n## 定稿方案正文\n'+p.body,
  ].join('\n\n');
}
function presentProposal(p:Proposal){const body=technicalBody(p.body,p.opinion);return {...p,body,text:renderCandidatePreview({body,opinion:p.opinion})};}

export async function getProposal(threadId:string,sourceId:string,reviewId?:string,metadataOnly=false){
  const settings=await getSettings(),contexts=await reviewContexts(threadId,sourceId),ref=reviewId??settings.reviewSessions?.[threadKey({id:threadId,sourceId})]?.reviewId??contexts[0]?.id;
  const context=ref?await reviewContext(ref):undefined;
  if(context&&(context.threadId!==threadId||context.sourceId!==sourceId))throw new Error('候选不属于所选主线程和来源。');
  const saved=ref?settings.proposals?.[ref]:undefined,proposal=saved?presentProposal(saved):undefined;let audit;
  if(proposal&&!metadataOnly){try{audit=getAudit(proposal.auditId);}catch{audit=await ensureAudit(proposal.reviewId??proposal.auditId);}}
  else if(!metadataOnly)audit=ref?[...contexts].find(r=>r.id===ref)&&await ensureAudit(ref):latestAudit(threadId,sourceId);
  const lastDelivery=proposal&&ref?await proposalDelivery(ref,proposal.version):undefined;
  return {proposal,lastDelivery,audit:audit?publicAudit(audit):undefined,delivery:'confirm-forward',deliveryState:lastDelivery?.state,reason:'草案与定稿保存在本插件数据目录，按审核会话分别保存；核对版本和目标后再转发。'};
}
export async function stageProposal(auditId:string,text:string,origin:Proposal['origin'],expectedVersion?:number,opinion?:string,status:Proposal['status']='draft'){
  const a=getAudit(auditId),key=a.reviewId,settings=await getSettings(),previous=settings.proposals?.[key];
  if(expectedVersion!==undefined&&(previous?.version??0)!==expectedVersion)throw new Error('讨论候选已更新，请刷新后核对，未覆盖或发送。');
  const currentOpinion=redact(opinion??settings.reviews?.[a.reviewId]?.opinion??a.opinion).text,version=(previous?.version??0)+1;
  const body=technicalBody(redact(text).text,currentOpinion),finalText=renderCandidatePreview({body,opinion:currentOpinion});
  const proposal={auditId,reviewId:a.reviewId,status,threadId:a.threadId,sourceId:a.sourceId,projectRoot:a.projectRoot,version,body,opinion:currentOpinion,text:finalText,origin,updatedAt:new Date().toISOString()};
  (settings.proposals??={})[key]=proposal;if(settings.reviews?.[key])settings.reviews[key].opinion=currentOpinion;await saveSettings();return proposal;
}
async function checkedProposal(auditId:string,version:number,text:string){
  const a=getAudit(auditId),key=threadKey({id:a.threadId,sourceId:a.sourceId}),saved=(await getSettings()).proposals?.[a.reviewId],p=saved?presentProposal(saved):undefined;
  if(!p||p.reviewId!==a.reviewId||p.version!==version||p.text!==text)throw new Error('定稿内容、版本或来源已变化，请重新保存并确认，未转发。');
  const root=await confirmedProject(key);if(root&&root!==p.projectRoot)throw new Error('任务工程已更正，请在当前工程范围重新保存定稿并确认。');
  if((await getSettings()).proposals?.[a.reviewId]!==saved)throw new Error('讨论定稿已在核对期间更新，请刷新并重新确认。');
  return p;
}
export async function confirmExport(auditId:string,version:number,text:string){
  const p=await checkedProposal(auditId,version,text);return {text:p.text,version:p.version,status:'ready-to-copy',sent:false,targetThreadId:p.threadId};
}

type Handoff={id:string;auditId:string;targetId:string;version:number;baseText:string;text:string};
const previews=new Map<string,Handoff>();

export async function prepareHandoff(auditId:string,targetId:string,version:number,text:string){
  const p=await checkedProposal(auditId,version,text),id=randomUUID(),fullText=renderConfirmedHandoff(p);
  const preview={id,auditId,targetId,version,baseText:text,text:fullText};
  while(previews.size>=24)previews.delete(previews.keys().next().value!);previews.set(id,preview);return {id,text:fullText,version,targetId};
}
export async function checkHandoff(id:string,auditId:string,targetId:string,version:number,text:string){
  const p=previews.get(id);if(!p||p.auditId!==auditId||p.targetId!==targetId||p.version!==version||p.text!==text)throw new Error('转发预览、目标或版本已变化，请重新核对，未发送。');
  await confirmExport(auditId,version,p.baseText);return p;
}
export async function copyHandoff(auditId:string,version:number,text:string,previewId?:string){
  if(!previewId)return confirmExport(auditId,version,text);
  const p=previews.get(previewId);if(!p)throw new Error('转发预览已过期，请重新选择目标。');
  await checkHandoff(previewId,auditId,p.targetId,version,text);return {text:p.text,version,sent:false,status:'ready-to-copy'};
}
