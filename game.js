const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const colors = ["#50c9ce", "#ffc857", "#ff7a90", "#9b79ff", "#70d49b", "#ff9f43", "#f06d4d", "#6898e8", "#ca78a4", "#e7e1d1"];
const names = ["エル", "ノア", "ミナ", "レン", "ユウ", "サキ", "カイ", "アオ", "モモ", "ハク"];
const KILL_COOLDOWN = 15;
const TASKS_PER_CREW = 10;
const walls = [
  {x: 0, y: 0, w: 960, h: 34}, {x: 0, y: 606, w: 960, h: 34},
  {x: 0, y: 0, w: 34, h: 640}, {x: 926, y: 0, w: 34, h: 640},
  {x: 210, y: 34, w: 24, h: 140}, {x: 210, y: 280, w: 24, h: 326},
  {x: 726, y: 34, w: 24, h: 140}, {x: 726, y: 280, w: 24, h: 326},
  {x: 234, y: 205, w: 180, h: 24}, {x: 546, y: 205, w: 180, h: 24},
  {x: 234, y: 410, w: 160, h: 24}, {x: 566, y: 410, w: 160, h: 24}
];

const stations = [
  {x: 95, y: 95, w: 82, h: 65, label:"通信"},
  {x: 95, y: 500, w: 82, h: 65, label:"発電"},
  {x: 430, y: 95, w: 100, h: 65, label:"酸素"},
  {x: 790, y: 95, w: 82, h: 65, label:"医療"},
  {x: 790, y: 500, w: 82, h: 65, label:"データ"}
];

let playerCount = 10;
let players = [];
let active = 0;
let gameStarted = false;
let meeting = false;
let meetingVotes = null;
let tasks = [];
let keys = {};
let lastTime = 0;
let aiUpdateTick = 0;

const $ = id => document.getElementById(id);

function resetTasks() {
  tasks = players.filter(p => p.role === "crew").flatMap(p =>
    Array.from({length: TASKS_PER_CREW}, (_, i) => {
      const stationId = (i + p.id) % stations.length;
      return {...stations[stationId], stationId, ownerId:p.id, done:false};
    })
  );
}

function setupGame() {
  players = [];
  const impostorCount = playerCount >= 6 ? 2 : 1;
  const impostors = new Set();
  while (impostors.size < impostorCount) {
    impostors.add(Math.floor(Math.random() * playerCount));
  }
  const spawns = [
    {x: 370, y: 320}, {x: 590, y: 320}, {x: 370, y: 520}, {x: 590, y: 520},
    {x: 480, y: 320}, {x: 480, y: 520},
    {x: 425, y: 320}, {x: 535, y: 320}, {x: 425, y: 520}, {x: 535, y: 520}
  ];
  for (let i = 0; i < playerCount; i++) {
    players.push({
      id:i, name:names[i], color:colors[i],
      x:spawns[i].x, y:spawns[i].y, r:16,
      role:impostors.has(i) ? "intruder" : "crew",
      alive:true, facing:1, killCooldown:KILL_COOLDOWN, path:[], pathTimer:0
    });
  }
  resetTasks();
  active = 0;
  gameStarted = true;
  meeting = false;
  $("lobby").style.display = "none";
  $("cooldownRow").hidden = players[0].role !== "intruder";
  $("personalTaskRow").hidden = players[0].role !== "crew";
  showRole(players[0]);
  setObjective(players[0].role === "intruder"
    ? "侵入者として乗組員を排除しよう"
    : "タスク端末へ移動して任務をこなそう");
  updateUI();
}

function showRole(player) {
  const card = $("roleCard");
  card.classList.add("visible");
  $("roleEyebrow").textContent = `${player.name}の役職`;
  $("roleTitle").textContent = player.role === "intruder" ? "侵入者" : "乗組員";
  $("roleTitle").style.color = player.role === "intruder" ? "var(--red)" : "var(--cyan)";
  $("roleText").textContent = player.role === "intruder"
    ? "乗組員を見つけて追放されないようにしよう。Eキーで近くの相手を排除できる。"
    : "自分のタスクは10個。生存中の乗組員全員でタスクを完了するか、侵入者を追放しよう。";
  updateTurnBadge();
}

