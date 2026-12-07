// The 1979 sound board had no samples. Seven circuits, switched by the program.
// Frequencies and envelopes follow MAME's discrete model of that board:
// ship fire sweeps 820 Hz to 110 Hz, the saucer fire 830 to 630,
// the heartbeat is a filtered 82/88 Hz square, the extra ship is a 3 kHz beep,
// the siren is a triangle warbled at 5.75 Hz or 8.25 Hz,
// and thrust and the explosions are the 12 kHz noise generator.

export const CIRCUIT = {
  lifeHz: 3000,
  fireStart: [820, 830],
  fireEnd: [110, 630],
  fireSweep: 0.28,
  fireFade: [0.081, 0.3],
  fireSeconds: 16 / 60,
  sirenLow: [500, 750],
  sirenSwing: 920,
  sirenWarble: [5.75, 8.25],
  thumpHz: [82, 88],
  thumpRc: 0.00033,
  noiseHz: 12000,
  explosionRc: 0.003042,
  explosionSeconds: 63 / 60,
  thrustRc: 0.0022,
  thrustRcAfter: 0.001,
  lifeSeconds: 88 / 60,
};

const LIFE_VOLUME = 0.16;
const FIRE_VOLUME = 0.22;
const SIREN_VOLUME = 0.14;
const THUMP_VOLUME = 0.55;
const EXPLOSION_VOLUME = 0.62;
const THRUST_VOLUME = 0.9;

