import{test}from'node:test';
import assert from'node:assert/strict';
import{renderCandidatePreview,renderConfirmedHandoff}from'../src/server/proposal';

const body='# 数值求解与工程方案\n\n$$E(x)=\\sum_i w_i\\lVert r_i(x)\\rVert^2$$\n\n```ts\nconst label = "可以直接反驳不成立建议";\nif (residual > limit) throw new Error(label);\n```\n\n保留对照组；误差阈值 1e-6。明确数学矛盾时局部修正，其余照常推进。\n';
const base={body,opinion:'',version:7,threadId:'synthetic-main',projectRoot:'synthetic-project'};
test('用户定稿交接只渲染一次元信息与执行要求，完整保留技术正文',()=>{
  const text=renderConfirmedHandoff(base);
  assert.equal(text.split('# 【用户定稿交接】').length-1,1);
  assert.equal(text.split('## 执行与校验要求').length-1,1);
  assert.ok(text.endsWith('## 定稿方案正文\n'+body));
  assert.ok(text.includes('用户与 Gemini 协同定稿，已确认按本方案推进'));
  assert.ok(text.includes('无需重复确认同一方案'));
  for(const opinion of ['', ' \r\n\t '])assert.ok(!renderConfirmedHandoff({...base,opinion}).includes('用户额外强调'));
  const opinion='保留数学定义。\n不更改科研主线。';
  assert.ok(renderConfirmedHandoff({...base,opinion:'  '+opinion+'  '}).includes('**用户额外强调**：'+opinion));
  assert.ok(!text.includes('未填写'));
  assert.ok(!text.includes('候选版本'));
});
test('普通草案复制只展示正文与补充意见，不声明执行授权',()=>{
  assert.equal(renderCandidatePreview(base),body);
  const preview=renderCandidatePreview({...base,opinion:'  先核对单位。  '});
  assert.equal(preview,'用户补充意见：\n先核对单位。\n\n'+body);
  assert.ok(!preview.includes('已确认按本方案推进'));
  assert.ok(!preview.includes('执行与校验要求'));
});