function circleRectCollision(px, py, r, rect) {
  const cx = Math.max(rect.x, Math.min(px, rect.x + rect.w));
  const cy = Math.max(rect.y, Math.min(py, rect.y + rect.h));
  return (px-cx)*(px-cx)+(py-cy)*(py-cy) < r*r;
}

function canMove(p, nx, ny) {
  if (nx < p.r + 34 || nx > canvas.width-p.r-34 || ny < p.r+34 || ny > canvas.height-p.r-34) return false;
  return !walls.some(w => circleRectCollision(nx, ny, p.r, w));
}

function update(dt) {
  if (!gameStarted || meeting || $("roleCard").classList.contains("visible")) return;

  const p = players[active];
  let dx = 0, dy = 0;
  if (p.alive) {
    if (keys.w || keys.arrowup) dy--;
    if (keys.s || keys.arrowdown) dy++;
    if (keys.a || keys.arrowleft) dx--;
    if (keys.d || keys.arrowright) dx++;
  }
  if (dx && dy) { dx *= .707; dy *= .707; }

  const speed = 190;
  const nx = p.x + dx * speed * dt;
  const ny = p.y + dy * speed * dt;
  if (canMove(p, nx, p.y)) p.x = nx;
  if (canMove(p, p.x, ny)) p.y = ny;
  if (dx) p.facing = dx;

  players.forEach(player => {
    player.killCooldown = Math.max(0, player.killCooldown - dt);
  });
  updateCooldownUI();
  aiUpdateTick += dt;
  if (aiUpdateTick >= .08) {
    aiUpdateTick = 0;
    updateAI();
  }
}

function findPath(bot, tx, ty) {
  const size = 20, cols = canvas.width / size, rows = canvas.height / size;
  const startX = Math.floor(bot.x / size), startY = Math.floor(bot.y / size);
  const goalX = Math.floor(tx / size), goalY = Math.floor(ty / size);
  const start = startY * cols + startX, goal = goalY * cols + goalX;
  const previous = new Int32Array(cols * rows).fill(-1);
  const queue = [start];
  previous[start] = start;
  for (let head = 0; head < queue.length && previous[goal] === -1; head++) {
    const current = queue[head], x = current % cols, y = Math.floor(current / cols);
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = x + dx, ny = y + dy, next = ny * cols + nx;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || previous[next] !== -1) continue;
      if (!canMove(bot, nx * size + size / 2, ny * size + size / 2)) continue;
      previous[next] = current;
      queue.push(next);
    }
  }
  if (previous[goal] === -1) return [];
  const path = [];
  for (let current = goal; current !== start; current = previous[current]) {
    path.push({x:(current % cols) * size + size / 2, y:Math.floor(current / cols) * size + size / 2});
  }
  return path.reverse();
}

