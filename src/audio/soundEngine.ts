import type { SoundGroup } from '../sim/registry/blocks';
import type { SimEvent } from '../sim/simulationWorld';

export type SoundAction = 'step' | 'mine' | 'break' | 'place';

interface MaterialProfile {
  readonly baseFreq: number;
  readonly filterType: BiquadFilterType;
  readonly filterFreq: number;
  readonly filterQ: number;
  readonly toneType: OscillatorType;
  readonly toneMix: number;
  readonly noiseMix: number;
  readonly harmonicFreq?: number;
}

const MATERIAL_PROFILES: Readonly<Record<SoundGroup, MaterialProfile>> = {
  stone: {
    baseFreq: 165,
    filterType: 'bandpass',
    filterFreq: 850,
    filterQ: 1.4,
    toneType: 'triangle',
    toneMix: 0.55,
    noiseMix: 0.45,
  },
  wood: {
    baseFreq: 215,
    filterType: 'bandpass',
    filterFreq: 540,
    filterQ: 2.0,
    toneType: 'sine',
    toneMix: 0.72,
    noiseMix: 0.28,
  },
  grass: {
    baseFreq: 130,
    filterType: 'bandpass',
    filterFreq: 1150,
    filterQ: 1.1,
    toneType: 'sine',
    toneMix: 0.22,
    noiseMix: 0.78,
  },
  sand: {
    baseFreq: 190,
    filterType: 'bandpass',
    filterFreq: 1950,
    filterQ: 1.0,
    toneType: 'sine',
    toneMix: 0.14,
    noiseMix: 0.86,
  },
  glass: {
    baseFreq: 1850,
    filterType: 'highpass',
    filterFreq: 1900,
    filterQ: 1.2,
    toneType: 'sine',
    toneMix: 0.6,
    noiseMix: 0.4,
    harmonicFreq: 3120,
  },
  metal: {
    baseFreq: 520,
    filterType: 'bandpass',
    filterFreq: 1450,
    filterQ: 3.2,
    toneType: 'triangle',
    toneMix: 0.78,
    noiseMix: 0.22,
    harmonicFreq: 985,
  },
  wool: {
    baseFreq: 110,
    filterType: 'lowpass',
    filterFreq: 380,
    filterQ: 0.7,
    toneType: 'sine',
    toneMix: 0.4,
    noiseMix: 0.6,
  },
  netherrack: {
    baseFreq: 145,
    filterType: 'bandpass',
    filterFreq: 720,
    filterQ: 1.6,
    toneType: 'sawtooth',
    toneMix: 0.45,
    noiseMix: 0.55,
  },
  snow: {
    baseFreq: 140,
    filterType: 'bandpass',
    filterFreq: 1650,
    filterQ: 0.9,
    toneType: 'sine',
    toneMix: 0.16,
    noiseMix: 0.84,
  },
  water: {
    baseFreq: 340,
    filterType: 'bandpass',
    filterFreq: 980,
    filterQ: 2.2,
    toneType: 'sine',
    toneMix: 0.5,
    noiseMix: 0.5,
  },
  lava: {
    baseFreq: 95,
    filterType: 'lowpass',
    filterFreq: 420,
    filterQ: 1.8,
    toneType: 'sine',
    toneMix: 0.65,
    noiseMix: 0.35,
  },
};

