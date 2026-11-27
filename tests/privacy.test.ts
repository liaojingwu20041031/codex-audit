import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { redact, sensitive, authorizedFile } from '../src/server/privacy';
test('合成凭证脱敏，正文保留',()=>{
  const examples=['sk-proj-'+ 'A'.repeat(30),'ghp_'+ 'B'.repeat(30),'AIza'+ 'C'.repeat(35),'Bearer synthetic.test.token','Cookie: session=synthetic; id=test','postgresql://demo:synthetic@localhost/db','password="synthetic_password"','-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic\n-----END OPENSSH PRIVATE KEY-----'];
  for(const value of examples){const r=redact('正常中文\n'+value);assert.ok(r.count>0,value);assert.ok(r.text.includes('正常中文'));assert.ok(!r.text.includes(value));}
  for(const file of ['.env','.env.local','nested/auth.json','id_rsa','a/private.pem','.git/config','.npmrc','.netrc','application_default_credentials.json'])assert.ok(sensitive(file),file);
  assert.ok(!sensitive('src/solver.ts'));
});
test('拒绝路径穿越、敏感文件和跳出授权目录的符号链接',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'audit-path-'));
  try{
    const project=path.join(root,'project');await mkdir(project);await mkdir(path.join(root,'outside'));await writeFile(path.join(project,'safe.txt'),'safe');await writeFile(path.join(root,'outside','private.txt'),'outside');
    assert.equal(await authorizedFile(project,'safe.txt'),await import('node:fs/promises').then(f=>f.realpath(path.join(project,'safe.txt'))));
    await assert.rejects(authorizedFile(project,'../outside/private.txt'));
    await assert.rejects(authorizedFile(project,'.env'));
    await symlink(path.join(root,'outside'),path.join(project,'escape'),process.platform==='win32'?'junction':'dir');
    await assert.rejects(authorizedFile(project,'escape/private.txt'));
  }finally{await rm(root,{recursive:true,force:true});}
});
