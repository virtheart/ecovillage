/**
 * 程序化音频（§41 的落地方式，§42 的合规选择）：
 * MVP 不引入任何第三方音频文件，全部用 WebAudio 合成环境声与操作音，
 * 因此没有授权负担、包体为零、移动端可加载。后续接入合法素材后，
 * 只需把 playSfx 的实现换成 this.game.sound.play，调用点不变。
 */

export type SfxName =
  | 'click'
  | 'chop'
  | 'mine'
  | 'till'
  | 'plant'
  | 'water'
  | 'harvest'
  | 'build'
  | 'coin'
  | 'cluck'
  | 'error'
  | 'day'
  | 'season';

const MUTED_KEY = 'ecovillage.muted';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientNodes: { osc: OscillatorNode[]; gain: GainNode; lfo?: OscillatorNode } | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private unlocked = false;
  private muted = false;

  constructor() {
    this.muted = localStorage.getItem(MUTED_KEY) === '1';
  }

  /** 浏览器要求音频必须由用户手势解锁；由 MainScene 在首次 pointerdown 调用 */
  unlock(): void {
    if (this.unlocked) return;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.32;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this.makeNoise(this.ctx);
      this.unlocked = true;
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch (error) {
      console.warn('[AudioManager] WebAudio 不可用', error);
    }
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  setMuted(value: boolean): void {
    this.muted = value;
    localStorage.setItem(MUTED_KEY, value ? '1' : '0');
    if (this.master) this.master.gain.value = value ? 0 : 0.32;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gainPeak = 0.5, slideTo?: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), ctx.currentTime + dur);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(gain).connect(master);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  private noise(dur: number, filterFreq: number, gainPeak = 0.4, sweepTo?: number): void {
    const ctx = this.ctx;
    const master = this.master;
    const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);
    filter.Q.value = 0.9;
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(Math.max(60, sweepTo), ctx.currentTime + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(filter).connect(gain).connect(master);
    src.start();
    src.stop(ctx.currentTime + dur + 0.02);
  }

  playSfx(name: SfxName): void {
    if (!this.unlocked || this.muted) return;
    switch (name) {
      case 'click':
        this.tone(660, 0.05, 'triangle', 0.22);
        break;
      case 'chop':
        this.noise(0.16, 380, 0.5, 120);
        this.tone(120, 0.14, 'square', 0.18, 70);
        break;
      case 'mine':
        this.tone(240, 0.09, 'square', 0.24, 160);
        this.noise(0.1, 1600, 0.28);
        break;
      case 'till':
        this.noise(0.24, 520, 0.3, 220);
        break;
      case 'plant':
        this.tone(520, 0.1, 'sine', 0.24, 720);
        break;
      case 'water':
        this.noise(0.5, 1200, 0.22, 320);
        break;
      case 'harvest':
        this.tone(880, 0.09, 'triangle', 0.3, 1320);
        this.tone(1180, 0.11, 'sine', 0.18);
        break;
      case 'build':
        this.noise(0.3, 300, 0.4, 90);
        this.tone(180, 0.26, 'square', 0.2, 90);
        break;
      case 'coin':
        this.tone(1046, 0.07, 'square', 0.2);
        this.tone(1568, 0.16, 'square', 0.18);
        break;
      case 'cluck':
        this.tone(1500, 0.06, 'sawtooth', 0.12, 800);
        break;
      case 'error':
        this.tone(220, 0.16, 'sawtooth', 0.2, 140);
        break;
      case 'day':
        this.tone(523, 0.2, 'sine', 0.2);
        this.tone(784, 0.32, 'sine', 0.14);
        break;
      case 'season':
        this.tone(392, 0.4, 'sine', 0.18);
        this.tone(587, 0.5, 'sine', 0.14);
        this.tone(880, 0.7, 'triangle', 0.1);
        break;
    }
  }

  /** 季节决定环境垫音的音色与音高（§41 音乐：白天/夜晚/四季） */
  setAmbient(season: string, isNight: boolean): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    if (!this.ambientNodes) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      const base = [110, 138.6, 164.8, 98][['spring', 'summer', 'autumn', 'winter'].indexOf(season)] ?? 110;
      const osc = [0, 7, 12].map((semi, i) => {
        const o = ctx.createOscillator();
        o.type = i === 2 ? 'triangle' : 'sine';
        o.frequency.value = base * Math.pow(2, semi / 12);
        o.detune.value = i * 4;
        const g = ctx.createGain();
        g.gain.value = i === 0 ? 0.5 : 0.22;
        o.connect(g).connect(gain);
        o.start();
        return o;
      });
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.07;
      lfoGain.gain.value = 0.05;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      this.ambientNodes = { osc, gain, lfo };
    }
    const level = isNight ? 0.05 : season === 'winter' ? 0.1 : 0.16;
    this.ambientNodes.gain.gain.linearRampToValueAtTime(level, ctx.currentTime + 2.5);
  }

  /** 雨声随天气强度渐变；切到无雨天气时淡出而不是立即停（§9 天气可感知） */
  setRain(intensity: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noiseBuffer) return;
    if (!this.rainSource) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1800;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(master);
      src.start();
      this.rainSource = src;
      this.rainGain = gain;
    }
    this.rainGain?.gain.linearRampToValueAtTime(intensity * 0.22, ctx.currentTime + 1.4);
  }

  /** 白天随机鸟鸣：密度受生物多样性影响（§18 生态可被听见） */
  maybeBirdChirp(biodiversity: number): void {
    if (!this.unlocked || this.muted) return;
    if (Math.random() > 0.02 + biodiversity * 0.05) return;
    const base = 2200 + Math.random() * 1400;
    this.tone(base, 0.06, 'sine', 0.08, base * 1.3);
    window.setTimeout(() => this.tone(base * 0.85, 0.05, 'sine', 0.06, base * 1.1), 90);
  }

  destroy(): void {
    try {
      this.ambientNodes?.osc.forEach((o) => o.stop());
      this.ambientNodes?.lfo?.stop();
      this.rainSource?.stop();
      void this.ctx?.close();
    } catch {
      /* 已关闭 */
    }
    this.ctx = null;
    this.master = null;
    this.unlocked = false;
  }
}