function updateAI() {
  players.forEach((bot, index) => {
    if (!gameStarted || index === 0 || !bot.alive) return;

    let tx, ty;
    if (bot.role === "intruder") {
      const targets = players.filter(p => p.alive && p.role === "crew");
      const target = targets.reduce((near, p) => {
        if (!near) return p;
        return Math.hypot(bot.x-p.x, bot.y-p.y) < Math.hypot(bot.x-near.x, bot.y-near.y) ? p : near;
      }, null);
      if (target) {
        tx = target.x;
        ty = target.y;
        if (bot.killCooldown <= 0 && Math.hypot(bot.x-target.x, bot.y-target.y) < 38 &&
            Math.random() < .055) {
          target.alive = false;
          bot.killCooldown = KILL_COOLDOWN;
          setObjective(`${target.name} が艦内で見つかった`);
          updateUI();
          checkWin();
        }
      }
    } else {
      const undone = tasks.find(t => t.ownerId === bot.id && !t.done);
      if (undone) {
        tx = undone.x + undone.w/2;
        ty = undone.y + undone.h/2;
        if (Math.abs(bot.x-tx) < 34 && Math.abs(bot.y-ty) < 34 &&
            Math.random() < .018) {
          undone.done = true;
          updateTaskUI();
          checkWin();
        }
      } else {
        tx = bot.x + (Math.random()-.5)*20;
        ty = bot.y + (Math.random()-.5)*20;
      }
    }
    if (tx === undefined || ty === undefined) return;
    bot.pathTimer -= .08;
    if (bot.pathTimer <= 0) {
      bot.path = findPath(bot, tx, ty);
      bot.pathTimer = .8;
    }
    const waypoint = bot.path[0];
    if (waypoint) {
      const dx = waypoint.x - bot.x, dy = waypoint.y - bot.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 1) {
        bot.path.shift();
        return;
      }
      const step = Math.min(distance, bot.role === "intruder" ? 5.2 : 4.4);
      const nx = bot.x + dx / distance * step;
      const ny = bot.y + dy / distance * step;
      if (canMove(bot, nx, bot.y)) bot.x = nx;
      if (canMove(bot, bot.x, ny)) bot.y = ny;
      if (Math.hypot(waypoint.x - bot.x, waypoint.y - bot.y) < 1) bot.path.shift();
    }
  });
}

function interact() {
  if (!gameStarted || meeting || $("roleCard").classList.contains("visible")) return;
  const p = players[active];
  if (!p.alive) return;

  if (p.role === "intruder") {
    if (p.killCooldown > 0) {
      setObjective(`キルまであと ${Math.ceil(p.killCooldown)} 秒`);
      return;
    }
    let target = null, nearest = 48;
    players.forEach(q => {
      if (q.alive && q.role === "crew") {
        const d = Math.hypot(p.x-q.x, p.y-q.y);
        if (d < nearest) { target=q; nearest=d; }
      }
    });
    if (target) {
      target.alive=false;
      p.killCooldown=KILL_COOLDOWN;
      setObjective(`${target.name} を排除した`);
      updateUI();
      checkWin();
    }
    return;
  }

  const station = tasks.find(t => t.ownerId === p.id && !t.done &&
    Math.abs(p.x-(t.x+t.w/2)) < t.w/2+35 &&
    Math.abs(p.y-(t.y+t.h/2)) < t.h/2+35);
  if (station) {
    station.done=true;
    setObjective(`${station.label}タスク完了`);
    updateTaskUI();
    checkWin();
  } else {
    setObjective(tasks.some(t => t.ownerId === p.id && !t.done)
      ? "タスク端末の近くへ移動してE" : "自分のタスクはすべて完了");
  }
}

function startMeeting(reportedName="緊急ボタン") {
  if (!gameStarted || meeting || $("roleCard").classList.contains("visible") || !players[0].alive) return;
  meeting = true;
  meetingVotes = new Array(players.length).fill(null);
  const grid = $("voteGrid");
  grid.innerHTML = "";
  players.forEach((p, i) => {
    const button = document.createElement("button");
    button.textContent = p.alive ? p.name : `${p.name}（退場）`;
    if (!p.alive) button.classList.add("eliminated");
    button.disabled = !p.alive || !players[0].alive;
    button.onclick = () => castVote(i);
    grid.appendChild(button);
  });
  $("meeting").querySelector("h2").textContent = `${reportedName} - 投票`;
  $("meeting").classList.remove("hidden");
  updateTurnBadge();
  if (!players[0].alive) {
    $("meeting").querySelector("h2").textContent = "AIが投票中...";
    setTimeout(() => autoAIVotes(), 500);
  }
}

