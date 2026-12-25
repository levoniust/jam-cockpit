// Spectrum on top, waterfall below it, on the same frequency axis (20 Hz to 20 kHz, equal width per octave).
const LOW = 20, HIGH = 20000, FLOOR = -90, TOP = -10;
const STOPS = {
  Ember: ['#07080d', '#2b0f3f', '#7d1d4f', '#d0453a', '#f79a3c', '#fdf3c0'],
  Ocean: ['#05080f', '#0b2545', '#12548a', '#1f9bb0', '#7be0c3', '#f4fff0'],
  Aurora: ['#06090c', '#10312f', '#1c6b4a', '#58b368', '#c4e86b', '#fcffe0'],
  Gray: ['#090909', '#2a2a2a', '#5a5a5a', '#8f8f8f', '#c9c9c9', '#ffffff'],
};
export const PALETTES = Object.keys(STOPS);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export class Visuals {
  constructor(analyser, spectrum, waterfall) {
    this.analyser = analyser;
    this.top = spectrum; this.fall = waterfall;
    this.bins = new Float32Array(analyser.frequencyBinCount);
    this.speed = 2;
    this.setPalette('Ember');
    const watch = new ResizeObserver(() => this.resize());
    watch.observe(spectrum); watch.observe(waterfall);
    this.resize();
    const loop = () => { this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  setPalette(name) {
    const s = (STOPS[name] ?? STOPS.Ember).map(rgb);
    this.colors = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) { const p = (i / 255) * (s.length - 1), a = Math.min(Math.floor(p), s.length - 2), f = p - a; for (let c = 0; c < 3; c++) this.colors[i * 3 + c] = s[a][c] + (s[a + 1][c] - s[a][c]) * f; }
    this.line = `rgb(${s[4]})`; this.fill = `rgba(${s[3]},.28)`;
  }
  resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    for (const c of [this.top, this.fall]) {
      const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width === w && c.height === h) continue;
      const old = c === this.fall && c.width > 1 ? c.getContext('2d').getImageData(0, 0, Math.min(c.width, w), Math.min(c.height, h)) : null;
      c.width = w; c.height = h;
      if (old) c.getContext('2d').putImageData(old, 0, 0);
    }
    this.dpr = dpr;
    const w = this.top.width, hz = this.analyser.context.sampleRate / this.analyser.fftSize;
    // The range of FFT bins behind every pixel column.
    this.columns = Array.from({ length: w }, (_, x) => { const f = (p) => (LOW * (HIGH / LOW) ** (p / w)) / hz; return [f(x), f(x + 1)]; });
    this.level = new Float32Array(w).fill(FLOOR); this.peak = new Float32Array(w).fill(FLOOR);
    this.row = this.fall.getContext('2d').createImageData(w, 1);
  }
  draw() {
    const { top, fall, bins, columns, level, peak, dpr } = this, w = top.width, h = top.height;
    if (w < 2) return;
    this.analyser.getFloatFrequencyData(bins);
    const g = top.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.font = `${10 * dpr}px ui-monospace, Consolas, monospace`;
    g.fillStyle = '#7f8aa3'; g.strokeStyle = 'rgba(127,138,163,.16)'; g.lineWidth = 1;
    const y = (db) => h - ((Math.min(db, TOP) - FLOOR) / (TOP - FLOOR)) * h, xOf = (f) => (Math.log(f / LOW) / Math.log(HIGH / LOW)) * w;
    g.beginPath();
    for (const db of [-70, -50, -30]) { g.moveTo(0, y(db)); g.lineTo(w, y(db)); }
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { g.moveTo(xOf(f), 0); g.lineTo(xOf(f), h); }
    g.stroke();
    for (const f of [100, 1000, 10000]) g.fillText(f < 1000 ? `${f} Hz` : `${f / 1000} kHz`, xOf(f) + 4 * dpr, 12 * dpr);
    for (const db of [-70, -50, -30]) g.fillText(`${db}`, 4 * dpr, y(db) - 3 * dpr);
    const d = this.row.data;
    for (let x = 0; x < w; x++) {
      const [a, b] = columns[x];
      let v = -200;
      if (b - a < 1) { const i = Math.floor((a + b) / 2), t = (a + b) / 2 - i; v = bins[i] * (1 - t) + bins[i + 1] * t; } else for (let i = Math.floor(a); i < b && i < bins.length; i++) if (bins[i] > v) v = bins[i];
      if (!(v > FLOOR)) v = FLOOR;
      level[x] = v > level[x] ? v : level[x] + (v - level[x]) * 0.18;
      peak[x] = Math.max(peak[x] - 0.25, level[x]);
      const c = Math.max(0, Math.min(255, Math.round(((v - FLOOR) / (TOP - FLOOR)) * 255))) * 3;
      d[x * 4] = this.colors[c]; d[x * 4 + 1] = this.colors[c + 1]; d[x * 4 + 2] = this.colors[c + 2]; d[x * 4 + 3] = 255;
    }
    const curve = (values) => { g.beginPath(); for (let x = 0; x < w; x++) g.lineTo(x, y(values[x])); };
    curve(level); g.strokeStyle = this.line; g.lineWidth = 1.5 * dpr; g.stroke();
    g.lineTo(w, h); g.lineTo(0, h); g.fillStyle = this.fill; g.fill();
    curve(peak); g.strokeStyle = 'rgba(230,236,250,.35)'; g.lineWidth = dpr; g.stroke();
    const f = fall.getContext('2d'), n = this.speed;
    f.drawImage(fall, 0, 0, fall.width, fall.height - n, 0, n, fall.width, fall.height - n);
    for (let i = 0; i < n; i++) f.putImageData(this.row, 0, i);
  }
}
