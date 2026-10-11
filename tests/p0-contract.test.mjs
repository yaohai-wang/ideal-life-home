import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const prd = read('PRD.md');
const design = read('DESIGN.md');
const ux = read('UX-CONTRACT.md');
const decisions = read('实施决策.md');

test('固定业务规则在需求、设计和实施决策中保持一致', () => {
  for (const [name, document] of [['PRD', prd], ['DESIGN', design], ['UX', ux], ['决策', decisions]]) {
    assert.match(document, /辛苦了/, `${name} 缺少固定房间反馈`);
    assert.match(document, /空房间/, `${name} 缺少新房间规则`);
  }
  assert.match(prd, /向下取整/);
  assert.match(ux, /10%|继承/);
  assert.match(decisions, /任务来源 ID/);
  assert.match(decisions, /浏览器当地日期/);
  assert.doesNotMatch(decisions, /登录、注册和云数据库均纳入第一版/);
});

test('全部实施参数已作出具体选择或列明真实验证条件', () => {
  for (let i = 1; i <= 9; i++) {
    assert.match(decisions, new RegExp(`\\| D${String(i).padStart(2, '0')} \\|`), `D${i} 未记录`);
  }
  assert.match(decisions, /Luna 目标分析和带参考图的房间理解已真实调用成功/);
  assert.match(decisions, /credit_balance_exhausted/);
  assert.match(decisions, /P0 \| 设计检查通过，AI 能力待验证/);
  for (let i = 1; i <= 10; i++) {
    assert.match(decisions, new RegExp(`\\| P${i} \\|`), `P${i} 阶段状态未记录`);
  }
  assert.match(decisions, /P3 \| 基本流程已实现，完整验收待续/);
  assert.match(decisions, /P6 \| 本地与服务端流程已实现，真实出图待续/);
  assert.match(decisions, /P10 \| 进行中/);
});

test('设计令牌为可用颜色且页面状态有统一归属', () => {
  const colorBlock = design.match(/\ncolors:\n([\s\S]*?)\ntypography:/)?.[1];
  assert.ok(colorBlock, '没有颜色令牌');
  const colors = [...colorBlock.matchAll(/^  ([a-z-]+): "(#[0-9A-Fa-f]{6})"$/gm)];
  assert.ok(colors.length >= 8, '颜色角色不足');
  assert.equal(new Set(colors.map((entry) => entry[1])).size, colors.length, '颜色角色重复');
  for (const owner of ['Button', 'Field', 'Dialog', 'Status', 'Drawer']) {
    assert.match(ux, new RegExp(`\\| ${owner} \\|`), `${owner} 未分配归属`);
  }
  assert.match(design, /减少动态效果/);
  assert.match(ux, /键盘/);
});
