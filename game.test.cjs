const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function game() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        textContent: "", style: {}, hidden: false, children: [],
        classList: {
          add: value => classes.add(value),
          remove: value => classes.delete(value),
          contains: value => classes.has(value)
        },
        getContext: () => new Proxy({}, {get: () => () => {}}),
        querySelector: () => element(`${id}-heading`),
        appendChild(child) { this.children.push(child); }
      });
    }
    return elements.get(id);
  }
  const canvas = element("game");
  canvas.width = 960;
  canvas.height = 640;
  const context = vm.createContext({
    document: {getElementById: element, createElement: () => ({classList: {add() {}, remove() {}}})},
    window: {addEventListener() {}}, requestAnimationFrame() {}, setTimeout,
    location: {reload() {}}
  });
  vm.runInContext(fs.readFileSync(`${__dirname}/game.js`, "utf8"), context);
  return {run: code => vm.runInContext(code, context), element};
}

test("人数を4〜10人に設定でき、全員が有効な位置に出現する", () => {
  const {run, element} = game();
  assert.equal(run("playerCount"), 10);
  for (let i = 0; i < 10; i++) element("plusPlayers").onclick();
  assert.equal(run("playerCount"), 10);
  run("setupGame()");
  assert.equal(run("players.length"), 10);
  assert.equal(run("players.every(p => Number.isFinite(p.x) && canMove(p, p.x, p.y))"), true);
  for (let i = 0; i < 10; i++) element("minusPlayers").onclick();
  assert.equal(run("playerCount"), 4);
});

test("通信を含む全端末に各開始位置から通行可能", () => {
  const {run} = game();
  run("playerCount = 10; setupGame()");
  assert.equal(run(`players.every(p => tasks.every(t => {
    const path = findPath(p, t.x + t.w / 2, t.y + t.h / 2);
    return path.length > 0 && path.every(point => canMove(p, point.x, point.y));
  }))`), true);
  assert.equal(run("canMove(players[0], 222, 250)"), true);
});

test("AIが通信室まで移動してタスクを完了できる", () => {
  const {run} = game();
  run(`setupGame();
    players.forEach((p, i) => { p.role = "crew"; p.alive = i < 2; });
    Math.random = () => 0;
    for (let i = 0; i < 1500 && !tasks[0].done; i++) updateAI();`);
  assert.equal(run("tasks[0].done"), true);
});

test("プレイヤーとAIのキルには15秒のクールタイムが適用される", () => {
  const {run} = game();
  run(`setupGame(); document.getElementById("roleCard").classList.remove("visible");
    players.forEach(p => { p.role = "crew"; p.alive = true; });
    players[0].role = "intruder"; players[1].x = players[0].x; players[1].y = players[0].y;`);
  run("interact()");
  assert.equal(run("players[1].alive"), true);
  run("players[0].killCooldown = 0; interact()");
  assert.equal(run("players[1].alive"), false);
  assert.equal(run("players[0].killCooldown"), 15);
  run("players[2].x = players[0].x; players[2].y = players[0].y; interact()");
  assert.equal(run("players[2].alive"), true);
  run("players[0].killCooldown = 0; interact()");
  assert.equal(run("players[2].alive"), false);

  run(`setupGame(); players.forEach(p => { p.role = "crew"; p.alive = true; });
    players[1].role = "intruder"; players[1].x = players[0].x; players[1].y = players[0].y;
    Math.random = () => 0; updateAI()`);
  assert.equal(run("players[0].alive"), true);
  run("players[1].killCooldown = 0; updateAI()");
  assert.equal(run("players[0].alive"), false);
  assert.equal(run("players[1].killCooldown"), 15);
});

test("プレイヤー退場後もAIは動作し、会議後にAIの役職は表示されない", () => {
  const {run} = game();
  run(`setupGame(); document.getElementById("roleCard").classList.remove("visible");
    players[0].alive = false; players[1].killCooldown = 5; update(1)`);
  assert.equal(run("players[1].killCooldown"), 4);
  run("meeting = true; meetingVotes = players.map(() => null); resolveVote()");
  assert.equal(run("active"), 0);
  assert.equal(run('document.getElementById("roleCard").classList.contains("visible")'), false);
});
