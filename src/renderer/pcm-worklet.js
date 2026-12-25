// Sends the sound that passes through as 16-bit stereo, about 12 times a second.
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096; this.fresh();
    this.port.onmessage = () => { this.flush(); this.port.postMessage('done'); this.over = true; };
  }
  fresh() { this.out = new Int16Array(this.size * 2); this.n = 0; }
  flush() { if (this.n) { const b = this.out.slice(0, this.n * 2); this.port.postMessage(b, [b.buffer]); } this.fresh(); }
  process([input]) {
    if (this.over) return false;
    const l = input[0], r = input[1] ?? l;
    for (let i = 0; i < 128; i++) {
      const put = (v = 0) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      this.out[this.n * 2] = put(l?.[i]); this.out[this.n * 2 + 1] = put(r?.[i]);
      if (++this.n === this.size) this.flush();
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