function castVote(targetIndex) {
  if (!meeting) return;
  meetingVotes[0] = targetIndex;
  [...$("voteGrid").children].forEach(b => b.classList.remove("selected"));
  $("voteGrid").children[targetIndex].classList.add("selected");
  [...$("voteGrid").children].forEach(b => b.disabled=true);
  $("meeting").querySelector("h2").textContent = "AIが投票中...";
  setTimeout(autoAIVotes, 550);
}

function autoAIVotes() {
  if (!meeting) return;
  players.forEach((bot, index) => {
    if (index === 0 || !bot.alive) return;
    const candidates = players
      .map((p,i) => ({p,i}))
      .filter(({p}) => p.alive)
      .filter(({i}) => i !== index);
    if (!candidates.length) return;
    let target;
    if (bot.role === "crew") {
      const suspected = candidates
        .filter(({p}) => p.role === "intruder")
        .map(({i}) => i);
      target = suspected.length && Math.random() < .35
        ? suspected[Math.floor(Math.random()*suspected.length)]
        : candidates[Math.floor(Math.random()*candidates.length)].i;
    } else {
      const crew = candidates
        .filter(({p}) => p.role === "crew")
        .map(({i}) => i);
      target = crew.length && Math.random() < .65
        ? crew[Math.floor(Math.random()*crew.length)]
        : candidates[Math.floor(Math.random()*candidates.length)].i;
    }
    meetingVotes[index] = target;
  });
  setTimeout(resolveVote, 500);
}

function resolveVote() {
  const counts = new Array(players.length).fill(0);
  meetingVotes.forEach(v => { if (v !== null) counts[v]++; });
  let max = -1, tied = false, winner = -1;
  counts.forEach((n,i) => {
    if (!players[i].alive) return;
    if (n > max) { max=n; winner=i; tied=false; }
    else if (n === max) tied=true;
  });
  if (!tied && winner >= 0) {
    players[winner].alive=false;
  }
  $("meeting").classList.add("hidden");
  meeting=false;
  if (!checkWin()) {
    if (!players[0].alive) setObjective("あなたは退場しました。AIの戦いを見守ろう");
    updateUI();
  }
}

function checkWin() {
  const aliveIntruders = players.filter(p=>p.alive && p.role==="intruder").length;
  const aliveCrew = players.filter(p=>p.alive && p.role==="crew").length;
  if (aliveIntruders === 0) { endGame(true, "侵入者を追放した！"); return true; }
  if (aliveIntruders >= aliveCrew) { endGame(false, "侵入者が宇宙ステーションを制圧した"); return true; }
  const remainingTasks = tasks.filter(t => players[t.ownerId].alive);
  if (remainingTasks.length && remainingTasks.every(t => t.done)) {
    endGame(true, "生存中の乗組員のタスクをすべて完了！"); return true;
  }
  return false;
}

function endGame(crewWon, text) {
  gameStarted=false;
  $("gameOver").classList.remove("hidden");
  $("gameOverTitle").textContent = crewWon ? "乗組員勝利" : "侵入者勝利";
  $("gameOverEyebrow").textContent = crewWon ? "MISSION COMPLETE" : "SYSTEM OVERRUN";
  $("gameOverText").textContent=text;
}

function setObjective(text) {
  $("objective").textContent=text;
}

function updateTaskUI() {
  const teamTasks = tasks.filter(t => players[t.ownerId].alive);
  const done = teamTasks.filter(t => t.done).length;
  const personal = tasks.filter(t => t.ownerId === 0);
  $("taskCount").textContent=`${done} / ${teamTasks.length}`;
  $("taskProgress").style.width=`${teamTasks.length ? done/teamTasks.length*100 : 0}%`;
  $("personalTaskCount").textContent=`${personal.filter(t => t.done).length} / ${personal.length}`;
}

function updateUI() {
  $("aliveCount").textContent=players.filter(p=>p.alive).length;
  updateTaskUI();
  updateTurnBadge();
  updateCooldownUI();
}

