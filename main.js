import * as THREE from 'three';

/* ============================================================================
   STORAGE HELPERS
============================================================================ */
const STORAGE_BEST = 'solardrift_highscore_v1';
const STORAGE_MUTE = 'solardrift_muted_v1';

function readStorage(key, fallback) {
  try {
    const val = window.localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

/* ============================================================================
   BIOME PALETTES (Smoothly interpolated as score climbs)
============================================================================ */
const BIOMES = [
  {
    name: 'GOLDEN DUSK',
    minScore: 0,
    skyTop: new THREE.Color('#190d36'),
    skyHorizon: new THREE.Color('#ff6e5a'),
    skyBottom: new THREE.Color('#2c0e37'),
    fog: new THREE.Color('#c84d68'),
    sun: new THREE.Color('#ffd45c'),
    keyLight: new THREE.Color('#ffbe78'),
    hemiSky: new THREE.Color('#ff9d76'),
    hemiGround: new THREE.Color('#2a1242'),
    rail: new THREE.Color('#48f0ff'),
    obstacleGlow: new THREE.Color('#ff4976'),
    scale: [0, 3, 5, 7, 10, 12],
    rootMidi: 48,
  },
  {
    name: 'NEON TWILIGHT',
    minScore: 1500,
    skyTop: new THREE.Color('#09051f'),
    skyHorizon: new THREE.Color('#e0329d'),
    skyBottom: new THREE.Color('#120a30'),
    fog: new THREE.Color('#6a1e7a'),
    sun: new THREE.Color('#ff5cc4'),
    keyLight: new THREE.Color('#f79cff'),
    hemiSky: new THREE.Color('#a066ff'),
    hemiGround: new THREE.Color('#120c2c'),
    rail: new THREE.Color('#39ffe8'),
    obstacleGlow: new THREE.Color('#ffaa2b'),
    scale: [0, 2, 3, 7, 10, 12],
    rootMidi: 50,
  },
  {
    name: 'AURORA DAWN',
    minScore: 3600,
    skyTop: new THREE.Color('#072230'),
    skyHorizon: new THREE.Color('#46f0c8'),
    skyBottom: new THREE.Color('#10283d'),
    fog: new THREE.Color('#278c8f'),
    sun: new THREE.Color('#fff59d'),
    keyLight: new THREE.Color('#c8fff0'),
    hemiSky: new THREE.Color('#7affdf'),
    hemiGround: new THREE.Color('#0c2130'),
    rail: new THREE.Color('#ffcf5c'),
    obstacleGlow: new THREE.Color('#ff5577'),
    scale: [0, 2, 4, 7, 9, 12],
    rootMidi: 53,
  },
  {
    name: 'SOLAR ECLIPSE',
    minScore: 6500,
    skyTop: new THREE.Color('#14040a'),
    skyHorizon: new THREE.Color('#ff4422'),
    skyBottom: new THREE.Color('#1a050b'),
    fog: new THREE.Color('#7d1c22'),
    sun: new THREE.Color('#ff9d2e'),
    keyLight: new THREE.Color('#ff8e53'),
    hemiSky: new THREE.Color('#ff613d'),
    hemiGround: new THREE.Color('#1c060c'),
    rail: new THREE.Color('#ffe066'),
    obstacleGlow: new THREE.Color('#52f4ff'),
    scale: [0, 1, 5, 7, 8, 12],
    rootMidi: 46,
  },
];

/* ============================================================================
   WEB AUDIO SYNTHESIZER (Procedural Music & SFX — Zero external files)
============================================================================ */
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.muted = readStorage(STORAGE_MUTE, '0') === '1';
    this.unlocked = false;
    this.step = 0;
    this.nextNoteTime = 0;
    this.schedulerId = null;
    this.mode = 'title';
    this.intensity = 0;
    this.biomeIndex = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.musicGain.gain.value = 0.24;
      this.sfxGain.gain.value = 0.42;

      this.musicGain.connect(this.master);
      this.sfxGain.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyMute();
      this.startMusicLoop();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
  }

  applyMute() {
    if (!this.master || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, now, 0.03);
  }

  toggleMute() {
    this.muted = !this.muted;
    writeStorage(STORAGE_MUTE, this.muted ? '1' : '0');
    this.applyMute();
    if (!this.muted) {
      this.unlock();
      this.playUiConfirm();
    }
    return this.muted;
  }

  setState(mode, intensity = 0, biomeIndex = 0) {
    this.mode = mode;
    this.intensity = intensity;
    this.biomeIndex = biomeIndex;
    if (this.musicGain && this.ctx) {
      const target = mode === 'playing' ? 0.26 : mode === 'title' ? 0.18 : 0.1;
      this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.15);
    }
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  startMusicLoop() {
    if (this.schedulerId) return;
    this.nextNoteTime = this.ctx.currentTime + 0.08;
    this.schedulerId = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted) {
        if (this.ctx) this.nextNoteTime = this.ctx.currentTime + 0.08;
        return;
      }
      const bpm = this.mode === 'playing' ? 116 + this.intensity * 18 : 96;
      const stepDur = 60 / bpm / 4;
      while (this.nextNoteTime < this.ctx.currentTime + 0.14) {
        this.scheduleMusicStep(this.step, this.nextNoteTime, stepDur);
        this.nextNoteTime += stepDur;
        this.step = (this.step + 1) % 32;
      }
    }, 35);
  }

  scheduleMusicStep(step, t, dur) {
    const biome = BIOMES[this.biomeIndex] || BIOMES[0];
    const chordProgression = [0, 0, -2, -4];
    const chordShift = chordProgression[Math.floor(step / 8)];
    const bassMidi = biome.rootMidi + chordShift - 12;

    if (step % 2 === 0 && (this.mode === 'playing' || step % 4 === 0)) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const octaveBump = step % 4 === 2 && this.mode === 'playing' ? 12 : 0;
      osc.frequency.setValueAtTime(this.midiToFreq(bassMidi + octaveBump), t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(this.mode === 'playing' ? 780 + this.intensity * 500 : 380, t);
      filter.frequency.exponentialRampToValueAtTime(170, t + dur * 1.8);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.85);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + dur * 1.95);
    }

    if (this.mode === 'playing' && step % 4 === 0) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(135, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      gain.gain.setValueAtTime(0.35, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 0.15);
    }

    const arpPattern = [0, 2, 3, 5, 3, 2, 4, 1];
    if (this.mode === 'playing' || step % 2 === 0) {
      const idx = arpPattern[step % arpPattern.length] % biome.scale.length;
      const noteMidi = biome.rootMidi + 12 + chordShift + biome.scale[idx];
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(this.midiToFreq(noteMidi), t);
      const peak = this.mode === 'playing' ? 0.12 : 0.09;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur * 2.1);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + dur * 2.2);
    }

    if (this.mode === 'playing' && step % 2 === 1) {
      this.playNoiseBurst(t, 0.035, 6500, 0.055, this.musicGain);
    }
  }

  playNoiseBurst(t, duration, freq, volume, dest) {
    if (!this.ctx) return;
    const bufferSize = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(freq, t);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest || this.sfxGain);
    src.start(t);
  }

  playShard(combo) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const baseFreq = 520 + Math.min(combo, 12) * 58;
    [1, 1.5].forEach((mult, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(baseFreq * mult, t + i * 0.03);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * mult * 1.18, t + i * 0.03 + 0.12);
      gain.gain.setValueAtTime(0.001, t + i * 0.03);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.25 : 0.14, t + i * 0.03 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.03 + 0.16);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t + i * 0.03);
      osc.stop(t + i * 0.03 + 0.18);
    });
  }

  playNearMiss() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this.playNoiseBurst(t, 0.16, 1400, 0.18, this.sfxGain);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, t);
    osc.frequency.exponentialRampToValueAtTime(1240, t + 0.14);
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  playShieldPickup() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.055);
      gain.gain.setValueAtTime(0.18, t + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.055 + 0.28);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.3);
    });
  }

  playSurgeStart() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.36);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1800, t);

    gain.gain.setValueAtTime(0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.5);
    this.playNoiseBurst(t, 0.32, 900, 0.22, this.sfxGain);
  }

  playShatter() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.22);
    gain.gain.setValueAtTime(0.45, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.25);
    this.playNoiseBurst(t, 0.22, 1800, 0.32, this.sfxGain);
  }

  playShieldBreak() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(840, t);
    osc.frequency.exponentialRampToValueAtTime(180, t + 0.3);
    gain.gain.setValueAtTime(0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.33);
    this.playNoiseBurst(t, 0.2, 2400, 0.2, this.sfxGain);
  }

  playCrash() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.55);
    gain.gain.setValueAtTime(0.45, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.58);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.6);
    this.playNoiseBurst(t, 0.45, 500, 0.38, this.sfxGain);
  }

  playUiTick() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    gain.gain.setValueAtTime(0.09, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.05);
  }

  playUiConfirm() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    [540, 810].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.05);
      gain.gain.setValueAtTime(0.14, t + i * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.05 + 0.11);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t + i * 0.05);
      osc.stop(t + i * 0.05 + 0.12);
    });
  }
}

