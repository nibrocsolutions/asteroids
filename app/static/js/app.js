import { WORLD, createGame, mulberry32, outline, shapeOf, step, SHIP_HULL } from "./sim.js";
import { createBoard } from "./sound.js";

const app = document.querySelector("#app");
const PILOT_KEY = "asteroids-pilot";
const SOUND_KEY = "asteroids-sound";

let screen = "boot";
let pilot = null;
let hi = 0;
let soundOn = localStorage.getItem(SOUND_KEY) !== "0";
let game = null;
let paused = false;
let raf = 0;
let last = 0;
let saving = false;
let roundGen = 0;
let stick = [0, 0];
let heldFire = false;
let heldThrust = false;
let hyperEdge = false;
const keys = new Set();
let audioCtx = null;
let master = null;
let keeper = null;
let speaker = null;
let soundBoard = null;
let audioPrimed = false;
let claimedAt = 0;
let nextSampleTime = 0;
let audioTimer = 0;
const pendingAudio = [];

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function when(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function pad(value) {
  return String(Math.min(999999, Math.max(0, Math.floor(value)))).padStart(6, "0");
}

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body.detail;
    throw new Error(typeof detail === "string" ? detail : "The cabinet did not answer.");
  }
  return body;
}

function axis(negative, positive) {
  return (keys.has(positive) ? 1 : 0) - (keys.has(negative) ? 1 : 0);
}

function control() {
  let ax = stick[0];
  let ay = stick[1];
  if (Math.hypot(ax, ay) < 0.08) {
    const kx = axis("ArrowLeft", "ArrowRight");
    const ky = axis("ArrowUp", "ArrowDown");
    if (Math.hypot(kx, ky) > 0.1) {
      ax = kx;
      ay = ky;
    }
  }
  const aimed = Math.hypot(ax, ay) > 0.08;
  const hyper = hyperEdge;
  hyperEdge = false;
  return {
    ax,
    ay,
    fire: heldFire || keys.has("Space") || keys.has("KeyJ"),
    hyper,
    rotate: aimed ? 0 : axis("KeyA", "KeyD"),
    thrust: heldThrust || keys.has("KeyW"),
  };
}

document.addEventListener("keydown", (event) => {
  if (screen !== "play") return;
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(event.code)) {
    event.preventDefault();
  }
  if (event.repeat) return;
  if ((event.code === "KeyH" || event.code === "KeyP" || event.code === "Enter") && event.repeat) return;
  keys.add(event.code);
  if (event.code === "KeyH") hyperEdge = true;
  if (event.code === "KeyP") togglePause();
  if ((event.code === "Enter" || event.code === "Space" || event.code === "KeyJ") && game && game.status === "over") {
    again();
  }
});

document.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

document.addEventListener("touchmove", (event) => {
  if (screen !== "play") return;
  if (event.target.closest && event.target.closest("#veil")) return;
  event.preventDefault();
}, { passive: false });

function applyMessage(board, message, sink) {
  if (message.release) board.release();
  if (message.gain != null) sink.gain = message.gain;
  if (message.set) board.set(message.set);
  if (message.shots) for (const which of message.shots) board.triggerFire(which);
  if (message.booms) for (const divider of message.booms) board.triggerBoom(divider);
  if (message.life) board.triggerLife();
}

