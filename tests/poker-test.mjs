import * as P from '../js/poker.js';
import assert from 'node:assert';
const b=(s)=>P.best7(s.split(' '));
const cases=[
 ['As Ks Qs Js Ts 2d 3c','스트레이트 플러시'],['Ah 2d 3c 4s 5h Kd Kc','스트레이트'],
 ['Ah Ad Ac As 2h 3d 4c','포카드'],['Kh Kd Kc 2s 2h 3d 4c','풀하우스'],['2h 7h 9h Jh Kh As Ad','플러시'],
 ['2h 2d 3c 3s 9h Kd Qc','투페어'],['2h 2d 7c 8s 9h Kd Qc','원페어'],['2h 4d 7c 8s 9h Kd Qc','하이카드'],['5h 5d 5c 8s 9h Kd Qc','트리플']];
for(const [c,n] of cases) assert.equal(b(c).name,n,c);
assert(P.cmp(b('Ah 2d 3c 4s 5h 9d 9c').score,b('6h 2d 3c 4s 5h 9d 9c').score)<0,'wheel < 6-high');
assert(P.cmp(b('Ah Kd 7c 7s 2h 3d 4c').score,b('Qh Kd 7c 7s 2h 3d 4c').score)>0,'kicker');
// 랜덤 시뮬레이션: 칩 보존·규칙 위반 없음
let hands=0, shows=0, runouts=0;
for(let g=0; g<3000; g++){
  const s=P.newGame(['A','B'],{stack:200+Math.floor(Math.random()*800)});
  P.startHand(s);
  let steps=0;
  while(s.phase!=='gameover' && steps<5000){
    steps++;
    const tot=s.players[0].stack+s.players[1].stack+s.players[0].bet+s.players[1].bet+s.pot;
    assert.equal(tot, s.startStack*2, 'chips '+JSON.stringify(s));
    if(s.phase==='handover'){ hands++; if(s.result.type==='showdown')shows++; if(s.ranOut)runouts++; s.ranOut=false; P.nextHand(s); continue; }
    const i=s.toAct, L=P.legal(s,i);
    assert(L.can, 'must be able to act '+s.phase);
    const r=Math.random(); let a;
    if(r<0.1 && !L.canCheck) a={type:'fold'};
    else if(r<0.5) a={type: L.canCheck?'check':'call'};
    else if(r<0.8 && L.canRaise) a={type:'raise', to: L.minTo + Math.floor(Math.random()*(L.maxTo-L.minTo+1))};
    else if(L.canRaise) a={type:'allin'}; else a={type: L.canCheck?'check':'call'};
    assert(P.act(s,i,a), 'act failed '+JSON.stringify(a)+' '+JSON.stringify(L));
    assert(s.players.every(p=>p.stack>=0));
  }
  assert.equal(s.phase,'gameover');
}
console.log('OK hands',hands,'showdowns',shows,'runouts',runouts);
// 숨김 확인
const s=P.newGame(['A','B']); P.startHand(s); const v=P.viewFor(s,1);
assert.deepEqual(v.players[0].hole,['??','??']); assert.notEqual(v.players[1].hole[0],'??');
console.log('view OK');
