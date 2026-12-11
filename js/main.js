import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import * as P from './poker.js';

// ───────────────────────── 기본 설정 ─────────────────────────
const params = new URLSearchParams(location.search);
const LOCAL = params.has('local'); // 테스트용: 같은 PC의 탭 2개끼리 연결
const ID_PREFIX = 'eop-vr-poker-v1-';
const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const FONT = "'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
const STREET = { idle: '대기', preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', handover: '판 종료', gameover: '게임 종료' };
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const $ = (id) => document.getElementById(id);

let role = null;      // 'host' | 'guest'
let myName = '나';
let state = null;     // 방장만 가진 진짜 게임 상태
let view = null;      // 내 화면에 그릴 정보
let send = () => {};  // 상대에게 메시지 보내기
let connected = false;
let roomCode = '';
let localStream = null;
let muted = false;
let raiseTo = 0;
let lastTurnKey = '';

// ───────────────────────── 3D 장면 ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1016);
scene.fog = new THREE.Fog(0x0e1016, 4, 12);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.03, 50);
const rig = new THREE.Group();          // 내 몸 위치(내 자리)
rig.position.set(0, 0, 0.95);
scene.add(rig);
rig.add(camera);
function deskView() { // PC 화면용 시점 (VR에선 머리 위치를 그대로 씀)
  camera.position.set(0, 1.55, 0.2);
  camera.lookAt(0, 0.78, -0.05);
}
deskView();

scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1410, 1.1));
const spot = new THREE.SpotLight(0xffe2b0, 18, 6, Math.PI / 4, 0.5, 1.2);
spot.position.set(0, 2.6, 0);
spot.target.position.set(0, 0.75, 0);
scene.add(spot, spot.target);

const TABLE_Y = 0.75;
const lambert = (c) => new THREE.MeshLambertMaterial({ color: c });
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(8, 48), lambert(0x1d1f27));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const rug = new THREE.Mesh(new THREE.CircleGeometry(2.1, 48), lambert(0x3a1f24));
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.002;
  scene.add(rug);

  const table = new THREE.Group();
  const felt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.04, 48), lambert(0x1f6b3a));
  felt.scale.set(0.9, 1, 0.55);
  felt.position.y = TABLE_Y - 0.02;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.045, 10, 48), lambert(0x5a3a22));
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(0.92, 0.57, 1);
  rim.position.y = TABLE_Y;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, TABLE_Y - 0.04, 20), lambert(0x2a1c12));
  base.position.y = (TABLE_Y - 0.04) / 2;
  const line = new THREE.Mesh(new THREE.RingGeometry(0.97, 0.985, 48), new THREE.MeshBasicMaterial({ color: 0xd9a441 }));
  line.rotation.x = -Math.PI / 2;
  line.scale.set(0.42, 0.24, 1);
  line.position.y = TABLE_Y + 0.001;
  table.add(felt, rim, base, line);
  scene.add(table);

  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.4, 0.22, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x2a2320, side: THREE.DoubleSide }));
  shade.position.y = 2.55;
  const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.38, 24), new THREE.MeshBasicMaterial({ color: 0xffe9c4 }));
  bulb.rotation.x = Math.PI / 2;
  bulb.position.y = 2.44;
  scene.add(shade, bulb);

  for (const z of [1.05, -1.05]) { // 의자 2개
    const chair = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.42), lambert(0x3b2a20));
    seat.position.y = 0.46;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.55, 0.06), lambert(0x3b2a20));
    back.position.set(0, 0.76, 0.2);
    chair.add(seat, back);
    chair.position.z = z;
    if (z < 0) chair.rotation.y = Math.PI;
    scene.add(chair);
  }
}

