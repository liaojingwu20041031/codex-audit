import { open } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import type { FileFrame } from '../shared';

export type RecordLine = { timestamp?: string; type: string; payload?: Record<string, any> };
const MAX_RECORD = 1024 * 1024;
export type SkippedRange={from:number;to:number;reason:string;timestamp:string;eventType:string};
export type CompactionAnchor={offset:number;end:number;type:string;timestamp?:string;skipped?:boolean};
export function mergeAnchors(...groups:CompactionAnchor[][]){const byPosition=new Map<number,CompactionAnchor>();for(const a of groups.flat()){const old=byPosition.get(a.offset);byPosition.set(a.offset,old?{...old,end:Math.max(old.end,a.end),skipped:old.skipped||a.skipped}:{...a});}return [...byPosition.values()].sort((a,b)=>a.offset-b.offset);}
export function skippedAnchors(ranges:SkippedRange[]):CompactionAnchor[]{return ranges.filter(r=>/compact/.test(r.eventType)).map(r=>({offset:r.from,end:r.to,type:r.eventType,timestamp:r.timestamp==='未知'?undefined:r.timestamp,skipped:true}));}
function skippedRange(from:number,to:number,reason:string,prefix?:Buffer):SkippedRange{
  const head=prefix?.subarray(0,512).toString('utf8').split(/"payload"\s*:/)[0]??'';
  const timestamp=head.match(/"timestamp"\s*:\s*"(\d{4}-\d\d-\d\dT[0-9:.+-]+Z?)"/)?.[1];
  const eventType=head.match(/"type"\s*:\s*"([a-z_]{1,64})"/)?.[1];
  return {from,to,reason,timestamp:timestamp??'未知',eventType:eventType??'未知'};
}
export function mergeSkipped(...groups:SkippedRange[][]){
  const result:SkippedRange[]=[];
  for(const r of groups.flat().sort((a,b)=>a.from-b.from||a.to-b.to)){
    const last=result.at(-1);if(last&&r.from<last.to){last.to=Math.max(last.to,r.to);if(last.reason==='scan-boundary')last.reason=r.reason;if(last.timestamp==='未知')last.timestamp=r.timestamp;if(last.eventType==='未知')last.eventType=r.eventType;}
    else result.push({...r});
  }return result;
}
function decodeLines(bytes: Buffer, completeStart: boolean, completeEnd: boolean,base=0) {
  let start = completeStart ? 0 : bytes.indexOf(10) + 1;
  if (!completeStart && start === 0) return { records: [] as RecordLine[], skipped: 1,skippedRanges:[skippedRange(base,base+bytes.length,'scan-boundary')] };
  const records: RecordLine[] = []; let skipped = 0;const skippedRanges:SkippedRange[]=[];
  if(!completeStart&&start)skippedRanges.push(skippedRange(base,base+start,'scan-boundary'));
  while (start < bytes.length) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline;
    if (newline < 0 && !completeEnd) { skipped++;skippedRanges.push(skippedRange(base+start,base+end,'incomplete-line',bytes.subarray(start)));break; }
    if (end - start > MAX_RECORD) {skipped++;skippedRanges.push(skippedRange(base+start,base+(newline<0?end:end+1),'oversized-record',bytes.subarray(start)));}
    else {
      const line = bytes.subarray(start, end).toString('utf8').trim();
      if (line) try { const row = JSON.parse(line); if (row && typeof row.type === 'string') records.push(row);else skippedRanges.push(skippedRange(base+start,base+(newline<0?end:end+1),'invalid-record',bytes.subarray(start))); } catch { skipped++;skippedRanges.push(skippedRange(base+start,base+(newline<0?end:end+1),'invalid-json',bytes.subarray(start))); }
    }
    start = end + 1;
  }
  return { records, skipped:skippedRanges.length,skippedRanges };
}
export async function headRecords(file: string, max = 512 * 1024) {
  const handle = await open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const bytes = Buffer.alloc(Math.min(size, max));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const parsed = decodeLines(bytes.subarray(0, bytesRead), true, bytesRead === size);
    return { ...parsed, truncated: size > max, size };
  } finally { await handle.close(); }
}
export async function tailRecords(file: string, desired = 32, max = 2 * 1024 * 1024) {
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    let length = Math.min(stat.size, 64 * 1024);
    while (true) {
      const start = Math.max(0, stat.size - length);
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, start);
      // Parse complete final JSON without requiring a trailing newline; a partial append is ignored.
      const parsed = decodeLines(bytes.subarray(0, bytesRead), start === 0, true,start);
      const useful = parsed.records.filter(r => visibleRecord(r) !== undefined).length;
      if (useful >= desired || start === 0 || length >= max) return { ...parsed, truncated: start > 0, size: stat.size, mtime: stat.mtimeMs };
      length = Math.min(length * 2, max, stat.size);
    }
  } finally { await handle.close(); }
}
export type ExecutionBlock={text:string;exitCode?:number};
export type Visible = { role: 'user' | 'assistant' | 'tool'; text: string; timestamp?: string; toolKind?: 'input' | 'output'; callId?:string; toolName?:string; exitCode?:number;blocks?:ExecutionBlock[];origin?:{kind:'delegation'|'reply';sourceThreadId?:string;turnId?:string;createdAt?:string;questions?:string[]} };
export function unpackOutput(value:unknown):ExecutionBlock[]{
  const blocks:ExecutionBlock[]=[];
  const add=(v:unknown,depth=0)=>{
    if(depth>6||blocks.length>=40)return;
    if(typeof v==='string'){
      try{const parsed=JSON.parse(v);if(parsed&&typeof parsed==='object'){add(parsed,depth+1);return;}}catch{}
      const match=v.match(/^Process exited with code (-?\d+)\s*$/m);blocks.push({text:v,exitCode:match?Number(match[1]):undefined});return;
    }
    if(Array.isArray(v)){for(const b of v){if(b&&['input_text','output_text','text'].includes(b.type)&&typeof b.text==='string')add(b.text,depth+1);else if(b&&['fulfilled','rejected'].includes(b.status))add(b,depth+1);else blocks.push({text:JSON.stringify(b)});}return;}
    if(v&&typeof v==='object'){
      const o=v as Record<string,unknown>;
      if(o.status==='fulfilled'&&'value'in o){add(o.value,depth+1);return;}
      if(o.status==='rejected'&&'reason'in o){blocks.push({text:`执行块未完成：${typeof o.reason==='string'?o.reason:JSON.stringify(o.reason)}`});return;}
      if(typeof o.output==='string'&&(typeof o.exit_code==='number'||'chunk_id'in o||'wall_time_seconds'in o||'session_id'in o)){
        blocks.push({text:o.output,exitCode:typeof o.exit_code==='number'?o.exit_code:undefined});return;
      }
      if(Array.isArray(o.content)){add(o.content,depth+1);return;}
      blocks.push({text:JSON.stringify(o)});return;
    }
    if(v!==undefined&&v!==null)blocks.push({text:String(v)});
  };
  add(value);return blocks;
}
export function outputText(v:Visible,compact=false){
  if(!v.blocks)return compact?summarizeOutput(v.text):v.text;
  return v.blocks.map((b,i)=>`[执行块 ${i+1} · 退出码 ${b.exitCode??'未知'}]\n${compact?summarizeOutput(b.text):b.text}`).join('\n\n');
}
function delegation(r:RecordLine):Visible|undefined{
  const p=r.payload,meta=p?.internal_chat_message_metadata_passthrough;
  if(r.type!=='response_item'||p?.type!=='function_call_output'||p.name!=='send_message_to_thread'||p.namespace!=='codex_app'||typeof meta?.turn_id!=='string'||!['string','number'].includes(typeof meta.create_time)||typeof p.output!=='string')return;
  const m=p.output.match(/^\s*<codex_delegation>\s*<source_thread_id>([a-f0-9-]{36})<\/source_thread_id>\s*<input>([\s\S]*)<\/input>\s*<\/codex_delegation>\s*$/i);
  if(!m||!m[2].trim())return;
  return {role:'user',text:m[2].trim(),timestamp:r.timestamp,origin:{kind:'delegation',sourceThreadId:m[1],turnId:meta.turn_id,createdAt:String(meta.create_time)}};
}
function userReply(text:string):{text:string;questions:string[]}|undefined|null{
  const m=text.match(/^\s*<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>\s*$/);
  if(!m)return undefined;
  try{const rows=JSON.parse(m[1]);if(!Array.isArray(rows))return null;const accepted=rows.filter(r=>r&&(['string','boolean','number'].includes(typeof r.answer)||Array.isArray(r.answer))&&String(r.answer).trim());
    if(!accepted.length)return null;
    return {text:accepted.map(r=>`${r.question?'问题：'+r.question+'\n':''}用户答复：${typeof r.answer==='string'?r.answer:JSON.stringify(r.answer)}`).join('\n\n'),questions:accepted.map(r=>String(r.questionItemId??r.question??'问题关联未知'))};
  }catch{return null;}
}
export function visibleRecord(r: RecordLine): Visible | undefined {
  const p = r.payload;
  if (!p) return;
  const forwarded=delegation(r);if(forwarded)return forwarded;
  if (r.type === 'response_item' && p.type === 'message' && ['user','assistant'].includes(p.role)) {
    if (p.role === 'assistant' && p.channel && !['final','commentary'].includes(p.channel)) return;
    const text = Array.isArray(p.content) ? p.content.filter((c: any) => ['input_text','output_text','text'].includes(c.type)).map((c: any) => typeof c.text === 'string' ? c.text : '').join('\n') : '';
    if(p.role==='user'&&/^\s*<turn_aborted>(?:[\s\S]*<\/turn_aborted>)?\s*$/.test(text))return;
    const reply=p.role==='user'?userReply(text):undefined;if(reply===null)return;
    if (text.trim()) return { role: p.role, text:reply?.text??text, timestamp: r.timestamp,...(reply?{origin:{kind:'reply' as const,questions:reply.questions}}:{}) };
  }
  if (r.type === 'response_item' && ['function_call','custom_tool_call'].includes(p.type)) return { role: 'tool', toolKind: 'input', callId:p.call_id,toolName:p.name,text: `工具 ${p.name ?? ''}\n${typeof p.arguments === 'string' ? p.arguments : typeof p.input === 'string' ? p.input : ''}`, timestamp: r.timestamp };
  if (r.type === 'response_item' && ['function_call_output','custom_tool_call_output'].includes(p.type)) {
    const blocks=unpackOutput(p.output),codes=blocks.flatMap(b=>b.exitCode===undefined?[]:[b.exitCode]);
    const v:Visible={role:'tool',toolKind:'output',callId:p.call_id,text:'',timestamp:r.timestamp,blocks,exitCode:codes.find(c=>c!==0)??codes[0]};v.text=outputText(v);return v;
  }
}
export const userTask=(v:Visible)=>v.role==='user'&&!/^\s*(# AGENTS\.md instructions|<environment_context>|<permissions instructions>|\[tool_result without a matching tool_call\])/i.test(v.text);
export type LocatedRecord={record:RecordLine;offset:number;end:number};
export async function fileFrame(file:string,prefixLength?:number):Promise<FileFrame>{
  const h=await open(file,'r');
  try{
    const s=await h.stat();let pos=s.size,end=0;
    const deadline=Date.now()+12000;
    while(pos>0&&s.size-pos<128*1024*1024&&Date.now()<deadline){
      const from=Math.max(0,pos-65536),b=Buffer.alloc(pos-from);const r=await h.read(b,0,b.length,from);
      const newline=b.subarray(0,r.bytesRead).lastIndexOf(10);
      if(newline>=0){end=from+newline+1;break;}pos=from;
    }
    if(pos>0&&!end)throw new Error('末尾记录超过有界扫描上限，无法确定完整行边界；未推进取证游标。');
    const length=Math.min(prefixLength??4096,end),prefix=Buffer.alloc(length);await h.read(prefix,0,length,0);
    const boundary=Buffer.alloc(Math.min(end,64));await h.read(boundary,0,boundary.length,end-boundary.length);
    return {size:s.size,end,dev:String(s.dev),ino:String(s.ino),birth:s.birthtimeMs,prefixLength:length,prefixHash:createHash('sha256').update(prefix).digest('hex'),boundaryHash:createHash('sha256').update(boundary).digest('hex')};
  }finally{await h.close();}
}
export async function validFrame(file:string,previous:FileFrame){
  const f=await fileFrame(file,previous.prefixLength);
  if(!(f.end>=previous.end&&f.dev===previous.dev&&f.ino===previous.ino&&f.birth===previous.birth&&f.prefixLength===previous.prefixLength&&f.prefixHash===previous.prefixHash))return false;
  const h=await open(file,'r');try{const boundary=Buffer.alloc(Math.min(previous.end,64));await h.read(boundary,0,boundary.length,previous.end-boundary.length);return createHash('sha256').update(boundary).digest('hex')===previous.boundaryHash;}finally{await h.close();}
}
export async function scanRecords(file:string,options:{direction?:'backward'|'forward';cursor?:number;minOffset?:number;end?:number;limit?:number;maxBytes?:number;accept?:(r:RecordLine)=>boolean;signal?:AbortSignal}={}){
  const frame=await fileFrame(file),direction=options.direction??'backward';
  const upper=Math.min(options.end??frame.end,frame.end),lower=options.minOffset??0;
  let pos=options.cursor??(direction==='backward'?upper:lower);
  if(pos<lower||pos>upper)throw new Error('记录分页游标已失效，请从当前页重新读取。');
  const h=await open(file,'r'),records:LocatedRecord[]=[],anchors:CompactionAnchor[]=[];
  let pending=Buffer.alloc(0),drop=false,scanned=0,skipped=0,next=pos,stopped=false,dropStart=pos,dropEnd=pos,dropPrefix=Buffer.alloc(0);
  const skippedRanges:SkippedRange[]=[];
  const deadline=Date.now()+12000,max=options.maxBytes??128*1024*1024,limit=options.limit??8;
  const consume=(bytes:Buffer,offset:number,end:number)=>{
    next=direction==='backward'?offset:end;
    if(bytes.length>MAX_RECORD){skipped++;skippedRanges.push(skippedRange(offset,end,'oversized-record',bytes));return;}
    const parsed=decodeLines(bytes,true,true,offset);skipped+=parsed.skipped;skippedRanges.push(...parsed.skippedRanges);
    const record=parsed.records[0];if(!record)return;
    if(/compact/.test(record.type)||record.type==='event_msg'&&/compact/.test(record.payload?.type??'')){
      if(anchors.length<16)anchors.push({offset,end,type:record.type==='event_msg'?record.payload!.type:record.type,timestamp:record.timestamp});
    }
    if(!options.accept||options.accept(record))records.push({record,offset,end});
    if(records.length>=limit)stopped=true;
  };
  try{
    while(!stopped&&(direction==='backward'?pos>lower:pos<upper)&&scanned<max&&Date.now()<deadline){
      options.signal?.throwIfAborted();
      if(direction==='backward'){
        const from=Math.max(lower,pos-Math.min(65536,max-scanned)),b=Buffer.alloc(pos-from);const r=await h.read(b,0,b.length,from);scanned+=r.bytesRead;
        const joined=Buffer.concat([b.subarray(0,r.bytesRead),pending]);pending=Buffer.alloc(0);
        let end=joined.length;
        if(drop){end=joined.lastIndexOf(10)+1;if(!end){pos=from;if(pos===lower)skippedRanges.push(skippedRange(lower,dropEnd,'oversized-record',joined));continue;}skippedRanges.push(skippedRange(from+end,dropEnd,'oversized-record',joined.subarray(end)));drop=false;}
        while(end>0&&!stopped){
          const contentEnd=joined[end-1]===10?end-1:end,prev=contentEnd===0?-1:joined.lastIndexOf(10,contentEnd-1);
          if(prev<0&&from>lower){pending=Buffer.from(joined.subarray(0,end));break;}
          consume(joined.subarray(prev+1,contentEnd),from+prev+1,from+end);end=prev+1;
        }
        if(pending.length>MAX_RECORD+1){dropEnd=from+pending.length;pending=Buffer.alloc(0);drop=true;skipped++;}
        pos=from;
      }else{
        const b=Buffer.alloc(Math.min(65536,upper-pos,max-scanned)),r=await h.read(b,0,b.length,pos);if(!r.bytesRead)break;
        const base=pos-pending.length,joined=Buffer.concat([pending,b.subarray(0,r.bytesRead)]);scanned+=r.bytesRead;pos+=r.bytesRead;pending=Buffer.alloc(0);
        let start=0,newline:number;
        while(!stopped&&(newline=joined.indexOf(10,start))>=0){if(!drop)consume(joined.subarray(start,newline),base+start,base+newline+1);else{skipped++;next=base+newline+1;skippedRanges.push(skippedRange(dropStart,next,'oversized-record',dropPrefix));}drop=false;start=newline+1;}
        if(!stopped){const rest=joined.subarray(start);if(rest.length>MAX_RECORD){drop=true;dropStart=base+start;dropPrefix=Buffer.from(rest.subarray(0,512));}else if(!drop)pending=Buffer.from(rest);}
      }
      await setImmediate();
    }
    const exhausted=!stopped&&(direction==='backward'?pos<=lower:pos>=upper);
    if(drop&&!exhausted)skippedRanges.push(skippedRange(direction==='backward'?pos:dropStart,direction==='backward'?dropEnd:pos,'scan-boundary',direction==='forward'?dropPrefix:undefined));
    if(!stopped&&pending.length&& !exhausted)skippedRanges.push(skippedRange(direction==='backward'?pos:pos-pending.length,direction==='backward'?pos+pending.length:pos,'scan-boundary'));
    if(options.cursor===undefined&&frame.size>frame.end){const prefix=Buffer.alloc(Math.min(512,frame.size-frame.end));await h.read(prefix,0,prefix.length,frame.end);skippedRanges.push(skippedRange(frame.end,frame.size,'incomplete-line',prefix));}
    const unique=mergeSkipped(skippedRanges);
    return {records,frame,anchors:mergeAnchors(anchors,skippedAnchors(unique)),nextCursor:exhausted?null:next,scanned,skipped:unique.length,skippedRanges:unique,coverage:{from:direction==='backward'?pos:options.cursor??lower,to:direction==='backward'?options.cursor??upper:pos,complete:exhausted},truncated:!exhausted};
  }finally{await h.close();}
}
export async function searchHistory(file:string,query:string,signal?:AbortSignal){
  const page=await scanRecords(file,{signal,limit:40,accept:r=>{const v=visibleRecord(r);return !!v&&(v.role!=='tool'||v.toolKind==='output')&&v.text.toLowerCase().includes(query.toLowerCase());}});
  return {...page,hits:page.records.map(r=>visibleRecord(r.record)!).reverse()};
}
export function summarizeOutput(text:string){
  const lines=text.split(/\r?\n/);
  if(lines.length<=80)return text;
  const omitted=lines.length-60;
  return [...lines.slice(0,20),`[省略 ${omitted} 行；保留输出开头与末尾，错误现场可按需读取]`,...lines.slice(-40)].join('\n');
}
export function executionEvidence(records:RecordLine[]){
  const calls=new Map<string,string|undefined>(),paired=new Set<string>(),outputs=new Set<string>(),pairs:{command?:string;exitCode:number;blocks:number;failedBlocks:number;timestamp?:string}[]=[];
  let unassociatedOutputs=0;
  for(const r of records){const v=visibleRecord(r);if(!v?.callId){if(v?.toolKind==='output')unassociatedOutputs++;continue;}
    if(v.toolKind==='input'){let command:string|undefined;try{const p=r.payload!;const args=JSON.parse(p.arguments??'{}');if(/(?:^|__)exec_command$/.test(v.toolName??'')&&typeof args.cmd==='string')command=args.cmd;}catch{}calls.set(v.callId,command);}
    else {outputs.add(v.callId);if(v.exitCode!==undefined&&calls.has(v.callId)){paired.add(v.callId);const known=v.blocks?.filter(b=>b.exitCode!==undefined)??[];pairs.push({command:known.length===1?calls.get(v.callId):undefined,exitCode:v.exitCode,blocks:known.length,failedBlocks:known.filter(b=>b.exitCode!==0).length,timestamp:v.timestamp});}}
  }
  const last=pairs.at(-1);let consecutiveFailures=0;
  const unpairedInputs=[...calls.keys()].filter(id=>!outputs.has(id)).length,unpairedOutputs=[...outputs].filter(id=>!calls.has(id)).length+unassociatedOutputs,unknownExitOutcomes=[...outputs].filter(id=>calls.has(id)&&!paired.has(id)).length;
  const incomplete=!!(unpairedInputs||unpairedOutputs||unknownExitOutcomes);
  if(!incomplete&&last?.command&&last.exitCode!==0){for(const p of [...pairs].reverse()){if(p.command!==last.command||p.exitCode===0)break;consecutiveFailures++;}}
  return {observedFailures:pairs.filter(p=>p.exitCode!==0).length,consecutiveFailures,consecutiveStatus:incomplete?'unknown':'within-paired-window',associatedExecutions:pairs.length,unpairedInputs,unpairedOutputs,unknownExitOutcomes,executionBlocks:pairs.reduce((n,p)=>n+p.blocks,0),failedBlocks:pairs.reduce((n,p)=>n+p.failedBlocks,0),scope:'仅按当前窗口 call_id 关联并有明确退出码的外层工具调用计数；未配对或无退出码的结果未知，不代表成功。多块不等于多个同名命令；窗口外和完整连续失败次数未知'};
}
