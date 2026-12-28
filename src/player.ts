// Audio playback with independent tempo and pitch, built on Signalsmith Stretch
// (WASM in an AudioWorklet). Positions are always expressed in seconds of the original song.

type StretchNode = AudioWorkletNode & {
  inputTime: number;
  schedule(opts: Record<string, number | boolean>): Promise<unknown>;
  addBuffers(buffers: Float32Array[]): Promise<number>;
  dropBuffers(): Promise<unknown>;
  setUpdateInterval(seconds: number, cb?: (t: number) => void): Promise<unknown>;
};

type StretchFactory = (ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>;

// Loaded at runtime, untouched by the bundler (see vite.config.ts for why).
let factory: Promise<StretchFactory> | null = null;
function loadStretch() {
  factory ??= import(/* @vite-ignore */ new URL(__STRETCH_URL__, document.baseURI).href).then((m) => m.default as StretchFactory);
  return factory;
}

export interface Loop {
  start: number;
  end: number;
}

export class Player {
  readonly ctx: AudioContext;
  private node: StretchNode | null = null;
  private ready: Promise<StretchNode>;
  /** Gains from song channel to speaker: [left→left, left→right, right→left, right→right]. */
  private mix: GainNode[];
  private output: ChannelMergerNode;

  duration = 0;
  playing = false;
  rate = 1;
  semitones = 0;
  loop: Loop | null = null;

  private lastPosition = 0;
  /** Time reports already in flight when we seek carry the old position: drop them. */
  private ignoreReportsUntil = 0;
  /** Called ~30 times per second while playing, with the position in the original song. */
  onTime: (t: number) => void = () => {};
  /** Called when playback reaches the end of the song (no loop). */
  onEnded: () => void = () => {};

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "playback" });
    // Balance: a 2×2 mix, so that one channel of the song can play on both speakers
    // (a StereoPannerNode would sum both channels on one speaker instead).
    this.output = this.ctx.createChannelMerger(2);
    this.mix = [1, 0, 0, 1].map((value, i) => {
      const gain = this.ctx.createGain();
      gain.gain.value = value;
      gain.connect(this.output, 0, i % 2);
      return gain;
    });
    this.output.connect(this.ctx.destination);
    this.ready = loadStretch()
      // Keep one (unconnected) input: with zero inputs the processor dereferences an
      // undefined input list while paused, throws, and the node dies for good.
      .then((create) => create(this.ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }))
      .then((node) => {
        const splitter = this.ctx.createChannelSplitter(2);
        node.connect(splitter);
        this.mix.forEach((gain, i) => splitter.connect(gain, i < 2 ? 0 : 1));
        node.setUpdateInterval(1 / 30, (t) => this.handleTime(t));
        this.node = node;
        return node;
      });
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data);
  }

  async load(buffer: AudioBuffer) {
    const node = await this.ready;
    await this.pause();
    await node.dropBuffers();
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    await node.addBuffers([left.slice(), right.slice()]);
    this.duration = buffer.duration;
    this.loop = null;
    this.lastPosition = 0;
    await node.schedule({ active: false, input: 0, rate: this.rate, semitones: this.semitones, loopStart: 0, loopEnd: 0 });
    this.onTime(0);
  }

  get position() {
    return this.lastPosition;
  }

  async play() {
    if (!this.node || this.duration === 0) return;
    if (this.ctx.state !== "running") await this.ctx.resume();
    let from = this.lastPosition;
    if (from >= this.duration - 0.05) from = this.loop ? this.loop.start : 0;
    this.playing = true;
    await this.node.schedule({ active: true, input: from, rate: this.rate });
  }

  async pause() {
    this.playing = false;
    if (this.node) await this.node.schedule({ active: false });
  }

  async toggle() {
    return this.playing ? this.pause() : this.play();
  }

  async seek(t: number) {
    t = Math.max(0, Math.min(this.duration, t));
    this.lastPosition = t;
    this.ignoreReportsUntil = performance.now() + 150;
    this.onTime(t);
    if (this.node) await this.node.schedule({ input: t });
  }

  async setRate(rate: number) {
    this.rate = rate;
    if (this.node) await this.node.schedule({ rate });
  }

  async setSemitones(semitones: number) {
    this.semitones = semitones;
    if (this.node) await this.node.schedule({ semitones });
  }

  /** -1 = left channel on both speakers, 0 = original stereo, 1 = right channel on both. */
  setBalance(balance: number) {
    // Short ramp: an abrupt gain change would click.
    const now = this.ctx.currentTime;
    const toLeft = Math.max(0, -balance);
    const toRight = Math.max(0, balance);
    // The chosen channel replaces the other one on its speaker; the sum per speaker stays 1.
    [1 - toRight, toLeft, toRight, 1 - toLeft].forEach((g, i) => this.mix[i].gain.setTargetAtTime(g, now, 0.015));
  }

  async setLoop(loop: Loop | null) {
    this.loop = loop && loop.end - loop.start > 0.05 ? loop : null;
    const l = this.loop;
    if (this.node) await this.node.schedule({ loopStart: l ? l.start : 0, loopEnd: l ? l.end : 0 });
  }

  private handleTime(t: number) {
    // While paused the worklet keeps reporting the frozen position; ignore stale reports
    // that would undo a seek made in the meantime.
    if (!this.playing || performance.now() < this.ignoreReportsUntil) return;
    if (!this.loop && t >= this.duration) {
      this.lastPosition = this.duration;
      this.pause();
      this.onTime(this.duration);
      this.onEnded();
      return;
    }
    this.lastPosition = Math.max(0, Math.min(this.duration, t));
    this.onTime(this.lastPosition);
  }
}