function updateCooldownUI() {
  if (players[0]?.role === "intruder") {
    $("killCooldown").textContent = players[0].killCooldown > 0
      ? `${Math.ceil(players[0].killCooldown)} 秒` : "準備完了";
  }
}

function updateTurnBadge() {
  if (!gameStarted) $("turnBadge").textContent="LOBBY";
  else if (meeting) $("turnBadge").textContent="会議中";
  else if (players[active]) $("turnBadge").textContent=`${players[active].name} のターン`;
}

function draw() {
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#a9b1ad";
  ctx.fillRect(0,0,canvas.width,canvas.height);

  ctx.fillStyle="#c9c5b7";
  ctx.fillRect(34,34,892,572);
  ctx.strokeStyle="#858b88";
  ctx.lineWidth=2;
  for (let x=34;x<926;x+=40) {
    ctx.beginPath(); ctx.moveTo(x,34); ctx.lineTo(x,606); ctx.stroke();
  }
  for (let y=34;y<606;y+=40) {
    ctx.beginPath(); ctx.moveTo(34,y); ctx.lineTo(926,y); ctx.stroke();
  }

  ctx.fillStyle="#2f3146";
  walls.forEach(w => ctx.fillRect(w.x,w.y,w.w,w.h));

  ctx.fillStyle="#f5edcf";
  stations.forEach((s, stationId)=>{
    const personal = tasks.filter(t => t.ownerId === 0 && t.stationId === stationId);
    const remaining = personal.filter(t => !t.done).length;
    const completed = personal.length > 0 && remaining === 0;
    ctx.fillStyle=completed ? "#79c39c" : "#f5edcf";
    ctx.fillRect(s.x,s.y,s.w,s.h);
    ctx.strokeStyle="#2f3146"; ctx.lineWidth=4;
    ctx.strokeRect(s.x,s.y,s.w,s.h);
    ctx.fillStyle="#2f3146";
    ctx.textAlign="center"; ctx.font="900 13px Trebuchet MS";
    ctx.fillText(personal.length ? `${s.label} 残${remaining}` : s.label, s.x+s.w/2, s.y+s.h/2+5);
  });

  players.forEach(p=>{
    if (!p.alive) {
      ctx.globalAlpha=.25;
    }
    ctx.fillStyle=p.color;
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle="#28263d"; ctx.lineWidth=3; ctx.stroke();
    ctx.fillStyle="#28263d";
    ctx.beginPath();
    ctx.arc(p.x+p.r*.35*p.facing,p.y-4,4,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=1;
    ctx.fillStyle="#28263d";
    ctx.textAlign="center"; ctx.font="900 12px Trebuchet MS";
    ctx.fillText(p.name,p.x,p.y-p.r-8);
  });

  if (gameStarted && !meeting && players[active]) {
    const p=players[active];
    ctx.strokeStyle="#fff"; ctx.lineWidth=3;
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r+7,0,Math.PI*2); ctx.stroke();
  }
}

function loop(time) {
  const dt=Math.min((time-lastTime)/1000,.035);
  lastTime=time;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}

$("minusPlayers").onclick=()=>{ if(playerCount<=4)return; playerCount--; $("playerCount").textContent=playerCount; $("aliveCount").textContent=playerCount; };
$("plusPlayers").onclick=()=>{ if(playerCount>=10)return; playerCount++; $("playerCount").textContent=playerCount; $("aliveCount").textContent=playerCount; };
$("startGame").onclick=setupGame;
$("closeRole").onclick=()=>{ $("roleCard").classList.remove("visible"); updateTurnBadge(); };
$("restart").onclick=()=>location.reload();

window.addEventListener("keydown",e=>{
  const key=e.key.toLowerCase();
  keys[key]=true;
  if (key.startsWith("arrow")) e.preventDefault();
  if (key==="e") interact();
  if (key==="r") startMeeting("緊急会議");
});
window.addEventListener("keyup",e=>{ keys[e.key.toLowerCase()]=false; });

draw();
requestAnimationFrame(loop);