export function createBoard(sampleRate) {
  const rate = sampleRate || 22050;
  const smooth = (rc) => 1 - Math.exp(-1 / (rc * rate));
  const board = {
    rate,
    lifeLeft: 0,
    lifePhase: 0,
    fireOn: [false, false],
    fireTime: [0, 0],
    fireLeft: [0, 0],
    firePhase: [0, 0],
    saucer: null,
    sirenPhase: 0,
    warblePhase: 0,
    thump: false,
    thumpLow: true,
    thumpPhase: 0,
    thumpLevel: 0,
    thumpSmooth: smooth(CIRCUIT.thumpRc),
    thrust: false,
    explosionVolume: 0,
    explosionLeft: 0,
    explosionDivider: 12,
    noiseRegister: 0,
    noise: 1,
    noisePhase: 0,
    noiseCount: 0,
    explosionHeld: 0,
    explosionLevel: 0,
    explosionSmooth: smooth(CIRCUIT.explosionRc),
    thrustNoise: 0,
    thrustLevel: 0,
    thrustSmooth: smooth(CIRCUIT.thrustRc),
    thrustSmoothAfter: smooth(CIRCUIT.thrustRcAfter),
    triggerFire(which) {
      const index = which === 1 ? 1 : 0;
      board.fireOn[index] = true;
      board.fireTime[index] = 0;
      board.fireLeft[index] = CIRCUIT.fireSeconds;
    },
    triggerBoom(divider) {
      board.explosionDivider = divider === 3 || divider === 5 || divider === 12 ? divider : 12;
      board.explosionLeft = CIRCUIT.explosionSeconds;
      board.explosionVolume = 15;
    },
    triggerLife() {
      board.lifeLeft = CIRCUIT.lifeSeconds;
      board.lifePhase = 0;
    },
    set(patch) {
      if (!patch) return;
      if (patch.thrust != null) board.thrust = Boolean(patch.thrust);
      if (patch.saucer !== undefined) board.saucer = patch.saucer;
      if (patch.thump != null) board.thump = Boolean(patch.thump);
      if (patch.thumpLow != null) board.thumpLow = Boolean(patch.thumpLow);
    },
    release() {
      board.lifeLeft = 0;
      board.fireOn = [false, false];
      board.fireTime = [0, 0];
      board.fireLeft = [0, 0];
      board.saucer = null;
      board.thump = false;
      board.thrust = false;
      board.explosionVolume = 0;
      board.explosionLeft = 0;
      board.thumpLevel = 0;
      board.thrustLevel = 0;
    },
    sample,
  };

  function sample() {
    const step = 1 / rate;
    let mix = 0;

    if (board.lifeLeft > 0) {
      const elapsed = CIRCUIT.lifeSeconds - board.lifeLeft;
      const frame = Math.floor(elapsed * 60);
      if ((frame & 4) !== 0) {
        board.lifePhase = (board.lifePhase + CIRCUIT.lifeHz / rate) % 1;
        mix += board.lifePhase < 0.5 ? LIFE_VOLUME : -LIFE_VOLUME;
      }
      board.lifeLeft -= step;
    }

    for (let which = 0; which < 2; which += 1) {
      if (!board.fireOn[which]) continue;
      const t = board.fireTime[which];
      const sweep = Math.min(1, t / CIRCUIT.fireSweep);
      const hz = CIRCUIT.fireStart[which] + (CIRCUIT.fireEnd[which] - CIRCUIT.fireStart[which]) * sweep;
      const env = 0.13 + 0.87 * Math.exp(-t / CIRCUIT.fireFade[which]);
      board.firePhase[which] = (board.firePhase[which] + hz / rate) % 1;
      const square = board.firePhase[which] < 0.5 ? 1 : -1;
      mix += FIRE_VOLUME * env * square;
      board.fireTime[which] += step;
      board.fireLeft[which] -= step;
      if (board.fireLeft[which] <= 0) board.fireOn[which] = false;
    }

    if (board.saucer === "large" || board.saucer === "small") {
      const size = board.saucer === "small" ? 1 : 0;
      board.warblePhase = (board.warblePhase + CIRCUIT.sirenWarble[size] / rate) % 1;
      const rise = (triangle(board.warblePhase) + 1) / 2;
      const hz = CIRCUIT.sirenLow[size] + CIRCUIT.sirenSwing * rise;
      board.sirenPhase = (board.sirenPhase + hz / rate) % 1;
      mix += SIREN_VOLUME * triangle(board.sirenPhase);
    }

    let thumpWave = 0;
    if (board.thump) {
      const hz = board.thumpLow ? CIRCUIT.thumpHz[0] : CIRCUIT.thumpHz[1];
      board.thumpPhase = (board.thumpPhase + hz / rate) % 1;
      thumpWave = board.thumpPhase < 0.5 ? 1 : -1;
    } else {
      board.thumpPhase = 0;
    }
    board.thumpLevel += (thumpWave - board.thumpLevel) * board.thumpSmooth;
    mix += THUMP_VOLUME * board.thumpLevel;

    board.noisePhase += CIRCUIT.noiseHz / rate;
    while (board.noisePhase >= 1) {
      board.noisePhase -= 1;
      clockNoise(board);
      board.noiseCount += 1;
      if (board.noiseCount % board.explosionDivider === 0) board.explosionHeld = board.noise;
    }
    if (board.explosionLeft > 0) {
      const framesLeft = Math.max(0, Math.floor(board.explosionLeft * 60));
      board.explosionVolume = framesLeft >> 2;
      board.explosionLeft -= step;
    } else {
      board.explosionVolume = 0;
    }
    const boomTarget = board.explosionHeld * (board.explosionVolume / 15);
    board.explosionLevel += (boomTarget - board.explosionLevel) * board.explosionSmooth;
    mix += EXPLOSION_VOLUME * board.explosionLevel;

    board.thrustNoise += (board.noise - board.thrustNoise) * board.thrustSmooth;
    const thrustIn = board.thrust ? board.thrustNoise : 0;
    board.thrustLevel += (thrustIn - board.thrustLevel) * board.thrustSmoothAfter;
    mix += THRUST_VOLUME * board.thrustLevel;

    return Math.tanh(mix * 0.9);
  }

  return board;
}

function triangle(phase) {
  return 1 - 4 * Math.abs(phase - 0.5);
}

function clockNoise(board) {
  const bit = 1 - (((board.noiseRegister >> 6) ^ (board.noiseRegister >> 14)) & 1);
  board.noiseRegister = ((board.noiseRegister << 1) | bit) & 0xffff;
  board.noise = bit === 1 ? 1 : -1;
}