export class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeVoices = 0;
  private readonly maxVoices = 16;
  private pitchSalt = 0;
  private muted = false;
  private disposed = false;

  public unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : 0.35, this.ctx.currentTime);
    }
  }

  public pause(): void {
    if (!this.ctx || this.disposed) return;
    if (this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public resume(): void {
    if (!this.ctx || this.disposed) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      return this.ctx;
    }
    if (typeof window === 'undefined') {
      return null;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      return null;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.35;
      master.connect(ctx.destination);

      // Create reusable 0.5s white noise buffer
      const sampleRate = ctx.sampleRate || 44100;
      const len = Math.max(1024, Math.floor(sampleRate * 0.5));
      const buffer = ctx.createBuffer(1, len, sampleRate);
      const ch = buffer.getChannelData(0);
      let seed = 0x9e3779b9;
      for (let i = 0; i < len; i += 1) {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        ch[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
      }

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = buffer;
      return ctx;
    } catch {
      return null;
    }
  }

  public playBlockSound(group: SoundGroup, action: SoundAction): void {
    if (this.disposed || this.muted || this.activeVoices >= this.maxVoices) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (ctx.state !== 'running') {
      return;
    }

    const profile = MATERIAL_PROFILES[group] ?? MATERIAL_PROFILES.stone;
    const now = ctx.currentTime;

    // Slight deterministic pitch variation per event
    this.pitchSalt = (this.pitchSalt + 1) % 17;
    const jitter = 0.92 + (this.pitchSalt / 16) * 0.16;

    let duration = 0.12;
    let gainScale = 0.42;
    let freqScale = 1.0;

    switch (action) {
      case 'step':
        duration = 0.085;
        gainScale = 0.25;
        freqScale = 0.9;
        break;
      case 'mine':
        duration = 0.075;
        gainScale = 0.30;
        freqScale = 1.12;
        break;
      case 'break':
        duration = group === 'glass' ? 0.24 : 0.17;
        gainScale = 0.65;
        freqScale = 0.85;
        break;
      case 'place':
        duration = 0.13;
        gainScale = 0.55;
        freqScale = 1.06;
        break;
    }

    let cleanedUp = false;
    const releaseVoice = (): void => {
      if (cleanedUp) return;
      cleanedUp = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
    this.activeVoices += 1;

    try {
      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(gainScale, now + 0.006);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      voiceGain.connect(this.masterGain);

      // Noise burst component
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = profile.filterType;
      filter.frequency.setValueAtTime(profile.filterFreq * freqScale * jitter, now);
      filter.Q.setValueAtTime(profile.filterQ, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(profile.noiseMix, now);

      noiseSrc.connect(filter);
      filter.connect(nGain);
      nGain.connect(voiceGain);
      noiseSrc.onended = releaseVoice;
      noiseSrc.start(now, (this.pitchSalt % 5) * 0.05, duration);
      noiseSrc.stop(now + duration + 0.01);

      // Tonal transient component
      if (profile.toneMix > 0.05) {
        const osc = ctx.createOscillator();
        osc.type = profile.toneType;
        const f0 = profile.baseFreq * freqScale * jitter;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, f0 * 0.65), now + duration);

        const tGain = ctx.createGain();
        tGain.gain.setValueAtTime(profile.toneMix, now);
        osc.connect(tGain);
        tGain.connect(voiceGain);
        osc.start(now);
        osc.stop(now + duration + 0.01);
      }

      // Metallic / glass chime harmonic
      if (profile.harmonicFreq !== undefined && (action === 'break' || action === 'place')) {
        const chime = ctx.createOscillator();
        chime.type = 'sine';
        chime.frequency.setValueAtTime(profile.harmonicFreq * jitter, now);
        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(0.28, now);
        cGain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        chime.connect(cGain);
        cGain.connect(voiceGain);
        chime.start(now);
        chime.stop(now + duration + 0.01);
      }
    } catch {
      releaseVoice();
    }
  }

  public playUiClick(): void {
    this.playBlockSound('wood', 'place');
  }

  public handleSimEvents(events: readonly SimEvent[]): void {
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'footstep':
          this.playBlockSound(ev.soundGroup, 'step');
          break;
        case 'blockMine':
          this.playBlockSound(ev.soundGroup, 'mine');
          break;
        case 'blockBreak':
          this.playBlockSound(ev.soundGroup, 'break');
          break;
        case 'blockPlace':
          this.playBlockSound(ev.soundGroup, 'place');
          break;
        case 'blockInteract':
          this.playBlockSound('wood', 'place');
          break;
        default:
          break;
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.noiseBuffer = null;
    this.activeVoices = 0;
  }
}
