const TILE = 32;
const COLS = 26;
const ROWS = 18;
const POWERUPS = [
  { key: "speed", color: "#22c55e", label: "Speed" },
  { key: "bombs", color: "#facc15", label: "Extra Bomb" },
  { key: "range", color: "#fb7185", label: "Blast Up" },
  { key: "remote", color: "#38bdf8", label: "Remote" },
  { key: "kick", color: "#f97316", label: "Kick" },
  { key: "shield", color: "#a78bfa", label: "Shield" },
  { key: "invisible", color: "#94a3b8", label: "Invisible" },
  { key: "phase", color: "#2dd4bf", label: "Phase" },
  { key: "pierce", color: "#f472b6", label: "Pierce" },
  { key: "slowAura", color: "#60a5fa", label: "Slow Aura" },
];

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const difficultySelect = document.getElementById("difficulty");
const restartButton = document.getElementById("restart");
const messageEl = document.getElementById("message");
const statsEl = document.getElementById("playerStats");

const keys = new Set();
const state = {
  board: [],
  flames: [],
  bombs: [],
  crates: new Set(),
  powerups: new Map(),
  players: [],
  running: true,
  lastTime: 0,
};

function posKey(x, y) {
  return `${x},${y}`;
}

function makePlayer(id, x, y, human = false, aiLevel = 1) {
  return {
    id,
    x: x * TILE + TILE / 2,
    y: y * TILE + TILE / 2,
    radius: 11,
    color: human ? "#f8fafc" : ["#ef4444", "#fb7185", "#f97316", "#8b5cf6", "#14b8a6"][id - 1],
    speed: human ? 120 : 92 + aiLevel * 10,
    maxBombs: 1,
    range: 2,
    bombsPlaced: 0,
    alive: true,
    human,
    aiLevel,
    aiTimer: 0,
    target: null,
    invulnerableUntil: performance.now() + 1800,
    invisUntil: 0,
    phaseUntil: 0,
    shieldCharges: 0,
    remote: false,
    kick: false,
    pierce: false,
    slowAuraUntil: 0,
  };
}

function buildBoard() {
  state.board = Array.from({ length: ROWS }, (_, y) =>
    Array.from({ length: COLS }, (_, x) => {
      if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) return "wall";
      if (x % 2 === 0 && y % 2 === 0) return "wall";
      return "floor";
    }),
  );

  state.crates.clear();
  state.powerups.clear();
  state.bombs = [];
  state.flames = [];

  const safeZones = new Set([
    "1,1", "1,2", "2,1",
    `${COLS - 2},1`, `${COLS - 2},2`, `${COLS - 3},1`,
    `1,${ROWS - 2}`, `1,${ROWS - 3}`, `2,${ROWS - 2}`,
    `${COLS - 2},${ROWS - 2}`, `${COLS - 2},${ROWS - 3}`, `${COLS - 3},${ROWS - 2}`,
    `${Math.floor(COLS / 2)},1`, `${Math.floor(COLS / 2) - 1},1`, `${Math.floor(COLS / 2)},2`,
  ]);

  for (let y = 1; y < ROWS - 1; y += 1) {
    for (let x = 1; x < COLS - 1; x += 1) {
      const key = posKey(x, y);
      if (state.board[y][x] !== "floor" || safeZones.has(key)) continue;
      if (Math.random() < 0.72) {
        state.crates.add(key);
        if (Math.random() < 0.32) {
          const power = POWERUPS[Math.floor(Math.random() * POWERUPS.length)];
          state.powerups.set(key, power.key);
        }
      }
    }
  }
}

function setupGame() {
  buildBoard();
  const level = Number(difficultySelect.value);
  state.players = [
    makePlayer(0, 1, 1, true, level),
    makePlayer(1, COLS - 2, 1, false, level),
    makePlayer(2, 1, ROWS - 2, false, Math.min(5, level + 1)),
    makePlayer(3, COLS - 2, ROWS - 2, false, Math.min(5, level + 2)),
    makePlayer(4, Math.floor(COLS / 2), 1, false, Math.min(5, level + 3)),
  ];
  state.running = true;
  state.lastTime = 0;
  messageEl.textContent = "Clear the arena.";
}

