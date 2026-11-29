import net from 'node:net';
import {randomUUID}from'node:crypto';
import os from'node:os';
import path from'node:path';
export async function fakeCodex(ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']){
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\codex-app-tools-'+randomUUID():path.join(os.tmpdir(),'audit-pipe-'+randomUUID());
  /** @type {{messages:{threadId:string,prompt:string}[],reads:string[],failSend:boolean,disconnectSend:boolean,readFailures:Set<string>,clients:Set<import('node:net').Socket>}} */
  const state={messages:[],reads:[],failSend:false,disconnectSend:false,readFailures:new Set(),clients:new Set(),turns:new Map(),pages:new Map(),readCalls:[]};
  const server=net.createServer(socket=>{state.clients.add(socket);socket.on('close',()=>state.clients.delete(socket));let buffer=Buffer.alloc(0);
    socket.on('error',()=>{});socket.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);if(buffer.length<4||buffer.length<buffer.readUInt32LE(0)+4)return;const r=JSON.parse(buffer.subarray(4).toString());let result;
      if(r.method==='tools/list')result={tools:['read_thread','send_message_to_thread'].map(name=>({name,namespace:'codex_app'}))};
      else {const p=r.params,args=p.arguments;if(p.tool==='read_thread'){state.reads.push(args.threadId);state.readCalls.push(args);result={success:ids.includes(args.threadId)&&!state.readFailures.has(args.threadId),contentItems:[{type:'inputText',text:JSON.stringify({thread:{id:args.threadId,hostId:'local',kind:'codex',title:'合成 GPT 侧聊 '+(ids.indexOf(args.threadId)+1)},...(args.includeTurns?(state.pages.get(args.threadId+'|'+(args.itemCursor??args.cursor??''))??{turns:state.turns.get(args.threadId)??[]}): {})})}]};}
        else if(p.tool==='send_message_to_thread'){state.messages.push(args);if(state.disconnectSend){socket.destroy();return;}result={success:!state.failSend,contentItems:[{type:'inputText',text:'{"accepted":true}'}]};}
      }
      const body=Buffer.from(JSON.stringify({jsonrpc:'2.0',id:r.id,result})),head=Buffer.alloc(4);head.writeUInt32LE(body.length);socket.write(Buffer.concat([head,body]));buffer=Buffer.alloc(0);
    });
  });await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve)});
  return {pipe,state,close:async()=>{for(const s of state.clients)s.destroy();await new Promise(resolve=>server.close(resolve));}};
}
