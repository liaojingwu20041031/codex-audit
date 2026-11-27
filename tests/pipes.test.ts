import {test} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {probeCodexPipes} from '../src/server/codex';
import {fakeCodex} from './codex-host.mjs';

const unusedPipe=()=>process.platform==='win32'?'\\\\.\\pipe\\codex-app-tools-'+randomUUID():path.join(os.tmpdir(),'audit-unused-'+randomUUID());

test('超过四条管道：失效项不挤掉后面的正常客户端，多活跃候选均保留',async()=>{
  const a=await fakeCodex(),b=await fakeCodex();
  try{
    const result=await probeCodexPipes([...Array.from({length:5},unusedPipe),a.pipe,b.pipe]);
    assert.equal(result.complete,true);assert.equal(result.checked,7);assert.equal(result.unverified,0);
    assert.deepEqual(result.candidates.sort(),[a.pipe,b.pipe].sort());
    assert.equal(a.state.messages.length+b.state.messages.length,0,'探测不调用发送工具');
    assert.equal(a.state.reads.length+b.state.reads.length,0,'探测只读工具目录');
  }finally{await a.close();await b.close();}
});

test('无响应与超出探测上限均标为覆盖不足，不能宣称唯一客户端',async()=>{
  const pipe=unusedPipe(),sockets=new Set<net.Socket>();
  const server=net.createServer(socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});});
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
  try{
    const start=Date.now(),result=await probeCodexPipes([pipe],Date.now()+120);
    assert.equal(result.complete,false);assert.equal(result.unverified,1);assert.ok(Date.now()-start<1500,'使用短超时');
    const capped=await probeCodexPipes(Array.from({length:33},unusedPipe));
    assert.equal(capped.checked,32);assert.equal(capped.total,33);assert.equal(capped.complete,false);
  }finally{for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