function cellAtPixel(px, py) {
  return {
    x: Math.max(0, Math.min(COLS - 1, Math.floor(px / TILE))),
    y: Math.max(0, Math.min(ROWS - 1, Math.floor(py / TILE))),
  };
}

function isBombAt(x, y) {
  return state.bombs.find((bomb) => Math.round(bomb.x) === x && Math.round(bomb.y) === y);
}

function bombReady(bomb) {
  return performance.now() - bomb.placedAt >= bomb.fuse;
}

function isBlocked(x, y, player = null) {
  if (!state.board[y] || state.board[y][x] === "wall") return true;
  const key = posKey(x, y);
  if (state.crates.has(key) && (!player || performance.now() > player.phaseUntil)) return true;
  const bomb = isBombAt(x, y);
  if (!bomb) return false;
  if (!player) return true;
  if (bomb.ownerId === player.id && (bomb.passableByOwner || performance.now() < bomb.graceUntil)) return false;
  return true;
}

function canMoveTo(player, px, py) {
  const samples = [
    cellAtPixel(px - player.radius, py - player.radius),
    cellAtPixel(px + player.radius, py - player.radius),
    cellAtPixel(px - player.radius, py + player.radius),
    cellAtPixel(px + player.radius, py + player.radius),
  ];

  return samples.every(({ x, y }) => !isBlocked(x, y, player));
}

function tryKick(player, dx, dy) {
  if (!dx && !dy) return;
  const front = cellAtPixel(player.x + dx * TILE, player.y + dy * TILE);
  const bomb = isBombAt(front.x, front.y);
  if (bomb && !bomb.vx && !bomb.vy) {
    bomb.vx = Math.sign(dx);
    bomb.vy = Math.sign(dy);
  }
}

function applyPowerup(player, type) {
  const now = performance.now();
  if (type === "speed") player.speed = Math.min(player.speed + 18, 220);
  if (type === "bombs") player.maxBombs = Math.min(player.maxBombs + 1, 6);
  if (type === "range") player.range = Math.min(player.range + 1, 7);
  if (type === "remote") player.remote = true;
  if (type === "kick") player.kick = true;
  if (type === "shield") player.shieldCharges += 1;
  if (type === "invisible") player.invisUntil = now + 9000;
  if (type === "phase") player.phaseUntil = now + 7000;
  if (type === "pierce") player.pierce = true;
  if (type === "slowAura") player.slowAuraUntil = now + 12000;
}

function movePlayer(player, dx, dy, dt) {
  if (!player.alive) return;
  const now = performance.now();
  let speed = player.speed;

  if (now < player.slowAuraUntil) speed *= 0.7;
  for (const enemy of state.players) {
    if (!enemy.alive || enemy.id === player.id) continue;
    if (now < enemy.slowAuraUntil) {
      const distance = Math.hypot(enemy.x - player.x, enemy.y - player.y);
      if (distance < TILE * 2.2) speed *= 0.72;
    }
  }

  const nextX = player.x + dx * speed * dt;
  const nextY = player.y + dy * speed * dt;

  if (canMoveTo(player, nextX, player.y)) {
    player.x = nextX;
  } else if (player.kick) {
    tryKick(player, dx, 0);
  }

  if (canMoveTo(player, player.x, nextY)) {
    player.y = nextY;
  } else if (player.kick) {
    tryKick(player, 0, dy);
  }

  const tile = cellAtPixel(player.x, player.y);
  const tileKey = posKey(tile.x, tile.y);
  if (state.powerups.has(tileKey) && !state.crates.has(tileKey)) {
    applyPowerup(player, state.powerups.get(tileKey));
    state.powerups.delete(tileKey);
  }
}

function placeBomb(player) {
  if (!player.alive || player.bombsPlaced >= player.maxBombs) return;
  const tile = cellAtPixel(player.x, player.y);
  if (isBombAt(tile.x, tile.y) || state.board[tile.y][tile.x] === "wall") return;
  if (state.crates.has(posKey(tile.x, tile.y))) return;

  state.bombs.push({
    x: tile.x,
    y: tile.y,
    ownerId: player.id,
    range: player.range,
    placedAt: performance.now(),
    fuse: 2200,
    passableByOwner: true,
    graceUntil: performance.now() + 700,
    remote: player.remote,
    vx: 0,
    vy: 0,
    pierce: player.pierce,
  });
  player.bombsPlaced += 1;
}

