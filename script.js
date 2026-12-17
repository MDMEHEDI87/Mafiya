(() => {
  'use strict';

  const IMAGE_CANDIDATES = [
    './girl-photo.JPEG',
    './assets/girl-photo.JPEG',
    './girl-photo.jpeg',
    './assets/girl-photo.jpeg',
    './girl-photo.JPG',
    './assets/girl-photo.JPG',
    './girl-photo.jpg',
    './assets/girl-photo.jpg',
    './Messenger_creation_C91731F3-B6AC-44CA-A548-18A9B65FA407_e09d62d5.jpeg'
  ];

  const nebulaCanvas = document.getElementById('nebula-canvas');
  const nebulaCtx = nebulaCanvas.getContext('2d');
  const glCanvas = document.getElementById('gl-canvas');
  const enterOverlay = document.getElementById('enter-overlay');
  const enterBtn = document.getElementById('enter-btn');
  const audioHud = document.getElementById('audio-hud');
  const btnMusic = document.getElementById('btn-music');
  const btnSfx = document.getElementById('btn-sfx');
  const btnVolToggle = document.getElementById('btn-vol-toggle');
  const volPopover = document.getElementById('vol-popover');
  const volSlider = document.getElementById('vol-slider');
  const btnMute = document.getElementById('btn-mute');
  const errorOverlay = document.getElementById('error-overlay');

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cpuCores = navigator.hardwareConcurrency || 4;

  // Adaptive particle counts: high portrait clarity without sacrificing 60fps
  const PORTRAIT_GALAXY_COUNT = prefersReducedMotion ? 9000 : (cpuCores <= 4 ? 14500 : 20000);
  const DUST_COUNT = prefersReducedMotion ? 900 : 2400;
  const TOTAL_GL_PARTICLES = PORTRAIT_GALAXY_COUNT + DUST_COUNT;
  const BG_STAR_COUNT = 340;

  // Cycle timing (seconds)
  const INTRO_DURATION = 3.2;  // Stage A: Deep Space -> Galactic Core emergence
  const LOOP_DURATION = 30.0;  // Seamless infinite cycle (Stages B -> C -> D -> E -> F)

  const GALAXY_COLORS = [
    [0.98, 0.96, 1.00], // Core white
    [0.99, 0.80, 0.42], // Subtle golden star
    [0.22, 0.74, 0.98], // Electric blue
    [0.14, 0.85, 0.94], // Cyan
    [0.56, 0.36, 0.97], // Nebula purple / violet
    [0.92, 0.29, 0.62], // Magenta
    [0.98, 0.68, 0.84]  // Soft pink
  ];

  let vw = 0;
  let vh = 0;
  let dpr = 1;
  let gl = null;
  let program = null;
  let attribLocs = {};
  let uniformLocs = {};
  let buffers = {};

  let particles = [];
  let bgStars = [];
  let posArray = null;
  let colArray = null;
  let sizeArray = null;
  let alphaArray = null;
  let sharpArray = null;

  let elapsed = 0;
  let lastTimestamp = 0;
  let isActive = !document.hidden;
  let isContextLost = false;
  let started = false;
  let imageReady = false;
  let prevCycleStage = -1;

  // Touch parallax & subtle swirl
  let parallaxX = 0;
  let parallaxY = 0;
  let targetParallaxX = 0;
  let targetParallaxY = 0;
  let touchX = 0;
  let touchY = 0;
  let touchForce = 0;

  function clamp(v, min, max) { return v < min ? min : (v > max ? max : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(e0, e1, x) {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ============================================================================
     COSMIC AUDIO ENGINE (Web Audio API: Ambient Pads, Piano, Sub-Bass & SFX)
     ============================================================================ */
  class CosmicAudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.reverbInput = null;
      this.padFilter = null;

      this.musicEnabled = true;
      this.sfxEnabled = true;
      this.muted = false;
      this.volume = 0.75;

      this.padOscs = [];
      this.chordTimer = null;
      this.pianoTimer = null;
      this.chordIndex = 0;
      this.started = false;
    }

    initAndStart() {
      if (this.started) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;

      this.ctx = new AC();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicEnabled ? 0.65 : 0;
      this.musicGain.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? 0.70 : 0;
      this.sfxGain.connect(this.masterGain);

      // Spacious feedback delay reverb bus
      this.reverbInput = this.ctx.createGain();
      this.reverbInput.gain.value = 0.55;
      const delayL = this.ctx.createDelay(1.0);
      const delayR = this.ctx.createDelay(1.0);
      delayL.delayTime.value = 0.37;
      delayR.delayTime.value = 0.53;

      const fbL = this.ctx.createGain();
      const fbR = this.ctx.createGain();
      fbL.gain.value = 0.42;
      fbR.gain.value = 0.42;

      const damp = this.ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 1800;

      this.reverbInput.connect(delayL);
      this.reverbInput.connect(delayR);
      delayL.connect(fbL);
      delayR.connect(fbR);
      fbL.connect(damp);
      fbR.connect(damp);
      damp.connect(delayR);
      damp.connect(delayL);
      delayL.connect(this.musicGain);
      delayR.connect(this.musicGain);

      this.startAmbientSoundtrack();
      this.started = true;
    }

    startAmbientSoundtrack() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      // Emotional celestial chord progression: Dm9 -> Bbmaj7 -> Fmaj9 -> Csus2
      const chords = [
        [73.42, 146.83, 220.00, 261.63, 329.63],
        [58.27, 116.54, 174.61, 220.00, 293.66],
        [87.31, 174.61, 261.63, 329.63, 392.00],
        [65.41, 130.81, 196.00, 246.94, 293.66]
      ];

      this.padFilter = this.ctx.createBiquadFilter();
      this.padFilter.type = 'lowpass';
      this.padFilter.frequency.setValueAtTime(520, now);
      this.padFilter.Q.value = 1.2;

      const padEnv = this.ctx.createGain();
      padEnv.gain.setValueAtTime(0.0001, now);
      padEnv.gain.exponentialRampToValueAtTime(0.28, now + 3.0);

      this.padFilter.connect(padEnv);
      padEnv.connect(this.musicGain);
      padEnv.connect(this.reverbInput);

      const initial = chords[0];
      this.padOscs = initial.map((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = idx === 0 ? 'sine' : (idx % 2 === 0 ? 'triangle' : 'sine');
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.value = (idx - 2) * 3.5;
        g.gain.value = idx === 0 ? 0.36 : 0.16;
        osc.connect(g);
        g.connect(this.padFilter);
        osc.start();
        return osc;
      });

      this.chordTimer = setInterval(() => {
        if (!this.ctx || !this.musicEnabled || this.muted || document.hidden) return;
        this.chordIndex = (this.chordIndex + 1) % chords.length;
        const nextChord = chords[this.chordIndex];
        const t = this.ctx.currentTime;
        this.padOscs.forEach((osc, i) => {
          osc.frequency.exponentialRampToValueAtTime(nextChord[i], t + 2.4);
        });
      }, 6500);

      // Subtle emotional felt-piano notes
      const scale = [293.66, 329.63, 349.23, 440.00, 523.25, 587.33, 659.25];
      this.pianoTimer = setInterval(() => {
        if (!this.ctx || !this.musicEnabled || this.muted || document.hidden) return;
        if (Math.random() < 0.72) {
          const note = scale[Math.floor(Math.random() * scale.length)];
          this.playPianoNote(note, 0.085);
        }
      }, 2200);
    }

    playPianoNote(freq, peak = 0.09) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const sub = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      sub.type = 'sine';
      sub.frequency.setValueAtTime(freq * 2, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(360, t + 2.2);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);

      const subGain = this.ctx.createGain();
      subGain.gain.value = 0.16;

      osc.connect(filter);
      sub.connect(subGain);
      subGain.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      gain.connect(this.reverbInput);

      osc.start(t);
      sub.start(t);
      osc.stop(t + 3.5);
      sub.stop(t + 3.5);
    }

    modulateMood(cycleT) {
      if (!this.ctx || !this.padFilter) return;
      const portraitEmotional = smoothstep(6.0, 14.0, cycleT) * (1 - smoothstep(18.5, 24.0, cycleT));
      const targetCutoff = 480 + portraitEmotional * 880;
      this.padFilter.frequency.setTargetAtTime(targetCutoff, this.ctx.currentTime, 0.35);
    }

    /* --- Synchronized Cinematic Sound Effects --- */
    playWhoosh(startFreq, endFreq, dur, peak) {
      if (!this.ctx || !this.sfxEnabled || this.muted) return;
      const t = this.ctx.currentTime;
      const bufSize = Math.floor(this.ctx.sampleRate * dur);
      const buffer = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 2.4;
      filter.frequency.setValueAtTime(startFreq, t);
      filter.frequency.exponentialRampToValueAtTime(endFreq, t + dur);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + dur * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      gain.connect(this.reverbInput);
      src.start(t);
    }

    playStageSFX(stageIndex) {
      if (!this.ctx || !this.sfxEnabled || this.muted) return;
      switch (stageIndex) {
        case 0: // Galaxy Formation whoosh
          this.playWhoosh(140, 620, 2.2, 0.14);
          break;
        case 1: // Portrait Formation gravitational convergence
          this.playWhoosh(520, 180, 2.4, 0.12);
          [440, 523.25, 659.25].forEach((f, idx) => {
            setTimeout(() => this.playSparkle(f, 0.06), idx * 240);
          });
          break;
        case 2: // Portrait Reveal impact chord
          [293.66, 440, 587.33, 880].forEach((f, idx) => {
            setTimeout(() => this.playSparkle(f, 0.075), idx * 95);
          });
          break;
        case 3: // Cosmic Explosion sub + stardust scatter
          this.playExplosionSub();
          this.playWhoosh(220, 1200, 1.8, 0.16);
          break;
        case 4: // Galaxy Reform swirl
          this.playWhoosh(800, 260, 2.0, 0.10);
          break;
      }
    }

    playSparkle(freq = 880, peak = 0.05) {
      if (!this.ctx || !this.sfxEnabled || this.muted) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      osc.connect(g);
      g.connect(this.sfxGain);
      g.connect(this.reverbInput);
      osc.start(t);
      osc.stop(t + 1.15);
    }

    playExplosionSub() {
      if (!this.ctx || !this.sfxEnabled || this.muted) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(98, t);
      osc.frequency.exponentialRampToValueAtTime(34, t + 1.4);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.24, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 1.65);
    }

    updateGains() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, t, 0.08);
      this.musicGain.gain.setTargetAtTime(this.musicEnabled ? 0.65 : 0, t, 0.12);
      this.sfxGain.gain.setTargetAtTime(this.sfxEnabled ? 0.70 : 0, t, 0.08);
    }

    suspendIfHidden(hidden) {
      if (!this.ctx) return;
      if (hidden) this.ctx.suspend().catch(() => {});
      else this.ctx.resume().catch(() => {});
    }
  }

  const audio = new CosmicAudioEngine();

  /* ============================================================================
     BACKGROUND STARFIELD, NEBULA & SUBTLE LENS FLARE (2D LAYER)
     ============================================================================ */
  function initBgStars() {
    bgStars = [];
    for (let i = 0; i < BG_STAR_COUNT; i++) {
      bgStars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.45 + Math.random() * 1.35,
        depth: 0.3 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        speed: 0.5 + Math.random() * 1.7,
        tint: i % 6 === 0 ? '103,232,249' : (i % 9 === 0 ? '251,191,36' : (i % 5 === 0 ? '249,168,212' : '248,250,252')),
        alpha: 0.16 + Math.random() * 0.6
      });
    }
  }

  function renderBackground(timeSec, cycleT) {
    nebulaCtx.clearRect(0, 0, vw, vh);

    const cx = vw * 0.5 + parallaxX * 18;
    const cy = vh * 0.48 + parallaxY * 18;
    const intro = smoothstep(0.0, 2.5, timeSec);
    const galaxyGlow = (1 - smoothstep(7.0, 13.0, cycleT)) + smoothstep(23.0, 29.0, cycleT);
    const explodeGlow = smoothstep(19.0, 20.6, cycleT) * (1 - smoothstep(22.0, 25.0, cycleT));

    // Soft Nebula Atmosphere
    const g1 = nebulaCtx.createRadialGradient(
      cx - vw * 0.14, cy - vh * 0.10, 0,
      cx - vw * 0.14, cy - vh * 0.10, Math.max(vw, vh) * 0.56
    );
    g1.addColorStop(0, `rgba(139, 92, 246, ${(0.11 + 0.05 * galaxyGlow) * intro})`);
    g1.addColorStop(0.5, `rgba(56, 189, 248, ${0.045 * intro})`);
    g1.addColorStop(1, 'rgba(3, 3, 8, 0)');
    nebulaCtx.fillStyle = g1;
    nebulaCtx.fillRect(0, 0, vw, vh);

    const g2 = nebulaCtx.createRadialGradient(
      cx + vw * 0.16, cy + vh * 0.12, 0,
      cx + vw * 0.16, cy + vh * 0.12, Math.max(vw, vh) * 0.50
    );
    g2.addColorStop(0, `rgba(236, 72, 153, ${0.08 * intro})`);
    g2.addColorStop(0.55, `rgba(34, 211, 238, ${0.03 * intro})`);
    g2.addColorStop(1, 'rgba(3, 3, 8, 0)');
    nebulaCtx.fillStyle = g2;
    nebulaCtx.fillRect(0, 0, vw, vh);

    // Subtle Galactic Core Glow & Anamorphic Lens Flare (only during Galaxy & Explosion)
    const flareStrength = clamp((galaxyGlow * 0.55 + explodeGlow * 0.9) * intro, 0, 1);
    if (flareStrength > 0.02) {
      const coreG = nebulaCtx.createRadialGradient(cx, cy, 0, cx, cy, vw * 0.28);
      coreG.addColorStop(0, `rgba(255, 244, 224, ${(0.16 * flareStrength).toFixed(3)})`);
      coreG.addColorStop(0.35, `rgba(167, 139, 250, ${(0.10 * flareStrength).toFixed(3)})`);
      coreG.addColorStop(1, 'rgba(0, 0, 0, 0)');
      nebulaCtx.fillStyle = coreG;
      nebulaCtx.fillRect(0, 0, vw, vh);

      const streak = nebulaCtx.createLinearGradient(cx - vw * 0.38, cy, cx + vw * 0.38, cy);
      streak.addColorStop(0, 'rgba(56, 189, 248, 0)');
      streak.addColorStop(0.5, `rgba(186, 230, 253, ${(0.09 * flareStrength).toFixed(3)})`);
      streak.addColorStop(1, 'rgba(56, 189, 248, 0)');
      nebulaCtx.fillStyle = streak;
      nebulaCtx.fillRect(cx - vw * 0.38, cy - 1.5, vw * 0.76, 3);
    }

    // Distant Twinkling Stars with Parallax
    for (let i = 0; i < bgStars.length; i++) {
      const s = bgStars[i];
      const sx = ((s.x + parallaxX * 0.03 * s.depth + 1) % 1) * vw;
      const sy = ((s.y + parallaxY * 0.03 * s.depth + 1) % 1) * vh;
      const twinkle = 0.4 + 0.6 * Math.sin(timeSec * s.speed + s.phase);
      nebulaCtx.fillStyle = `rgba(${s.tint}, ${(s.alpha * twinkle * intro).toFixed(3)})`;
      nebulaCtx.beginPath();
      nebulaCtx.arc(sx, sy, s.r, 0, Math.PI * 2);
      nebulaCtx.fill();
    }
  }

  /* ============================================================================
     WEBGL ENGINE (Seamless Premultiplied Blend: Radiant Galaxy + Crisp Portrait)
     ============================================================================ */
  function initWebGL() {
    gl = glCanvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance'
    }) || glCanvas.getContext('experimental-webgl');

    if (!gl) return false;

    const vsSource = `
      attribute vec3 aPosition;
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      attribute float aSharp;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vSharp;

      uniform float uDpr;

      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vSharp = aSharp;
        float perspective = 1.0 / (1.0 - aPosition.z * 0.32);
        gl_Position = vec4(aPosition.x * perspective, aPosition.y * perspective, 0.0, 1.0);
        gl_PointSize = clamp(aSize * uDpr * perspective, 1.0, 26.0);
      }
    `;

    const fsSource = `
      precision mediump float;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vSharp;

      uniform float uPortraitMix;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv) * 2.0;
        if (d > 1.0) discard;

        // Crisp core in portrait mode; soft radiant bloom in cosmic galaxy mode
        float edgeCurve = mix(2.2, 0.9, vSharp * uPortraitMix);
        float mask = pow(1.0 - d, edgeCurve);
        float coreBoost = mix(1.0, 1.12, smoothstep(0.45, 0.0, d));

        // Premultiplied alpha smoothly bridges additive cosmic glow -> crisp portrait tones
        float outAlpha = mask * vAlpha * mix(0.18, 0.92, uPortraitMix);
        vec3 outRgb = vColor * mask * vAlpha * coreBoost;
        gl_FragColor = vec4(outRgb, outAlpha);
      }
    `;

    const vs = compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return false;

    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);

    attribLocs = {
      aPosition: gl.getAttribLocation(program, 'aPosition'),
      aColor: gl.getAttribLocation(program, 'aColor'),
      aSize: gl.getAttribLocation(program, 'aSize'),
      aAlpha: gl.getAttribLocation(program, 'aAlpha'),
      aSharp: gl.getAttribLocation(program, 'aSharp')
    };
    uniformLocs = {
      uDpr: gl.getUniformLocation(program, 'uDpr'),
      uPortraitMix: gl.getUniformLocation(program, 'uPortraitMix')
    };

    buffers = {
      pos: gl.createBuffer(),
      col: gl.createBuffer(),
      size: gl.createBuffer(),
      alpha: gl.createBuffer(),
      sharp: gl.createBuffer()
    };

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return true;
  }

  function compileShader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  /* ============================================================================
     HIGH-RESOLUTION PORTRAIT SAMPLING (Face-Focused Precision + Natural Colors)
     ============================================================================ */
  function samplePortrait(img, targetCount) {
    const sampleW = 300;
    const sampleH = 420;
    const offscreen = document.createElement('canvas');
    offscreen.width = sampleW;
    offscreen.height = sampleH;
    const octx = offscreen.getContext('2d', { willReadFrequently: true });

    // Frame portrait cleanly so face & shoulders sit balanced in center
    const imgRatio = img.naturalWidth / img.naturalHeight;
    const boxRatio = sampleW / sampleH;
    let drawW, drawH, offsetX, offsetY;
    if (imgRatio > boxRatio) {
      drawH = sampleH;
      drawW = sampleH * imgRatio;
      offsetX = (sampleW - drawW) * 0.42;
      offsetY = 0;
    } else {
      drawW = sampleW;
      drawH = sampleW / imgRatio;
      offsetX = 0;
      offsetY = (sampleH - drawH) * 0.16;
    }
    octx.drawImage(img, offsetX, offsetY, drawW, drawH);

    const data = octx.getImageData(0, 0, sampleW, sampleH).data;
    const faceSamples = [];
    const bodySamples = [];

    // Face focal center in normalized coordinates
    const faceCx = -0.10;
    const faceCy = -0.12;

    for (let y = 1; y < sampleH - 1; y++) {
      for (let x = 1; x < sampleW - 1; x++) {
        const idx = (y * sampleW + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        const rIdx = (y * sampleW + x + 1) * 4;
        const dIdx = ((y + 1) * sampleW + x) * 4;
        const lumR = (0.299 * data[rIdx] + 0.587 * data[rIdx + 1] + 0.114 * data[rIdx + 2]) / 255;
        const lumD = (0.299 * data[dIdx] + 0.587 * data[dIdx + 1] + 0.114 * data[dIdx + 2]) / 255;
        const edge = Math.abs(lum - lumR) + Math.abs(lum - lumD);

        const nx = (x / sampleW) * 2 - 1;
        const ny = (y / sampleH) * 2 - 1;

        // Soft elliptical silhouette mask keeps face, hair, and outfit while dissolving background clutter
        const dxMask = (nx - (-0.06)) / 0.80;
        const dyMask = (ny - 0.04) / 0.90;
        const subjectMask = 1 - smoothstep(0.68, 1.04, Math.sqrt(dxMask * dxMask + dyMask * dyMask));
        if (subjectMask < 0.06) continue;

        // Distance from inner face region (eyes, nose ring, lips, cheek)
        const fdx = (nx - faceCx) / 0.44;
        const fdy = (ny - faceCy) / 0.40;
        const faceDist = Math.sqrt(fdx * fdx + fdy * fdy);
        const isFaceZone = faceDist < 1.0;

        // Natural preserved colors (gently lifted only in deep shadows so dark eyes/hair stay readable)
        const shadowLift = lum < 0.18 ? 0.05 : 0.0;
        const pr = clamp(r / 255 * 1.03 + shadowLift, 0.02, 0.98);
        const pg = clamp(g / 255 * 1.02 + shadowLift, 0.02, 0.98);
        const pb = clamp(b / 255 * 1.04 + shadowLift, 0.03, 0.99);

        // Shift portrait slightly right so her face centers nicely on mobile screen
        const centeredX = clamp(nx + 0.08, -1, 1);

        if (isFaceZone) {
          // Dense structured sampling for crystal-clear eyes, nose, lips & skin tone
          if ((x + y) % 2 === 0 || edge > 0.06 || faceDist < 0.65) {
            faceSamples.push({
              tx: centeredX,
              ty: -ny,
              tz: (lum - 0.5) * 0.10,
              pr, pg, pb,
              lum,
              edge,
              isFace: true
            });
          }
        } else if (x % 2 === 0 && y % 2 === 0) {
          // Medium sampling for hair & clothing
          if (subjectMask > 0.25 || edge > 0.05) {
            bodySamples.push({
              tx: centeredX,
              ty: -ny,
              tz: (lum - 0.5) * 0.16,
              pr, pg, pb,
              lum,
              edge,
              isFace: false
            });
          }
        }
      }
    }

    // Allocate ~64% of portrait particles directly to the high-resolution face region!
    const haloCount = Math.floor(targetCount * 0.08);
    const portraitBudget = targetCount - haloCount;
    const faceBudget = Math.min(faceSamples.length, Math.floor(portraitBudget * 0.64));
    const bodyBudget = portraitBudget - faceBudget;

    const picked = [];

    // Deterministic stride selection preserves uniform crisp facial coverage without clumping
    for (let i = 0; i < faceBudget; i++) {
      const idx = Math.floor((i / faceBudget) * faceSamples.length);
      picked.push(faceSamples[idx]);
    }
    for (let i = 0; i < bodyBudget; i++) {
      const idx = Math.floor((i / bodyBudget) * bodySamples.length);
      picked.push(bodySamples[idx]);
    }
    for (let i = 0; i < haloCount; i++) {
      const a = (i / haloCount) * Math.PI * 2 + Math.random() * 0.2;
      const rad = 0.72 + Math.random() * 0.34;
      const c = GALAXY_COLORS[i % GALAXY_COLORS.length];
      picked.push({
        tx: Math.cos(a) * rad * 0.85,
        ty: Math.sin(a) * rad * 1.05,
        tz: (Math.random() - 0.5) * 0.35,
        pr: c[0], pg: c[1], pb: c[2],
        lum: 0.75,
        edge: 0,
        isFace: false,
        isHalo: true
      });
    }

    return picked;
  }

  /* ============================================================================
     SCIENTIFIC LOGARITHMIC SPIRAL GALAXY & DUST INITIALIZATION
     ============================================================================ */
  function buildSystems(img) {
    const targets = samplePortrait(img, PORTRAIT_GALAXY_COUNT);
    particles = new Array(TOTAL_GL_PARTICLES);

    posArray = new Float32Array(TOTAL_GL_PARTICLES * 3);
    colArray = new Float32Array(TOTAL_GL_PARTICLES * 3);
    sizeArray = new Float32Array(TOTAL_GL_PARTICLES);
    alphaArray = new Float32Array(TOTAL_GL_PARTICLES);
    sharpArray = new Float32Array(TOTAL_GL_PARTICLES);

    // 1. Main Galaxy <-> Portrait Particles
    const numArms = 4;
    for (let i = 0; i < PORTRAIT_GALAXY_COUNT; i++) {
      const t = targets[i];
      const isCore = i < PORTRAIT_GALAXY_COUNT * 0.16;

      let orbitRadius, orbitAngle, armScatter, colorIdx;
      if (isCore) {
        orbitRadius = Math.pow(Math.random(), 1.6) * 0.18;
        orbitAngle = Math.random() * Math.PI * 2;
        colorIdx = Math.random() < 0.65 ? 0 : 1; // Core white + golden stars
      } else {
        const arm = i % numArms;
        const isMajorArm = arm % 2 === 0;
        const u = Math.random();
        orbitRadius = 0.08 + Math.pow(u, 0.78) * 0.86;
        // Logarithmic spiral equation: tighter arms near core, graceful sweep outward
        const spiralTwist = 2.65 * Math.log(1 + orbitRadius * 4.5);
        const tightness = isMajorArm ? 0.16 : 0.24;
        armScatter = (Math.random() + Math.random() - 1.0) * tightness * (0.45 + orbitRadius * 0.75);
        orbitAngle = (arm / numArms) * Math.PI * 2 + spiralTwist + armScatter;
        colorIdx = 2 + ((arm + Math.floor(Math.random() * 3)) % 5);
      }

      const cosmic = GALAXY_COLORS[colorIdx];
      const gx = Math.cos(orbitAngle) * orbitRadius;
      const gy = Math.sin(orbitAngle) * orbitRadius * 0.42;
      const gz = Math.sin(orbitAngle) * orbitRadius * 0.38 + (Math.random() - 0.5) * (isCore ? 0.06 : 0.03);

      particles[i] = {
        isDust: false,
        isFace: !!t.isFace,
        isHalo: !!t.isHalo,
        x: gx, y: gy, z: gz,
        vx: 0, vy: 0, vz: 0,
        tx: t.tx, ty: t.ty, tz: t.tz,
        orbitRadius,
        orbitAngle,
        angularSpeed: (0.42 / (0.14 + orbitRadius)) * (0.9 + Math.random() * 0.2),
        zThickness: (Math.random() - 0.5) * (isCore ? 0.07 : 0.035),
        cr: cosmic[0], cg: cosmic[1], cb: cosmic[2],
        pr: t.pr, pg: t.pg, pb: t.pb,
        galaxySize: isCore ? (1.8 + Math.random() * 2.2) : (1.3 + Math.random() * 2.1),
        portraitSize: t.isFace ? (1.35 + Math.min(t.edge * 0.9, 0.45)) : (t.isHalo ? 1.5 : 2.15),
        sharpness: t.isFace ? 1.0 : 0.55,
        phase: Math.random() * Math.PI * 2,
        explodeAngle: Math.atan2(t.ty, t.tx) + (Math.random() - 0.5) * 0.55,
        explodeSpeed: 0.42 + Math.random() * 0.95
      };
    }

    // 2. Separate Cosmic Dust System (always drifting along space & spiral lanes)
    for (let j = 0; j < DUST_COUNT; j++) {
      const idx = PORTRAIT_GALAXY_COUNT + j;
      const r = 0.06 + Math.random() * 0.98;
      const a = Math.random() * Math.PI * 2;
      const c = GALAXY_COLORS[2 + (j % 4)];
      particles[idx] = {
        isDust: true,
        isFace: false,
        isHalo: true,
        x: Math.cos(a) * r,
        y: Math.sin(a) * r * 0.6,
        z: (Math.random() - 0.5) * 0.5,
        vx: 0, vy: 0, vz: 0,
        tx: 0, ty: 0, tz: 0,
        orbitRadius: r,
        orbitAngle: a,
        angularSpeed: 0.16 / (0.25 + r),
        zThickness: (Math.random() - 0.5) * 0.35,
        cr: c[0], cg: c[1], cb: c[2],
        pr: c[0], pg: c[1], pb: c[2],
        galaxySize: 1.0 + Math.random() * 1.6,
        portraitSize: 1.1,
        sharpness: 0.1,
        phase: Math.random() * Math.PI * 2,
        explodeAngle: a,
        explodeSpeed: 0.2
      };
    }
  }

  /* ============================================================================
     ANIMATION & PHYSICS STEP
     ============================================================================ */
  function updateSimulation(dt) {
    const aspect = vw / Math.max(vh, 1);
    const portraitScaleX = Math.min(0.86, 0.58 / Math.max(aspect, 0.45));
    const portraitScaleY = portraitScaleX * (420 / 300) * aspect;

    const introFade = smoothstep(0.15, INTRO_DURATION, elapsed);
    const cycleT = elapsed < INTRO_DURATION ? 0 : (elapsed - INTRO_DURATION) % LOOP_DURATION;

    // Stage SFX triggers:
    // 0: Galaxy Formation (0..6.5)
    // 1: Portrait Formation (6.5..12.5)
    // 2: Portrait Reveal (12.5..19.5)
    // 3: Cosmic Explosion (19.5..23.8)
    // 4: Galaxy Reform (23.8..30.0)
    let stageIdx = 0;
    if (cycleT >= 23.8) stageIdx = 4;
    else if (cycleT >= 19.5) stageIdx = 3;
    else if (cycleT >= 12.5) stageIdx = 2;
    else if (cycleT >= 6.5) stageIdx = 1;

    if (elapsed >= INTRO_DURATION && stageIdx !== prevCycleStage) {
      prevCycleStage = stageIdx;
      audio.playStageSFX(stageIdx);
    }
    audio.modulateMood(cycleT);

    const attractMix = smoothstep(6.5, 12.5, cycleT) * (1 - smoothstep(19.5, 20.6, cycleT));
    const portraitMix = smoothstep(7.5, 12.6, cycleT) * (1 - smoothstep(19.3, 21.8, cycleT));
    const explodeBurst = smoothstep(19.5, 21.0, cycleT) * (1 - smoothstep(23.2, 25.4, cycleT));
    const reformPull = smoothstep(23.6, 29.8, cycleT);

    const tiltYaw = Math.sin(elapsed * 0.20) * 0.14 + parallaxX * 0.12;
    const cosY = Math.cos(tiltYaw);
    const sinY = Math.sin(tiltYaw);

    if (touchForce > 0.001) touchForce *= Math.pow(0.08, dt);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.orbitAngle += p.angularSpeed * dt;

      const ox = Math.cos(p.orbitAngle) * p.orbitRadius;
      const oy = Math.sin(p.orbitAngle) * p.orbitRadius * 0.40;
      const oz = Math.sin(p.orbitAngle) * p.orbitRadius * 0.38 + p.zThickness;

      const gx = (ox * cosY - oz * sinY) * Math.min(1.0, 0.72 / Math.max(aspect, 0.50)) + parallaxX * 0.04;
      const gy = oy + parallaxY * 0.04;
      const gz = ox * sinY + oz * cosY;

      if (p.isDust) {
        p.x = gx;
        p.y = gy * 1.45;
        p.z = gz;
      } else {
        let targetX = p.tx * portraitScaleX + parallaxX * 0.025;
        let targetY = p.ty * portraitScaleY + parallaxY * 0.025;
        let targetZ = p.tz;

        if (p.isHalo) {
          const ha = elapsed * 0.32 + p.phase;
          targetX += Math.cos(ha) * 0.04;
          targetY += Math.sin(ha) * 0.04;
        } else if (attractMix > 0.85) {
          // Delicate living shimmer that never blurs facial edges
          const drift = p.isFace ? 0.0009 : 0.0020;
          targetX += Math.sin(elapsed * 1.3 + p.phase) * drift;
          targetY += Math.cos(elapsed * 1.1 + p.phase) * drift;
        }

        if (cycleT < 6.5) {
          const pull = 4.6 * dt;
          p.x = lerp(p.x, gx, pull);
          p.y = lerp(p.y, gy, pull);
          p.z = lerp(p.z, gz, pull);
          p.vx *= 0.86; p.vy *= 0.86; p.vz *= 0.86;
        } else if (cycleT < 19.5) {
          const dx = targetX - p.x;
          const dy = targetY - p.y;
          const dz = targetZ - p.z;
          const stiffness = lerp(2.4, 9.6, attractMix);
          const swirl = (1 - attractMix) * 0.95;

          p.vx += (dx * stiffness - dy * swirl) * dt;
          p.vy += (dy * stiffness + dx * swirl) * dt;
          p.vz += (dz * stiffness) * dt;

          const damp = Math.pow(0.012, dt);
          p.vx *= damp; p.vy *= damp; p.vz *= damp;

          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
        } else if (cycleT < 23.8) {
          const burst = explodeBurst * p.explodeSpeed;
          const curlX = Math.sin(elapsed * 2.4 + p.phase) * 0.24;
          const curlY = Math.cos(elapsed * 2.1 + p.phase) * 0.24;

          p.vx += (Math.cos(p.explodeAngle) * burst + curlX) * dt * 2.3;
          p.vy += (Math.sin(p.explodeAngle) * burst + curlY) * dt * 2.3;
          p.vz += Math.sin(p.phase) * 0.35 * dt;

          const damp = Math.pow(0.28, dt);
          p.vx *= damp; p.vy *= damp; p.vz *= damp;

          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
        } else {
          const dx = gx - p.x;
          const dy = gy - p.y;
          const dz = gz - p.z;
          const pull = lerp(1.6, 5.4, reformPull);
          p.vx += dx * pull * dt;
          p.vy += dy * pull * dt;
          p.vz += dz * pull * dt;

          const damp = Math.pow(0.055, dt);
          p.vx *= damp; p.vy *= damp; p.vz *= damp;

          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
        }

        if (touchForce > 0.01) {
          const txD = p.x - touchX;
          const tyD = p.y - touchY;
          const distSq = txD * txD + tyD * tyD + 0.004;
          if (distSq < 0.14) {
            const push = (touchForce * 0.010) / distSq;
            p.vx += txD * push * dt;
            p.vy += tyD * push * dt;
          }
        }
      }

      const i3 = i * 3;
      posArray[i3] = p.x;
      posArray[i3 + 1] = p.y;
      posArray[i3 + 2] = p.z;

      colArray[i3] = lerp(p.cr, p.pr, portraitMix);
      colArray[i3 + 1] = lerp(p.cg, p.pg, portraitMix);
      colArray[i3 + 2] = lerp(p.cb, p.pb, portraitMix);

      const twinkle = 0.85 + 0.15 * Math.sin(elapsed * 2.2 + p.phase);
      sizeArray[i] = lerp(p.galaxySize, p.portraitSize, portraitMix) * (p.isFace ? 1.0 : twinkle);

      if (p.isDust) {
        alphaArray[i] = (0.26 * (1 - portraitMix * 0.55)) * twinkle * introFade;
      } else if (p.isHalo) {
        alphaArray[i] = 0.36 * twinkle * introFade;
      } else {
        alphaArray[i] = lerp(0.84, p.isFace ? 0.96 : 0.84, portraitMix) * introFade;
      }
      sharpArray[i] = p.sharpness;
    }

    return { cycleT, portraitMix };
  }

  function renderWebGL(portraitMix) {
    if (!gl || isContextLost) return;
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.uniform1f(uniformLocs.uDpr, dpr);
    gl.uniform1f(uniformLocs.uPortraitMix, portraitMix);

    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
    gl.bufferData(gl.ARRAY_BUFFER, posArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attribLocs.aPosition);
    gl.vertexAttribPointer(attribLocs.aPosition, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.col);
    gl.bufferData(gl.ARRAY_BUFFER, colArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attribLocs.aColor);
    gl.vertexAttribPointer(attribLocs.aColor, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.size);
    gl.bufferData(gl.ARRAY_BUFFER, sizeArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attribLocs.aSize);
    gl.vertexAttribPointer(attribLocs.aSize, 1, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.alpha);
    gl.bufferData(gl.ARRAY_BUFFER, alphaArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attribLocs.aAlpha);
    gl.vertexAttribPointer(attribLocs.aAlpha, 1, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.sharp);
    gl.bufferData(gl.ARRAY_BUFFER, sharpArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attribLocs.aSharp);
    gl.vertexAttribPointer(attribLocs.aSharp, 1, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.POINTS, 0, particles.length);
  }

  /* ============================================================================
     MAIN LOOP & LIFECYCLE
     ============================================================================ */
  function animate(ts) {
    requestAnimationFrame(animate);
    if (!started || !imageReady || !isActive || isContextLost) {
      lastTimestamp = ts;
      return;
    }

    if (!lastTimestamp) lastTimestamp = ts;
    const dt = Math.min((ts - lastTimestamp) / 1000, 0.05);
    lastTimestamp = ts;
    elapsed += dt;

    parallaxX = lerp(parallaxX, targetParallaxX, Math.min(1, dt * 3));
    parallaxY = lerp(parallaxY, targetParallaxY, Math.min(1, dt * 3));

    const { cycleT, portraitMix } = updateSimulation(dt);
    renderBackground(elapsed, cycleT);
    renderWebGL(portraitMix);
  }

  function handleResize() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    nebulaCanvas.width = vw * dpr;
    nebulaCanvas.height = vh * dpr;
    nebulaCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    glCanvas.width = vw * dpr;
    glCanvas.height = vh * dpr;
    if (gl) gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  }

  /* ============================================================================
     UI & INTERACTION EVENTS
     ============================================================================ */
  enterBtn.addEventListener('click', () => {
    started = true;
    audio.initAndStart();
    audio.playSparkle(587.33, 0.08);
    enterOverlay.classList.add('fade-out');
    audioHud.classList.remove('hidden');
    lastTimestamp = performance.now();
  });

  btnMusic.addEventListener('click', () => {
    audio.musicEnabled = !audio.musicEnabled;
    btnMusic.classList.toggle('active', audio.musicEnabled);
    btnMusic.setAttribute('aria-pressed', String(audio.musicEnabled));
    audio.updateGains();
  });

  btnSfx.addEventListener('click', () => {
    audio.sfxEnabled = !audio.sfxEnabled;
    btnSfx.classList.toggle('active', audio.sfxEnabled);
    btnSfx.setAttribute('aria-pressed', String(audio.sfxEnabled));
    audio.updateGains();
    if (audio.sfxEnabled) audio.playSparkle(880, 0.05);
  });

  btnVolToggle.addEventListener('click', () => {
    volPopover.classList.toggle('hidden');
  });

  volSlider.addEventListener('input', (e) => {
    audio.volume = parseFloat(e.target.value);
    if (audio.volume > 0 && audio.muted) {
      audio.muted = false;
      btnMute.textContent = 'Mute';
    }
    audio.updateGains();
  });

  btnMute.addEventListener('click', () => {
    audio.muted = !audio.muted;
    btnMute.textContent = audio.muted ? 'Unmute' : 'Mute';
    btnVolToggle.textContent = audio.muted ? '🔇' : '🔊';
    audio.updateGains();
  });

  glCanvas.addEventListener('pointerdown', (e) => {
    touchX = (e.clientX / Math.max(vw, 1)) * 2 - 1;
    touchY = -((e.clientY / Math.max(vh, 1)) * 2 - 1);
    touchForce = 1.0;
    volPopover.classList.add('hidden');
    if (started && audio.sfxEnabled && !audio.muted) {
      audio.playSparkle(740 + Math.random() * 440, 0.035);
    }
  }, { passive: true });

  glCanvas.addEventListener('pointermove', (e) => {
    targetParallaxX = ((e.clientX / Math.max(vw, 1)) - 0.5) * 0.8;
    targetParallaxY = ((e.clientY / Math.max(vh, 1)) - 0.5) * 0.8;
  }, { passive: true });

  glCanvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    isContextLost = true;
  });

  glCanvas.addEventListener('webglcontextrestored', () => {
    isContextLost = false;
    initWebGL();
    handleResize();
  });

  document.addEventListener('visibilitychange', () => {
    isActive = !document.hidden;
    audio.suspendIfHidden(document.hidden);
    if (isActive) lastTimestamp = performance.now();
  });

  window.addEventListener('resize', handleResize);

  /* ============================================================================
     BOOT SEQUENCE
     ============================================================================ */
  function loadPortraitImage(index = 0) {
    if (index >= IMAGE_CANDIDATES.length) {
      errorOverlay.classList.remove('hidden');
      return;
    }
    const img = new Image();
    img.onload = () => {
      buildSystems(img);
      imageReady = true;
      // Render subtle starfield behind the Enter screen immediately
      renderBackground(1.2, 0);
      requestAnimationFrame(animate);
    };
    img.onerror = () => loadPortraitImage(index + 1);
    img.src = IMAGE_CANDIDATES[index];
  }

  function boot() {
    handleResize();
    initBgStars();

    if (!initWebGL()) {
      errorOverlay.classList.remove('hidden');
      errorOverlay.querySelector('.error-title').textContent = 'WebGL Not Supported';
      errorOverlay.querySelector('.error-message').textContent =
        'Please open this experience in a modern mobile browser with WebGL enabled.';
      return;
    }

    loadPortraitImage(0);
  }

  boot();
})();