// Safari stays silent if the cabinet is a worklet or a script processor started
// after the tap. Chainline unlocks on the gesture itself: a webkit context, a
// one-sample poke, a quiet oscillator that keeps the context awake, and a
// playsinline clip. The board then plays through scheduled buffers, which is
// the same kind of node Safari already accepts.
function clickWav() {
  const rate = 22050;
  const count = 1400;
  const bytes = 44 + count * 2;
  const buffer = new ArrayBuffer(bytes);
  const data = new DataView(buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) data.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  data.setUint32(4, bytes - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  write(36, "data");
  data.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i += 1) {
    const env = (1 - i / count) ** 2;
    const sample = Math.sin((2 * Math.PI * 640 * i) / rate) * env * 0.7;
    data.setInt16(44 + i * 2, sample * 32767, true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

function blip() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const oscillator = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(660, now);
  oscillator.frequency.linearRampToValueAtTime(420, now + 0.07);
  gain.gain.setValueAtTime(0.2, now);
  gain.gain.linearRampToValueAtTime(0, now + 0.08);
  oscillator.connect(gain);
  gain.connect(audioCtx.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.09);
}

function unlockAudio(event) {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  try {
    if (!audioCtx) {
      try {
        audioCtx = new Context({ latencyHint: "interactive" });
      } catch (_error) {
        audioCtx = new Context();
      }
      master = audioCtx.createGain();
      master.gain.value = soundOn ? 0.9 : 0;
      master.connect(audioCtx.destination);
      soundBoard = createBoard(audioCtx.sampleRate);
      nextSampleTime = 0;
    } else if (master) {
      master.gain.value = soundOn ? 0.9 : 0;
    }
    if (audioCtx.state !== "running") {
      const silent = audioCtx.createBuffer(1, 1, audioCtx.sampleRate);
      const poke = audioCtx.createBufferSource();
      poke.buffer = silent;
      poke.connect(audioCtx.destination);
      poke.start();
    }
    if (!keeper) {
      const quietGain = audioCtx.createGain();
      quietGain.gain.value = 0.00001;
      keeper = audioCtx.createOscillator();
      keeper.frequency.value = 20;
      keeper.connect(quietGain);
      quietGain.connect(audioCtx.destination);
      keeper.start();
    }
    if (!speaker) {
      speaker = document.createElement("audio");
      speaker.setAttribute("playsinline", "");
      speaker.setAttribute("webkit-playsinline", "");
      speaker.playsInline = true;
      speaker.preload = "auto";
      speaker.src = clickWav();
      speaker.volume = soundOn ? 0.45 : 0;
      document.body.appendChild(speaker);
    } else {
      speaker.volume = soundOn ? 0.45 : 0;
    }
    const kindName = event && event.type;
    const gesture = !kindName || kindName === "touchend" || kindName === "click" || kindName === "keydown";
    if (!audioPrimed && gesture && performance.now() - claimedAt > 40) {
      claimedAt = performance.now();
      try { speaker.currentTime = 0; } catch (_error) { /* not ready yet */ }
      const played = speaker.play();
      if (played && played.catch) played.catch(() => {});
      if (soundOn) blip();
    }
    if (audioCtx.state === "suspended" || audioCtx.state === "interrupted") {
      const waiting = audioCtx.resume();
      if (waiting && waiting.then) {
        waiting.then(() => {
          if (audioCtx && audioCtx.state === "running") audioPrimed = true;
          pumpAudio();
        }).catch(() => {});
      }
    } else if (gesture && audioCtx.state === "running") {
      audioPrimed = true;
    }
    startPump();
    pumpAudio();
  } catch (_error) {
    /* The round still plays if this phone blocks the speaker. */
  }
}

function startPump() {
  if (audioTimer) return;
  audioTimer = setInterval(() => {
    if (!audioCtx) return;
    if (audioCtx.state === "suspended" || audioCtx.state === "interrupted") {
      const waiting = audioCtx.resume();
      if (waiting && waiting.catch) waiting.catch(() => {});
    }
    if (screen === "play") pumpAudio();
  }, 30);
}

function sendAudio(message) {
  pendingAudio.push(message);
}

function drainAudio() {
  if (!soundBoard) return;
  const sink = { gain: soundOn ? 0.9 : 0 };
  for (const message of pendingAudio) applyMessage(soundBoard, message, sink);
  pendingAudio.length = 0;
  if (master) master.gain.value = sink.gain;
}

function pumpAudio() {
  if (!audioCtx || !soundBoard || !master || audioCtx.state !== "running") return;
  const rate = audioCtx.sampleRate;
  const count = 1024;
  const step = count / rate;
  if (nextSampleTime < audioCtx.currentTime) nextSampleTime = audioCtx.currentTime + 0.02;
  drainAudio();
  while (nextSampleTime < audioCtx.currentTime + 0.12) {
    const buffer = audioCtx.createBuffer(1, count, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < count; i += 1) data[i] = soundBoard.sample();
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(master);
    source.onended = () => source.disconnect();
    source.start(nextSampleTime);
    nextSampleTime += step;
  }
}

function quiet() {
  sendAudio({
    gain: soundOn ? 0.9 : 0,
    set: { thrust: false, saucer: null, thump: false, thumpLow: true },
    shots: [],
    booms: [],
    life: false,
  });
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  quiet();
  sendAudio({ release: true, gain: 0 });
}

async function boot() {
  const saved = localStorage.getItem(PILOT_KEY);
  let home = null;
  if (saved) {
    home = await api(`/api/home?pilot_id=${saved}`).catch(() => null);
    if (!home) localStorage.removeItem(PILOT_KEY);
  }
  let board = [];
  if (home) {
    pilot = home.pilot;
    board = home.board;
  } else {
    pilot = null;
    board = await api("/api/board").then((body) => body.scores).catch(() => []);
  }
  showHome(board);
}

function showHome(board) {
  stopLoop();
  screen = "home";
  game = null;
  document.body.classList.remove("playing");
  const best = pilot ? pilot.best : 0;
  app.innerHTML = `
    <main class="home">
      <p class="eyebrow">Vector cabinet</p>
      <h1>Asteroids</h1>
      <p class="lede">Aim with the stick. Thrust. Fire.</p>
      <p class="grip">${pilot ? esc(pilot.name) : "Sign the high score."}</p>
      <form class="card stack" id="gate">
        ${pilot ? "" : `<label for="name">Name</label><input id="name" maxlength="16" autocomplete="nickname" enterkeyhint="go" required>`}
        <p class="error" id="error"></p>
        <button class="primary" type="submit" id="play">Play</button>
        ${pilot ? `<button class="quiet" type="button" id="change">Different name</button>` : ""}
      </form>
      <section class="card">
        <div class="stats">
          <div><strong>${Number(best || 0).toLocaleString("en-US")}</strong><span>Best</span></div>
          <div><strong>${pilot ? pilot.games : 0}</strong><span>Games</span></div>
          <div><strong>${board[0] ? board[0].score.toLocaleString("en-US") : "—"}</strong><span>Record</span></div>
        </div>
      </section>
      <section class="card how">
        <p>The stick aims the ship. Thrust is its own button. Hold it and the Power bar fills. Let go and the ship keeps its drift.</p>
        <p>Fire shoots the way you are pointed. Four shots can be out at once. Hyper jumps. The jump can kill you, and an empty sky is less forgiving than a crowded one.</p>
        <p>Keyboard: arrows aim, J or Space fires, W thrusts, A and D turn, H jumps, P pauses. The first tap clicks. On an iPhone the mute switch silences the page.</p>
      </section>
      <section class="card">
        <h2>High scores</h2>
        <div id="board"></div>
      </section>
      <p class="fine">A fan-made copy of the 1979 arcade game. Not affiliated with Atari. The heartbeat, the shot, the thrust, the blasts, and the saucer are made on this page.</p>
      <p class="fine"><a href="/admin">Admin</a></p>
    </main>`;
  paintBoard(document.querySelector("#board"), board);
  const form = document.querySelector("#gate");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    begin(form.querySelector("#name"));
  });
  const change = document.querySelector("#change");
  if (change) {
    change.addEventListener("click", () => {
      localStorage.removeItem(PILOT_KEY);
      pilot = null;
      showHome(board);
    });
  }
}