function detonateRemote(player) {
  const bomb = state.bombs.find((item) => item.ownerId === player.id && item.remote);
  if (bomb) explodeBomb(bomb);
}

function explodeBomb(bomb) {
  const index = state.bombs.indexOf(bomb);
  if (index === -1) return;
  state.bombs.splice(index, 1);
  const owner = state.players.find((player) => player.id === bomb.ownerId);
  if (owner) owner.bombsPlaced = Math.max(0, owner.bombsPlaced - 1);

  const now = performance.now();
  const addFlame = (x, y) => {
    state.flames.push({ x, y, expiresAt: now + 650 });
    const key = posKey(x, y);
    const hadCrate = state.crates.has(key);
    if (hadCrate) state.crates.delete(key);
    const chained = isBombAt(x, y);
    if (chained && bombReady(chained)) explodeBomb(chained);
    return hadCrate;
  };

  addFlame(Math.round(bomb.x), Math.round(bomb.y));
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of dirs) {
    for (let step = 1; step <= bomb.range; step += 1) {
      const x = Math.round(bomb.x) + dx * step;
      const y = Math.round(bomb.y) + dy * step;
      if (!state.board[y] || state.board[y][x] === "wall") break;
      const hitCrate = addFlame(x, y);
      if (hitCrate && !bomb.pierce) break;
    }
  }
}

function hitByFlame(player) {
  if (!player.alive) return;
  const tile = cellAtPixel(player.x, player.y);
  const onFlame = state.flames.some((flame) => flame.x === tile.x && flame.y === tile.y);
  if (!onFlame) return;
  const now = performance.now();
  if (now < player.invulnerableUntil) return;
  if (player.shieldCharges > 0) {
    player.shieldCharges -= 1;
    player.invulnerableUntil = now + 1200;
    return;
  }
  player.alive = false;
}

function updateBombs(dt) {
  for (const bomb of [...state.bombs]) {
    if (bomb.vx || bomb.vy) {
      const nextX = bomb.x + bomb.vx * dt * 7;
      const nextY = bomb.y + bomb.vy * dt * 7;
      const tx = Math.round(nextX);
      const ty = Math.round(nextY);
      if (isBlocked(tx, ty)) {
        bomb.vx = 0;
        bomb.vy = 0;
      } else {
        bomb.x = nextX;
        bomb.y = nextY;
      }
    }

    const tileX = Math.round(bomb.x);
    const tileY = Math.round(bomb.y);
    bomb.passableByOwner = false;
    const owner = state.players.find((player) => player.id === bomb.ownerId);
    if (owner) {
      const ownerTile = cellAtPixel(owner.x, owner.y);
      if (ownerTile.x === tileX && ownerTile.y === tileY) bomb.passableByOwner = true;
    }

    if (!bomb.remote && bombReady(bomb)) {
      bomb.x = tileX;
      bomb.y = tileY;
      explodeBomb(bomb);
    } else {
      bomb.x = tileX;
      bomb.y = tileY;
    }
  }
}

function updateFlames() {
  const now = performance.now();
  state.flames = state.flames.filter((flame) => flame.expiresAt > now);
}

function lineClear(a, b) {
  if (a.x === b.x) {
    const start = Math.min(a.y, b.y);
    const end = Math.max(a.y, b.y);
    for (let y = start; y <= end; y += 1) {
      if (state.board[y][a.x] === "wall" || state.crates.has(posKey(a.x, y))) return false;
    }
    return true;
  }
  if (a.y === b.y) {
    const start = Math.min(a.x, b.x);
    const end = Math.max(a.x, b.x);
    for (let x = start; x <= end; x += 1) {
      if (state.board[a.y][x] === "wall" || state.crates.has(posKey(x, a.y))) return false;
    }
    return true;
  }
  return false;
}

function isDangerTile(x, y) {
  if (state.flames.some((flame) => flame.x === x && flame.y === y)) return true;
  return state.bombs.some((bomb) => {
    const bx = Math.round(bomb.x);
    const by = Math.round(bomb.y);
    if (bx === x && by === y) return true;
    if (bx !== x && by !== y) return false;
    if (Math.abs(bx - x) + Math.abs(by - y) > bomb.range) return false;
    return lineClear({ x: bx, y: by }, { x, y });
  });
}

