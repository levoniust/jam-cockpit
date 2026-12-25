// Records what the listener hears (never affected by the volume or mute button), or the window with that sound.
const VIDEO = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'];
const SMALL = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4;codecs=opus', 'audio/webm;codecs=opus'];
export const supported = (list) => list.filter((t) => MediaRecorder.isTypeSupported(t));

export class Recorder {
  constructor(bus, jam) { this.bus = bus; this.jam = jam; this.current = null; this.onfail = () => {}; } // onfail(error): a recording broke while it ran
  get active() { return !!this.current; }
  get seconds() { return this.current ? (performance.now() - this.current.since) / 1000 : 0; }

  // Call this straight from the click: the browser only hands out the picture right after one.
  async prepare({ what }) {
    if (what !== 'video') return;
    this.release();
    this.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, cursor: 'never' }, audio: false });
  }
  release() { this.screen?.getTracks().forEach((t) => t.stop()); this.screen = null; }

  // what: audio | video. sound: all | music. format: wav | small (audio only)
  async start({ what = 'audio', sound = 'all', format = 'wav', title }) {
    if (this.current) throw new Error('already recording');
    const { ctx } = this.bus, from = sound === 'music' ? this.bus.musicTap : this.bus.tap;
    if (what === 'audio' && format === 'wav') {
      this.worklet ??= ctx.audioWorklet.addModule('pcm-worklet.js');
      await this.worklet;
      const { id, path } = await this.jam.recordStart({ title, ext: 'wav', rate: ctx.sampleRate });
      const node = new AudioWorkletNode(ctx, 'pcm', { numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
      const done = new Promise((r) => { node.port.onmessage = ({ data }) => (data === 'done' ? r() : this.jam.recordChunk(id, data)); });
      from.connect(node);
      this.current = { id, path, since: performance.now(), stop: async () => { node.port.postMessage('stop'); await Promise.race([done, new Promise((r) => setTimeout(r, 1500))]); from.disconnect(node); } };
      return path;
    }
    const types = supported(what === 'video' ? VIDEO : SMALL);
    if (!types.length) throw new Error('this computer cannot record in that format');
    if (what === 'video' && !this.screen) await this.prepare({ what });
    const dest = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });
    from.connect(dest);
    const stream = new MediaStream([...(what === 'video' ? this.screen.getVideoTracks() : []), ...dest.stream.getAudioTracks()]);
    let media, queue = Promise.resolve(), failed = null, bytes = 0, switching = null;
    const now = { since: performance.now(), empty: () => !bytes };
    // "Supported" is only a promise: an encoder can still refuse at the start. Then the next type takes over, in a new file.
    const begin = async () => {
      const type = types.shift(), ext = type.startsWith('video/mp4') ? 'mp4' : type.startsWith('audio/mp4') ? 'm4a' : 'webm';
      const { id, path } = await this.jam.recordStart({ title, ext });
      Object.assign(now, { id, path, type });
      const m = media = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 256000, videoBitsPerSecond: 8_000_000 });
      m.ondataavailable = ({ data }) => { if (!data.size) return; bytes += data.size; queue = queue.then(async () => this.jam.recordChunk(id, new Uint8Array(await data.arrayBuffer()))); };
      m.onerror = ({ error }) => {
        if (m !== media || failed) return;
        const fail = (e) => { failed = e; this.onfail(e); };
        if (bytes || !types.length || this.current !== now) return fail(error);
        switching = this.jam.recordFinish(id, true).then(begin).catch(fail);
      };
      m.start(1000);
    };
    now.stop = async () => {
      await switching;
      if (media.state !== 'inactive') { const end = new Promise((r) => { media.onstop = r; }); media.stop(); await end; }
      await queue;
      from.disconnect(dest);
      this.release();
      if (failed) throw failed;
    };
    this.current = now;
    try { await begin(); } catch (e) { this.current = null; from.disconnect(dest); if (now.id) await this.jam.recordFinish(now.id, true).catch(() => {}); throw e; }
    const { path } = now;
    return path;
  }
  async stop(discard = false) {
    const c = this.current;
    if (!c) return null;
    this.current = null;
    let error;
    try { await c.stop(); } catch (e) { error = e; }
    const r = await this.jam.recordFinish(c.id, discard || !!c.empty?.()); // no empty files
    if (error) throw new Error(`${r ? 'The recording is not complete' : 'Nothing was recorded'}: ${error.message}`);
    if (!r && !discard) throw new Error('Nothing was recorded.');
    return r;
  }
}