// ───────────────────────── 카드 ─────────────────────────
const CW = 0.08, CH = 0.112;
const cardGeo = new THREE.PlaneGeometry(CW, CH);
const texCache = new Map();
const maxAniso = renderer.capabilities.getMaxAnisotropy();

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function makeTex(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}
function cardTexture(code) {
  if (texCache.has(code)) return texCache.get(code);
  const c = document.createElement('canvas');
  c.width = 256; c.height = 358;
  const g = c.getContext('2d');
  if (code === '??') {
    roundRect(g, 2, 2, 252, 354, 22); g.fillStyle = '#f4efe4'; g.fill();
    roundRect(g, 14, 14, 228, 330, 14); g.fillStyle = '#1d2b52'; g.fill();
    g.strokeStyle = '#d9a441'; g.lineWidth = 4; g.stroke();
    g.save(); roundRect(g, 14, 14, 228, 330, 14); g.clip();
    g.strokeStyle = 'rgba(217,164,65,.35)'; g.lineWidth = 3;
    for (let k = -400; k < 400; k += 26) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 358, 358); g.stroke(); g.beginPath(); g.moveTo(k + 358, 0); g.lineTo(k, 358); g.stroke(); }
    g.restore();
  } else {
    const rank = code[0] === 'T' ? '10' : code[0];
    const suit = { s: '♠', h: '♥', d: '♦', c: '♣' }[code[1]];
    const red = code[1] === 'h' || code[1] === 'd';
    roundRect(g, 2, 2, 252, 354, 22); g.fillStyle = '#fbfaf6'; g.fill();
    g.strokeStyle = '#c9c4b8'; g.lineWidth = 3; g.stroke();
    g.fillStyle = red ? '#cc1f2f' : '#14161c';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold ${rank.length > 1 ? 84 : 96}px Georgia, serif`;
    g.fillText(rank, 58, 64);
    g.font = '70px serif';
    g.fillText(suit, 58, 140);
    g.font = '170px serif';
    g.fillText(suit, 150, 250);
  }
  const t = makeTex(c);
  texCache.set(code, t);
  return t;
}
function makeCard() {
  const m = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ map: cardTexture('??'), alphaTest: 0.5 }));
  m.visible = false;
  return m;
}
function setCard(m, code, dim = false) {
  if (!code) { m.visible = false; return; }
  m.visible = true;
  m.material.map = cardTexture(code);
  m.material.color.setHex(dim ? 0x6a6a6a : 0xffffff);
  m.material.needsUpdate = true;
}

const myHole = new THREE.Group();   // 내 카드: 나를 향해 세워 둠
myHole.position.set(0, TABLE_Y + 0.07, 0.36);
myHole.rotation.x = -0.55;
const oppHole = new THREE.Group();  // 상대 카드: 테이블에 눕힘
oppHole.position.set(0, TABLE_Y + 0.003, -0.34);
const myCards = [makeCard(), makeCard()];
const oppCards = [makeCard(), makeCard()];
myCards.forEach((m, k) => { m.position.x = (k - 0.5) * 0.088; m.rotation.z = (0.5 - k) * 0.06; myHole.add(m); });
oppCards.forEach((m, k) => { m.rotation.x = -Math.PI / 2; m.position.x = (k - 0.5) * 0.088; oppHole.add(m); });
const boardCards = [];
for (let k = 0; k < 5; k++) {
  const m = makeCard();
  m.rotation.x = -Math.PI / 2;
  m.position.set((k - 2) * 0.088, TABLE_Y + 0.003, 0.01);
  boardCards.push(m);
  scene.add(m);
}
scene.add(myHole, oppHole);

// ───────────────────────── 칩 ─────────────────────────
const chipGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.006, 20);
const chipMats = [0xe8e4da, 0xc0392b, 0x2563eb, 0x16a34a, 0x18181b].map((c) => lambert(c));
function chipStack(x, z) {
  const g = new THREE.Group();
  g.position.set(x, TABLE_Y, z);
  scene.add(g);
  return g;
}
function setChips(g, amount) {
  while (g.children.length) g.remove(g.children[0]);
  if (!amount) return;
  const denoms = [[500, 4], [100, 3], [25, 2], [5, 1], [1, 0]];
  let left = amount, col = 0;
  for (const [d, mi] of denoms) {
    let n = Math.min(Math.floor(left / d), 12);
    if (!n) continue;
    left -= n * d;
    for (let k = 0; k < n; k++) {
      const c = new THREE.Mesh(chipGeo, chipMats[mi]);
      c.position.set((col % 3) * 0.042 - 0.042, 0.003 + k * 0.0065, Math.floor(col / 3) * 0.042);
      g.add(c);
    }
    col++;
  }
}
const myBetChips = chipStack(0.24, 0.2);
const oppBetChips = chipStack(-0.24, -0.2);
const potChips = chipStack(0.0, -0.15);
const myStackChips = chipStack(-0.34, 0.36);
const oppStackChips = chipStack(0.34, -0.36);

const dealerBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 24), lambert(0xf8f8f8));
{
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#111'; g.font = 'bold 90px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', 64, 70);
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.023, 24), new THREE.MeshBasicMaterial({ map: makeTex(c) }));
  top.rotation.x = -Math.PI / 2; top.position.y = 0.0055;
  dealerBtn.add(top);
}
scene.add(dealerBtn);

// ───────────────────────── 글자판 ─────────────────────────
function textPlane(w, h, pw, ph) {
  const c = document.createElement('canvas'); c.width = pw; c.height = ph;
  const tex = makeTex(c);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  return { mesh, g: c.getContext('2d'), c, tex };
}
const sign = textPlane(0.62, 0.155, 1024, 256);  // 테이블 위 안내판
sign.mesh.position.set(0, 0.97, -0.3);
sign.mesh.rotation.x = -0.15;
scene.add(sign.mesh);
const oppLabel = textPlane(0.4, 0.07, 640, 112);
oppLabel.mesh.position.set(0, 0.8, -0.58);
oppLabel.mesh.rotation.x = -0.5;
scene.add(oppLabel.mesh);

function drawSign() {
  const { g, c } = sign;
  g.clearRect(0, 0, c.width, c.height);
  roundRect(g, 4, 4, c.width - 8, c.height - 8, 28);
  g.fillStyle = 'rgba(10,12,18,.82)'; g.fill();
  g.strokeStyle = 'rgba(217,164,65,.6)'; g.lineWidth = 3; g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let top = '', bottom = '';
  if (!view) {
    top = role === 'host' ? `방 코드 ${roomCode || '----'}` : 'VR 포커';
    bottom = role === 'host' ? '상대가 들어오길 기다리는 중…' : '연결 중…';
  } else {
    const me = view.players[view.me], op = view.players[1 - view.me];
    const pot = view.pot + view.players[0].bet + view.players[1].bet;
    if (view.phase === 'gameover') {
      top = `🏆 ${view.players[view.winner].name} 최종 승리!`;
      bottom = '‘새 게임’을 누르면 다시 시작';
    } else if (view.result) {
      const r = view.result;
      const w = r.winners.length === 2 ? '무승부 (나눠 가짐)' : `${view.players[r.winners[0]].name} 승리 +${fmt(r.amount)}`;
      top = w;
      bottom = r.type === 'fold' ? '상대 폴드' : `${me.name}: ${r.hands[view.me].name}  ·  ${op.name}: ${r.hands[1 - view.me].name}`;
    } else {
      top = `팟 ${fmt(pot)}`;
      const turn = view.toAct === view.me ? '내 차례' : `${op.name} 생각 중…`;
      bottom = `${view.handNo}번째 판 · ${STREET[view.phase]} · ${turn}`;
    }
    if (!connected && role) bottom = '⚠ 상대 연결 끊김 — 재접속 기다리는 중';
  }
  g.fillStyle = '#f1c46b'; g.font = `bold 76px ${FONT}`; g.fillText(top, c.width / 2, 92, c.width - 40);
  g.fillStyle = '#dfe5ef'; g.font = `44px ${FONT}`; g.fillText(bottom, c.width / 2, 184, c.width - 40);
  sign.tex.needsUpdate = true;

  const o = oppLabel;
  o.g.clearRect(0, 0, o.c.width, o.c.height);
  if (view) {
    const op = view.players[1 - view.me];
    roundRect(o.g, 4, 4, o.c.width - 8, o.c.height - 8, 22);
    o.g.fillStyle = 'rgba(10,12,18,.8)'; o.g.fill();
    o.g.fillStyle = '#fff'; o.g.font = `bold 50px ${FONT}`; o.g.textAlign = 'center'; o.g.textBaseline = 'middle';
    o.g.fillText(`${op.name} · 칩 ${fmt(op.stack)}${op.bet ? ` · 베팅 ${fmt(op.bet)}` : ''}`, o.c.width / 2, 58, o.c.width - 30);
  }
  o.tex.needsUpdate = true;
}

// ───────────────────────── 조작 패널 ─────────────────────────
const PW = 1024, PH = 640;
const panel = textPlane(0.56, 0.35, PW, PH);
panel.mesh.position.set(0, 0.87, 0.73); // 무릎 위 태블릿처럼 — 카드를 가리지 않게
panel.mesh.rotation.x = -1.0;
scene.add(panel.mesh);
let hoverId = null;
let buttons = [];

function btn(id, x, y, w, h, label, enabled, color) { buttons.push({ id, x, y, w, h, label, enabled, color }); }

function layoutButtons() {
  buttons = [];
  const L = view ? view.legal : { can: false };
  const my = L.can;
  const handOver = view && (view.phase === 'handover' || view.phase === 'gameover');
  btn('fold', 20, 150, 310, 120, '폴드', my && !L.canCheck, '#7f1d1d');
  btn('call', 350, 150, 324, 120, L.canCheck ? '체크' : `콜 ${fmt(L.toCall)}`, my, '#1f4d8f');
  btn('allin', 694, 150, 310, 120, '올인', my && (L.canRaise || L.toCall > 0), '#6b2a7a');
  btn('m100', 20, 290, 150, 120, '−100', my && L.canRaise, '#2b3550');
  btn('m20', 180, 290, 150, 120, `−${view ? view.bb : 20}`, my && L.canRaise, '#2b3550');
  btn('raise', 350, 290, 324, 120, L.canRaise ? (raiseTo >= L.maxTo ? `올인 ${fmt(raiseTo)}` : `레이즈 ${fmt(raiseTo)}`) : '레이즈', my && L.canRaise, '#8a5a12');
  btn('p20', 694, 290, 150, 120, `+${view ? view.bb : 20}`, my && L.canRaise, '#2b3550');
  btn('p100', 854, 290, 150, 120, '+100', my && L.canRaise, '#2b3550');
  btn('next', 20, 430, 380, 120, view && view.phase === 'gameover' ? '새 게임' : '다음 판', !!handOver, '#166534');
  btn('mute', 415, 430, 230, 120, muted ? '🔇 음소거됨' : '🎙 마이크', !!localStream, '#2b3550');
  btn('up', 660, 430, 165, 120, '높이 ▲', true, '#2b3550');
  btn('down', 839, 430, 165, 120, '높이 ▼', true, '#2b3550');
}

function drawPanel() {
  layoutButtons();
  const { g } = panel;
  g.clearRect(0, 0, PW, PH);
  roundRect(g, 4, 4, PW - 8, PH - 8, 30);
  g.fillStyle = 'rgba(12,15,22,.9)'; g.fill();
  g.strokeStyle = '#39435a'; g.lineWidth = 4; g.stroke();
  g.textBaseline = 'middle'; g.textAlign = 'left';
  let l1 = '연결 대기 중', l2 = '';
  if (view) {
    const me = view.players[view.me], op = view.players[1 - view.me];
    l1 = `내 칩 ${fmt(me.stack)}   ·   ${op.name} ${fmt(op.stack)}   ·   블라인드 ${view.sb}/${view.bb}`;
    if (view.legal.can) l2 = view.legal.canCheck ? '▶ 내 차례 — 체크 또는 베팅' : `▶ 내 차례 — ${fmt(view.legal.toCall)} 더 내면 콜`;
    else if (view.phase === 'handover') l2 = '판 끝 — ‘다음 판’을 누르면 계속';
    else if (view.phase === 'gameover') l2 = '게임 끝 — ‘새 게임’을 누르면 칩 초기화';
    else l2 = `${op.name} 차례를 기다리는 중…`;
  }
  g.fillStyle = '#c7cfdd'; g.font = `38px ${FONT}`; g.fillText(l1, 30, 50, PW - 60);
  g.fillStyle = view && view.legal.can ? '#f1c46b' : '#dfe5ef'; g.font = `bold 44px ${FONT}`; g.fillText(l2, 30, 108, PW - 60);
  g.textAlign = 'center';
  for (const b of buttons) {
    roundRect(g, b.x, b.y, b.w, b.h, 18);
    g.globalAlpha = b.enabled ? 1 : 0.28;
    g.fillStyle = b.color; g.fill();
    if (b.enabled && hoverId === b.id) { g.strokeStyle = '#f1c46b'; g.lineWidth = 8; g.stroke(); }
    g.fillStyle = '#fff'; g.font = `bold ${b.label.length > 7 ? 40 : 48}px ${FONT}`;
    g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 2, b.w - 16);
    g.globalAlpha = 1;
  }
  panel.tex.needsUpdate = true;
}

function buttonAtUV(uv) {
  const x = uv.x * PW, y = (1 - uv.y) * PH;
  return buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null;
}

function press(id) {
  const b = buttons.find((q) => q.id === id);
  if (!b || !b.enabled) return false;
  const L = view ? view.legal : null;
  const clamp = () => { raiseTo = Math.max(L.minTo, Math.min(L.maxTo, raiseTo)); };
  switch (id) {
    case 'fold': doAction({ type: 'fold' }); break;
    case 'call': doAction({ type: L.canCheck ? 'check' : 'call' }); break;
    case 'allin': doAction({ type: 'allin' }); break;
    case 'raise': doAction({ type: 'raise', to: raiseTo }); break;
    case 'm100': raiseTo -= 100; clamp(); break;
    case 'm20': raiseTo -= view.bb; clamp(); break;
    case 'p20': raiseTo += view.bb; clamp(); break;
    case 'p100': raiseTo += 100; clamp(); break;
    case 'next': requestNext(); break;
    case 'mute':
      muted = !muted;
      if (localStream) localStream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
      break;
    case 'up': rig.position.y += 0.05; break;
    case 'down': rig.position.y -= 0.05; break;
  }
  click();
  drawPanel();
  return true;
}

// ───────────────────────── 소리 ─────────────────────────
let actx = null;
function beep(freq, dur, vol = 0.15) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), gn = actx.createGain();
    o.frequency.value = freq; o.type = 'sine';
    gn.gain.setValueAtTime(vol, actx.currentTime);
    gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
    o.connect(gn).connect(actx.destination);
    o.start(); o.stop(actx.currentTime + dur);
  } catch (e) { /* 소리 없이 진행 */ }
}
const click = () => beep(660, 0.06, 0.08);

// ───────────────────────── 상대 아바타 ─────────────────────────
const avatar = new THREE.Group();
const head = new THREE.Group();
{
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), lambert(0x8fa3c4));
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.06), lambert(0x15181f));
  visor.position.set(0, 0.01, -0.085); // 앞쪽(-z)을 봄
  head.add(skull, visor);
}
const handL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.09), lambert(0x8fa3c4));
const handR = handL.clone();
const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.5, 16), lambert(0x34405a));
body.position.set(0, 0.85, -1.0);
avatar.add(head, handL, handR, body);
head.position.set(0, 1.2, -0.95);
head.rotation.y = Math.PI;
handL.position.set(-0.2, 0.85, -0.65); handR.position.set(0.2, 0.85, -0.65);
avatar.visible = false;
scene.add(avatar);

const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
function applyPose(obj, a) {
  if (!a) { return; }
  obj.position.set(-a[0], a[1], -a[2]); // 상대 기준 좌표 → 내 쪽으로 180° 돌림
  obj.quaternion.set(a[3], a[4], a[5], a[6]).premultiply(FLIP);
}
function onPose(m) {
  avatar.visible = true;
  applyPose(head, m.h);
  handL.visible = !!m.l; handR.visible = !!m.r;
  applyPose(handL, m.l); applyPose(handR, m.r);
  body.position.set(head.position.x, head.position.y - 0.45, head.position.z);
}

// ───────────────────────── VR 컨트롤러 ─────────────────────────
const raycaster = new THREE.Raycaster();
const tmpM = new THREE.Matrix4();
const controllers = [];
const factory = new XRControllerModelFactory();
for (let i = 0; i < 2; i++) {
  const ctrl = renderer.xr.getController(i);
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  const ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: 0xf1c46b }));
  ray.scale.z = 2;
  ctrl.add(ray);
  ctrl.userData.ray = ray;
  ctrl.addEventListener('connected', (e) => { ctrl.userData.src = e.data; ray.visible = e.data.targetRayMode !== 'gaze'; });
  ctrl.addEventListener('disconnected', () => { ctrl.userData.src = null; });
  ctrl.addEventListener('selectstart', () => {
    const hit = rayHit(ctrl);
    if (hit) {
      const b = buttonAtUV(hit.uv);
      if (b && press(b.id)) pulse(ctrl);
    }
  });
  rig.add(ctrl);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(factory.createControllerModel(grip));
  rig.add(grip);
  controllers.push({ ctrl, grip });
}
function rayHit(ctrl) {
  tmpM.identity().extractRotation(ctrl.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpM);
  const h = raycaster.intersectObject(panel.mesh, false);
  return h[0] || null;
}
function pulse(ctrl) {
  const gp = ctrl.userData.src && ctrl.userData.src.gamepad;
  const act = gp && gp.hapticActuators && gp.hapticActuators[0];
  if (act && act.pulse) act.pulse(0.5, 40);
}

// 마우스(PC 화면)
const mouse = new THREE.Vector2();
function mouseHit(e) {
  const r = renderer.domElement.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  const h = raycaster.intersectObject(panel.mesh, false)[0];
  return h ? buttonAtUV(h.uv) : null;
}
renderer.domElement.addEventListener('pointermove', (e) => {
  const b = mouseHit(e);
  const id = b && b.enabled ? b.id : null;
  renderer.domElement.style.cursor = id ? 'pointer' : 'default';
  if (id !== hoverId) { hoverId = id; drawPanel(); }
});
renderer.domElement.addEventListener('click', (e) => { const b = mouseHit(e); if (b) press(b.id); });

// ───────────────────────── 화면 갱신 ─────────────────────────
function render() {
  if (view) {
    const me = view.players[view.me], op = view.players[1 - view.me];
    const showdown = view.result && view.result.type === 'showdown';
    const winCards = showdown && view.result.winners.length === 1 ? view.result.hands[view.result.winners[0]].cards : null;
    const dim = (c) => !!winCards && !winCards.includes(c);
    me.hole.forEach((c, k) => setCard(myCards[k], me.folded ? null : c, dim(c)));
    if (!me.hole.length) myCards.forEach((m) => setCard(m, null));
    op.hole.forEach((c, k) => setCard(oppCards[k], op.folded ? null : c, dim(c)));
    if (!op.hole.length) oppCards.forEach((m) => setCard(m, null));
    boardCards.forEach((m, k) => setCard(m, view.board[k], dim(view.board[k])));
    setChips(myBetChips, me.bet);
    setChips(oppBetChips, op.bet);
    setChips(potChips, view.result ? 0 : view.pot);
    setChips(myStackChips, me.stack);
    setChips(oppStackChips, op.stack);
    const meDealer = view.dealer === view.me;
    dealerBtn.position.set(meDealer ? 0.19 : -0.19, TABLE_Y + 0.005, meDealer ? 0.33 : -0.33);
    dealerBtn.visible = view.phase !== 'idle';

    const L = view.legal;
    const key = `${view.handNo}-${view.phase}-${view.toAct}-${view.currentBet}`;
    if (L.can && key !== lastTurnKey) {
      raiseTo = L.minTo;
      beep(880, 0.15); setTimeout(() => beep(1175, 0.18), 120);
    }
    lastTurnKey = key;
    if (L.canRaise) raiseTo = Math.max(L.minTo, Math.min(L.maxTo, raiseTo));
  }
  drawSign();
  drawPanel();
  setStatus();
}

// ───────────────────────── 게임 진행 (방장이 판정) ─────────────────────────
function hostBroadcast() {
  if (!state) return;
  view = P.viewFor(state, 0);
  send({ t: 'view', view: P.viewFor(state, 1) });
  render();
}
function doAction(a) {
  if (role === 'host') { if (P.act(state, 0, a)) hostBroadcast(); }
  else send({ t: 'act', a });
}
function requestNext() {
  if (role === 'host') { P.nextHand(state); hostBroadcast(); }
  else send({ t: 'next' });
}
function onMessage(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'pose') { onPose(m); return; }
  if (role === 'host') {
    if (m.t === 'hello') {
      const guest = String(m.name || '상대').slice(0, 8);
      if (!state) { state = P.newGame([myName, guest]); P.startHand(state); }
      else state.players[1].name = guest;
      hostBroadcast();
    } else if (m.t === 'act') {
      if (state && P.act(state, 1, m.a)) hostBroadcast();
      else hostBroadcast();
    } else if (m.t === 'next') {
      if (state) { P.nextHand(state); hostBroadcast(); }
    }
  } else if (m.t === 'view') {
    view = m.view;
    render();
  }
}
function setConnected(v) {
  connected = v;
  if (!v) avatar.visible = false;
  render();
}

// ───────────────────────── 통신 ─────────────────────────
function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.Peer) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('PeerJS 불러오기 실패'));
    document.head.appendChild(s);
  });
}
const PEER_OPTS = { debug: 1, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }] } };
function openPeer(id) {
  return new Promise((res, rej) => {
    const p = id ? new window.Peer(id, PEER_OPTS) : new window.Peer(PEER_OPTS);
    const onErr = (e) => rej(e);
    p.on('open', () => { p.off('error', onErr); res(p); });
    p.on('error', onErr);
  });
}
let peer = null, conn = null;
function attachConn(c) {
  conn = c;
  send = (m) => { if (conn && conn.open) conn.send(m); };
  c.on('data', onMessage);
  c.on('close', () => { if (conn === c) setConnected(false); });
  setConnected(true);
}
function silentStream() {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  return ac.createMediaStreamDestination().stream;
}
let remoteAudio = null;
function playRemote(stream) {
  remoteAudio = remoteAudio || new Audio();
  remoteAudio.srcObject = stream;
  remoteAudio.play().catch(() => {});
}

async function startOnline(asHost, code) {
  await loadScript(PEERJS_URL);
  if (asHost) {
    for (let k = 0; k < 6 && !peer; k++) {
      const c = String(1000 + Math.floor(Math.random() * 9000));
      try { peer = await openPeer(ID_PREFIX + c); roomCode = c; }
      catch (e) { if (e.type !== 'unavailable-id') throw e; }
    }
    if (!peer) throw new Error('방 번호를 만들지 못했어');
    peer.on('connection', (c) => c.on('open', () => attachConn(c)));
    peer.on('call', (call) => { call.answer(localStream || silentStream()); call.on('stream', playRemote); });
  } else {
    peer = await openPeer(null);
    roomCode = code;
    await new Promise((res, rej) => {
      const c = peer.connect(ID_PREFIX + code, { reliable: true });
      const t = setTimeout(() => rej(new Error('연결 시간 초과 — 방 코드와 인터넷을 확인해 줘')), 15000);
      c.on('open', () => { clearTimeout(t); attachConn(c); res(); });
      peer.on('error', (e) => { clearTimeout(t); rej(e.type === 'peer-unavailable' ? new Error('그 방을 찾지 못했어 — 코드 확인') : e); });
    });
    send({ t: 'hello', name: myName });
    const call = peer.call(ID_PREFIX + code, localStream || silentStream());
    if (call) call.on('stream', playRemote);
  }
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* 무시 */ } });
}

function startLocal(asHost, code) { // 같은 PC 탭 2개 테스트용
  roomCode = code || '0000';
  const ch = new BroadcastChannel('vr-poker-local-' + roomCode);
  const me = asHost ? 'host' : 'guest';
  send = (m) => ch.postMessage({ from: me, m });
  ch.onmessage = (e) => {
    if (e.data.from === me) return;
    if (!connected) setConnected(true);
    onMessage(e.data.m);
  };
  if (!asHost) send({ t: 'hello', name: myName });
}

// ───────────────────────── 로비 ─────────────────────────
try { $('name').value = localStorage.getItem('vrpoker-name') || ''; } catch (e) { /* 저장 불가 */ }
if (params.get('code')) $('code').value = params.get('code');

function setStatus() {
  const s = $('status');
  if (!role) return;
  if (role === 'host' && !connected) s.textContent = '상대에게 방 코드를 알려 줘. 기다리는 중…';
  else if (connected) s.textContent = '✅ 연결됨! 게임 진행 중';
  else s.textContent = '⚠ 연결이 끊겼어';
  $('room-code').textContent = roomCode || '----';
}

async function enter(asHost) {
  myName = ($('name').value || '').trim().slice(0, 8) || (asHost ? '방장' : '손님');
  try { localStorage.setItem('vrpoker-name', myName); } catch (e) { /* 무시 */ }
  const code = $('code').value.trim();
  if (!asHost && !/^\d{4}$/.test(code)) { alert('방 코드 4자리를 입력해 줘'); return; }
  $('btn-host').disabled = $('btn-join').disabled = true;
  role = asHost ? 'host' : 'guest';
  beep(440, 0.01, 0.001); // 소리 장치 깨우기
  if ($('voice').checked && !LOCAL && navigator.mediaDevices) {
    try { localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { localStream = null; }
  }
  $('step-start').hidden = true;
  $('step-room').hidden = false;
  $('status').textContent = '서버에 연결 중…';
  try {
    if (LOCAL) startLocal(asHost, asHost ? (params.get('code') || '0000') : code);
    else await startOnline(asHost, code);
    setStatus();
    render();
    showVrButton();
  } catch (e) {
    $('status').textContent = '❌ ' + (e.message || e.type || '연결 실패') + ' — 새로고침 후 다시 해 줘';
  }
}
$('btn-host').onclick = () => enter(true);
$('btn-join').onclick = () => enter(false);

async function showVrButton() {
  const b = $('btn-vr');
  b.hidden = false;
  $('lobby').classList.add('mini');
  const ok = navigator.xr && await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
  if (!ok) { b.disabled = true; b.textContent = 'VR 미지원 기기 (PC 화면으로 플레이)'; return; }
  b.onclick = async () => {
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
      await renderer.xr.setSession(session);
      session.addEventListener('end', deskView);
    } catch (e) { $('status').textContent = 'VR 시작 실패: ' + e.message; }
  };
}

// ───────────────────────── 반복 그리기 ─────────────────────────
const tmpP = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
const pack = (o) => { o.getWorldPosition(tmpP); o.getWorldQuaternion(tmpQ); return [tmpP.x, tmpP.y, tmpP.z, tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w].map((v) => Math.round(v * 1000) / 1000); };
let lastPose = 0;

renderer.setAnimationLoop((t) => {
  const xr = renderer.xr.isPresenting;
  if (xr) { // 레이저 맞은 버튼 표시
    let hov = null;
    for (const { ctrl } of controllers) {
      if (!ctrl.userData.src) continue;
      const hit = rayHit(ctrl);
      ctrl.userData.ray.scale.z = hit ? hit.distance : 2;
      if (hit) { const b = buttonAtUV(hit.uv); if (b && b.enabled) hov = b.id; }
    }
    if (hov !== hoverId) { hoverId = hov; drawPanel(); }
  }
  if (connected && t - lastPose > 80) { // 내 머리·손 위치 보내기 (초당 약 12번)
    lastPose = t;
    const m = { t: 'pose', h: pack(camera) };
    if (xr) {
      controllers.forEach(({ grip, ctrl }) => { const src = ctrl.userData.src; if (src) m[src.handedness === 'left' ? 'l' : 'r'] = pack(grip); });
    }
    send(m);
  }
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

render();
$('hud').textContent = LOCAL ? '로컬 테스트 모드' : '';
window.__vrpoker = { press, get view() { return view; }, get buttons() { return buttons; }, renderer, scene, camera };