function paintBoard(host, board) {
  if (!board.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No scores yet.";
    host.appendChild(empty);
    return;
  }
  const table = document.createElement("table");
  table.className = "board";
  for (const row of board) {
    const tr = document.createElement("tr");
    if (pilot && row.pilot_id === pilot.id) tr.className = "mine";
    const place = document.createElement("td");
    place.className = "num";
    place.textContent = String(row.place);
    const name = document.createElement("td");
    name.textContent = row.name;
    const score = document.createElement("td");
    score.className = "num";
    score.textContent = row.score.toLocaleString("en-US");
    const meta = document.createElement("td");
    meta.className = "meta";
    meta.textContent = `Wave ${row.wave} · ${when(row.when)}`;
    tr.append(place, name, score, meta);
    table.appendChild(tr);
  }
  host.appendChild(table);
}

async function begin(nameInput) {
  unlockAudio();
  const error = document.querySelector("#error");
  try {
    if (!pilot) {
      const name = nameInput ? nameInput.value : "";
      pilot = await api("/api/pilots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      localStorage.setItem(PILOT_KEY, String(pilot.id));
    }
  } catch (err) {
    if (error) error.textContent = err.message;
    return;
  }
  showPlay();
}

function showPlay() {
  screen = "play";
  document.body.classList.add("playing");
  hi = Math.max(pilot && pilot.best ? pilot.best : 0, hi);
  app.innerHTML = `
    <section class="play">
      <div class="stage"><canvas id="field"></canvas></div>
      <div class="tools">
        <button type="button" id="pause">Pause</button>
        <button type="button" id="sound">${soundOn ? "Sound on" : "Sound off"}</button>
        <button type="button" id="leave">Leave</button>
      </div>
      <div class="deck">
        <div class="stick" id="aim"><div class="knob"></div><span>Aim</span></div>
        <div class="throw-col">
          <div class="power-wrap">
            <span>Power</span>
            <div class="power"><i id="power-fill"></i></div>
          </div>
          <div class="actions">
            <button type="button" id="thrust">Thrust</button>
            <button type="button" id="fire">Fire</button>
          </div>
          <button type="button" id="hyper">Hyper</button>
        </div>
      </div>
      <div class="veil hidden" id="veil"></div>
    </section>`;
  bindStick(document.querySelector("#aim"));
  bindHold(document.querySelector("#thrust"), () => {
    heldThrust = true;
  }, () => {
    heldThrust = false;
  });
  bindHold(document.querySelector("#fire"), () => {
    heldFire = true;
  }, () => {
    heldFire = false;
  });
  bindHold(document.querySelector("#hyper"), () => {
    hyperEdge = true;
  }, () => {});
  document.querySelector("#pause").addEventListener("click", togglePause);
  document.querySelector("#sound").addEventListener("click", () => {
    soundOn = !soundOn;
    localStorage.setItem(SOUND_KEY, soundOn ? "1" : "0");
    document.querySelector("#sound").textContent = soundOn ? "Sound on" : "Sound off";
    if (master) master.gain.value = soundOn ? 0.9 : 0;
    if (speaker) speaker.volume = soundOn ? 0.45 : 0;
  });
  document.querySelector("#leave").addEventListener("click", () => boot());
  stick = [0, 0];
  heldFire = false;
  heldThrust = false;
  hyperEdge = false;
  keys.clear();
  startRound();
}

function startRound() {
  roundGen += 1;
  game = createGame(mulberry32((Date.now() ^ (Math.floor(Math.random() * 0xffffffff))) >>> 0));
  paused = false;
  saving = false;
  const pause = document.querySelector("#pause");
  if (pause) pause.textContent = "Pause";
  const veil = document.querySelector("#veil");
  if (veil) {
    veil.classList.add("hidden");
    veil.innerHTML = "";
  }
  sendAudio({ release: true, gain: soundOn ? 0.9 : 0 });
  last = performance.now();
  if (!raf) raf = requestAnimationFrame(frame);
}

function togglePause() {
  if (!game || game.status !== "playing" || screen !== "play") return;
  paused = !paused;
  const button = document.querySelector("#pause");
  if (button) button.textContent = paused ? "Resume" : "Pause";
  if (paused) quiet();
}

function again() {
  if (screen !== "play") return;
  startRound();
}

function frame(now) {
  raf = requestAnimationFrame(frame);
  if (screen !== "play" || !game) return;
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  const canvas = document.querySelector("#field");
  if (!canvas) return;

  if (document.hidden || paused) {
    quiet();
    draw(canvas);
    return;
  }

  if (game.status === "playing") {
    const events = step(game, control(), dt);
    const shots = [];
    const booms = [];
    let life = false;
    for (const event of events) {
      if (event.type === "shot") shots.push(event.who === "saucer" ? 1 : 0);
      if (event.type === "boom") booms.push(event.divider);
      if (event.type === "life") life = true;
      if (event.type === "over") finish(event.score, event.wave);
    }
    const saucer = game.saucer;
    sendAudio({
      gain: soundOn ? 0.9 : 0,
      set: {
        thrust: Boolean(game.thrusting),
        saucer: saucer ? (saucer.small ? "small" : "large") : null,
        thump: Boolean(game.thump.on),
        thumpLow: Boolean(game.thump.low),
      },
      shots,
      booms,
      life,
    });
    const fill = document.querySelector("#power-fill");
    if (fill) fill.style.width = `${Math.round((game.power || 0) * 100)}%`;
    const thrustButton = document.querySelector("#thrust");
    if (thrustButton) thrustButton.classList.toggle("held", Boolean(game.thrusting));
  }
  draw(canvas);
}

function fit(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(rect.width * dpr));
  const height = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { cssW: rect.width, cssH: rect.height, dpr };
}

