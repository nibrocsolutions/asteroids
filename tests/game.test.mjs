import assert from "node:assert/strict";
import test from "node:test";

import { CIRCUIT, createBoard } from "../app/static/js/sound.js";
import {
  createGame,
  hyperFails,
  mulberry32,
  rocksForWave,
  step,
} from "../app/static/js/sim.js";

const still = { ax: 0, ay: 0, fire: false, hyper: false, rotate: 0, thrust: false };

function frames(game, input, count) {
  const events = [];
  for (let i = 0; i < count; i += 1) events.push(...step(game, input, 1 / 60));
  return events;
}

test("waves grow the way the cabinet did", () => {
  assert.equal(rocksForWave(1), 4);
  assert.equal(rocksForWave(2), 6);
  assert.equal(rocksForWave(4), 10);
  assert.equal(rocksForWave(5), 11);
  assert.equal(rocksForWave(9), 11);
});

test("hyperspace is kinder when the sky is full", () => {
  assert.equal(hyperFails(0, 4), false);
  assert.equal(hyperFails(23, 1), false);
  assert.equal(hyperFails(24, 4), true);
  assert.equal(hyperFails(24, 11), false);
  assert.equal(hyperFails(28, 11), true);
});

test("a light push turns the ship and does not thrust", () => {
  const game = createGame(mulberry32(4));
  game.ship.invuln = 30;
  frames(game, { ...still, ax: 0.15, ay: 0 }, 24);
  assert.ok(game.ship.angle > -1.2);
  assert.ok(Math.hypot(game.ship.vx, game.ship.vy) < 1);
  assert.equal(game.power, 0);
});

test("a full push up the stick only aims", () => {
  const game = createGame(mulberry32(5));
  game.ship.invuln = 30;
  frames(game, { ...still, ax: 0, ay: -1 }, 30);
  assert.ok(Math.abs(game.ship.angle + Math.PI / 2) < 0.2);
  assert.ok(Math.hypot(game.ship.vx, game.ship.vy) < 1);
  assert.equal(game.power, 0);
});

test("thrust is a button and moves the ship the way it is pointed", () => {
  const game = createGame(mulberry32(5));
  game.ship.invuln = 30;
  frames(game, { ...still, ax: 0, ay: -1, thrust: true }, 30);
  assert.ok(Math.abs(game.ship.angle + Math.PI / 2) < 0.2);
  assert.ok(game.ship.vy < -80);
  assert.equal(game.power, 1);
});

test("a rock destroys the ship", () => {
  const game = createGame(mulberry32(1));
  game.rocks = [{
    size: "large",
    r: 38,
    x: 130,
    y: 200,
    vx: 0,
    vy: 0,
    spin: 0,
    angle: 0,
    shape: 0,
  }];
  game.ship.invuln = 0;
  game.ship.x = 100;
  game.ship.y = 200;
  game.ship.vx = 0;
  game.ship.vy = 0;
  const events = step(game, still, 1 / 60);
  assert.equal(game.ship.alive, false);
  assert.equal(game.ship.lives, 2);
  assert.ok(events.some((event) => event.type === "boom" && event.divider === 5));
});

test("holding still does not drift", () => {
  const game = createGame(mulberry32(6));
  frames(game, still, 20);
  assert.ok(Math.hypot(game.ship.vx, game.ship.vy) < 0.01);
});

test("a shot splits a large rock and scores 20", () => {
  const game = createGame(mulberry32(7));
  game.rocks = [];
  game.ship.angle = 0;
  game.ship.invuln = 30;
  game.ship.x = 400;
  game.ship.y = 400;
  game.rocks.push({
    size: "large",
    r: 38,
    x: 480,
    y: 400,
    vx: 0,
    vy: 0,
    spin: 0,
    angle: 0,
    shape: 0,
  });
  frames(game, { ...still, fire: true }, 12);
  assert.equal(game.score, 20);
  assert.equal(game.rocks.length, 2);
  assert.ok(game.rocks.every((rock) => rock.size === "medium"));
});

test("four shots is the magazine", () => {
  const game = createGame(mulberry32(8));
  game.rocks = [];
  game.ship.invuln = 30;
  let most = 0;
  for (let i = 0; i < 70; i += 1) {
    step(game, { ...still, fire: true }, 1 / 60);
    const flying = game.bullets.filter((bullet) => bullet.who === "ship").length;
    most = Math.max(most, flying);
  }
  assert.ok(most >= 1);
  assert.ok(most <= 4);
});

