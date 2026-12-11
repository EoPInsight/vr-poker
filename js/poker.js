// 헤즈업(1:1) 텍사스 홀덤 규칙 엔진 — 화면·통신과 분리된 순수 로직
// 카드 표기: 'As' = 스페이드 A, 'Th' = 하트 10 (s 스페이드, h 하트, d 다이아, c 클로버)

export const RANKS = '23456789TJQKA';
export const SUITS = 'shdc';
export const BETTING = ['preflop', 'flop', 'turn', 'river'];
export const HAND_NAMES = ['하이카드', '원페어', '투페어', '트리플', '스트레이트', '플러시', '풀하우스', '포카드', '스트레이트 플러시'];

export function makeDeck() {
  const d = [];
  for (const r of RANKS) for (const s of SUITS) d.push(r + s);
  return d;
}

function randInt(n) {
  const c = globalThis.crypto;
  if (c && c.getRandomValues) {
    const a = new Uint32Array(1);
    const lim = Math.floor(0x100000000 / n) * n;
    do { c.getRandomValues(a); } while (a[0] >= lim);
    return a[0] % n;
  }
  return Math.floor(Math.random() * n);
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const rv = (c) => RANKS.indexOf(c[0]) + 2;

// 5장 족보 점수: [족보번호, 비교용 숫자들...] — 앞에서부터 크면 이김
export function eval5(cs) {
  const r = cs.map(rv).sort((a, b) => b - a);
  const flush = cs.every((c) => c[1] === cs[0][1]);
  const uniq = [...new Set(r)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (r[0] - r[4] === 4) straightHigh = r[0];
    else if (r[0] === 14 && r[1] === 5) straightHigh = 5; // A-2-3-4-5
  }
  const cnt = {};
  for (const x of r) cnt[x] = (cnt[x] || 0) + 1;
  const groups = Object.entries(cnt).map(([k, v]) => [+k, v]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const g = groups.map((x) => x[0]);
  const pattern = groups.map((x) => x[1]).join('');
  if (straightHigh && flush) return [8, straightHigh];
  if (pattern === '41') return [7, ...g];
  if (pattern === '32') return [6, ...g];
  if (flush) return [5, ...r];
  if (straightHigh) return [4, straightHigh];
  if (pattern === '311') return [3, ...g];
  if (pattern === '221') return [2, ...g];
  if (pattern === '2111') return [1, ...g];
  return [0, ...r];
}

export function cmp(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// 7장 중 가장 센 5장
export function best7(cards) {
  let best = null;
  const n = cards.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const five = cards.filter((_, i) => i !== a && i !== b);
    const sc = eval5(five);
    if (!best || cmp(sc, best.score) > 0) best = { score: sc, cards: five };
  }
  best.name = HAND_NAMES[best.score[0]];
  return best;
}

const allIn = (p) => p.stack === 0;

export function newGame(names, opt = {}) {
  const stack = opt.stack || 1000;
  return {
    players: names.map((name) => ({ name, stack, bet: 0, folded: false, acted: false, hole: [] })),
    startStack: stack,
    sb: opt.sb || 10,
    bb: opt.bb || 20,
    dealer: 1,
    handNo: 0,
    phase: 'idle',
    board: [], deck: [], pot: 0, currentBet: 0, minRaise: 0, toAct: 0,
    result: null,
  };
}

function post(s, i, amt) {
  const p = s.players[i];
  const x = Math.min(amt, p.stack);
  p.stack -= x;
  p.bet += x;
}

export function startHand(s) {
  const ps = s.players;
  if (ps[0].stack <= 0 || ps[1].stack <= 0) {
    s.phase = 'gameover';
    s.winner = ps[0].stack > 0 ? 0 : 1;
    return;
  }
  s.handNo++;
  s.dealer = 1 - s.dealer;
  s.deck = shuffle(makeDeck());
  s.board = [];
  s.pot = 0;
  s.result = null;
  for (const p of ps) { p.bet = 0; p.folded = false; p.acted = false; p.hole = []; }
  for (let k = 0; k < 2; k++) for (const p of ps) p.hole.push(s.deck.pop());
  const sbI = s.dealer, bbI = 1 - s.dealer; // 헤즈업: 딜러가 스몰 블라인드
  post(s, sbI, s.sb);
  post(s, bbI, s.bb);
  s.currentBet = Math.max(ps[0].bet, ps[1].bet);
  s.minRaise = s.bb;
  s.phase = 'preflop';
  s.toAct = sbI;
  settle(s);
}

function streetDone(s) {
  const ps = s.players;
  if (ps.every((p) => allIn(p) || (p.acted && p.bet === s.currentBet))) return true;
  // 한 명이 올인했고, 남은 사람이 이미 그만큼 이상 걸었으면 더 할 결정이 없음
  const ai = ps.find(allIn);
  if (ai) {
    const other = ps.find((p) => p !== ai);
    if (!allIn(other) && other.bet === s.currentBet && other.bet >= ai.bet) return true;
  }
  return false;
}

function settle(s) {
  if (!BETTING.includes(s.phase)) return;
  if (streetDone(s)) { endStreet(s); return; }
  if (allIn(s.players[s.toAct])) s.toAct = 1 - s.toAct;
}

function dealNext(s) {
  if (s.phase === 'preflop') { s.board.push(s.deck.pop(), s.deck.pop(), s.deck.pop()); s.phase = 'flop'; }
  else if (s.phase === 'flop') { s.board.push(s.deck.pop()); s.phase = 'turn'; }
  else if (s.phase === 'turn') { s.board.push(s.deck.pop()); s.phase = 'river'; }
}

function endStreet(s) {
  const [x, y] = s.players;
  if (x.bet !== y.bet) { // 상대가 못 받은 초과 베팅은 돌려줌
    const hi = x.bet > y.bet ? x : y;
    const lo = hi === x ? y : x;
    const d = hi.bet - lo.bet;
    hi.bet -= d;
    hi.stack += d;
  }
  s.pot += x.bet + y.bet;
  x.bet = y.bet = 0;
  s.currentBet = 0;
  s.minRaise = s.bb;
  x.acted = y.acted = false;
  if (s.phase === 'river') { showdown(s); return; }
  if (s.players.filter((p) => !allIn(p)).length < 2) {
    while (s.board.length < 5) s.board.push(s.deck.pop());
    s.ranOut = true;
    showdown(s);
    return;
  }
  dealNext(s);
  s.toAct = 1 - s.dealer; // 플랍부터는 빅 블라인드가 먼저
}

function showdown(s) {
  const ps = s.players;
  const e = ps.map((p) => best7([...p.hole, ...s.board]));
  const c = cmp(e[0].score, e[1].score);
  const winners = c > 0 ? [0] : c < 0 ? [1] : [0, 1];
  const amount = s.pot;
  if (winners.length === 1) ps[winners[0]].stack += amount;
  else {
    const half = Math.floor(amount / 2);
    ps[0].stack += half;
    ps[1].stack += half;
    ps[1 - s.dealer].stack += amount - 2 * half;
  }
  s.result = { type: 'showdown', winners, amount, hands: e.map((h) => ({ name: h.name, cards: h.cards })) };
  s.pot = 0;
  s.phase = 'handover';
}

function awardFold(s, w) {
  const ps = s.players;
  const amount = s.pot + ps[0].bet + ps[1].bet;
  ps[0].bet = ps[1].bet = 0;
  ps[w].stack += amount;
  s.result = { type: 'fold', winners: [w], amount };
  s.pot = 0;
  s.phase = 'handover';
}

export function legal(s, i) {
  const p = s.players[i], o = s.players[1 - i];
  const can = BETTING.includes(s.phase) && s.toAct === i;
  const toCall = Math.max(0, s.currentBet - p.bet);
  const maxTo = p.bet + p.stack;
  const canRaise = can && !allIn(o) && maxTo > s.currentBet;
  const minTo = Math.min(s.currentBet + s.minRaise, maxTo);
  return { can, toCall: Math.min(toCall, p.stack), canCheck: toCall === 0, canRaise, minTo, maxTo };
}

// a = {type:'fold'|'check'|'call'|'raise'|'allin', to?}
export function act(s, i, a) {
  if (!BETTING.includes(s.phase) || s.toAct !== i || !a) return false;
  const ps = s.players, p = ps[i], o = ps[1 - i];
  const toCall = s.currentBet - p.bet;
  let type = a.type;
  let to = a.to;
  if (type === 'allin') {
    if (p.bet + p.stack > s.currentBet && !allIn(o)) { type = 'raise'; to = p.bet + p.stack; }
    else type = toCall > 0 ? 'call' : 'check';
  }
  if (type === 'fold') {
    if (toCall <= 0) return false; // 공짜로 볼 수 있으면 폴드 대신 체크
    p.folded = true;
    awardFold(s, 1 - i);
    return true;
  }
  if (type === 'check') {
    if (toCall > 0) return false;
    p.acted = true;
  } else if (type === 'call') {
    if (toCall <= 0) return false;
    const x = Math.min(toCall, p.stack);
    p.stack -= x;
    p.bet += x;
    p.acted = true;
  } else if (type === 'raise') {
    const L = legal(s, i);
    if (!L.canRaise) return false;
    to = Math.floor(Number(to));
    if (!Number.isFinite(to)) return false;
    if (to > L.maxTo) to = L.maxTo;
    if (to <= s.currentBet) return false;
    if (to < L.minTo && to !== L.maxTo) return false;
    const by = to - s.currentBet;
    if (by >= s.minRaise) s.minRaise = by;
    p.stack -= to - p.bet;
    p.bet = to;
    s.currentBet = to;
    ps.forEach((q) => { q.acted = false; });
    p.acted = true;
  } else return false;
  s.toAct = 1 - i;
  settle(s);
  return true;
}

export function nextHand(s) {
  if (s.phase === 'gameover') {
    for (const p of s.players) p.stack = s.startStack;
    s.phase = 'idle';
  }
  if (s.phase === 'handover' || s.phase === 'idle') startHand(s);
}

// i번 플레이어에게 보여줄 화면 정보 (상대 카드는 쇼다운 전까지 숨김)
export function viewFor(s, i) {
  const reveal = s.result && s.result.type === 'showdown';
  return {
    me: i,
    phase: s.phase,
    handNo: s.handNo,
    dealer: s.dealer,
    board: s.board.slice(),
    pot: s.pot,
    currentBet: s.currentBet,
    sb: s.sb, bb: s.bb,
    toAct: s.toAct,
    winner: s.winner,
    result: s.result,
    players: s.players.map((p, j) => ({
      name: p.name, stack: p.stack, bet: p.bet, folded: p.folded,
      hole: j === i || reveal ? p.hole.slice() : p.hole.map(() => '??'),
    })),
    legal: legal(s, i),
  };
}
