import { createBoard } from "./sound.js";

class AsteroidsBoard extends AudioWorkletProcessor {
  constructor() {
    super();
    this.board = createBoard(sampleRate);
    this.gain = 1;
    this.pending = [];
    this.port.onmessage = (event) => {
      this.pending.push(event.data || {});
    };
  }

  process(_inputs, outputs) {
    const channel = outputs[0] && outputs[0][0];
    if (!channel) return true;
    for (const message of this.pending) this.apply(message);
    this.pending = [];
    for (let i = 0; i < channel.length; i += 1) {
      channel[i] = this.board.sample() * this.gain;
    }
    return true;
  }

  apply(message) {
    if (message.release) this.board.release();
    if (message.gain != null) this.gain = message.gain;
    if (message.set) this.board.set(message.set);
    if (message.shots) {
      for (const which of message.shots) this.board.triggerFire(which);
    }
    if (message.booms) {
      for (const divider of message.booms) this.board.triggerBoom(divider);
    }
    if (message.life) this.board.triggerLife();
  }
}

registerProcessor("asteroids-board", AsteroidsBoard);
