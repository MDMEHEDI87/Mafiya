(() => {
  'use strict';

  const IMAGE_SRC = './assets/girl-photo.jpg';

  const nebulaCanvas = document.getElementById('nebula-canvas');
  const nebulaCtx = nebulaCanvas.getContext('2d');
  const glCanvas = document.getElementById('particle-canvas');
  const errorOverlay = document.getElementById('error-overlay');

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cpuCores = navigator.hardwareConcurrency || 4;
  const PARTICLE_COUNT = prefersReducedMotion ? 5500 : (cpuCores <= 4 ? 8500 : 12500);
  const BG_STAR_COUNT = 260;

  // Cycle timing (seconds)
  const INTRO_DURATION = 3.2;   // Stage 1: Deep Space -> Galaxy birth (runs once)
  const LOOP_DURATION = 27.0;   // Stages 2 -> 3 -> 4 -> 5 -> 6 seamless infinite loop

  const COSMIC_PALETTE = [
    [0.22, 0.74, 0.97], // Electric blue
    [0.13, 0.83, 0.93], // Cyan
    [0.55, 0.36, 0.96], // Violet
    [0.93, 0.28, 0.60], // Magenta
    [0.98, 0.66, 0.83], // Soft pink
    [0.98, 0.98, 1.00], // Star white
    [0.98, 0.75, 0.14]  // Subtle gold accent
  ];

  let vw = 0;
  let vh = 0;
  let dpr = 1;
  let gl = null;
  let program = null;
  let posBuffer = null;
  let colBuffer = null;
  let sizeBuffer = null;
  let alphaBuffer = null;

  let particles = [];
  let bgStars = [];
  let posArray = null;
  let colArray = null;
  let sizeArray = null;
  let alphaArray = null;

  let elapsed = 0;
  let lastTimestamp = 0;
  let rafId = null;
  let isActive = !document.hidden;
  let isContextLost = false;
  let loadedImage = null;

  // Optional gentle touch parallax / swirl impulse
  let touchX = 0;
  let touchY = 0;
  let touchForce = 0;

  /* ---------------- UTILITIES ---------------- */
  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ---------------- BACKGROUND STARS & NEBULA (2D LAYER) ---------------- */
  function initBgStars() {
    bgStars = [];
    for (let i = 0; i < BG_STAR_COUNT; i++) {
      bgStars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.5 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        speed: 0.6 + Math.random() * 1.8,
        tint: i % 5 === 0 ? '103,232,249' : (i % 7 === 0 ? '249,168,212' : '248,250,252'),
        baseAlpha: 0.18 + Math.random() * 0.55
      });
    }
  }

  function renderBackground(timeSec, cyclePhase) {
    nebulaCtx.clearRect(0, 0, vw, vh);

    // Subtle cosmic nebula glow shifting softly with cycle
    const pulse = 0.85 + 0.15 * Math.sin(timeSec * 0.55);
    const portraitFocus = smoothstep(5.5, 11.5, cyclePhase) * (1 - smoothstep(18.0, 22.0, cyclePhase));

    const g1 = nebulaCtx.createRadialGradient(
      vw * 0.35, vh * 0.38, 0,
      vw * 0.35, vh * 0.38, Math.max(vw, vh) * 0.58
    );
    g1.addColorStop(0, `rgba(139, 92, 246, ${(0.12 + 0.05 * portraitFocus) * pulse})`);
    g1.addColorStop(0.55, `rgba(56, 189, 248, ${0.05 * pulse})`);
    g1.addColorStop(1, 'rgba(3, 3, 8, 0)');
    nebulaCtx.fillStyle = g1;
    nebulaCtx.fillRect(0, 0, vw, vh);

    const g2 = nebulaCtx.createRadialGradient(
      vw * 0.68, vh * 0.62, 0,
      vw * 0.68, vh * 0.62, Math.max(vw, vh) * 0.52
    );
    g2.addColorStop(0, `rgba(236, 72, 153, ${0.09 * pulse})`);
    g2.addColorStop(0.6, `rgba(34, 211, 238, ${0.03 * pulse})`);
    g2.addColorStop(1, 'rgba(3, 3, 8, 0)');
    nebulaCtx.fillStyle = g2;
    nebulaCtx.fillRect(0, 0, vw, vh);

    // Distant background stars
    const introAlpha = smoothstep(0.0, 2.2, timeSec);
    for (let i = 0; i < bgStars.length; i++) {
      const s = bgStars[i];
      const twinkle = 0.45 + 0.55 * Math.sin(timeSec * s.speed + s.phase);
      const a = s.baseAlpha * twinkle * introAlpha;
      nebulaCtx.fillStyle = `rgba(${s.tint}, ${a.toFixed(3)})`;
      nebulaCtx.beginPath();
      nebulaCtx.arc(s.x * vw, s.y * vh, s.r, 0, Math.PI * 2);
      nebulaCtx.fill();
    }
  }

  /* ---------------- WEBGL PARTICLE RENDERER ---------------- */
  function initWebGL() {
    gl = glCanvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance'
    }) || glCanvas.getContext('experimental-webgl');

    if (!gl) return false;

    const vsSource = `
      attribute vec3 aPosition;
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;

      varying vec3 vColor;
      varying float vAlpha;

      uniform float uDpr;

      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        float perspective = 1.0 / (1.0 - aPosition.z * 0.35);
        gl_Position = vec4(aPosition.x * perspective, aPosition.y * perspective, 0.0, 1.0);
        gl_PointSize = clamp(aSize * uDpr * perspective, 1.0, 28.0);
      }
    `;

    const fsSource = `
      precision mediump float;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv) * 2.0;
        if (d > 1.0) discard;

        // Soft luminous core + cosmic bloom halo
        float core = smoothstep(0.65, 0.0, d);
        float halo = pow(1.0 - d, 2.3);
        float intensity = core * 0.72 + halo * 0.65;
        gl_FragColor = vec4(vColor, intensity * vAlpha);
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

    posBuffer = gl.createBuffer();
    colBuffer = gl.createBuffer();
    sizeBuffer = gl.createBuffer();
    alphaBuffer = gl.createBuffer();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE); // Additive cosmic bloom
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

  /* ---------------- IMAGE PIXEL & EDGE SAMPLING ---------------- */
  function samplePortraitTargets(img, count) {
    const sampleW = 240;
    const sampleH = 340;
    const offscreen = document.createElement('canvas');
    offscreen.width = sampleW;
    offscreen.height = sampleH;
    const octx = offscreen.getContext('2d', { willReadFrequently: true });

    // Cover-fit image into portrait sampling grid centered harmoniously
    const imgRatio = img.naturalWidth / img.naturalHeight;
    const boxRatio = sampleW / sampleH;
    let drawW, drawH, offsetX, offsetY;
    if (imgRatio > boxRatio) {
      drawH = sampleH;
      drawW = sampleH * imgRatio;
      offsetX = (sampleW - drawW) * 0.45;
      offsetY = 0;
    } else {
      drawW = sampleW;
      drawH = sampleW / imgRatio;
      offsetX = 0;
      offsetY = (sampleH - drawH) * 0.25;
    }
    octx.drawImage(img, offsetX, offsetY, drawW, drawH);

    const imgData = octx.getImageData(0, 0, sampleW, sampleH).data;
    const candidates = [];
    let totalWeight = 0;

    // Sample pixels with luminance, local edge contrast, and soft portrait vignette
    for (let y = 1; y < sampleH - 1; y += 2) {
      for (let x = 1; x < sampleW - 1; x += 2) {
        const idx = (y * sampleW + x) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        // Edge contrast for crisp eyes, nose ring, lips, hair strands
        const rightIdx = (y * sampleW + (x + 1)) * 4;
        const downIdx = ((y + 1) * sampleW + x) * 4;
        const lumR = (0.299 * imgData[rightIdx] + 0.587 * imgData[rightIdx + 1] + 0.114 * imgData[rightIdx + 2]) / 255;
        const lumD = (0.299 * imgData[downIdx] + 0.587 * imgData[downIdx + 1] + 0.114 * imgData[downIdx + 2]) / 255;
        const edge = Math.abs(lum - lumR) + Math.abs(lum - lumD);

        // Soft elliptical subject focus so background corners dissolve cleanly into space
        const nx = (x / sampleW) * 2 - 1;
        const ny = (y / sampleH) * 2 - 1;
        const ellipDist = Math.sqrt((nx * nx) / (0.82 * 0.82) + ((ny + 0.04) * (ny + 0.04)) / (0.86 * 0.86));
        const subjectMask = 1 - smoothstep(0.68, 1.08, ellipDist);

        if (subjectMask < 0.04) continue;

        // Preserve facial dark tones & edges with lifted luminous readability
        const detailBoost = clamp(lum * 0.85 + edge * 2.4, 0.08, 1.4);
        const weight = subjectMask * detailBoost;
        if (weight < 0.04) continue;

        totalWeight += weight;
        candidates.push({
          nx,
          ny: -ny, // Flip Y for WebGL clip space
          r: clamp(r / 255 * 1.12 + 0.04, 0, 1),
          g: clamp(g / 255 * 1.10 + 0.03, 0, 1),
          b: clamp(b / 255 * 1.14 + 0.05, 0, 1),
          lum,
          edge,
          weight,
          cumWeight: totalWeight
        });
      }
    }

    // Reserve ~10% of particles as gentle orbiting stardust halo around the portrait
    const portraitCount = Math.floor(count * 0.90);
    const targets = new Array(count);

    for (let i = 0; i < portraitCount; i++) {
      // Binary search weighted sampling
      const targetW = Math.random() * totalWeight;
      let lo = 0;
      let hi = candidates.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (candidates[mid].cumWeight < targetW) lo = mid + 1;
        else hi = mid;
      }
      const c = candidates[lo];
      // Subtle sub-pixel jitter avoids rigid grid lines
      const jitterX = (Math.random() - 0.5) * 0.012;
      const jitterY = (Math.random() - 0.5) * 0.010;
      targets[i] = {
        isHalo: false,
        tx: c.nx + jitterX,
        ty: c.ny + jitterY,
        tz: (c.lum - 0.5) * 0.16,
        pr: c.r,
        pg: c.g,
        pb: c.b,
        edge: c.edge,
        lum: c.lum
      };
    }

    for (let i = portraitCount; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 0.72 + Math.random() * 0.36;
      const cosmic = COSMIC_PALETTE[i % COSMIC_PALETTE.length];
      targets[i] = {
        isHalo: true,
        tx: Math.cos(a) * rad * 0.85,
        ty: Math.sin(a) * rad * 1.05,
        tz: (Math.random() - 0.5) * 0.35,
        pr: cosmic[0],
        pg: cosmic[1],
        pb: cosmic[2],
        edge: 0,
        lum: 0.7
      };
    }

    return targets;
  }

  /* ---------------- PARTICLE INITIALIZATION ---------------- */
  function buildParticles(img) {
    const targets = samplePortraitTargets(img, PARTICLE_COUNT);
    particles = new Array(PARTICLE_COUNT);

    posArray = new Float32Array(PARTICLE_COUNT * 3);
    colArray = new Float32Array(PARTICLE_COUNT * 3);
    sizeArray = new Float32Array(PARTICLE_COUNT);
    alphaArray = new Float32Array(PARTICLE_COUNT);

    const arms = 3;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const t = targets[i];
      const arm = i % arms;
      const radiusNorm = Math.pow(Math.random(), 0.68); // Dense core, graceful arms
      const orbitRadius = 0.03 + radiusNorm * 0.92;
      const baseAngle = (arm / arms) * Math.PI * 2 + orbitRadius * 3.8 + (Math.random() - 0.5) * (0.55 + radiusNorm * 0.8);
      const cosmic = COSMIC_PALETTE[(arm * 2 + Math.floor(Math.random() * 3)) % COSMIC_PALETTE.length];

      // Initial spiral galaxy position
      const gx = Math.cos(baseAngle) * orbitRadius;
      const gy = Math.sin(baseAngle) * orbitRadius * 0.48; // Tilted galaxy plane
      const gz = Math.sin(baseAngle) * orbitRadius * 0.35 + (Math.random() - 0.5) * 0.08;

      particles[i] = {
        x: gx,
        y: gy,
        z: gz,
        vx: 0,
        vy: 0,
        vz: 0,
        // Portrait target (scaled cleanly in update loop)
        tx: t.tx,
        ty: t.ty,
        tz: t.tz,
        isHalo: t.isHalo,
        // Orbit properties
        orbitRadius,
        orbitAngle: baseAngle,
        angularSpeed: (0.48 / (0.18 + orbitRadius)) * (Math.random() * 0.25 + 0.88),
        zNoise: (Math.random() - 0.5) * 0.10,
        // Colors
        cr: cosmic[0],
        cg: cosmic[1],
        cb: cosmic[2],
        pr: t.pr,
        pg: t.pg,
        pb: t.pb,
        // Size & twinkle
        baseSize: t.isHalo ? (1.4 + Math.random() * 2.0) : (1.7 + (1.0 - t.lum * 0.35) * 1.4 + Math.min(t.edge * 1.5, 1.2)),
        phase: Math.random() * Math.PI * 2,
        explosionDirAngle: Math.atan2(t.ty, t.tx) + (Math.random() - 0.5) * 0.65,
        explosionSpeed: 0.35 + Math.random() * 0.85
      };
    }
  }

  /* ---------------- PHYSICS & STAGE ORCHESTRATION ---------------- */
  function updateParticles(dt) {
    // Aspect-ratio correction so portrait keeps natural proportions on any phone
    const aspect = vw / Math.max(vh, 1);
    const portraitScaleX = Math.min(0.84, 0.56 / Math.max(aspect, 0.45));
    const portraitScaleY = portraitScaleX * (340 / 240) * aspect;

    // Intro fade (Stage 1: Deep Space)
    const introOpacity = smoothstep(0.2, INTRO_DURATION, elapsed);

    // Loop phase inside continuous 27s cycle
    const cycleT = elapsed < INTRO_DURATION
      ? 0
      : (elapsed - INTRO_DURATION) % LOOP_DURATION;

    // Stage timing inside loop:
    // 0..6s   : Stage 2 — Swirling Spiral Galaxy
    // 6..12s  : Stage 3 — Galaxy -> Portrait Transformation
    // 12..18s : Stage 4 — Portrait Reveal & Hold
    // 18..22s : Stage 5 — Portrait Disintegration (Cosmic Explosion)
    // 22..27s : Stage 6 — Galaxy Reform (Seamless transition back to 0s)
    const attractWeight = smoothstep(6.0, 12.0, cycleT) * (1 - smoothstep(18.0, 19.2, cycleT));
    const explodeWeight = smoothstep(18.0, 19.6, cycleT) * (1 - smoothstep(22.0, 24.5, cycleT));
    const colorPortraitMix = smoothstep(7.5, 12.8, cycleT) * (1 - smoothstep(18.2, 21.0, cycleT));
    const reformWeight = smoothstep(21.8, 26.8, cycleT);

    // Gentle 3D camera sway for the galaxy
    const tiltYaw = Math.sin(elapsed * 0.22) * 0.16;
    const cosY = Math.cos(tiltYaw);
    const sinY = Math.sin(tiltYaw);

    if (touchForce > 0.001) touchForce *= Math.pow(0.08, dt);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      // Advance orbital angle continuously
      p.orbitAngle += p.angularSpeed * dt;
      const oxRaw = Math.cos(p.orbitAngle) * p.orbitRadius;
      const oyRaw = Math.sin(p.orbitAngle) * p.orbitRadius * 0.44;
      const ozRaw = Math.sin(p.orbitAngle) * p.orbitRadius * 0.36 + p.zNoise;

      // Apply slow cosmic tilt
      const gx = (oxRaw * cosY - ozRaw * sinY) * Math.min(1.0, 0.72 / Math.max(aspect, 0.52));
      const gy = oyRaw + Math.sin(elapsed * 0.35 + p.orbitRadius * 4) * 0.04;
      const gz = oxRaw * sinY + ozRaw * cosY;

      // Target portrait coordinate in clip space
      let targetX = p.tx * portraitScaleX;
      let targetY = p.ty * portraitScaleY;
      let targetZ = p.tz;

      if (p.isHalo) {
        const haloAngle = elapsed * 0.35 + p.phase;
        targetX += Math.cos(haloAngle) * 0.05;
        targetY += Math.sin(haloAngle) * 0.05;
      } else if (attractWeight > 0.8) {
        // Subtle living shimmer while holding portrait
        targetX += Math.sin(elapsed * 1.4 + p.phase) * 0.0025;
        targetY += Math.cos(elapsed * 1.2 + p.phase) * 0.0025;
      }

      // Compute forces based on active stage
      if (cycleT < 6.0) {
        // Stage 2: Follow spiral galaxy orbit smoothly
        const pull = 4.5 * dt;
        p.x = lerp(p.x, gx, pull);
        p.y = lerp(p.y, gy, pull);
        p.z = lerp(p.z, gz, pull);
        p.vx *= 0.88;
        p.vy *= 0.88;
        p.vz *= 0.88;
      } else if (cycleT < 18.0) {
        // Stage 3 & 4: Spiral curl attraction into exact portrait pixels
        const dx = targetX - p.x;
        const dy = targetY - p.y;
        const dz = targetZ - p.z;
        const stiffness = lerp(2.2, 8.8, attractWeight);
        // Tangential swirl while converging
        const swirl = (1.0 - attractWeight) * 1.1;
        p.vx += (dx * stiffness - dy * swirl) * dt;
        p.vy += (dy * stiffness + dx * swirl) * dt;
        p.vz += (dz * stiffness) * dt;

        const damping = Math.pow(0.018, dt);
        p.vx *= damping;
        p.vy *= damping;
        p.vz *= damping;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      } else if (cycleT < 22.0) {
        // Stage 5: Cosmic outward disintegration burst
        const burst = explodeWeight * p.explosionSpeed;
        const turbX = Math.sin(elapsed * 2.5 + p.phase) * 0.25;
        const turbY = Math.cos(elapsed * 2.2 + p.phase) * 0.25;
        p.vx += (Math.cos(p.explosionDirAngle) * burst + turbX) * dt * 2.2;
        p.vy += (Math.sin(p.explosionDirAngle) * burst + turbY) * dt * 2.2;
        p.vz += (Math.sin(p.phase) * 0.45) * dt;

        const damping = Math.pow(0.28, dt);
        p.vx *= damping;
        p.vy *= damping;
        p.vz *= damping;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      } else {
        // Stage 6: Gravitational pull back into spiral galaxy orbits
        const dx = gx - p.x;
        const dy = gy - p.y;
        const dz = gz - p.z;
        const pull = lerp(1.5, 5.2, reformWeight);
        p.vx += dx * pull * dt;
        p.vy += dy * pull * dt;
        p.vz += dz * pull * dt;

        const damping = Math.pow(0.06, dt);
        p.vx *= damping;
        p.vy *= damping;
        p.vz *= damping;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }

      // Optional interactive touch ripple push
      if (touchForce > 0.01) {
        const txDiff = p.x - touchX;
        const tyDiff = p.y - touchY;
        const distSq = txDiff * txDiff + tyDiff * tyDiff + 0.004;
        if (distSq < 0.14) {
          const push = (touchForce * 0.012) / distSq;
          p.vx += txDiff * push * dt;
          p.vy += tyDiff * push * dt;
        }
      }

      // Write GPU attributes
      const i3 = i * 3;
      posArray[i3] = p.x;
      posArray[i3 + 1] = p.y;
      posArray[i3 + 2] = p.z;

      colArray[i3] = lerp(p.cr, p.pr, colorPortraitMix);
      colArray[i3 + 1] = lerp(p.cg, p.pg, colorPortraitMix);
      colArray[i3 + 2] = lerp(p.cb, p.pb, colorPortraitMix);

      const twinkle = 0.80 + 0.20 * Math.sin(elapsed * 2.4 + p.phase);
      const portraitSizeScale = lerp(1.0, 0.78, colorPortraitMix);
      sizeArray[i] = p.baseSize * portraitSizeScale * (0.9 + 0.2 * twinkle);

      const baseOpacity = p.isHalo
        ? 0.42
        : lerp(0.76, 0.88, colorPortraitMix);
      alphaArray[i] = baseOpacity * twinkle * introOpacity;
    }
  }

  function drawWebGL() {
    if (!gl || isContextLost) return;
    gl.clear(gl.COLOR_BUFFER_BIT);

    const aPos = gl.getAttribLocation(program, 'aPosition');
    const aCol = gl.getAttribLocation(program, 'aColor');
    const aSize = gl.getAttribLocation(program, 'aSize');
    const aAlpha = gl.getAttribLocation(program, 'aAlpha');
    const uDpr = gl.getUniformLocation(program, 'uDpr');

    gl.uniform1f(uDpr, dpr);

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, posArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, colBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, colArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(aCol);
    gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, sizeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, sizeArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(aSize);
    gl.vertexAttribPointer(aSize, 1, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, alphaBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, alphaArray, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(aAlpha);
    gl.vertexAttribPointer(aAlpha, 1, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.POINTS, 0, particles.length);
  }

  /* ---------------- MAIN LOOP ---------------- */
  function animate(timestamp) {
    rafId = requestAnimationFrame(animate);
    if (!isActive || isContextLost || particles.length === 0) {
      lastTimestamp = timestamp;
      return;
    }

    if (!lastTimestamp) lastTimestamp = timestamp;
    const dt = Math.min((timestamp - lastTimestamp) / 1000, 0.05);
    lastTimestamp = timestamp;
    elapsed += dt;

    const cycleT = elapsed < INTRO_DURATION ? 0 : (elapsed - INTRO_DURATION) % LOOP_DURATION;
    renderBackground(elapsed, cycleT);
    updateParticles(dt);
    drawWebGL();
  }

  /* ---------------- RESIZE & LIFECYCLE ---------------- */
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

  glCanvas.addEventListener('pointerdown', (e) => {
    touchX = (e.clientX / Math.max(vw, 1)) * 2 - 1;
    touchY = -((e.clientY / Math.max(vh, 1)) * 2 - 1);
    touchForce = 1.0;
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
    if (isActive) lastTimestamp = performance.now();
  });

  window.addEventListener('resize', handleResize);

  /* ---------------- BOOT ---------------- */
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

    const img = new Image();
    img.onload = () => {
      loadedImage = img;
      buildParticles(img);
      lastTimestamp = performance.now();
      rafId = requestAnimationFrame(animate);
    };
    img.onerror = () => {
      errorOverlay.classList.remove('hidden');
    };
    img.src = IMAGE_SRC;
  }

  boot();
})();