test("10,000 points earns a ship", () => {
  const game = createGame(mulberry32(9));
  game.rocks = [];
  game.score = 9950;
  game.ship.angle = 0;
  game.ship.invuln = 30;
  game.ship.x = 400;
  game.ship.y = 400;
  game.rocks.push({
    size: "small",
    r: 9,
    x: 440,
    y: 400,
    vx: 0,
    vy: 0,
    spin: 0,
    angle: 0,
    shape: 1,
  });
  const events = frames(game, { ...still, fire: true }, 10);
  assert.equal(game.score, 10050);
  assert.equal(game.ship.lives, 4);
  assert.ok(events.some((event) => event.type === "life"));
});

test("the heartbeat starts and goes quiet when the sky is empty", () => {
  const game = createGame(mulberry32(2));
  assert.equal(game.rocks.length, 4);
  assert.equal(game.thumpReload, 48);
  frames(game, still, 120);
  assert.ok(game.beats >= 2);
  const heard = game.beats;
  game.rocks = [];
  frames(game, still, 30);
  assert.equal(game.beats, heard);
  assert.equal(game.thump.on, false);
});

test("a bad jump destroys the ship", () => {
  const game = createGame(mulberry32(1));
  game.rocks = [];
  const answers = [0.8, 0.2, 0.2];
  let index = 0;
  game.rand = () => answers[index++] ?? 0.2;
  step(game, { ...still, hyper: true }, 1 / 60);
  assert.equal(game.ship.hidden, true);
  assert.equal(game.ship.hyperFail, true);
  const events = frames(game, still, 50);
  assert.ok(events.some((event) => event.type === "boom" && event.divider === 12));
  assert.equal(game.ship.lives, 2);
  assert.equal(game.ship.alive, false);
});

test("a clear jump moves the ship", () => {
  const game = createGame(mulberry32(1));
  game.rocks = [];
  const answers = [0, 0.2, 0.2];
  let index = 0;
  game.rand = () => answers[index++] ?? 0.2;
  const before = game.ship.x;
  step(game, { ...still, hyper: true }, 1 / 60);
  assert.notEqual(game.ship.x, before);
  frames(game, still, 50);
  assert.equal(game.ship.alive, true);
  assert.equal(game.ship.hidden, false);
});

function crossings(samples) {
  let count = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i - 1] < 0 !== samples[i] < 0) count += 1;
  }
  return count;
}

test("the sound board is silent until a circuit is switched on", () => {
  const board = createBoard(22050);
  let energy = 0;
  for (let i = 0; i < 22050; i += 1) energy += Math.abs(board.sample());
  assert.ok(energy < 0.001);
});

test("the shot sweeps down, and the heartbeat and blast have weight", () => {
  assert.deepEqual(CIRCUIT.fireStart, [820, 830]);
  assert.deepEqual(CIRCUIT.fireEnd, [110, 630]);
  assert.deepEqual(CIRCUIT.thumpHz, [82, 88]);
  assert.equal(CIRCUIT.lifeHz, 3000);
  assert.deepEqual(CIRCUIT.sirenWarble, [5.75, 8.25]);
  assert.equal(CIRCUIT.noiseHz, 12000);

  const board = createBoard(22050);
  board.triggerFire(0);
  const early = [];
  const late = [];
  const shot = Math.floor(22050 * 0.27);
  for (let i = 0; i < shot; i += 1) {
    const sample = board.sample();
    const time = i / 22050;
    if (time < 0.04) early.push(sample);
    if (time > 0.2 && time < 0.24) late.push(sample);
  }
  assert.ok(crossings(early) > crossings(late) * 1.8);

  board.release();
  board.set({ thump: true, thumpLow: true });
  let thump = 0;
  for (let i = 0; i < 22050 * 0.12; i += 1) thump += Math.abs(board.sample());
  assert.ok(thump > 30);

  board.release();
  board.triggerBoom(12);
  let boom = 0;
  for (let i = 0; i < 22050 * 0.4; i += 1) boom += Math.abs(board.sample());
  assert.ok(boom > 40);

  board.release();
  board.set({ thrust: true });
  let roar = 0;
  for (let i = 0; i < 22050 * 0.3; i += 1) roar += Math.abs(board.sample());
  assert.ok(roar > 10);

  board.release();
  board.set({ saucer: "large" });
  let siren = 0;
  for (let i = 0; i < 22050 * 0.3; i += 1) siren += Math.abs(board.sample());
  assert.ok(siren > 20);
});
