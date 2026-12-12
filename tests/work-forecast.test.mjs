import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyWorkForecast} from '../src/workspace-model.js';

const day='2026-12-12';
const task=(id,estimateMinutes,extra={})=>({id,due:day,status:'todo',estimateMinutes,...extra});
const record=(taskId,minutes,extra={})=>({taskId,date:day,minutes,...extra});
const event=(time,endTime,extra={})=>({time,endTime,date:day,status:'todo',...extra});
const predict=({tasks=[],events=[],records=[],now=600,timer=null})=>
  dailyWorkForecast({tasks,events},records,day,now,timer);

test('subtracts work per task without using overtime, finished tasks or unrelated records as credit',()=>{
  const f=predict({
    tasks:[task('a',60),task('b',10),task('c',40,{status:'done'}),task('d',null),
      task('e',90,{status:'waiting'}),task('f',90,{status:'someday'}),task('g',90,{skipped:true}),
      task('h',90,{due:'2026-12-11'})],
    records:[record('a',5),record('a',15),record('a',30,{deleted:true}),record('a',10,{date:'2026-12-11'}),
      record('b',25),record('c',35),record('d',10),record('',50)]
  });
  assert.equal(f.estimated,110);
  assert.equal(f.remaining,40);
  assert.equal(f.finish,640);
  assert.equal(f.missing,1);
  assert.equal(f.exhausted,1);
});

test('AI request timestamps and task time slots are not work, only human estimates and logs count',()=>{
  const ai=task('ai',30,{assignee:'ai',aiState:'requested',aiRequestedAt:'2026-12-11T00:00:00Z',
    startTime:'10:00',endTime:'14:00'});
  const args={tasks:[ai],records:[record('ai',7)]};
  const timer={taskId:'ai',startedDate:day,minutes:8};
  assert.equal(predict({...args,timer}).remaining,15);
  assert.equal(predict({...args,timer:{...timer,startedDate:'2026-12-11'}}).remaining,23);
  assert.equal(predict({...args,timer:{...timer,taskId:'other'}}).remaining,23);
});

test('unfinished tasks with missing or exhausted estimates never show a false finish',()=>{
  for(const tasks of [[],[task('a',null)],[task('a',10)],[task('b',40,{status:'done'})]]){
    const f=predict({tasks,records:[record('a',10)]});
    assert.equal(f.remaining,0);
    assert.equal(f.finish,null);
  }
});

test('ongoing, overlapping and adjacent breaks block each minute once, even when unsorted',()=>{
  const events=[event('11:45','12:15'),event('10:45','11:30'),event('09:00','10:15'),
    event('11:30','12:00'),event('10:50','11:15'),event('13:00','14:00')];
  const f=predict({tasks:[task('a',60)],events});
  assert.equal(f.finish,12*60+45);
  assert.equal(f.blocked,105);
  assert.equal(f.nextEvent.time,'10:45');
  assert.equal(events[0].time,'11:45');
});

test('the finish can land exactly on an appointment; unknown durations do not block time',()=>{
  const events=[event('09:00','10:00'),event('10:15',''),event('10:20','12:00',{status:'done'}),
    event('10:30','11:00',{date:'2026-12-13'}),event('','',{allDay:true}),event('11:00','12:00')];
  const f=predict({tasks:[task('a',60)],events});
  assert.equal(f.finish,660);
  assert.equal(f.blocked,0);
  assert.equal(f.nextEvent.time,'10:15');
});

test('a late appointment can move completion into the following day',()=>{
  const f=predict({tasks:[task('a',45)],now:23*60+10,events:[event('23:20','23:45')]});
  assert.equal(f.finish,1440+20);
  assert.equal(f.blocked,25);
});
