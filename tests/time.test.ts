import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isoTime} from '../src/shared';

test('转交时间只接受带时区 ISO、10 位 Unix 秒或 13 位毫秒',()=>{
  const expected=new Date(1795768883123).toISOString();
  for(const value of ['1795768883.123',1795768883.123,'1795768883123',1795768883123,expected])assert.equal(isoTime(value),expected);
  assert.equal(isoTime('2026-11-27T12:00:00+08:00'),'2026-11-27T04:00:00.000Z');
  for(const value of [undefined,null,NaN,Infinity,'179576888','17957688831234','1.795768883123e12','2026/11/27','2026-11-27T12:00:00','not a date'])assert.equal(isoTime(value),undefined);
});