/* ============================================================================
   DOM REFERENCES
============================================================================ */
const canvas = document.getElementById('game-canvas');
const hudEl = document.getElementById('hud');
const hudScoreEl = document.getElementById('hud-score');
const hudBestEl = document.getElementById('hud-best');
const hudComboEl = document.getElementById('hud-combo');
const hudShieldEl = document.getElementById('hud-shield');
const surgeWrapperEl = document.querySelector('.surge-wrapper');
const surgeFillEl = document.getElementById('surge-fill');
const surgeStatusEl = document.getElementById('surge-status');
const biomeBannerEl = document.getElementById('biome-banner');
const popupLayerEl = document.getElementById('popup-layer');
const hudHintEl = document.getElementById('hud-hint');

const touchControlsEl = document.getElementById('touch-controls');
const touchSteerPadEl = document.getElementById('touch-steer-pad');
const touchLeftEl = document.getElementById('touch-left');
const touchRightEl = document.getElementById('touch-right');
const touchBoostEl = document.getElementById('touch-boost');

const screenTitleEl = document.getElementById('screen-title');
const screenPauseEl = document.getElementById('screen-pause');
const screenGameOverEl = document.getElementById('screen-gameover');

const titleBestEl = document.getElementById('title-best');
const newBestPillEl = document.getElementById('new-best-pill');
const goScoreEl = document.getElementById('go-score');
const goBestEl = document.getElementById('go-best');
const goShardsEl = document.getElementById('go-shards');
const goComboEl = document.getElementById('go-combo');

const titleHintEl = document.getElementById('title-hint');
const pauseHintEl = document.getElementById('pause-hint');
const goHintEl = document.getElementById('go-hint');

const btnPlay = document.getElementById('btn-play');
const btnTitleMute = document.getElementById('btn-title-mute');
const btnHudMute = document.getElementById('btn-hud-mute');
const btnHudPause = document.getElementById('btn-hud-pause');
const btnResume = document.getElementById('btn-resume');
const btnPauseRestart = document.getElementById('btn-pause-restart');
const btnPauseMute = document.getElementById('btn-pause-mute');
const btnPauseTitle = document.getElementById('btn-pause-title');
const btnRestart = document.getElementById('btn-restart');
const btnGoTitle = document.getElementById('btn-go-title');

/* ============================================================================
   THREE.JS SCENE, RENDERER & PROCEDURAL GRAPHICS
============================================================================ */
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const currentFogColor = BIOMES[0].fog.clone();
scene.fog = new THREE.FogExp2(currentFogColor, 0.0082);

const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.2, 420);
camera.position.set(0, 4.6, 11);

// Adaptive Quality System (auto-scales down if FPS drops)
const quality = {
  tier: 2,
  fpsFrames: 0,
  fpsAccum: 0,
  lowStrikes: 0,
  particleScale: 1.0,
};

function applyQualityTier(tier) {
  quality.tier = Math.max(0, Math.min(2, tier));
  const dpr = window.devicePixelRatio || 1;
  if (quality.tier === 2) {
    renderer.setPixelRatio(Math.min(dpr, 2));
    renderer.shadowMap.enabled = true;
    dirLight.castShadow = true;
    quality.particleScale = 1.0;
  } else if (quality.tier === 1) {
    renderer.setPixelRatio(Math.min(dpr, 1.25));
    renderer.shadowMap.enabled = true;
    dirLight.castShadow = true;
    quality.particleScale = 0.65;
  } else {
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = false;
    dirLight.castShadow = false;
    quality.particleScale = 0.35;
  }
  handleResize();
}

// Lighting
const hemiLight = new THREE.HemisphereLight(BIOMES[0].hemiSky, BIOMES[0].hemiGround, 1.15);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(BIOMES[0].keyLight, 2.2);
dirLight.position.set(16, 28, 12);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
dirLight.shadow.camera.near = 2;
dirLight.shadow.camera.far = 110;
dirLight.shadow.camera.left = -22;
dirLight.shadow.camera.right = 22;
dirLight.shadow.camera.top = 34;
dirLight.shadow.camera.bottom = -20;
dirLight.shadow.bias = -0.0005;
scene.add(dirLight);
scene.add(dirLight.target);
dirLight.target.position.set(0, 0, -24);

// Procedural Gradient Sky Dome
const skyUniforms = {
  uTopColor: { value: BIOMES[0].skyTop.clone() },
  uHorizonColor: { value: BIOMES[0].skyHorizon.clone() },
  uBottomColor: { value: BIOMES[0].skyBottom.clone() },
  uTime: { value: 0 },
};

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: skyUniforms,
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uTopColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uBottomColor;
    uniform float uTime;
    varying vec3 vWorldPos;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec3 dir = normalize(vWorldPos);
      float h = dir.y;
      vec3 col = h >= 0.0
        ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
        : mix(uHorizonColor, uBottomColor, pow(clamp(-h, 0.0, 1.0), 0.55));

      if (h > 0.16) {
        vec2 starUv = floor(dir.xz / (dir.y + 0.2) * 95.0);
        float n = hash(starUv);
        if (n > 0.992) {
          float twinkle = 0.55 + 0.45 * sin(uTime * 3.0 + n * 100.0);
          col += vec3(1.0, 0.95, 0.88) * smoothstep(0.16, 0.42, h) * twinkle * 0.7;
        }
      }
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(320, 28, 18), skyMat);
scene.add(skyDome);