function draw(canvas) {
  const { cssW, cssH, dpr } = fit(canvas);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, cssW, cssH);
  const scale = Math.min(cssW / WORLD.w, cssH / WORLD.h);
  const ox = (cssW - WORLD.w * scale) / 2;
  const oy = (cssH - WORLD.h * scale) / 2;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.rect(0, 0, WORLD.w, WORLD.h);
  ctx.clip();
  ctx.lineWidth = 1.35 / scale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#e9ffee";
  ctx.fillStyle = "#e9ffee";
  ctx.shadowColor = "rgba(190, 255, 210, 0.75)";
  ctx.shadowBlur = 7 / scale;
  if (game) paintWorld(ctx);
  ctx.restore();
}

function paintWorld(ctx) {
  for (const rock of game.rocks) {
    paintWrapped(ctx, rock.x, rock.y, rock.r, () => {
      strokeLoop(ctx, outline(shapeOf(rock), rock.r, rock.angle));
    });
  }
  if (game.saucer) {
    const saucer = game.saucer;
    paintWrapped(ctx, saucer.x, saucer.y, saucer.r * 1.8, () => traceSaucer(ctx, saucer.r));
  }
  ctx.beginPath();
  for (const bullet of game.bullets) {
    const mag = Math.hypot(bullet.vx, bullet.vy) || 1;
    ctx.moveTo(bullet.x, bullet.y);
    ctx.lineTo(bullet.x - (bullet.vx / mag) * 8, bullet.y - (bullet.vy / mag) * 8);
  }
  ctx.stroke();
  for (const piece of game.debris) {
    ctx.globalAlpha = Math.max(0, piece.life / piece.max);
    ctx.beginPath();
    ctx.moveTo(piece.x1, piece.y1);
    ctx.lineTo(piece.x2, piece.y2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const ship = game.ship;
  if (ship.alive && !ship.hidden && !(ship.invuln > 0 && Math.floor(game.time * 10) % 2 === 0)) {
    paintWrapped(ctx, ship.x, ship.y, 20, () => {
      ctx.rotate(ship.angle);
      strokeLoop(ctx, SHIP_HULL);
      if (game.thrusting) {
        const len = 7 + Math.abs(Math.sin(game.time * 38)) * 11;
        ctx.beginPath();
        ctx.moveTo(-7, 3.5);
        ctx.lineTo(-7 - len, 0);
        ctx.lineTo(-7, -3.5);
        ctx.stroke();
      }
    });
  }
  ctx.shadowBlur = 0;
  ctx.textAlign = "left";
  ctx.font = "600 13px ui-monospace, monospace";
  ctx.fillText("SCORE", 28, 30);
  ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText(pad(game.score), 28, 54);
  ctx.textAlign = "right";
  ctx.font = "600 13px ui-monospace, monospace";
  ctx.fillText("HIGH", WORLD.w - 28, 30);
  ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText(pad(Math.max(hi, game.score)), WORLD.w - 28, 54);
  ctx.textAlign = "left";
  for (let i = 0; i < ship.lives; i += 1) {
    ctx.save();
    ctx.translate(34 + i * 22, WORLD.h - 30);
    ctx.rotate(-Math.PI / 2);
    ctx.lineWidth = 1.2;
    strokeLoop(ctx, SHIP_HULL.map(([x, y]) => [x * 0.45, y * 0.45]));
    ctx.restore();
  }
  ctx.textAlign = "right";
  ctx.font = "600 13px ui-monospace, monospace";
  ctx.fillText(`WAVE ${game.wave}`, WORLD.w - 28, WORLD.h - 22);
  ctx.textAlign = "left";
  if (paused || game.status === "over") {
    ctx.font = "600 28px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillText(game.status === "over" ? "GAME OVER" : "PAUSED", WORLD.w / 2, WORLD.h / 2);
    ctx.textAlign = "left";
  }
}

function paintWrapped(ctx, x, y, radius, draw) {
  const xs = [0];
  const ys = [0];
  if (x < radius) xs.push(WORLD.w);
  if (x > WORLD.w - radius) xs.push(-WORLD.w);
  if (y < radius) ys.push(WORLD.h);
  if (y > WORLD.h - radius) ys.push(-WORLD.h);
  for (const dx of xs) {
    for (const dy of ys) {
      ctx.save();
      ctx.translate(x + dx, y + dy);
      draw();
      ctx.restore();
    }
  }
}

function strokeLoop(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.stroke();
}

function traceSaucer(ctx, radius) {
  const r = radius;
  ctx.beginPath();
  ctx.moveTo(-r * 0.55, 0);
  ctx.lineTo(-r * 0.28, -r * 0.62);
  ctx.lineTo(r * 0.28, -r * 0.62);
  ctx.lineTo(r * 0.55, 0);
  ctx.moveTo(-r * 1.55, 0);
  ctx.lineTo(-r * 0.85, r * 0.5);
  ctx.lineTo(r * 0.85, r * 0.5);
  ctx.lineTo(r * 1.55, 0);
  ctx.lineTo(r * 0.85, -r * 0.32);
  ctx.lineTo(-r * 0.85, -r * 0.32);
  ctx.closePath();
  ctx.moveTo(-r * 1.55, 0);
  ctx.lineTo(r * 1.55, 0);
  ctx.stroke();
}

function bindStick(el) {
  const knob = el.querySelector(".knob");
  let pointer = null;
  function place(clientX, clientY) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const max = rect.width * 0.42;
    const mag = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(mag, max);
    dx = (dx / mag) * clamped;
    dy = (dy / mag) * clamped;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    stick = [dx / max, dy / max];
  }
  function end(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    knob.style.transform = "translate(0px, 0px)";
    stick = [0, 0];
  }
  el.addEventListener("pointerdown", (event) => {
    pointer = event.pointerId;
    el.setPointerCapture(pointer);
    place(event.clientX, event.clientY);
    event.preventDefault();
  });
  el.addEventListener("pointermove", (event) => {
    if (event.pointerId === pointer) place(event.clientX, event.clientY);
  });
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("contextmenu", (event) => event.preventDefault());
}

function bindHold(el, down, up) {
  let pointer = null;
  el.addEventListener("pointerdown", (event) => {
    pointer = event.pointerId;
    el.setPointerCapture(pointer);
    event.preventDefault();
    down();
  });
  const end = (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    up();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

async function finish(score, wave) {
  if (saving) return;
  saving = true;
  const gen = roundGen;
  quiet();
  let place = null;
  try {
    const saved = await api("/api/scores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pilot_id: pilot.id, score, wave }),
    });
    if (gen !== roundGen) return;
    place = saved.place;
    pilot.best = saved.best;
    pilot.games += 1;
    hi = Math.max(hi, saved.best);
  } catch (_error) {
    if (gen !== roundGen) return;
    place = null;
  }
  const veil = document.querySelector("#veil");
  if (!veil) return;
  veil.classList.remove("hidden");
  veil.innerHTML = "";
  const sheet = document.createElement("div");
  sheet.className = "sheet";
  const title = document.createElement("h2");
  title.textContent = "Game over";
  const line = document.createElement("p");
  line.textContent = place
    ? `${score.toLocaleString("en-US")} on wave ${wave}. Rank ${place}.`
    : `${score.toLocaleString("en-US")} on wave ${wave}. The board did not keep this one.`;
  const againButton = document.createElement("button");
  againButton.type = "button";
  againButton.className = "primary";
  againButton.textContent = "Again";
  againButton.addEventListener("click", again);
  const leave = document.createElement("button");
  leave.type = "button";
  leave.className = "quiet";
  leave.textContent = "Leave";
  leave.addEventListener("click", () => boot());
  sheet.append(title, line, againButton, leave);
  veil.appendChild(sheet);
}

document.addEventListener("touchstart", unlockAudio, true);
document.addEventListener("touchend", unlockAudio, true);
document.addEventListener("pointerdown", unlockAudio, true);
document.addEventListener("click", unlockAudio, true);
document.addEventListener("keydown", unlockAudio, true);

boot().catch((error) => {
  app.textContent = error.message || "The cabinet did not answer.";
});
