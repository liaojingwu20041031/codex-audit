import {spawn} from 'node:child_process';
import path from 'node:path';
import {access} from 'node:fs/promises';
import {command} from './commands';
import {isoTime} from '../shared';

type Attached={id:string;title:string;updatedAt?:string;parentId:string};
async function codexExecutable(){
  if(process.env.CODEX_AUDIT_CODEX_EXE){const exe=process.env.CODEX_AUDIT_CODEX_EXE;if(!path.isAbsolute(exe))throw new Error('Codex 可执行文件必须使用绝对路径。');await access(exe);return exe;}
  if(process.platform!=='win32')throw new Error('当前环境需配置 CODEX_AUDIT_CODEX_EXE 以查询关联侧聊。');
  const result=await command('powershell.exe',['-NoProfile','-NonInteractive','-Command',`@(Get-CimInstance Win32_Process -Filter "Name = 'codex.exe'" | Where-Object { $_.CommandLine -match '(?:^|\\s)app-server(?:\\s|$)' } | Select-Object -ExpandProperty ExecutablePath -Unique) | ConvertTo-Json -Compress`],{timeout:3000,max:8192});
  const value=JSON.parse(result.text||'[]'),paths=typeof value==='string'?[value]:value;
  if(!Array.isArray(paths)||paths.length!==1||typeof paths[0]!=='string'||!path.isAbsolute(paths[0]))throw new Error('未能唯一确定当前 Codex 桌面客户端的 CLI，请打开 Codex 后刷新目标。');
  await access(paths[0]);return paths[0];
}

// Only initialize and metadata-only thread/list are sent; never resume or start a turn.
export async function listAttachedSidechats(parentId:string){
  const exe=await codexExecutable();
  return await new Promise<{threads:Attached[];complete:boolean}>((resolve,reject)=>{
    const child=spawn(exe,['app-server','--listen','stdio://'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let buffer='',bytes=0,finished=false,pages=0,requestId=1;const threads:Attached[]=[];
    const finish=(error?:Error)=>{if(finished)return;finished=true;clearTimeout(timer);child.stdin.end();child.kill();error?reject(error):resolve({threads,complete:!hasMore});};
    let hasMore=false;
    const timer=setTimeout(()=>finish(new Error('Codex 关联侧聊查询超时，未发送提案；请刷新目标。')),6000);
    const send=(method:string,params:object,id?:number)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...(id!==undefined?{id}:{}),method,params})+'\n');
    const list=(cursor?:string)=>{pages++;requestId++;send('thread/list',{attachedToThreadId:parentId,archived:false,useStateDbOnly:true,limit:32,...(cursor?{cursor}:{})},requestId);};
    child.on('error',()=>finish(new Error('无法启动 Codex 的只读关联查询，请检查当前桌面客户端。')));
    child.stdin.on('error',()=>finish(new Error('Codex 关联查询连接已关闭，未发送提案。')));
    child.stderr.on('data',()=>{});
    child.on('exit',()=>{if(!finished)finish(new Error('Codex 关联查询已退出，未返回完整结果。'));});
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
      bytes+=Buffer.byteLength(chunk);if(bytes>512*1024)return finish(new Error('Codex 关联元数据超过读取上限，已停止。'));
      buffer+=chunk;let newline:number;
      while((newline=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);let response:any;
        try{response=JSON.parse(line);}catch{return finish(new Error('Codex 关联查询返回无效 JSON。'));}
        if(response.id!==requestId)continue;
        if(response.error)return finish(new Error('Codex 关联查询不可用：'+String(response.error.message??'接口未接受查询').slice(0,300)));
        if(requestId===1){send('initialized',{});list();continue;}
        if(!Array.isArray(response.result?.data))return finish(new Error('Codex 没有返回可核验的关联侧聊列表。'));
        for(const t of response.result.data){
          if(typeof t.id==='string'&&t.id!==parentId&&t.attachedToThreadId===parentId&&!t.ephemeral&&!t.parentThreadId&&t.canAcceptDirectInput!==false&&!threads.some(v=>v.id===t.id))threads.push({id:t.id,parentId,title:typeof t.name==='string'&&t.name.trim()?t.name:'未命名的关联 GPT 侧聊',updatedAt:isoTime(t.updatedAt)});
        }
        hasMore=typeof response.result.nextCursor==='string'&&!!response.result.nextCursor;
        if(hasMore&&pages<2)list(response.result.nextCursor);else finish();
      }
    });
    send('initialize',{clientInfo:{name:'codex-audit-readonly',version:'0.1.0'},capabilities:{experimentalApi:true}},1);
  });
}