// Giant Stylized Sunset Sun Disc with Horizon Bands
const sunUniforms = {
  uColor: { value: BIOMES[0].sun.clone() },
  uGlow: { value: BIOMES[0].skyHorizon.clone() },
  uTime: { value: 0 },
};
const sunMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  fog: false,
  uniforms: sunUniforms,
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 uColor;
    uniform vec3 uGlow;
    uniform float uTime;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      float disc = smoothstep(0.56, 0.53, r);
      float halo = exp(-r * 2.6) * 0.65;

      float cut = 1.0;
      if (p.y < 0.08 && disc > 0.01) {
        float stripe = fract((p.y + 0.55) * 8.5 - uTime * 0.06);
        float thickness = mix(0.36, 0.06, clamp((p.y + 0.55) / 0.63, 0.0, 1.0));
        cut = smoothstep(thickness, thickness + 0.05, stripe);
      }

      vec3 discCol = mix(uGlow, uColor, clamp(vUv.y * 1.15, 0.0, 1.0));
      vec3 finalCol = discCol * disc * cut + uGlow * halo;
      float alpha = clamp(disc * cut + halo, 0.0, 1.0);
      gl_FragColor = vec4(finalCol, alpha);
    }
  `,
});
const sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(118, 118), sunMat);
sunMesh.position.set(0, 27, -230);
scene.add(sunMesh);

// Procedural Canvas Texture for the Solar Highway
function createRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');

  const grad = g.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#18102a');
  grad.addColorStop(0.5, '#25173e');
  grad.addColorStop(1, '#18102a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);

  g.strokeStyle = 'rgba(255, 220, 190, 0.12)';
  g.lineWidth = 2;
  for (let y = 0; y < 512; y += 64) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }

  const lanes = [128, 256, 384];
  lanes.forEach((x, idx) => {
    g.fillStyle = idx === 1 ? 'rgba(255, 206, 110, 0.42)' : 'rgba(92, 236, 255, 0.25)';
    for (let y = 16; y < 512; y += 128) {
      g.fillRect(x - 3, y, 6, 68);
    }
  });

  g.strokeStyle = 'rgba(255, 190, 110, 0.16)';
  g.lineWidth = 5;
  for (let y = 64; y < 512; y += 256) {
    g.beginPath();
    g.moveTo(212, y + 26);
    g.lineTo(256, y - 16);
    g.lineTo(300, y + 26);
    g.stroke();
  }

  g.fillStyle = 'rgba(72, 240, 255, 0.78)';
  g.fillRect(6, 0, 12, 512);
  g.fillRect(494, 0, 12, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const TRACK_WIDTH = 14.4;
const TRACK_LIMIT = 5.85;
const roadTex = createRoadTexture();
const roadMat = new THREE.MeshStandardMaterial({
  map: roadTex,
  roughness: 0.42,
  metalness: 0.35,
});
const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_WIDTH, 260), roadMat);
roadMesh.rotation.x = -Math.PI / 2;
roadMesh.position.set(0, 0, -104);
roadMesh.receiveShadow = true;
scene.add(roadMesh);

// Glowing Edge Rails
const railMat = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  emissive: BIOMES[0].rail.clone(),
  emissiveIntensity: 1.8,
  roughness: 0.2,
});
const railGeo = new THREE.BoxGeometry(0.28, 0.32, 260);
const leftRail = new THREE.Mesh(railGeo, railMat);
leftRail.position.set(-TRACK_WIDTH / 2 - 0.14, 0.18, -104);
const rightRail = new THREE.Mesh(railGeo, railMat);
rightRail.position.set(TRACK_WIDTH / 2 + 0.14, 0.18, -104);
scene.add(leftRail, rightRail);

// Canyon Floor Beneath Skyway
const canyonMat = new THREE.MeshStandardMaterial({
  color: '#180d2c',
  roughness: 0.9,
  metalness: 0.1,
});
const canyonFloor = new THREE.Mesh(new THREE.PlaneGeometry(360, 320), canyonMat);
canyonFloor.rotation.x = -Math.PI / 2;
canyonFloor.position.set(0, -12, -120);
scene.add(canyonFloor);

/* ============================================================================
   PLAYER SOLAR GLIDER MODEL (Built procedurally in Three.js)
============================================================================ */
const playerGroup = new THREE.Group();
playerGroup.position.set(0, 1.15, 0);
scene.add(playerGroup);

const hullMat = new THREE.MeshStandardMaterial({
  color: '#f8f2ff',
  roughness: 0.24,
  metalness: 0.55,
});
const accentMat = new THREE.MeshStandardMaterial({
  color: '#ff647f',
  roughness: 0.3,
  metalness: 0.4,
});
const canopyMat = new THREE.MeshStandardMaterial({
  color: '#22eaff',
  emissive: '#1bcfff',
  emissiveIntensity: 0.85,
  roughness: 0.1,
  metalness: 0.8,
});
const thrusterMat = new THREE.MeshBasicMaterial({ color: '#ffd966' });

const noseGeo = new THREE.ConeGeometry(0.58, 2.7, 4);
noseGeo.rotateX(-Math.PI / 2);
noseGeo.rotateZ(Math.PI / 4);
const noseMesh = new THREE.Mesh(noseGeo, hullMat);
noseMesh.scale.set(1.05, 0.48, 1);
noseMesh.position.set(0, 0, -0.35);
noseMesh.castShadow = true;
playerGroup.add(noseMesh);

const wingGeo = new THREE.BoxGeometry(2.65, 0.1, 1.1);
const wingMesh = new THREE.Mesh(wingGeo, hullMat);
wingMesh.position.set(0, -0.05, 0.35);
wingMesh.castShadow = true;
playerGroup.add(wingMesh);

const finGeo = new THREE.BoxGeometry(0.12, 0.46, 0.95);
const leftFin = new THREE.Mesh(finGeo, accentMat);
leftFin.position.set(-1.32, 0.14, 0.46);
leftFin.rotation.z = 0.28;
leftFin.castShadow = true;
const rightFin = new THREE.Mesh(finGeo, accentMat);
rightFin.position.set(1.32, 0.14, 0.46);
rightFin.rotation.z = -0.28;
rightFin.castShadow = true;
playerGroup.add(leftFin, rightFin);

const canopyGeo = new THREE.OctahedronGeometry(0.36, 0);
const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
canopyMesh.scale.set(0.85, 0.55, 1.9);
canopyMesh.position.set(0, 0.22, -0.1);
playerGroup.add(canopyMesh);

const flameGeo = new THREE.ConeGeometry(0.18, 0.95, 8);
flameGeo.rotateX(Math.PI / 2);
const leftFlame = new THREE.Mesh(flameGeo, thrusterMat);
leftFlame.position.set(-0.36, -0.02, 1.25);
const rightFlame = new THREE.Mesh(flameGeo, thrusterMat);
rightFlame.position.set(0.36, -0.02, 1.25);
playerGroup.add(leftFlame, rightFlame);

const shieldMat = new THREE.MeshBasicMaterial({
  color: '#52f4ff',
  transparent: true,
  opacity: 0.28,
  wireframe: true,
});
const shieldMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.65, 1), shieldMat);
shieldMesh.visible = false;
playerGroup.add(shieldMesh);

const surgeAuraMat = new THREE.MeshBasicMaterial({
  color: '#ffdf78',
  transparent: true,
  opacity: 0.32,
  side: THREE.DoubleSide,
});
const surgeAuraMesh = new THREE.Mesh(new THREE.ConeGeometry(1.85, 3.8, 12, 1, true), surgeAuraMat);
surgeAuraMesh.rotation.x = -Math.PI / 2;
surgeAuraMesh.position.set(0, 0, 0.2);
surgeAuraMesh.visible = false;
playerGroup.add(surgeAuraMesh);

const playerLight = new THREE.PointLight('#ffbe55', 3.2, 16);
playerLight.position.set(0, 0.6, 1.1);
playerGroup.add(playerLight);

/* ============================================================================
   SCENERY: FLOATING MONOLITHS & SKYWAY ARCHES
============================================================================ */
const arches = [];
const archMat = new THREE.MeshStandardMaterial({
  color: '#211438',
  roughness: 0.5,
  metalness: 0.5,
});

function createArch() {
  const g = new THREE.Group();
  const colGeo = new THREE.BoxGeometry(0.65, 10.5, 0.75);
  const left = new THREE.Mesh(colGeo, archMat);
  left.position.set(-TRACK_WIDTH / 2 - 0.85, 4.6, 0);
  left.castShadow = true;
  const right = new THREE.Mesh(colGeo, archMat);
  right.position.set(TRACK_WIDTH / 2 + 0.85, 4.6, 0);
  right.castShadow = true;

  const top = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH + 2.4, 0.55, 0.75), archMat);
  top.position.set(0, 9.7, 0);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH + 0.8, 0.18, 0.22), railMat);
  strip.position.set(0, 9.35, 0);

  g.add(left, right, top, strip);
  scene.add(g);
  return g;
}

for (let i = 0; i < 6; i++) {
  const arch = createArch();
  arch.position.z = -i * 38;
  arches.push(arch);
}

const mesas = [];
const mesaGeo = new THREE.ConeGeometry(1, 1, 5);
const mesaMat = new THREE.MeshStandardMaterial({
  color: '#251540',
  roughness: 0.82,
  metalness: 0.15,
  flatShading: true,
});

for (let i = 0; i < 28; i++) {
  const m = new THREE.Mesh(mesaGeo, mesaMat);
  const side = i % 2 === 0 ? -1 : 1;
  const radius = 5 + Math.random() * 12;
  const height = 14 + Math.random() * 34;
  m.scale.set(radius, height, radius);
  m.position.set(
    side * (19 + Math.random() * 44),
    height * 0.5 - 14,
    -Math.random() * 230
  );
  m.rotation.y = Math.random() * Math.PI * 2;
  scene.add(m);
  mesas.push(m);
}

/* ============================================================================
   OBJECT POOLS: OBSTACLES, SHARDS, SHIELDS, PARTICLES & SHOCKWAVES
============================================================================ */
const obstacleBodyMat = new THREE.MeshStandardMaterial({
  color: '#191026',
  roughness: 0.3,
  metalness: 0.65,
});
const obstacleTrimMat = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  emissive: BIOMES[0].obstacleGlow.clone(),
  emissiveIntensity: 1.9,
  roughness: 0.2,
});

const obstaclePool = [];
function buildObstacleMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.75, 4.4, 1.75), obstacleBodyMat);
  body.position.y = 2.2;
  body.castShadow = true;
  body.receiveShadow = true;

  const band1 = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.24, 1.86), obstacleTrimMat);
  band1.position.y = 1.25;
  const band2 = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.24, 1.86), obstacleTrimMat);
  band2.position.y = 3.2;
  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), obstacleTrimMat);
  cap.position.y = 4.9;

  g.add(body, band1, band2, cap);
  g.visible = false;
  scene.add(g);
  return {
    mesh: g,
    active: false,
    x: 0,
    z: 0,
    halfW: 0.92,
    moving: false,
    moveCenter: 0,
    moveAmp: 0,
    moveSpeed: 0,
    movePhase: 0,
    nearMissed: false,
    shattered: false,
  };
}

for (let i = 0; i < 34; i++) obstaclePool.push(buildObstacleMesh());

const shardMat = new THREE.MeshStandardMaterial({
  color: '#ffe885',
  emissive: '#ffaa22',
  emissiveIntensity: 1.35,
  roughness: 0.15,
  metalness: 0.6,
});
const shardRingMat = new THREE.MeshBasicMaterial({
  color: '#fff2a6',
  transparent: true,
  opacity: 0.6,
  side: THREE.DoubleSide,
});
const shardPool = [];
for (let i = 0; i < 48; i++) {
  const g = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.56, 0), shardMat);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.84, 16), shardRingMat);
  g.add(gem, ring);
  g.visible = false;
  scene.add(g);
  shardPool.push({ mesh: g, active: false, x: 0, z: 0, phase: Math.random() * 6.28 });
}

const powerShieldMat = new THREE.MeshStandardMaterial({
  color: '#7ef8ff',
  emissive: '#22e0ff',
  emissiveIntensity: 1.6,
  roughness: 0.15,
});
const shieldPool = [];
for (let i = 0; i < 4; i++) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), powerShieldMat);
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.08, 8, 20), powerShieldMat);
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.08, 8, 20), powerShieldMat);
  ringB.rotation.x = Math.PI / 2;
  g.add(core, ringA, ringB);
  g.visible = false;
  scene.add(g);
  shieldPool.push({ mesh: g, active: false, x: 0, z: 0 });
}

const particleGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
const particles = [];
for (let i = 0; i < 140; i++) {
  const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 1 });
  const m = new THREE.Mesh(particleGeo, mat);
  m.visible = false;
  scene.add(m);
  particles.push({
    mesh: m,
    active: false,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    gravity: 0,
    spin: 0,
    scale: 1,
  });
}

function spawnParticle(x, y, z, vx, vy, vz, colorHex, life, scale = 1, gravity = 0) {
  if (Math.random() > quality.particleScale) return;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (!p.active) {
      p.active = true;
      p.mesh.visible = true;
      p.mesh.position.set(x, y, z);
      p.mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      p.mesh.scale.setScalar(scale);
      p.mesh.material.color.set(colorHex);
      p.mesh.material.opacity = 1;
      p.vx = vx;
      p.vy = vy;
      p.vz = vz;
      p.life = life;
      p.maxLife = life;
      p.gravity = gravity;
      p.spin = (Math.random() - 0.5) * 10;
      p.scale = scale;
      return;
    }
  }
}

function spawnBurst(x, y, z, colorHex, count = 14, speed = 10, gravity = 16, scale = 1.2) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const elev = (Math.random() - 0.2) * speed;
    const spd = (0.35 + Math.random() * 0.85) * speed;
    spawnParticle(
      x,
      y,
      z,
      Math.cos(ang) * spd,
      Math.abs(elev) + 2,
      Math.sin(ang) * spd + 6,
      colorHex,
      0.35 + Math.random() * 0.4,
      scale * (0.6 + Math.random() * 0.7),
      gravity
    );
  }
}

const shockwaves = [];
const shockGeo = new THREE.RingGeometry(0.65, 0.9, 24);
for (let i = 0; i < 10; i++) {
  const mat = new THREE.MeshBasicMaterial({
    color: '#ffd86b',
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(shockGeo, mat);
  m.visible = false;
  scene.add(m);
  shockwaves.push({ mesh: m, active: false, life: 0, maxLife: 0.4, speed: 12 });
}

function spawnShockwave(x, y, z, colorHex, speed = 13, horizontal = false) {
  for (let i = 0; i < shockwaves.length; i++) {
    const s = shockwaves[i];
    if (!s.active) {
      s.active = true;
      s.mesh.visible = true;
      s.mesh.position.set(x, y, z);
      s.mesh.rotation.set(horizontal ? -Math.PI / 2 : 0, 0, 0);
      s.mesh.scale.setScalar(0.5);
      s.mesh.material.color.set(colorHex);
      s.mesh.material.opacity = 0.95;
      s.life = 0.38;
      s.maxLife = 0.38;
      s.speed = speed;
      return;
    }
  }
}

/* ============================================================================
   GAME STATE & WAVE SPAWNER
============================================================================ */
const sound = new SoundEngine();

const game = {
  state: 'title',
  score: 0,
  bestScore: parseInt(readStorage(STORAGE_BEST, '0'), 10) || 0,
  shardsCollected: 0,
  combo: 1,
  maxCombo: 1,
  comboTimer: 0,
  surge: 0,
  surgeActive: false,
  surgeTimer: 0,
  hasShield: false,
  invulnTimer: 0,
  hitStop: 0,

  playerX: 0,
  playerVx: 0,
  baseSpeed: 40,
  speed: 40,
  distance: 0,
  nextWaveDist: 28,
  biomeIndex: 0,
  shake: 0,
  time: 0,
  trailTimer: 0,
  speedlineTimer: 0,
};

function spawnObstacle(x, z, opts = {}) {
  for (let i = 0; i < obstaclePool.length; i++) {
    const o = obstaclePool[i];
    if (!o.active) {
      o.active = true;
      o.x = x;
      o.z = z;
      o.halfW = opts.scaleX ? 0.92 * opts.scaleX : 0.92;
      o.moving = Boolean(opts.moving);
      o.moveCenter = x;
      o.moveAmp = opts.moveAmp || 2.4;
      o.moveSpeed = opts.moveSpeed || 1.9;
      o.movePhase = Math.random() * Math.PI * 2;
      o.nearMissed = false;
      o.shattered = false;
      o.mesh.visible = true;
      o.mesh.position.set(x, 0, z);
      o.mesh.scale.set(opts.scaleX || 1, opts.scaleY || 1, 1);
      return o;
    }
  }
  return null;
}

function spawnShard(x, z) {
  for (let i = 0; i < shardPool.length; i++) {
    const s = shardPool[i];
    if (!s.active) {
      s.active = true;
      s.x = x;
      s.z = z;
      s.mesh.visible = true;
      s.mesh.position.set(x, 1.3, z);
      return s;
    }
  }
  return null;
}

function spawnShieldOrb(x, z) {
  for (let i = 0; i < shieldPool.length; i++) {
    const p = shieldPool[i];
    if (!p.active) {
      p.active = true;
      p.x = x;
      p.z = z;
      p.mesh.visible = true;
      p.mesh.position.set(x, 1.45, z);
      return p;
    }
  }
  return null;
}

function spawnWave() {
  const zBase = -178;
  const difficulty = Math.min(1, game.score / 5500);
  const pattern = Math.random();
  const safeX = (Math.random() * 2 - 1) * 4.2;

  if (pattern < 0.34) {
    const count = difficulty > 0.45 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      let ox = (Math.random() * 2 - 1) * 5.1;
      if (Math.abs(ox - safeX) < 2.55) {
        ox = safeX > 0 ? safeX - 3.2 : safeX + 3.2;
      }
      ox = THREE.MathUtils.clamp(ox, -5.3, 5.3);
      spawnObstacle(ox, zBase - i * 9, { scaleY: 0.85 + Math.random() * 0.45 });
    }
    for (let k = 0; k < 5; k++) {
      const sx = THREE.MathUtils.clamp(safeX + Math.sin(k * 0.7) * 1.1, -5.0, 5.0);
      spawnShard(sx, zBase + 6 - k * 4.4);
    }
  } else if (pattern < 0.64) {
    const gateCenter = (Math.random() * 2 - 1) * 2.8;
    const gap = THREE.MathUtils.lerp(4.4, 3.65, difficulty);
    spawnObstacle(gateCenter - gap * 0.5 - 0.85, zBase, { scaleY: 1.25 });
    spawnObstacle(gateCenter + gap * 0.5 + 0.85, zBase, { scaleY: 1.25 });
    for (let k = 0; k < 4; k++) {
      spawnShard(gateCenter, zBase + 7 - k * 4.5);
    }
  } else if (pattern < 0.84 && game.score > 900) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    spawnObstacle(0, zBase, {
      moving: true,
      moveAmp: 3.6 + difficulty * 1.2,
      moveSpeed: 1.7 + difficulty * 1.2,
      scaleX: 1.15,
      scaleY: 0.9,
    });
    for (let k = 0; k < 5; k++) {
      const sx = dir * (-3.8 + k * 1.9);
      spawnShard(sx, zBase + 10 - k * 4.2);
    }
  } else {
    const offset = Math.random() < 0.5 ? -3.4 : 3.4;
    spawnObstacle(offset, zBase, { scaleY: 1.05 });
    spawnObstacle(-offset, zBase - 14, { scaleY: 1.15 });
    if (difficulty > 0.35) {
      spawnObstacle(0, zBase - 26, { scaleY: 1.2 });
    }
    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      const sx = THREE.MathUtils.lerp(-offset * 0.95, offset * 0.95, t);
      spawnShard(sx, zBase + 6 - k * 5.2);
    }
  }

  if (!game.hasShield && Math.random() < 0.13) {
    const shieldX = THREE.MathUtils.clamp(-safeX * 0.65, -4.6, 4.6);
    spawnShieldOrb(shieldX, zBase - 18);
  }

  const spacing = THREE.MathUtils.lerp(42, 31, difficulty);
  game.nextWaveDist = game.distance + spacing + Math.random() * 8;
}

/* ============================================================================
   UI POPUPS, HINTS & MENU FOCUS NAVIGATION (TV Remote + Gamepad + Keyboard)
============================================================================ */
let inputMode = 'keyboard';
let activeMenuScreen = screenTitleEl;
let focusedIndex = 0;

function detectInitialInputMode() {
  const ua = navigator.userAgent || '';
  if (/SmartTV|Tizen|Web0S|BRAVIA|AppleTV|FireTV|CrKey|Roku|Android TV/i.test(ua)) {
    return 'tv';
  }
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && 'ontouchstart' in window) {
    return 'touch';
  }
  return 'keyboard';
}

function getHintsForMode(mode) {
  switch (mode) {
    case 'touch':
      return {
        hud: 'HOLD ◀ ▶ TO DRIFT • TAP ⚡ SURGE WHEN READY',
        menu: 'TAP TO SELECT',
      };
    case 'gamepad':
      return {
        hud: 'L-STICK / D-PAD Steer  •  A / RT Solar Surge  •  START Pause',
        menu: 'D-PAD / STICK Navigate  •  A Select  •  B Back',
      };
    case 'tv':
      return {
        hud: '◀ ▶ Steer  •  ▲ / OK Solar Surge  •  BACK Pause',
        menu: 'ARROWS Navigate  •  OK / ENTER Select  •  BACK Return',
      };
    default:
      return {
        hud: '← → / A D or Drag Steer  •  SPACE / ↑ Surge  •  ESC Pause  •  M Mute',
        menu: 'ARROWS Navigate  •  ENTER Select  •  MOUSE Click',
      };
  }
}

function setInputMode(mode) {
  if (inputMode === mode && titleHintEl.textContent) return;
  inputMode = mode;
  const hints = getHintsForMode(mode);
  hudHintEl.textContent = hints.hud;
  titleHintEl.textContent = hints.menu;
  pauseHintEl.textContent = hints.menu;
  goHintEl.textContent = hints.menu;
  updateTouchControlsVisibility();
}

function updateTouchControlsVisibility() {
  const showTouch = game.state === 'playing' && inputMode === 'touch';
  touchControlsEl.classList.toggle('hidden', !showTouch);
}

function getMenuItems(screenEl) {
  if (!screenEl || screenEl.classList.contains('hidden')) return [];
  return Array.from(screenEl.querySelectorAll('.menu-focusable'));
}

function applyMenuFocus(screenEl, idx = 0) {
  document.querySelectorAll('.menu-focusable.is-focused').forEach((el) => {
    el.classList.remove('is-focused');
  });
  activeMenuScreen = screenEl;
  const items = getMenuItems(screenEl);
  if (!items.length) return;
  focusedIndex = ((idx % items.length) + items.length) % items.length;
  const el = items[focusedIndex];
  el.classList.add('is-focused');
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
}

function moveMenuFocus(delta) {
  const items = getMenuItems(activeMenuScreen);
  if (!items.length) return;
  sound.unlock();
  sound.playUiTick();
  applyMenuFocus(activeMenuScreen, focusedIndex + delta);
}

function activateFocusedMenuItem() {
  const items = getMenuItems(activeMenuScreen);
  if (!items.length) return;
  sound.unlock();
  sound.playUiConfirm();
  const el = items[focusedIndex];
  if (el) el.click();
}

document.querySelectorAll('.menu-focusable').forEach((el) => {
  el.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') {
      const screen = el.closest('.overlay-screen');
      const items = getMenuItems(screen);
      const idx = items.indexOf(el);
      if (idx >= 0) applyMenuFocus(screen, idx);
    }
  });
});

function showPopup(text, colorClass = 'gold') {
  const el = document.createElement('div');
  el.className = `float-popup ${colorClass}`;
  el.textContent = text;
  const offsetX = (Math.random() - 0.5) * 14;
  el.style.left = `${50 + offsetX}%`;
  popupLayerEl.appendChild(el);
  window.setTimeout(() => el.remove(), 960);
}

function showBiomeBanner(name) {
  biomeBannerEl.classList.add('hidden');
  void biomeBannerEl.offsetWidth;
  biomeBannerEl.textContent = name;
  biomeBannerEl.classList.remove('hidden');
}

function syncMuteButtons() {
  const label = sound.muted ? 'SOUND: OFF' : 'SOUND: ON';
  btnTitleMute.textContent = label;
  btnPauseMute.textContent = label;
  btnHudMute.querySelector('.sound-icon').textContent = sound.muted ? '🔇' : '🔊';
}

function updateHud() {
  const displayScore = Math.floor(game.score);
  hudScoreEl.textContent = displayScore.toLocaleString();
  hudBestEl.textContent = Math.max(game.bestScore, displayScore).toLocaleString();

  if (game.combo > 1) {
    hudComboEl.classList.remove('hidden');
    hudComboEl.textContent = `x${game.combo}`;
  } else {
    hudComboEl.classList.add('hidden');
  }

  hudShieldEl.classList.toggle('hidden', !game.hasShield);

  const pct = Math.round(game.surge);
  surgeFillEl.style.width = `${pct}%`;
  const ready = game.surge >= 35 && !game.surgeActive;
  surgeWrapperEl.classList.toggle('ready', ready);
  surgeWrapperEl.classList.toggle('active', game.surgeActive);
  touchBoostEl.classList.toggle('ready', ready || game.surgeActive);

  if (game.surgeActive) {
    surgeStatusEl.textContent = 'HYPERDRIVE!';
  } else if (ready) {
    surgeStatusEl.textContent = 'READY!';
  } else {
    surgeStatusEl.textContent = `${pct}%`;
  }
}

/* ============================================================================
   GAME FLOW: START, PAUSE, RESUME, GAME OVER
============================================================================ */
function clearWorldObjects() {
  obstaclePool.forEach((o) => {
    o.active = false;
    o.mesh.visible = false;
  });
  shardPool.forEach((s) => {
    s.active = false;
    s.mesh.visible = false;
  });
  shieldPool.forEach((p) => {
    p.active = false;
    p.mesh.visible = false;
  });
}

function startRun() {
  sound.unlock();
  clearWorldObjects();

  game.state = 'playing';
  game.score = 0;
  game.shardsCollected = 0;
  game.combo = 1;
  game.maxCombo = 1;
  game.comboTimer = 0;
  game.surge = 25;
  game.surgeActive = false;
  game.surgeTimer = 0;
  game.hasShield = false;
  game.invulnTimer = 0;
  game.hitStop = 0;

  game.playerX = 0;
  game.playerVx = 0;
  game.baseSpeed = 42;
  game.speed = 42;
  game.distance = 0;
  game.nextWaveDist = 26;
  game.biomeIndex = 0;
  game.shake = 0;

  playerGroup.visible = true;
  playerGroup.position.set(0, 1.15, 0);
  playerGroup.rotation.set(0, 0, 0);
  shieldMesh.visible = false;
  surgeAuraMesh.visible = false;

  screenTitleEl.classList.add('hidden');
  screenPauseEl.classList.add('hidden');
  screenGameOverEl.classList.add('hidden');
  hudEl.classList.remove('hidden');
  activeMenuScreen = null;

  updateHud();
  updateTouchControlsVisibility();
  showBiomeBanner(BIOMES[0].name);
  sound.setState('playing', 0, 0);
}

function pauseGame() {
  if (game.state !== 'playing') return;
  game.state = 'paused';
  clearActiveTouchInputs();
  hudEl.classList.add('hidden');
  touchControlsEl.classList.add('hidden');
  screenPauseEl.classList.remove('hidden');
  applyMenuFocus(screenPauseEl, 0);
  sound.setState('paused', 0, game.biomeIndex);
}

function resumeGame() {
  if (game.state !== 'paused') return;
  sound.unlock();
  game.state = 'playing';
  screenPauseEl.classList.add('hidden');
  hudEl.classList.remove('hidden');
  activeMenuScreen = null;
  updateTouchControlsVisibility();
  sound.setState('playing', Math.min(1, game.score / 5000), game.biomeIndex);
}

function returnToTitle() {
  clearWorldObjects();
  clearActiveTouchInputs();
  game.state = 'title';
  playerGroup.visible = true;
  playerGroup.position.set(0, 1.4, 0);
  shieldMesh.visible = false;
  surgeAuraMesh.visible = false;

  hudEl.classList.add('hidden');
  touchControlsEl.classList.add('hidden');
  screenPauseEl.classList.add('hidden');
  screenGameOverEl.classList.add('hidden');
  screenTitleEl.classList.remove('hidden');

  titleBestEl.textContent = game.bestScore.toLocaleString();
  applyMenuFocus(screenTitleEl, 0);
  sound.setState('title', 0, 0);
}

function triggerGameOver() {
  game.state = 'gameover';
  clearActiveTouchInputs();
  sound.playCrash();
  sound.setState('gameover', 0, game.biomeIndex);

  spawnBurst(game.playerX, 1.2, 0, '#ff6a5e', 28, 15, 18, 1.5);
  spawnBurst(game.playerX, 1.2, 0, '#ffe066', 18, 12, 14, 1.1);
  spawnShockwave(game.playerX, 1.2, 0, '#ff5e7e', 22, true);
  playerGroup.visible = false;
  game.shake = 1.15;

  const finalScore = Math.floor(game.score);
  const isNewBest = finalScore > game.bestScore;
  if (isNewBest) {
    game.bestScore = finalScore;
    writeStorage(STORAGE_BEST, game.bestScore);
  }

  goScoreEl.textContent = finalScore.toLocaleString();
  goBestEl.textContent = game.bestScore.toLocaleString();
  goShardsEl.textContent = game.shardsCollected.toLocaleString();
  goComboEl.textContent = `x${game.maxCombo}`;
  newBestPillEl.classList.toggle('hidden', !isNewBest);

  hudEl.classList.add('hidden');
  touchControlsEl.classList.add('hidden');

  window.setTimeout(() => {
    if (game.state === 'gameover') {
      screenGameOverEl.classList.remove('hidden');
      applyMenuFocus(screenGameOverEl, 0);
    }
  }, 560);
}

function triggerSolarSurge() {
  if (game.state !== 'playing') return;
  if (game.surgeActive || game.surge < 35) return;
  game.surgeActive = true;
  game.shake = Math.max(game.shake, 0.45);
  sound.playSurgeStart();
  spawnShockwave(game.playerX, 1.2, 0, '#ffd86b', 20, false);
  showPopup('SOLAR SURGE!', 'gold');
}

/* ============================================================================
   UNIFIED INPUT SYSTEM: KEYBOARD, MOUSE, MULTI-TOUCH, GAMEPAD & TV REMOTE
============================================================================ */
const keys = { left: false, right: false };
const mouseInput = { dragging: false, targetX: 0 };
const touchInput = { steerDir: 0, dragActive: false, dragTargetX: 0, steerTouchId: null, dragTouchId: null };
const gamepadInput = { steer: 0, prevButtons: [], navCooldown: 0 };

function clearActiveTouchInputs() {
  touchInput.steerDir = 0;
  touchInput.dragActive = false;
  touchInput.steerTouchId = null;
  touchInput.dragTouchId = null;
  touchLeftEl.classList.remove('pressed');
  touchRightEl.classList.remove('pressed');
  touchBoostEl.classList.remove('pressed');
  mouseInput.dragging = false;
  keys.left = false;
  keys.right = false;
}

window.addEventListener('keydown', (e) => {
  sound.unlock();
  const key = e.key;
  const code = e.code;

  if (key === 'BrowserBack' || key === 'GoBack' || key === 'XF86Back' || key === 'Select') {
    setInputMode('tv');
  } else if (inputMode !== 'tv') {
    setInputMode('keyboard');
  }

  const isBackKey =
    key === 'Escape' ||
    key === 'Backspace' ||
    key === 'BrowserBack' ||
    key === 'GoBack' ||
    key === 'XF86Back' ||
    code === 'KeyP';

  const isConfirmKey = key === 'Enter' || code === 'NumpadEnter' || key === 'Select';

  if (code === 'KeyM') {
    sound.toggleMute();
    syncMuteButtons();
    return;
  }

  if (game.state !== 'playing') {
    if (key === 'ArrowDown' || key === 'ArrowRight' || code === 'KeyS' || code === 'KeyD') {
      e.preventDefault();
      moveMenuFocus(1);
    } else if (key === 'ArrowUp' || key === 'ArrowLeft' || code === 'KeyW' || code === 'KeyA') {
      e.preventDefault();
      moveMenuFocus(-1);
    } else if (isConfirmKey || code === 'Space') {
      e.preventDefault();
      activateFocusedMenuItem();
    } else if (isBackKey) {
      e.preventDefault();
      if (game.state === 'paused') resumeGame();
      else if (game.state === 'gameover') returnToTitle();
    }
    return;
  }

  if (key === 'ArrowLeft' || code === 'KeyA') {
    e.preventDefault();
    keys.left = true;
  } else if (key === 'ArrowRight' || code === 'KeyD') {
    e.preventDefault();
    keys.right = true;
  } else if (
    code === 'Space' ||
    key === 'ArrowUp' ||
    code === 'KeyW' ||
    code === 'ShiftLeft' ||
    code === 'ShiftRight' ||
    isConfirmKey
  ) {
    e.preventDefault();
    triggerSolarSurge();
  } else if (isBackKey) {
    e.preventDefault();
    pauseGame();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
  if (e.key === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
});

canvas.addEventListener('mousedown', (e) => {
  sound.unlock();
  if (inputMode !== 'touch') setInputMode('keyboard');
  if (game.state !== 'playing') return;
  if (e.button === 2) {
    triggerSolarSurge();
    return;
  }
  if (e.button === 0) {
    mouseInput.dragging = true;
    const norm = (e.clientX / window.innerWidth) * 2 - 1;
    mouseInput.targetX = THREE.MathUtils.clamp(norm * 7.2, -TRACK_LIMIT, TRACK_LIMIT);
  }
});

window.addEventListener('mousemove', (e) => {
  if (!mouseInput.dragging || game.state !== 'playing') return;
  const norm = (e.clientX / window.innerWidth) * 2 - 1;
  mouseInput.targetX = THREE.MathUtils.clamp(norm * 7.2, -TRACK_LIMIT, TRACK_LIMIT);
});

window.addEventListener('mouseup', () => {
  mouseInput.dragging = false;
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function updateSteerPadFromTouch(touch) {
  const rect = touchSteerPadEl.getBoundingClientRect();
  const midX = rect.left + rect.width * 0.5;
  const dir = touch.clientX < midX ? -1 : 1;
  touchInput.steerDir = dir;
  touchLeftEl.classList.toggle('pressed', dir === -1);
  touchRightEl.classList.toggle('pressed', dir === 1);
}

touchSteerPadEl.addEventListener(
  'touchstart',
  (e) => {
    e.preventDefault();
    sound.unlock();
    setInputMode('touch');
    const t = e.changedTouches[0];
    if (!t) return;
    touchInput.steerTouchId = t.identifier;
    updateSteerPadFromTouch(t);
  },
  { passive: false }
);

touchSteerPadEl.addEventListener(
  'touchmove',
  (e) => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === touchInput.steerTouchId) {
        updateSteerPadFromTouch(t);
      }
    }
  },
  { passive: false }
);

function endSteerTouch(e) {
  for (let i = 0; i < e.changedTouches.length; i++) {
    if (e.changedTouches[i].identifier === touchInput.steerTouchId) {
      touchInput.steerTouchId = null;
      touchInput.steerDir = 0;
      touchLeftEl.classList.remove('pressed');
      touchRightEl.classList.remove('pressed');
    }
  }
}
touchSteerPadEl.addEventListener('touchend', endSteerTouch, { passive: false });
touchSteerPadEl.addEventListener('touchcancel', endSteerTouch, { passive: false });

touchBoostEl.addEventListener(
  'touchstart',
  (e) => {
    e.preventDefault();
    sound.unlock();
    setInputMode('touch');
    touchBoostEl.classList.add('pressed');
    triggerSolarSurge();
  },
  { passive: false }
);

const endBoostTouch = () => touchBoostEl.classList.remove('pressed');
touchBoostEl.addEventListener('touchend', endBoostTouch);
touchBoostEl.addEventListener('touchcancel', endBoostTouch);

canvas.addEventListener(
  'touchstart',
  (e) => {
    e.preventDefault();
    sound.unlock();
    setInputMode('touch');
    if (game.state !== 'playing') return;
    const t = e.changedTouches[0];
    if (!t) return;
    touchInput.dragTouchId = t.identifier;
    touchInput.dragActive = true;
    const norm = (t.clientX / window.innerWidth) * 2 - 1;
    touchInput.dragTargetX = THREE.MathUtils.clamp(norm * 6.8, -TRACK_LIMIT, TRACK_LIMIT);
  },
  { passive: false }
);

canvas.addEventListener(
  'touchmove',
  (e) => {
    e.preventDefault();
    if (!touchInput.dragActive) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === touchInput.dragTouchId) {
        const norm = (t.clientX / window.innerWidth) * 2 - 1;
        touchInput.dragTargetX = THREE.MathUtils.clamp(norm * 6.8, -TRACK_LIMIT, TRACK_LIMIT);
      }
    }
  },
  { passive: false }
);

function endCanvasTouch(e) {
  for (let i = 0; i < e.changedTouches.length; i++) {
    if (e.changedTouches[i].identifier === touchInput.dragTouchId) {
      touchInput.dragTouchId = null;
      touchInput.dragActive = false;
    }
  }
}
canvas.addEventListener('touchend', endCanvasTouch, { passive: false });
canvas.addEventListener('touchcancel', endCanvasTouch, { passive: false });

document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault());

window.addEventListener(
  'touchstart',
  () => {
    sound.unlock();
    setInputMode('touch');
  },
  { passive: true }
);

function pollGamepad(dt) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let pad = null;
  for (let i = 0; i < pads.length; i++) {
    if (pads[i] && pads[i].connected) {
      pad = pads[i];
      break;
    }
  }
  if (!pad) {
    gamepadInput.steer = 0;
    return;
  }

  const deadzone = 0.2;
  const axX = Math.abs(pad.axes[0] || 0) > deadzone ? pad.axes[0] : 0;
  const axY = Math.abs(pad.axes[1] || 0) > deadzone ? pad.axes[1] : 0;

  const isPressed = (idx) => Boolean(pad.buttons[idx] && pad.buttons[idx].pressed);
  const justPressed = (idx) => isPressed(idx) && !gamepadInput.prevButtons[idx];

  const anyActive =
    Math.abs(axX) > deadzone ||
    Math.abs(axY) > deadzone ||
    pad.buttons.some((b) => b && b.pressed);

  if (anyActive) {
    sound.unlock();
    setInputMode('gamepad');
  }

  if (gamepadInput.navCooldown > 0) gamepadInput.navCooldown -= dt;

  if (game.state !== 'playing') {
    const down = isPressed(13) || axY > 0.55 || isPressed(15) || axX > 0.55;
    const up = isPressed(12) || axY < -0.55 || isPressed(14) || axX < -0.55;

    if ((down || up) && gamepadInput.navCooldown <= 0) {
      moveMenuFocus(down ? 1 : -1);
      gamepadInput.navCooldown = 0.22;
    }
    if (justPressed(0) || justPressed(9)) {
      activateFocusedMenuItem();
    } else if (justPressed(1)) {
      if (game.state === 'paused') resumeGame();
      else if (game.state === 'gameover') returnToTitle();
    }
  } else {
    let steer = axX;
    if (isPressed(14)) steer = -1;
    if (isPressed(15)) steer = 1;
    gamepadInput.steer = steer;

    if (justPressed(0) || justPressed(5) || justPressed(7)) {
      triggerSolarSurge();
    }
    if (justPressed(9) || justPressed(8)) {
      pauseGame();
    }
  }

  gamepadInput.prevButtons = pad.buttons.map((b) => Boolean(b && b.pressed));
}

btnPlay.addEventListener('click', () => startRun());
btnRestart.addEventListener('click', () => startRun());
btnPauseRestart.addEventListener('click', () => startRun());
btnResume.addEventListener('click', () => resumeGame());
btnPauseTitle.addEventListener('click', () => returnToTitle());
btnGoTitle.addEventListener('click', () => returnToTitle());
btnHudPause.addEventListener('click', () => {
  sound.unlock();
  pauseGame();
});

function handleMuteClick() {
  sound.toggleMute();
  syncMuteButtons();
}
btnTitleMute.addEventListener('click', handleMuteClick);
btnPauseMute.addEventListener('click', handleMuteClick);
btnHudMute.addEventListener('click', handleMuteClick);

/* ============================================================================
   RESIZE & TAB VISIBILITY HANDLING
============================================================================ */
function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => window.setTimeout(handleResize, 120));

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') {
    pauseGame();
  }
});

window.addEventListener('blur', () => {
  if (game.state === 'playing') {
    pauseGame();
  }
});

/* ============================================================================
   MAIN UPDATE & RENDER LOOP
============================================================================ */
let lastTime = performance.now();

function updateBiomeAtmosphere(dt) {
  let targetIdx = 0;
  for (let i = BIOMES.length - 1; i >= 0; i--) {
    if (game.score >= BIOMES[i].minScore) {
      targetIdx = i;
      break;
    }
  }
  if (game.state === 'playing' && targetIdx !== game.biomeIndex) {
    game.biomeIndex = targetIdx;
    showBiomeBanner(BIOMES[targetIdx].name);
    sound.setState('playing', Math.min(1, game.score / 5500), targetIdx);
  }

  const target = BIOMES[game.state === 'title' ? 0 : game.biomeIndex];
  const lerpRate = Math.min(1, dt * 1.4);

  skyUniforms.uTopColor.value.lerp(target.skyTop, lerpRate);
  skyUniforms.uHorizonColor.value.lerp(target.skyHorizon, lerpRate);
  skyUniforms.uBottomColor.value.lerp(target.skyBottom, lerpRate);
  sunUniforms.uColor.value.lerp(target.sun, lerpRate);
  sunUniforms.uGlow.value.lerp(target.skyHorizon, lerpRate);

  currentFogColor.lerp(target.fog, lerpRate);
  scene.fog.color.copy(currentFogColor);
  dirLight.color.lerp(target.keyLight, lerpRate);
  hemiLight.color.lerp(target.hemiSky, lerpRate);
  hemiLight.groundColor.lerp(target.hemiGround, lerpRate);
  railMat.emissive.lerp(target.rail, lerpRate);
  obstacleTrimMat.emissive.lerp(target.obstacleGlow, lerpRate);
}

function updateWorldScroll(dt, speed) {
  roadTex.offset.y += speed * dt * 0.072;

  for (let i = 0; i < arches.length; i++) {
    const a = arches[i];
    a.position.z += speed * dt;
    if (a.position.z > 22) a.position.z -= arches.length * 38;
  }

  for (let i = 0; i < mesas.length; i++) {
    const m = mesas[i];
    m.position.z += speed * dt * 0.65;
    if (m.position.z > 30) {
      m.position.z = -205 - Math.random() * 35;
      const side = m.position.x < 0 ? -1 : 1;
      m.position.x = side * (19 + Math.random() * 44);
    }
  }
}

function updateParticlesAndEffects(dt) {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.active = false;
      p.mesh.visible = false;
      continue;
    }
    p.vy -= p.gravity * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.mesh.rotation.x += p.spin * dt;
    p.mesh.rotation.y += p.spin * dt;
    const ratio = p.life / p.maxLife;
    p.mesh.material.opacity = ratio;
    p.mesh.scale.setScalar(p.scale * (0.35 + ratio * 0.65));
  }

  for (let i = 0; i < shockwaves.length; i++) {
    const s = shockwaves[i];
    if (!s.active) continue;
    s.life -= dt;
    if (s.life <= 0) {
      s.active = false;
      s.mesh.visible = false;
      continue;
    }
    const progress = 1 - s.life / s.maxLife;
    s.mesh.scale.setScalar(0.5 + progress * s.speed * 0.45);
    s.mesh.material.opacity = (1 - progress) * 0.9;
  }
}

function monitorPerformance(rawDt) {
  if (game.state !== 'playing') return;
  quality.fpsFrames++;
  quality.fpsAccum += rawDt;
  if (quality.fpsAccum >= 1.5) {
    const avgFps = quality.fpsFrames / quality.fpsAccum;
    quality.fpsFrames = 0;
    quality.fpsAccum = 0;
    if (avgFps < 40 && quality.tier > 0) {
      quality.lowStrikes++;
      if (quality.lowStrikes >= 2) {
        quality.lowStrikes = 0;
        applyQualityTier(quality.tier - 1);
      }
    } else {
      quality.lowStrikes = 0;
    }
  }
}

function updateGameplay(dt) {
  if (game.hitStop > 0) {
    game.hitStop -= dt;
    return;
  }

  game.baseSpeed = Math.min(76, 42 + game.score * 0.0046);
  const targetSpeed = game.surgeActive ? game.baseSpeed * 1.55 : game.baseSpeed;
  game.speed = THREE.MathUtils.lerp(game.speed, targetSpeed, Math.min(1, dt * 6));

  if (game.surgeActive) {
    game.surge -= dt * 24;
    if (game.surge <= 0) {
      game.surge = 0;
      game.surgeActive = false;
      game.invulnTimer = 0.6;
    }
  }

  if (game.invulnTimer > 0) game.invulnTimer -= dt;

  if (game.combo > 1) {
    game.comboTimer -= dt;
    if (game.comboTimer <= 0) {
      game.combo = 1;
    }
  }

  let steerAxis = 0;
  if (keys.left) steerAxis -= 1;
  if (keys.right) steerAxis += 1;
  if (touchInput.steerDir !== 0) steerAxis = touchInput.steerDir;
  if (Math.abs(gamepadInput.steer) > 0.05) steerAxis = gamepadInput.steer;

  const steerAccel = 74;
  const maxLatSpeed = 19.5;

  if (mouseInput.dragging || touchInput.dragActive) {
    const targetX = touchInput.dragActive ? touchInput.dragTargetX : mouseInput.targetX;
    const diff = targetX - game.playerX;
    game.playerVx = THREE.MathUtils.clamp(diff * 11.5, -maxLatSpeed, maxLatSpeed);
  } else if (Math.abs(steerAxis) > 0.01) {
    game.playerVx += steerAxis * steerAccel * dt;
    game.playerVx = THREE.MathUtils.clamp(game.playerVx, -maxLatSpeed, maxLatSpeed);
  } else {
    game.playerVx *= Math.pow(0.0007, dt);
    if (Math.abs(game.playerVx) < 0.08) game.playerVx = 0;
  }

  game.playerX += game.playerVx * dt;
  if (game.playerX < -TRACK_LIMIT) {
    game.playerX = -TRACK_LIMIT;
    game.playerVx = Math.max(0, game.playerVx);
  } else if (game.playerX > TRACK_LIMIT) {
    game.playerX = TRACK_LIMIT;
    game.playerVx = Math.min(0, game.playerVx);
  }

  const bob = Math.sin(game.time * 6.5) * 0.11;
  playerGroup.position.set(game.playerX, 1.15 + bob, 0);
  const targetRoll = -game.playerVx * 0.036;
  playerGroup.rotation.z = THREE.MathUtils.lerp(playerGroup.rotation.z, targetRoll, Math.min(1, dt * 12));
  playerGroup.rotation.x = THREE.MathUtils.lerp(
    playerGroup.rotation.x,
    game.surgeActive ? -0.09 : 0.02,
    Math.min(1, dt * 8)
  );

  if (game.invulnTimer > 0 && !game.surgeActive) {
    playerGroup.visible = Math.floor(game.time * 22) % 2 === 0;
  } else {
    playerGroup.visible = true;
  }

  const flamePulse = (game.surgeActive ? 1.85 : 0.95) + Math.sin(game.time * 42) * 0.25;
  leftFlame.scale.set(1, 1, flamePulse);
  rightFlame.scale.set(1, 1, flamePulse);
  thrusterMat.color.set(game.surgeActive ? '#70f8ff' : '#ffd966');

  shieldMesh.visible = game.hasShield;
  if (game.hasShield) {
    shieldMesh.rotation.y += dt * 1.8;
    shieldMesh.rotation.x += dt * 1.1;
  }
  surgeAuraMesh.visible = game.surgeActive;
  if (game.surgeActive) {
    surgeAuraMesh.rotation.z += dt * 9;
    playerLight.color.set('#72f5ff');
    playerLight.intensity = 5.2;
  } else {
    playerLight.color.set('#ffbe55');
    playerLight.intensity = 3.2;
  }

  game.trailTimer -= dt;
  if (game.trailTimer <= 0) {
    game.trailTimer = game.surgeActive ? 0.018 : 0.036;
    const trailCol = game.surgeActive ? '#6af6ff' : '#ffaa44';
    spawnParticle(
      game.playerX - 0.34,
      1.12 + bob,
      1.3,
      (Math.random() - 0.5) * 0.9,
      (Math.random() - 0.5) * 0.5,
      16,
      trailCol,
      0.22,
      game.surgeActive ? 1.15 : 0.72,
      0
    );
    spawnParticle(
      game.playerX + 0.34,
      1.12 + bob,
      1.3,
      (Math.random() - 0.5) * 0.9,
      (Math.random() - 0.5) * 0.5,
      16,
      trailCol,
      0.22,
      game.surgeActive ? 1.15 : 0.72,
      0
    );
  }

  if (game.surgeActive) {
    game.speedlineTimer -= dt;
    if (game.speedlineTimer <= 0) {
      game.speedlineTimer = 0.03;
      spawnParticle(
        (Math.random() - 0.5) * 20,
        0.8 + Math.random() * 7,
        -48,
        0,
        0,
        game.speed * 1.6,
        '#fff4b8',
        0.55,
        0.45,
        0
      );
    }
  }

  const stepDist = game.speed * dt;
  game.distance += stepDist;
  game.score += stepDist * (0.45 + game.combo * 0.08) * (game.surgeActive ? 1.6 : 1);

  updateWorldScroll(dt, game.speed);

  if (game.distance >= game.nextWaveDist) {
    spawnWave();
  }

  for (let i = 0; i < obstaclePool.length; i++) {
    const o = obstaclePool[i];
    if (!o.active) continue;
    o.z += stepDist;
    if (o.moving) {
      o.movePhase += o.moveSpeed * dt;
      o.x = THREE.MathUtils.clamp(
        o.moveCenter + Math.sin(o.movePhase) * o.moveAmp,
        -5.3,
        5.3
      );
    }
    o.mesh.position.set(o.x, 0, o.z);

    if (o.z > 16) {
      o.active = false;
      o.mesh.visible = false;
      continue;
    }

    const dz = Math.abs(o.z);
    const dx = Math.abs(o.x - game.playerX);
    if (!o.shattered && dz < 1.35 && dx < o.halfW + 0.68) {
      if (game.surgeActive) {
        o.shattered = true;
        o.active = false;
        o.mesh.visible = false;
        const pts = 250 * game.combo;
        game.score += pts;
        game.hitStop = 0.042;
        game.shake = Math.max(game.shake, 0.55);
        sound.playShatter();
        spawnBurst(o.x, 2.2, o.z, '#ff6888', 18, 16, 22, 1.5);
        spawnBurst(o.x, 2.2, o.z, '#ffdf78', 10, 12, 15, 1.1);
        spawnShockwave(o.x, 1.4, o.z, '#ffdf78', 18, false);
        showPopup(`SHATTER! +${pts}`, 'gold');
      } else if (game.invulnTimer <= 0) {
        if (game.hasShield) {
          game.hasShield = false;
          game.invulnTimer = 1.25;
          o.shattered = true;
          o.active = false;
          o.mesh.visible = false;
          game.shake = 0.72;
          sound.playShieldBreak();
          spawnBurst(o.x, 1.8, o.z, '#52f4ff', 22, 14, 14, 1.3);
          spawnShockwave(game.playerX, 1.2, 0, '#52f4ff', 20, false);
          showPopup('SHIELD SAVED!', 'cyan');
        } else {
          triggerGameOver();
          return;
        }
      }
    } else if (!o.nearMissed && !o.shattered && o.z > 0.6 && o.z < 3.6 && dx < o.halfW + 2.05) {
      o.nearMissed = true;
      const bonus = 120 * game.combo;
      game.score += bonus;
      game.surge = Math.min(100, game.surge + 11);
      game.comboTimer = Math.max(game.comboTimer, 3.2);
      sound.playNearMiss();
      spawnBurst(game.playerX + (o.x > game.playerX ? 1 : -1), 1.2, 0, '#67f4ff', 7, 7, 4, 0.7);
      showPopup(`CLOSE CALL! +${bonus}`, 'cyan');
    }
  }

  for (let i = 0; i < shardPool.length; i++) {
    const s = shardPool[i];
    if (!s.active) continue;
    s.z += stepDist;
    s.phase += dt * 4;
    s.mesh.position.set(s.x, 1.3 + Math.sin(s.phase) * 0.24, s.z);
    s.mesh.rotation.y += dt * 3.2;

    if (s.z > 14) {
      s.active = false;
      s.mesh.visible = false;
      continue;
    }

    const magnetRange = game.surgeActive ? 3.2 : 1.85;
    if (Math.abs(s.z) < 1.8 && Math.abs(s.x - game.playerX) < magnetRange) {
      s.active = false;
      s.mesh.visible = false;
      game.shardsCollected++;
      game.combo = Math.min(10, game.combo + 1);
      game.maxCombo = Math.max(game.maxCombo, game.combo);
      game.comboTimer = 3.6;
      const pts = 50 * game.combo;
      game.score += pts;
      if (!game.surgeActive) {
        game.surge = Math.min(100, game.surge + 6.5);
      }
      sound.playShard(game.combo);
      spawnBurst(s.x, 1.3, s.z, '#ffe066', 9, 8, 8, 0.85);
      spawnShockwave(s.x, 1.3, s.z, '#ffe066', 9, false);

      hudComboEl.classList.remove('bump');
      void hudComboEl.offsetWidth;
      hudComboEl.classList.add('bump');
    }
  }

  for (let i = 0; i < shieldPool.length; i++) {
    const p = shieldPool[i];
    if (!p.active) continue;
    p.z += stepDist;
    p.mesh.position.set(p.x, 1.45 + Math.sin(game.time * 5) * 0.22, p.z);
    p.mesh.rotation.y += dt * 2.5;
    p.mesh.rotation.x += dt * 1.4;

    if (p.z > 14) {
      p.active = false;
      p.mesh.visible = false;
      continue;
    }

    if (Math.abs(p.z) < 1.9 && Math.abs(p.x - game.playerX) < 1.95) {
      p.active = false;
      p.mesh.visible = false;
      game.hasShield = true;
      game.score += 200;
      sound.playShieldPickup();
      spawnBurst(p.x, 1.4, p.z, '#52f4ff', 16, 10, 8, 1.0);
      spawnShockwave(p.x, 1.4, p.z, '#52f4ff', 14, false);
      showPopup('SHIELD UP!', 'cyan');
    }
  }

  sound.setState('playing', Math.min(1, game.score / 5500), game.biomeIndex);
  updateHud();
}

function updateCamera(dt) {
  const isPortrait = camera.aspect < 0.95;

  if (game.state === 'title') {
    const angle = Math.sin(game.time * 0.35) * 0.45;
    camera.position.set(Math.sin(angle) * 7.5, 4.4 + Math.sin(game.time * 0.6) * 0.4, 9.8);
    camera.lookAt(0, 1.8, -28);
    camera.rotation.z = 0;
    const targetFov = isPortrait ? 74 : 62;
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 3);
    camera.updateProjectionMatrix();
    return;
  }

  const baseZ = isPortrait ? 13.8 : 10.6;
  const baseY = isPortrait ? 6.1 : 4.55;
  const targetFov = (isPortrait ? 72 : 62) + (game.surgeActive ? 17 : (game.speed - 42) * 0.14);

  camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 6));
  camera.updateProjectionMatrix();

  const desiredX = game.playerX * 0.56;
  const desiredY = baseY + (game.surgeActive ? -0.35 : 0);
  const desiredZ = baseZ + (game.surgeActive ? 1.1 : 0);

  camera.position.x = THREE.MathUtils.lerp(camera.position.x, desiredX, Math.min(1, dt * 8));
  camera.position.y = THREE.MathUtils.lerp(camera.position.y, desiredY, Math.min(1, dt * 6));
  camera.position.z = THREE.MathUtils.lerp(camera.position.z, desiredZ, Math.min(1, dt * 6));

  let shakeX = 0;
  let shakeY = 0;
  if (game.shake > 0.005) {
    shakeX = (Math.random() - 0.5) * game.shake * 1.1;
    shakeY = (Math.random() - 0.5) * game.shake * 0.9;
    game.shake = Math.max(0, game.shake - dt * 2.4);
  }

  camera.position.x += shakeX;
  camera.position.y += shakeY;
  camera.lookAt(game.playerX * 0.38, 1.55, -24);
  camera.rotation.z = THREE.MathUtils.lerp(camera.rotation.z, -game.playerVx * 0.0032, Math.min(1, dt * 8));
}

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(rawDt, 0.05);

  pollGamepad(dt);
  monitorPerformance(rawDt);

  if (game.state !== 'paused') {
    game.time += dt;
    skyUniforms.uTime.value = game.time;
    sunUniforms.uTime.value = game.time;
    updateBiomeAtmosphere(dt);
  }

  if (game.state === 'title') {
    updateWorldScroll(dt, 24);
    playerGroup.position.set(Math.sin(game.time * 0.9) * 1.8, 1.45 + Math.sin(game.time * 3.5) * 0.16, 0);
    playerGroup.rotation.z = -Math.cos(game.time * 0.9) * 0.16;
    updateParticlesAndEffects(dt);
  } else if (game.state === 'playing') {
    updateGameplay(dt);
    updateParticlesAndEffects(dt);
  } else if (game.state === 'gameover') {
    updateWorldScroll(dt, 8);
    updateParticlesAndEffects(dt);
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

/* ============================================================================
   BOOT
============================================================================ */
applyQualityTier(2);
setInputMode(detectInitialInputMode());
syncMuteButtons();
titleBestEl.textContent = game.bestScore.toLocaleString();
hudBestEl.textContent = game.bestScore.toLocaleString();
applyMenuFocus(screenTitleEl, 0);
requestAnimationFrame(animate);
