// Asteroids, in the 1979 cabinet's units: a 1024 by 768 vector field.
// The stick aims the way Chainline's stick aims a throw. Push farther to thrust.

export const WORLD = { w: 1024, h: 768 };

export const SHIP_HULL = [
  [16, 0],
  [-11, 9],
  [-7, 0],
  [-11, -9],
];

const SHAPES = [
  [1, 0.78, 0.95, 0.7, 1.05, 0.82, 0.66, 0.98, 0.74, 1.08, 0.8],
  [0.72, 1.02, 0.8, 0.9, 0.64, 1.08, 0.76, 0.88, 1, 0.7],
  [0.9, 0.68, 1.06, 0.84, 0.62, 0.96, 0.78, 1.1, 0.7, 0.88, 0.74],
  [0.8, 1.05, 0.7, 0.92, 0.66, 1, 0.84, 0.6, 0.96, 0.78, 1.08, 0.72],
];

const SIZE = {
  large: { r: 38, score: 20, divider: 12, next: "medium" },
  medium: { r: 18, score: 50, divider: 5, next: "small" },
  small: { r: 9, score: 100, divider: 3, next: null },
};

const FRAME = 1 / 60;
const TURN_RATE = 4.8;
const THRUST = 340;
const MAX_SPEED = 380;
const SHOT_SPEED = 560;
const SHOT_LIFE = 0.68;
const SHOT_GAP = 0.18;
const MAX_SHOTS = 4;
const AIM_DEAD = 0.08;
const THRUST_DEAD = 0.22;
const EXTRA_SHIP = 10000;
const SAUCER_SCORE = { large: 200, small: 1000 };

export function rocksForWave(wave) {
  return Math.min(11, 2 + wave * 2);
}