function findNearestSafeTile(from) {
  const queue = [from];
  const visited = new Set([posKey(from.x, from.y)]);
  while (queue.length) {
    const current = queue.shift();
    if (!isDangerTile(current.x, current.y) && !isBlocked(current.x, current.y)) return current;
    const options = [
      { x: current.x + 1, y: current.y },
      { x: current.x - 1, y: current.y },
      { x: current.x, y: current.y + 1 },
      { x: current.x, y: current.y - 1 },
    ];
    for (const next of options) {
      const key = posKey(next.x, next.y);
      if (visited.has(key) || isBlocked(next.x, next.y)) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return from;
}

function stepTowards(player, target, dt) {
  const tx = target.x * TILE + TILE / 2;
  const ty = target.y * TILE + TILE / 2;
  const dx = tx - player.x;
  const dy = ty - player.y;
  const length = Math.hypot(dx, dy) || 1;
  movePlayer(player, dx / length, dy / length, dt);
}

function updateAI(player, dt) {
  if (!player.alive) return;
  const tile = cellAtPixel(player.x, player.y);
  const now = performance.now();
  const opponents = state.players.filter((p) => p.alive && p.id !== player.id);
  const visibleOpponents = opponents.filter((p) => now > p.invisUntil || player.aiLevel >= 4);
  const closest = visibleOpponents.sort((a, b) =>
    Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y),
  )[0];

  if (isDangerTile(tile.x, tile.y)) {
    player.target = findNearestSafeTile(tile);
    stepTowards(player, player.target, dt);
    return;
  }

  player.aiTimer -= dt;
  if (player.aiTimer <= 0) {
    player.aiTimer = Math.max(0.14, 0.84 - player.aiLevel * 0.11);
    if (closest) {
      const targetTile = cellAtPixel(closest.x, closest.y);
      const sameLane = lineClear(tile, targetTile)
        && (tile.x === targetTile.x || tile.y === targetTile.y)
        && Math.abs(tile.x - targetTile.x) + Math.abs(tile.y - targetTile.y) <= player.range + 1;

      if (sameLane && player.aiLevel >= 2) {
        placeBomb(player);
      } else {
        const options = [
          { x: tile.x + 1, y: tile.y },
          { x: tile.x - 1, y: tile.y },
          { x: tile.x, y: tile.y + 1 },
          { x: tile.x, y: tile.y - 1 },
        ].filter((next) => !isBlocked(next.x, next.y) && !isDangerTile(next.x, next.y));

        const greedy = options.sort((a, b) => {
          const da = Math.abs(a.x - targetTile.x) + Math.abs(a.y - targetTile.y);
          const db = Math.abs(b.x - targetTile.x) + Math.abs(b.y - targetTile.y);
          return da - db;
        });

        const randomFactor = Math.max(0, 4 - player.aiLevel);
        player.target = greedy[Math.floor(Math.random() * Math.min(greedy.length || 1, 1 + randomFactor))] || tile;

        const adjacentCrate = [
          { x: tile.x + 1, y: tile.y },
          { x: tile.x - 1, y: tile.y },
          { x: tile.x, y: tile.y + 1 },
          { x: tile.x, y: tile.y - 1 },
        ].some((next) => state.crates.has(posKey(next.x, next.y)));

        if (adjacentCrate && player.aiLevel >= 3 && Math.random() < 0.45 + player.aiLevel * 0.07) {
          placeBomb(player);
        }

        if (player.remote && player.aiLevel >= 4) {
          const remoteBomb = state.bombs.find((bomb) => bomb.ownerId === player.id && bomb.remote);
          if (remoteBomb && isDangerTile(targetTile.x, targetTile.y)) detonateRemote(player);
        }
      }
    }
  }

  if (player.target) {
    stepTowards(player, player.target, dt);
  }
}

function updateHuman(dt) {
  const player = state.players[0];
  if (!player.alive) return;
  let dx = 0;
  let dy = 0;
  if (keys.has("ArrowLeft") || keys.has("a")) dx -= 1;
  if (keys.has("ArrowRight") || keys.has("d")) dx += 1;
  if (keys.has("ArrowUp") || keys.has("w")) dy -= 1;
  if (keys.has("ArrowDown") || keys.has("s")) dy += 1;
  const length = Math.hypot(dx, dy) || 1;
  movePlayer(player, dx / length, dy / length, dt);
}

function updateStats() {
  const player = state.players[0];
  const active = [];
  if (performance.now() < player.invisUntil) active.push("Invisible");
  if (performance.now() < player.phaseUntil) active.push("Phase");
  if (performance.now() < player.slowAuraUntil) active.push("Slow Aura");
  if (player.remote) active.push("Remote");
  if (player.kick) active.push("Kick");
  if (player.pierce) active.push("Pierce");
  statsEl.textContent = `Bombs ${player.maxBombs} | Range ${player.range} | Speed ${Math.round(player.speed)} | Shield ${player.shieldCharges} | ${active.join(", ") || "No active mods"}`;
}

function checkWinLose() {
  const human = state.players[0];
  const enemiesAlive = state.players.slice(1).filter((player) => player.alive).length;
  if (!human.alive && state.running) {
    state.running = false;
    messageEl.textContent = "You were blown up. Press Restart to try again.";
  } else if (human.alive && enemiesAlive === 0 && state.running) {
    state.running = false;
    messageEl.textContent = "Arena cleared. You win.";
  } else if (state.running) {
    messageEl.textContent = `${enemiesAlive} opponents left.`;
  }
}

function update(dt) {
  if (!state.running) return;
  updateHuman(dt);
  for (const player of state.players.slice(1)) updateAI(player, dt);
  updateBombs(dt);
  updateFlames();
  for (const player of state.players) hitByFlame(player);
  updateStats();
  checkWinLose();
}

function drawTile(x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      drawTile(x, y, state.board[y][x] === "wall" ? "#334155" : "#172036");
      if (state.board[y][x] === "floor") {
        ctx.strokeStyle = "rgba(255,255,255,0.03)";
        ctx.strokeRect(x * TILE, y * TILE, TILE, TILE);
      }
    }
  }

  for (const key of state.crates) {
    const [x, y] = key.split(",").map(Number);
    drawTile(x, y, "#8b5a2b");
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(x * TILE + 6, y * TILE + 6, TILE - 12, TILE - 12);
  }

  for (const [key, type] of state.powerups) {
    if (state.crates.has(key)) continue;
    const [x, y] = key.split(",").map(Number);
    const power = POWERUPS.find((item) => item.key === type);
    ctx.fillStyle = power.color;
    ctx.beginPath();
    ctx.arc(x * TILE + TILE / 2, y * TILE + TILE / 2, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const flame of state.flames) {
    drawTile(flame.x, flame.y, "#f97316");
    ctx.fillStyle = "#fde68a";
    ctx.fillRect(flame.x * TILE + 9, flame.y * TILE + 9, TILE - 18, TILE - 18);
  }

  for (const bomb of state.bombs) {
    const px = Math.round(bomb.x) * TILE + TILE / 2;
    const py = Math.round(bomb.y) * TILE + TILE / 2;
    ctx.fillStyle = bomb.remote ? "#38bdf8" : "#111827";
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(px - 2, py - 12, 4, 8);
  }

  for (const player of state.players) {
    if (!player.alive) continue;
    const now = performance.now();
    const invisible = now < player.invisUntil;
    ctx.save();
    ctx.globalAlpha = invisible ? (player.human ? 0.35 : 0.15) : 1;
    ctx.fillStyle = player.color;
    ctx.beginPath();
    ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
    ctx.fill();
    if (player.shieldCharges > 0) {
      ctx.strokeStyle = "#93c5fd";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function loop(timestamp) {
  const dt = Math.min(0.033, (timestamp - state.lastTime) / 1000 || 0);
  state.lastTime = timestamp;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

window.addEventListener("keydown", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  keys.add(key);
  if (event.code === "Space") {
    event.preventDefault();
    placeBomb(state.players[0]);
  }
  if (event.key.toLowerCase() === "e") {
    detonateRemote(state.players[0]);
  }
});

window.addEventListener("keyup", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  keys.delete(key);
});

restartButton.addEventListener("click", setupGame);
difficultySelect.addEventListener("change", setupGame);

setupGame();
requestAnimationFrame(loop);

