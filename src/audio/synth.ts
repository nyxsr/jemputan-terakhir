/**
 * All game audio is synthesized with WebAudio — no audio files.
 * Everything is built lazily on the first user gesture (autoplay policy).
 */
export class AudioSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambience: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private begalOsc: OscillatorNode | null = null;
  private begalGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  get ready(): boolean {
    return this.ctx !== null;
  }

  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.master.connect(ctx.destination);
    const ambience = this.ambience = ctx.createGain();
    ambience.connect(this.master);

    // 2s white noise buffer, reused everywhere
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;

    // engine: sawtooth through lowpass
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 45;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(filter).connect(gain).connect(ambience);
    osc.start();
    this.engineOsc = osc;
    this.engineFilter = filter;
    this.engineGain = gain;

    // drone (anomaly tension): two detuned sines
    const dg = ctx.createGain();
    dg.gain.value = 0;
    dg.connect(ambience);
    for (const f of [54, 55.7]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(dg);
      o.start();
    }
    this.droneGain = dg;

    // night wind: looping noise through a slow-breathing bandpass
    const wind = ctx.createBufferSource();
    wind.buffer = buf;
    wind.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 320;
    wf.Q.value = 0.6;
    const wg = ctx.createGain();
    wg.gain.value = 0;
    wind.connect(wf).connect(wg).connect(ambience);
    wind.start();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain).connect(wg.gain);
    lfo.start();
    wg.gain.value = 0.02;
  }

  engineSet(speed: number, throttle: number): void {
    if (!this.ctx || !this.engineOsc || !this.engineFilter || !this.engineGain) return;
    const t = this.ctx.currentTime;
    const s = Math.abs(speed);
    this.engineOsc.frequency.setTargetAtTime(42 + s * 13 + (throttle > 0 ? 6 : 0), t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(280 + s * 85, t, 0.1);
    this.engineGain.gain.setTargetAtTime(0.035 + Math.min(0.12, throttle * 0.05) + (s / 13.5) * 0.06, t, 0.1);
  }

  begalEngine(distance: number | null, speed: number): void {
    if (!this.ctx || !this.ambience) return;
    if (distance !== null && !this.begalOsc) {
      const osc = this.begalOsc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 540;
      const gain = this.begalGain = this.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(filter).connect(gain).connect(this.ambience);
      osc.start();
    }
    if (!this.begalOsc || !this.begalGain) return;
    const t = this.ctx.currentTime;
    this.begalOsc.frequency.setTargetAtTime(52 + speed * 7.5, t, 0.1);
    const level = distance === null ? 0 : 0.2 / (1 + distance / 12);
    this.begalGain.gain.setTargetAtTime(level, t, 0.09);
  }

  begalRev(): void {
    this.blip(92, 0.55, 'sawtooth', 0.09, 0, 190);
  }

  private blip(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slideTo?: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  notif(): void {
    this.blip(880, 0.1, 'sine', 0.09);
    this.blip(660, 0.16, 'sine', 0.09, 0.11);
  }

  chatBlip(): void {
    this.blip(1250, 0.05, 'square', 0.03);
  }

  typingTick(): void {
    this.blip(690, 0.03, 'square', 0.016);
  }

  chime(): void {
    this.blip(523, 0.22, 'sine', 0.07);
    this.blip(784, 0.3, 'sine', 0.07, 0.12);
  }

  thud(): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 180;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.3);
  }

  /** ketabrak prop ringan (kerucut/kardus/karung): thump plastik + scrape singkat */
  knock(intensity01 = 0.5): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const amp = 0.10 + 0.18 * Math.min(1, Math.max(0, intensity01));
    // thump rendah
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160 + Math.random() * 60, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.12);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(amp * 1.4, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.16);
    // scrape kerplak
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 700 + Math.random() * 500;
    f.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.22);
  }

  droneSet(level: number): void {
    if (!this.ctx || !this.droneGain) return;
    this.droneGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.14, this.ctx.currentTime, 0.4);
  }

  scare(): void {
    const { ctx, master, ambience } = this;
    if (!ctx || !master || !ambience || !this.noiseBuffer) return;
    const t = ctx.currentTime;
    ambience.gain.cancelAndHoldAtTime(t);
    ambience.gain.linearRampToValueAtTime(0.16, t + 0.008);
    ambience.gain.setValueAtTime(0.16, t + 0.42);
    ambience.gain.linearRampToValueAtTime(1, t + 0.87);

    const peak = ctx.createDynamicsCompressor();
    peak.threshold.value = -7;
    peak.ratio.value = 8;
    peak.attack.value = 0.001;
    peak.release.value = 0.10;
    peak.connect(master);
    // Short crack, with a lower body that still reads on small speakers.
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.setValueAtTime(3100, t);
    nf.frequency.exponentialRampToValueAtTime(600, t + 0.21);
    nf.Q.value = 0.7;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.66, t + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    src.connect(nf).connect(ng).connect(peak);
    src.start(t, Math.random());
    src.stop(t + 0.35);

    const voices: Array<{ type: OscillatorType; from: number; bend: number; to: number; level: number }> = [
      { type: 'triangle', from: 178, bend: 108, to: 56, level: 0.27 },
      { type: 'sawtooth', from: 712, bend: 938, to: 176, level: 0.13 },
      { type: 'sawtooth', from: 1043, bend: 1211, to: 238, level: 0.11 },
    ];
    for (const voice of voices) {
      const o = ctx.createOscillator();
      o.type = voice.type;
      o.frequency.setValueAtTime(voice.from, t);
      o.frequency.exponentialRampToValueAtTime(voice.bend, t + 0.055);
      o.frequency.exponentialRampToValueAtTime(voice.to, t + 0.60);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(voice.level, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.64);
      o.connect(g).connect(peak);
      o.start(t);
      o.stop(t + 0.67);
    }
    // Let the compressor delay and tail run out before disconnecting the scare bus.
    setTimeout(() => peak.disconnect(), 820);
  }

  distantScream(): void {
    if (!this.ctx || !this.master) return;
    const f0 = 600 + Math.random() * 300;
    this.blip(f0, 1.4, 'sawtooth', 0.028, 0, f0 * 0.4);
  }

  /** close, quiet whispering — bandpassed noise with a wobbling filter */
  whisper(): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(700, t);
    f.frequency.linearRampToValueAtTime(1400, t + 0.8);
    f.frequency.linearRampToValueAtTime(650, t + 1.6);
    f.Q.value = 5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.3);
    g.gain.linearRampToValueAtTime(0.02, t + 0.9);
    g.gain.linearRampToValueAtTime(0.0001, t + 1.7);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 1.8);
  }
}