// The cabinet's hyperspace roll. A crowded sky is safer than an empty one.
export function hyperFails(roll, rockCount) {
  if (roll < 24) return false;
  const danger = (roll & 7) * 2 + 4;
  return danger >= rockCount;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGame(rand = Math.random) {
  const state = {
    rand,
    time: 0,
    status: "playing",
    score: 0,
    nextLife: EXTRA_SHIP,
    wave: 1,
    rocks: [],
    bullets: [],
    debris: [],
    saucer: null,
    saucerTimer: 0,
    saucerSpeedup: 5,
    between: 1.6,
    beats: 0,
    thumpReload: 48,
    thumpSpeedAcc: 0,
    thumpTimer: 0.15,
    thump: { on: false, low: false },
    power: 0,
    thrusting: false,
    ship: {
      x: WORLD.w / 2,
      y: WORLD.h / 2,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      alive: true,
      hidden: false,
      lives: 3,
      invuln: 2,
      cooldown: 0,
      respawn: 0,
      hyper: 0,
      hyperFail: false,
      r: 11,
    },
  };
  state.saucerTimer = 9 + rand() * 5;
  spawnWave(state);
  return state;
}

export function step(state, input, dt) {
  const events = [];
  if (state.status !== "playing") return events;
  const total = Math.max(0, Math.min(0.05, dt || 0));
  if (total > FRAME + 1e-4) {
    let left = total;
    let first = true;
    while (left > 1e-6) {
      const slice = Math.min(FRAME, left);
      const piece = first ? input : { ...(input || {}), hyper: false };
      first = false;
      events.push(...step(state, piece, slice));
      left -= slice;
      if (state.status !== "playing") break;
    }
    return events;
  }
  dt = total;
  input = input || {};
  state.time += dt;

  const ship = state.ship;
  if (ship.invuln > 0) ship.invuln -= dt;
  if (ship.cooldown > 0) ship.cooldown -= dt;

  if (ship.hyper > 0) {
    ship.hyper -= dt;
    ship.vx = 0;
    ship.vy = 0;
    state.power = 0;
    state.thrusting = false;
    if (ship.hyper <= 0) emerge(state, events);
  } else if (ship.alive && !ship.hidden) {
    steer(state, input, dt);
    ship.vx += Math.cos(ship.angle) * THRUST * state.power * dt;
    ship.vy += Math.sin(ship.angle) * THRUST * state.power * dt;
    capSpeed(ship);
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;
    wrap(ship);
    if (input.fire) fireShip(state, events);
    if (input.hyper) beginHyper(state);
  } else {
    state.power = 0;
    state.thrusting = false;
  }

  for (const bullet of state.bullets) {
    bullet.life -= dt;
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;
    wrap(bullet);
  }
  state.bullets = state.bullets.filter((bullet) => bullet.life > 0);

  for (const rock of state.rocks) {
    rock.x += rock.vx * dt;
    rock.y += rock.vy * dt;
    rock.angle += rock.spin * dt;
    wrap(rock);
  }

  stepSaucer(state, events, dt);
  stepDebris(state, dt);
  collide(state, events);
  stepThump(state, dt);
  stepRespawn(state, events, dt);
  stepWave(state, events, dt);
  return events;
}

export function outline(shape, radius, spin) {
  const points = [];
  const count = shape.length;
  for (let i = 0; i < count; i += 1) {
    const angle = spin + (i / count) * Math.PI * 2;
    const reach = radius * shape[i];
    points.push([Math.cos(angle) * reach, Math.sin(angle) * reach]);
  }
  return points;
}

export function shapeOf(rock) {
  return SHAPES[rock.shape];
}

function spawnWave(state) {
  const count = rocksForWave(state.wave);
  state.rocks = [];
  for (let i = 0; i < count; i += 1) {
    const along = state.rand();
    let x;
    let y;
    if (state.rand() < 0.5) {
      x = state.rand() < 0.5 ? 0 : WORLD.w;
      y = along * WORLD.h;
    } else {
      y = state.rand() < 0.5 ? 0 : WORLD.h;
      x = along * WORLD.w;
    }
    const angle = state.rand() * Math.PI * 2;
    const speed = 26 + state.rand() * 30;
    state.rocks.push(makeRock(state, "large", x, y, Math.cos(angle) * speed, Math.sin(angle) * speed));
  }
  state.thumpReload = 48;
  state.thump.on = false;
  state.thumpTimer = 0.2;
  state.between = 1.6;
}

function makeRock(state, size, x, y, vx, vy) {
  const spec = SIZE[size];
  return {
    size,
    r: spec.r,
    x,
    y,
    vx,
    vy,
    spin: (state.rand() - 0.5) * 1.6,
    angle: state.rand() * Math.PI * 2,
    shape: Math.floor(state.rand() * SHAPES.length),
  };
}

function steer(state, input, dt) {
  const ship = state.ship;
  const ax = input.ax || 0;
  const ay = input.ay || 0;
  const mag = Math.min(1, Math.hypot(ax, ay));
  if (mag > AIM_DEAD) {
    const target = Math.atan2(ay, ax);
    const diff = wrapAngle(target - ship.angle);
    const rate = clamp(diff * 9, -TURN_RATE, TURN_RATE);
    ship.angle = wrapAngle(ship.angle + rate * dt);
    const thrust = mag <= THRUST_DEAD ? 0 : (mag - THRUST_DEAD) / (1 - THRUST_DEAD);
    state.power = thrust ** 1.35;
  } else {
    if (input.rotate) {
      ship.angle = wrapAngle(ship.angle + input.rotate * TURN_RATE * dt);
    }
    state.power = input.thrust ? 1 : 0;
  }
  state.thrusting = state.power > 0.04;
}

function fireShip(state, events) {
  const ship = state.ship;
  if (ship.cooldown > 0) return;
  const flying = state.bullets.filter((bullet) => bullet.who === "ship").length;
  if (flying >= MAX_SHOTS) return;
  const nose = 20;
  state.bullets.push({
    x: ship.x + Math.cos(ship.angle) * nose,
    y: ship.y + Math.sin(ship.angle) * nose,
    vx: ship.vx + Math.cos(ship.angle) * SHOT_SPEED,
    vy: ship.vy + Math.sin(ship.angle) * SHOT_SPEED,
    life: SHOT_LIFE,
    who: "ship",
    r: 2,
  });
  ship.cooldown = SHOT_GAP;
  events.push({ type: "shot", who: "ship" });
}

function beginHyper(state) {
  const ship = state.ship;
  if (!ship.alive || ship.hidden || ship.hyper > 0) return;
  const roll = Math.floor(state.rand() * 32);
  ship.x = 48 + state.rand() * (WORLD.w - 96);
  ship.y = 48 + state.rand() * (WORLD.h - 96);
  ship.vx = 0;
  ship.vy = 0;
  ship.hyper = 0.72;
  ship.hidden = true;
  ship.hyperFail = hyperFails(roll, state.rocks.length);
  state.power = 0;
  state.thrusting = false;
}

function emerge(state, events) {
  const ship = state.ship;
  const blocked = overlaps(state, ship.x, ship.y, 16);
  ship.hidden = false;
  ship.hyper = 0;
  if (ship.hyperFail || blocked) {
    killShip(state, events, 12);
    return;
  }
  ship.alive = true;
}

function stepSaucer(state, events, dt) {
  const saucer = state.saucer;
  if (!saucer) {
    if (state.rocks.length === 0 || !state.ship.alive) return;
    const fast = state.rocks.length < state.saucerSpeedup;
    state.saucerTimer -= dt * (fast ? 1.85 : 1);
    if (state.saucerTimer <= 0) launchSaucer(state);
    return;
  }
  saucer.x += saucer.vx * dt;
  saucer.y += saucer.vy * dt;
  saucer.turnIn -= dt;
  saucer.cooldown -= dt;
  if (saucer.y < 0) saucer.y += WORLD.h;
  if (saucer.y > WORLD.h) saucer.y -= WORLD.h;
  if (saucer.turnIn <= 0) {
    saucer.vy = (state.rand() < 0.5 ? -1 : 1) * (saucer.small ? 50 + state.rand() * 30 : 30 + state.rand() * 24);
    saucer.turnIn = 0.7 + state.rand() * 0.9;
  }
  const gone = (saucer.vx > 0 && saucer.x > WORLD.w + 36) || (saucer.vx < 0 && saucer.x < -36);
  if (gone) {
    state.saucer = null;
    state.saucerTimer = 8 + state.rand() * 6;
    return;
  }
  const shots = state.bullets.filter((bullet) => bullet.who === "saucer").length;
  if (saucer.cooldown <= 0 && shots < 1 && state.ship.alive && !state.ship.hidden) {
    let angle;
    if (saucer.small) {
      const dx = shortest(saucer.x, state.ship.x, WORLD.w);
      const dy = shortest(saucer.y, state.ship.y, WORLD.h);
      angle = Math.atan2(dy, dx);
      const error = state.score >= 40000 ? 0.05 : state.score >= 10000 ? 0.16 : 0.36;
      angle += (state.rand() - 0.5) * 2 * error;
    } else {
      angle = state.rand() * Math.PI * 2;
    }
    const speed = 430;
    state.bullets.push({
      x: saucer.x + Math.cos(angle) * (saucer.r + 6),
      y: saucer.y + Math.sin(angle) * (saucer.r + 6),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.9,
      who: "saucer",
      r: 2,
    });
    saucer.cooldown = saucer.small ? 0.58 : 1.05;
    events.push({ type: "shot", who: "saucer" });
  }
}

function launchSaucer(state) {
  const small = saucerIsSmall(state.score, state.rand);
  const fromLeft = state.rand() < 0.5;
  const speed = small ? 125 : 72;
  state.saucer = {
    x: fromLeft ? -24 : WORLD.w + 24,
    y: 80 + state.rand() * (WORLD.h - 160),
    vx: fromLeft ? speed : -speed,
    vy: (state.rand() < 0.5 ? -1 : 1) * (small ? 55 : 36),
    small,
    r: small ? 11 : 18,
    cooldown: 0.45,
    turnIn: 0.6,
  };
  state.saucerTimer = 12;
}

function saucerIsSmall(score, rand) {
  if (score < 10000) return false;
  if (score >= 40000) return true;
  return rand() < 0.5;
}

function stepDebris(state, dt) {
  for (const piece of state.debris) {
    piece.x1 += piece.vx * dt;
    piece.y1 += piece.vy * dt;
    piece.x2 += piece.vx * dt;
    piece.y2 += piece.vy * dt;
    piece.life -= dt;
  }
  state.debris = state.debris.filter((piece) => piece.life > 0);
}

function collide(state, events) {
  const deadRocks = new Set();
  const deadBullets = new Set();
  let saucerDead = false;
  const born = [];

  for (let b = 0; b < state.bullets.length; b += 1) {
    const bullet = state.bullets[b];
    if (state.saucer && bullet.who === "ship" && hit(bullet, state.saucer)) {
      deadBullets.add(b);
      saucerDead = true;
      addScore(state, events, state.saucer.small ? SAUCER_SCORE.small : SAUCER_SCORE.large);
      events.push({ type: "boom", divider: state.saucer.small ? 5 : 12 });
    }
    for (let r = 0; r < state.rocks.length; r += 1) {
      if (deadBullets.has(b)) break;
      if (deadRocks.has(r)) continue;
      const rock = state.rocks[r];
      if (!hit(bullet, rock)) continue;
      deadBullets.add(b);
      deadRocks.add(r);
      if (bullet.who === "ship") addScore(state, events, SIZE[rock.size].score);
      events.push({ type: "boom", divider: SIZE[rock.size].divider });
      const next = SIZE[rock.size].next;
      if (next && state.rocks.length - deadRocks.size + born.length < 26) {
        born.push(...splitRock(state, rock, next));
      }
    }
  }

  if (state.saucer && !saucerDead) {
    for (let r = 0; r < state.rocks.length; r += 1) {
      if (deadRocks.has(r)) continue;
      if (!hit(state.saucer, state.rocks[r])) continue;
      deadRocks.add(r);
      saucerDead = true;
      events.push({ type: "boom", divider: state.saucer.small ? 5 : 12 });
      break;
    }
  }

  const ship = state.ship;
  const shipOpen = ship.alive && !ship.hidden && ship.hyper <= 0 && ship.invuln <= 0;
  if (shipOpen) {
    for (let r = 0; r < state.rocks.length; r += 1) {
      if (deadRocks.has(r)) continue;
      if (hit(ship, state.rocks[r])) {
        killShip(state, events, 5);
        break;
      }
    }
  }
  if (shipOpen && state.saucer && !saucerDead && hit(ship, state.saucer)) {
    saucerDead = true;
    killShip(state, events, 5);
  }
  if (shipOpen) {
    for (let b = 0; b < state.bullets.length; b += 1) {
      const bullet = state.bullets[b];
      if (bullet.who !== "saucer" || deadBullets.has(b)) continue;
      if (hit(ship, bullet)) {
        deadBullets.add(b);
        killShip(state, events, 5);
        break;
      }
    }
  }

  if (saucerDead) {
    state.saucer = null;
    state.saucerTimer = 9 + state.rand() * 5;
  }
  state.rocks = state.rocks.filter((_, index) => !deadRocks.has(index)).concat(born);
  state.bullets = state.bullets.filter((_, index) => !deadBullets.has(index));
}

function splitRock(state, rock, size) {
  const speed = Math.hypot(rock.vx, rock.vy) * 1.25 + 28;
  const base = Math.atan2(rock.vy, rock.vx);
  return [0, 1].map((side) => {
    const angle = base + (side === 0 ? 0.55 : -0.55) + (state.rand() - 0.5) * 0.4;
    const kick = speed * (0.85 + state.rand() * 0.35);
    return makeRock(state, size, rock.x, rock.y, Math.cos(angle) * kick, Math.sin(angle) * kick);
  });
}

function addScore(state, events, points) {
  state.score = Math.min(999999, state.score + points);
  if (state.score >= state.nextLife) {
    state.ship.lives = Math.min(9, state.ship.lives + 1);
    state.nextLife += EXTRA_SHIP;
    events.push({ type: "life" });
  }
  events.push({ type: "score", points });
}

function killShip(state, events, divider) {
  const ship = state.ship;
  if (!ship.alive) return;
  shatter(state);
  ship.alive = false;
  ship.hidden = true;
  ship.invuln = 0;
  ship.hyper = 0;
  ship.lives -= 1;
  ship.respawn = 1.15;
  state.power = 0;
  state.thrusting = false;
  events.push({ type: "boom", divider });
}

function shatter(state) {
  const ship = state.ship;
  const c = Math.cos(ship.angle);
  const s = Math.sin(ship.angle);
  const points = SHIP_HULL.map(([x, y]) => [ship.x + x * c - y * s, ship.y + x * s + y * c]);
  for (let i = 0; i < points.length; i += 1) {
    const from = points[i];
    const to = points[(i + 1) % points.length];
    state.debris.push({
      x1: from[0],
      y1: from[1],
      x2: to[0],
      y2: to[1],
      vx: ship.vx + (state.rand() - 0.5) * 90,
      vy: ship.vy + (state.rand() - 0.5) * 90,
      life: 1.15,
      max: 1.15,
    });
  }
}

function stepRespawn(state, events, dt) {
  const ship = state.ship;
  if (ship.alive) return;
  ship.respawn -= dt;
  if (ship.respawn > 0) return;
  if (ship.lives <= 0) {
    state.status = "over";
    events.push({ type: "over", score: state.score, wave: state.wave });
    return;
  }
  if (!centerClear(state)) return;
  ship.x = WORLD.w / 2;
  ship.y = WORLD.h / 2;
  ship.vx = 0;
  ship.vy = 0;
  ship.angle = -Math.PI / 2;
  ship.alive = true;
  ship.hidden = false;
  ship.invuln = 2.6;
  ship.hyper = 0;
  ship.respawn = 0;
}

function stepWave(state, events, dt) {
  if (!state.ship.alive && state.ship.lives <= 0) return;
  if (state.rocks.length > 0 || state.saucer) {
    state.between = 1.6;
    return;
  }
  state.between -= dt;
  if (state.between > 0) return;
  state.wave += 1;
  state.saucerSpeedup = Math.min(11, state.saucerSpeedup + 1);
  state.saucerTimer = 8 + state.rand() * 5;
  spawnWave(state);
  events.push({ type: "wave", wave: state.wave });
}

function stepThump(state, dt) {
  state.thumpSpeedAcc += dt;
  while (state.thumpSpeedAcc >= 64 * FRAME) {
    state.thumpSpeedAcc -= 64 * FRAME;
    if (state.thumpReload > 8) state.thumpReload -= 1;
  }
  const heard = state.rocks.length > 0 && state.ship.alive && !state.ship.hidden && state.ship.hyper <= 0;
  if (!heard) {
    state.thump.on = false;
    state.thumpTimer = 0.05;
    return;
  }
  state.thumpTimer -= dt;
  if (state.thumpTimer > 0) return;
  if (state.thump.on) {
    state.thump.on = false;
    state.thumpTimer = state.thumpReload * FRAME;
  } else {
    state.thump.on = true;
    state.thump.low = !state.thump.low;
    state.thumpTimer = 4 * FRAME;
    state.beats += 1;
  }
}

function centerClear(state) {
  return !overlaps(state, WORLD.w / 2, WORLD.h / 2, 100);
}

function overlaps(state, x, y, pad) {
  for (const rock of state.rocks) {
    if (distWrap(x, y, rock.x, rock.y) < rock.r + pad) return true;
  }
  if (state.saucer && distWrap(x, y, state.saucer.x, state.saucer.y) < state.saucer.r + pad) return true;
  return false;
}

function hit(a, b) {
  return distWrap(a.x, a.y, b.x, b.y) < a.r + b.r;
}

function distWrap(x1, y1, x2, y2) {
  let dx = Math.abs(x1 - x2);
  let dy = Math.abs(y1 - y2);
  if (dx > WORLD.w / 2) dx = WORLD.w - dx;
  if (dy > WORLD.h / 2) dy = WORLD.h - dy;
  return Math.hypot(dx, dy);
}

function shortest(from, to, span) {
  let delta = to - from;
  if (delta > span / 2) delta -= span;
  if (delta < -span / 2) delta += span;
  return delta;
}

function wrap(body) {
  body.x = wrapSpan(body.x, WORLD.w);
  body.y = wrapSpan(body.y, WORLD.h);
}

function wrapSpan(value, span) {
  return ((value % span) + span) % span;
}

function wrapAngle(angle) {
  let value = (angle + Math.PI) % (Math.PI * 2);
  if (value < 0) value += Math.PI * 2;
  return value - Math.PI;
}

function capSpeed(body) {
  const speed = Math.hypot(body.vx, body.vy);
  if (speed > MAX_SPEED) {
    body.vx = (body.vx / speed) * MAX_SPEED;
    body.vy = (body.vy / speed) * MAX_SPEED;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
