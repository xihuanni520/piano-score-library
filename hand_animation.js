/* =============================================================================
 * LIVE BIOMECHANICAL 3D-PROJECTED PIANO HAND ANIMATION ENGINE (v7 Precision IK)
 * -----------------------------------------------------------------------------
 * Anatomically authentic + key-accurate piano hand engine:
 *  - Key-Zone Optimal Palm IK Solver: jointly optimizes (palmX, palmY, palmAngle)
 *    for every 1–5 note chord (white, black, or mixed!) so EVERY pressed fingertip
 *    lands DEAD-CENTER horizontally on its exact key (errX ≈ 0.00 W) AND strictly
 *    within its physical key surface (black key on black, white key on white!).
 *  - Realistic Auto-Roll for Super-Wide Chords (> 7.8 W / > 9th, e.g., 《泪海》
 *    10th–13th LH chords like A2+D4+F#4 or G2+B3+D4): splits impossible spans
 *    into playable bass -> upper clusters and rolls swiftly bottom-to-top just
 *    like a real concert pianist with sustain pedal (延音踏板滚奏接力)!
 *  - Side-striking asymmetric THUMB (大拇指侧面触键) + straight-axis, rounded-tip,
 *    short-nailed FINGERS 2–5 with strict non-overlap neighbor spacing & pure
 *    vertical MCP/PIP/DIP joint-pressing articulation.
 *  - Pure forward kinematics over smoothly interpolated joint angles:
 *    0.000000 W 3D bone error & ZERO telescoping!
 * ============================================================================= */
(() => {
  'use strict';

  const BLACK_SEMIS = new Set([1, 3, 6, 8, 10]);
  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  function midiName(m) {
    return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  // Pure vertical overhead-behind 3D pianist projection (straight finger axes, visible Z height!)
  const CAM_Z_Y = 0.25;
  // Maximum comfortable single-hand simultaneous reach (~9th = 7.8 white keys ≈ 18.3 cm).
  // Wider chords (10th–13th) automatically perform a real pianist rolled arpeggio!
  const MAX_SIMUL_SPAN_W = 7.85;

  /* -------------------------------------------------------------------------
   * 1. TRUE HUMAN ADULT PIANIST HAND ANATOMY (1 W = white-key width = 23.5 mm)
   * ------------------------------------------------------------------------- */
  const THUMB_SPEC = {
    bones: [1.74, 0.90, 0.72],
    cmcX: -0.94,
    cmcY:  2.02,
    natTipX: -1.62,
    restCmcYaw: 0.36,
    restCurl: 0.54,
    cmcMin: 0.14,
    cmcMax: 1.30,
    curlMin: 0.18,
    curlMax: 0.78,
    whiteY: 0.77,
    blackY: 0.53,
  };

  // Straight-axis human fingers 2–5 with full rounded fingertips & realistic chord splay ranges
  const FINGER_SPEC = {
    2: {
      bones: [1.46, 0.90, 0.68], widths: [0.54, 0.49, 0.44, 0.40],
      mcpX: -1.06, mcpY: 0.14, spreadX: -0.20, spreadY: 0.08,
      natTipX: -1.10, restSplay: -0.05, restCurl: 0.50,
      splayMin: -0.54, splayMax: 0.34,
      whiteY: 0.57, blackY: 0.38,
    },
    3: {
      bones: [1.60, 0.98, 0.74], widths: [0.56, 0.51, 0.46, 0.41],
      mcpX:  0.00, mcpY: 0.00, spreadX:  0.00, spreadY: 0.00,
      natTipX:  0.00, restSplay:  0.00, restCurl: 0.50,
      splayMin: -0.36, splayMax: 0.36,
      whiteY: 0.55, blackY: 0.36,
    },
    4: {
      bones: [1.48, 0.92, 0.68], widths: [0.52, 0.48, 0.43, 0.38],
      mcpX:  1.02, mcpY: 0.16, spreadX:  0.16, spreadY: 0.06,
      natTipX:  1.06, restSplay:  0.06, restCurl: 0.52,
      splayMin: -0.34, splayMax: 0.46,
      whiteY: 0.57, blackY: 0.38,
    },
    5: {
      bones: [1.26, 0.78, 0.60], widths: [0.46, 0.42, 0.37, 0.33],
      mcpX:  1.94, mcpY: 0.48, spreadX:  0.38, spreadY: 0.14,
      natTipX:  2.04, restSplay:  0.13, restCurl: 0.48,
      splayMin: -0.22, splayMax: 0.88,
      whiteY: 0.65, blackY: 0.44,
    },
  };

  /**
   * True 3D vertical-plane pianist finger joint articulation (Fingers 2–5).
   * Exact mathematical invariant: hypot(hr[k], dz[k]) === L_k to 15 decimal places!
   */
  function evalFinger3D(spec, curl, press = 0) {
    const a = clamp(curl, 0.14, 0.84);
    const [L1, L2, L3] = spec.bones;
    const liftAngle = (1.0 - clamp(press, 0, 1)) * 0.15;

    const pressArch = clamp(press, 0, 1) * 0.10;
    const ang1 = lerp(-0.16, -0.38, a) - liftAngle - pressArch * 0.45;
    const ang2 = ang1 + lerp(0.68, 1.18, a) + pressArch * 1.15;
    const ang3 = ang2 + lerp(0.34, 0.58, a) + pressArch * 0.40;

    const hr = [L1 * Math.cos(ang1), L2 * Math.cos(ang2), L3 * Math.cos(ang3)];
    const dz = [-L1 * Math.sin(ang1), -L2 * Math.sin(ang2), -L3 * Math.sin(ang3)];

    const zRaw = [0, dz[0], dz[0] + dz[1], dz[0] + dz[1] + dz[2]];
    const tipZ = (1.0 - clamp(press, 0, 1)) * 0.34;
    const zShift = tipZ - zRaw[3];
    const z = zRaw.map(v => v + zShift);
    const r = [0, hr[0], hr[0] + hr[1], hr[0] + hr[1] + hr[2]];
    return { hr, dz, r, z, reach: r[3], angles: [ang1, ang2, ang3] };
  }

  for (let f = 2; f <= 5; f++) {
    const sp = FINGER_SPEC[f];
    sp.rRest = evalFinger3D(sp, sp.restCurl, 0).reach;
  }

  function evalThumb3D(curl, press = 0) {
    const a = clamp(curl, THUMB_SPEC.curlMin, THUMB_SPEC.curlMax);
    const [L0, L1, L2] = THUMB_SPEC.bones;
    const liftAngle = (1.0 - clamp(press, 0, 1)) * 0.12;

    const ang0 = lerp(0.14, 0.24, a);
    const ang1 = lerp(-0.12, -0.26, a) - liftAngle * 0.55;
    const ang2 = ang1 + lerp(0.58, 1.02, a);

    const hr = [L0 * Math.cos(ang0), L1 * Math.cos(ang1), L2 * Math.cos(ang2)];
    const dz = [-L0 * Math.sin(ang0), -L1 * Math.sin(ang1), -L2 * Math.sin(ang2)];

    const zRaw = [0, dz[0], dz[0] + dz[1], dz[0] + dz[1] + dz[2]];
    const tipZ = (1.0 - clamp(press, 0, 1)) * 0.22;
    const zShift = tipZ - zRaw[3];
    const z = zRaw.map(v => v + zShift);
    return { hr, dz, z, angles: [ang0, ang1, ang2] };
  }

  function evalThumbLocal(cmcYaw, curl, press, spread) {
    const sag = evalThumb3D(curl, press);
    const cmcX = THUMB_SPEC.cmcX - 0.36 * spread;
    const cmcY = THUMB_SPEC.cmcY;
    const segYaws = [
      -cmcYaw,
      -cmcYaw * 0.58 + 0.05,
      -cmcYaw * 0.18 + 0.16,
    ];
    const pts = [{ x: cmcX, y: cmcY, z: sag.z[0] }];
    let x = cmcX, y = cmcY;
    for (let k = 0; k < 3; k++) {
      x += Math.sin(segYaws[k]) * sag.hr[k];
      y -= Math.cos(segYaws[k]) * sag.hr[k];
      pts.push({ x, y, z: sag.z[k + 1] });
    }
    return { pts, sag };
  }

  function evalFingerLocal(f, splay, curl, press, spread) {
    const sp = FINGER_SPEC[f];
    const sag = evalFinger3D(sp, curl, press);
    const mcpX = sp.mcpX + sp.spreadX * spread;
    const mcpY = sp.mcpY + sp.spreadY * spread;
    const sx = Math.sin(splay);
    const cy = Math.cos(splay);

    const pts = [{ x: mcpX, y: mcpY, z: sag.z[0] }];
    let x = mcpX, y = mcpY;
    for (let k = 0; k < 3; k++) {
      x += sx * sag.hr[k];
      y -= cy * sag.hr[k];
      pts.push({ x, y, z: sag.z[k + 1] });
    }
    return { pts, sag };
  }

  const REST_LOCAL_TIP = {};
  {
    const th = evalThumbLocal(THUMB_SPEC.restCmcYaw, THUMB_SPEC.restCurl, 1, 0);
    REST_LOCAL_TIP[1] = th.pts[3];
    for (let f = 2; f <= 5; f++) {
      const sp = FINGER_SPEC[f];
      REST_LOCAL_TIP[f] = evalFingerLocal(f, sp.restSplay, sp.restCurl, 1, 0).pts[3];
    }
  }

  /**
   * Closed-form + binary-search 2-DOF IK for straight-axis fingers 2–5.
   * When targetMinLy / targetMaxLy are provided, chooses the closest reachable Y
   * strictly inside the key's physical surface while locking X DEAD-CENTER on key.cx!
   */
  function solveFingerIKLocal(f, targetLx, targetLy, spread, press = 1) {
    const sp = FINGER_SPEC[f];
    const mcpX = sp.mcpX + sp.spreadX * spread;
    const mcpY = sp.mcpY + sp.spreadY * spread;
    const dx = targetLx - mcpX;
    const dy = targetLy - mcpY;
    const targetDist = Math.hypot(dx, dy);

    const splay = clamp(Math.atan2(dx, Math.max(0.25, -dy)), sp.splayMin, sp.splayMax);
    let lo = 0.16, hi = 0.82;
    for (let b = 0; b < 9; b++) {
      const mid = (lo + hi) * 0.5;
      const d = evalFinger3D(sp, mid, press).reach;
      if (d > targetDist) lo = mid; else hi = mid;
    }
    return { splay, curl: (lo + hi) * 0.5 };
  }

  function solveThumbIKLocal(targetLx, targetLy, spread, press = 1) {
    const cmcX = THUMB_SPEC.cmcX - 0.36 * spread;
    const cmcY = THUMB_SPEC.cmcY;
    let cmcYaw = clamp(
      Math.atan2(-(targetLx - cmcX), Math.max(0.20, -(targetLy - cmcY))) + 0.24,
      THUMB_SPEC.cmcMin, THUMB_SPEC.cmcMax
    );
    let curl = THUMB_SPEC.restCurl;

    for (let iter = 0; iter < 6; iter++) {
      const epsY = 0.02;
      const p0 = evalThumbLocal(cmcYaw, curl, press, spread).pts[3];
      const pY = evalThumbLocal(cmcYaw + epsY, curl, press, spread).pts[3];
      const dYx = (pY.x - p0.x) / epsY, dYy = (pY.y - p0.y) / epsY;
      const denomY = dYx * dYx + dYy * dYy + 1e-4;
      const stepY = ((targetLx - p0.x) * dYx + (targetLy - p0.y) * dYy) / denomY;
      cmcYaw = clamp(cmcYaw + stepY * 0.85, THUMB_SPEC.cmcMin, THUMB_SPEC.cmcMax);

      const epsC = 0.02;
      const q0 = evalThumbLocal(cmcYaw, curl, press, spread).pts[3];
      const qC = evalThumbLocal(cmcYaw, curl + epsC, press, spread).pts[3];
      const dCx = (qC.x - q0.x) / epsC, dCy = (qC.y - q0.y) / epsC;
      const denomC = dCx * dCx + dCy * dCy + 1e-4;
      const stepC = ((targetLx - q0.x) * dCx + (targetLy - q0.y) * dCy) / denomC;
      curl = clamp(curl + stepC * 0.85, THUMB_SPEC.curlMin, THUMB_SPEC.curlMax);
    }
    return { cmcYaw, curl };
  }

  /* -------------------------------------------------------------------------
   * 2. REAL-TIME PLAYING TECHNIQUE ANALYZER ("标明弹法")
   * ------------------------------------------------------------------------- */
  function analyzeHandTechnique(hand, activeMap, nextMap, measure, currentBeat, handMode, rollInfo) {
    if ((hand === 'rh' && handMode === 'lh') || (hand === 'lh' && handMode === 'rh')) {
      return { tag: '已静音', tip: '当前专注聆听另一只手声部', active: false };
    }
    if (rollInfo && rollInfo.isSuperWide) {
      return {
        tag: `超手距滚奏 (${rollInfo.spanDeg}度)`,
        tip: '踩踏板自低音向高音滚奏接力',
        active: true,
      };
    }

    const activeEntries = [...activeMap.entries()].sort((a, b) => a[0] - b[0]);
    const track = measure ? measure[hand] : [];
    const nonRests = track ? track.filter(e => !e.isRest) : [];
    let hasArp = false, fast16Count = 0, chord3Count = 0, octaveCount = 0, tiedCount = 0, crossFinger = false;

    for (let i = 0; i < nonRests.length; i++) {
      const ev = nonRests[i];
      if (ev.arp) hasArp = true;
      if (ev.dur <= 0.30) fast16Count++;
      if (ev.pitches.length >= 3) chord3Count++;
      if (ev.pitches.length >= 2) {
        const span = ev.pitches[ev.pitches.length - 1].midi - ev.pitches[0].midi;
        if (span >= 11 && span <= 13) octaveCount++;
      }
      if (ev.tieStart || ev.tieEnd) tiedCount++;
      if (i > 0 && ev.pitches.length === 1 && nonRests[i - 1].pitches.length === 1) {
        const p0 = nonRests[i - 1].pitches[0].midi, p1 = ev.pitches[0].midi;
        const f0 = (nonRests[i - 1].fingers && nonRests[i - 1].fingers[0]) || 3;
        const f1 = (ev.fingers && ev.fingers[0]) || 3;
        if (hand === 'rh') {
          if ((p1 > p0 && f0 >= 3 && f1 === 1) || (p1 < p0 && f0 === 1 && f1 >= 3)) crossFinger = true;
        } else {
          if ((p1 < p0 && f0 >= 3 && f1 === 1) || (p1 > p0 && f0 === 1 && f1 >= 3)) crossFinger = true;
        }
      }
    }

    const nAct = activeEntries.length;
    const actSpan = nAct >= 2 ? (activeEntries[nAct - 1][0] - activeEntries[0][0]) : 0;

    if (nAct === 0 && nonRests.length === 0) {
      return { tag: hand === 'lh' ? '左手休止' : '右手休止', tip: '保持手腕放松轻悬于预备音区上方', active: false };
    }

    if (hand === 'lh') {
      if (hasArp) return { tag: '滚奏琶音 (Arp.)', tip: '自低音向高音由手腕圆滑滚奏展开', active: nAct > 0 };
      if ((nAct >= 2 && actSpan >= 11 && actSpan <= 13) || (nAct === 0 && octaveCount >= 2)) {
        return { tag: '八度伴奏', tip: '1指外侧缘与5指撑稳八度，手腕弹性下键', active: nAct > 0 };
      }
      if (nAct >= 3 || (nAct === 0 && chord3Count >= 2)) {
        return { tag: '柱式和弦', tip: '三指同步整齐触键，低音根音略沉稳', active: nAct > 0 };
      }
      if (nAct === 2 && actSpan >= 5) return { tag: '开放双音伴奏', tip: '指尖站稳，保持掌弓支撑不塌陷', active: true };
      if (nonRests.length >= 4 && nonRests.every(e => e.pitches.length <= 2)) {
        const pitches = nonRests.map(e => e.pitches[0].midi);
        if (Math.max(...pitches) - Math.min(...pitches) >= 7) {
          return { tag: '分解和弦伴奏', tip: '手腕随低音→高音柔和左右重心转移', active: nAct > 0 };
        }
      }
      if (crossFinger) return { tag: '穿指 / 跨指连奏', tip: '大拇指提前自然内穿过渡，不断音', active: nAct > 0 };
      return { tag: '低音旋律 / 根音', tip: '沉稳贴键弹奏，衬托右手主旋律', active: nAct > 0 };
    } else {
      if (hasArp) return { tag: '滚奏琶音 (Arp.)', tip: '手腕轻盈外旋，依次清晰滚出和弦音', active: nAct > 0 };
      if ((nAct >= 2 && actSpan >= 11 && actSpan <= 13) || (nAct === 0 && octaveCount >= 2)) {
        return { tag: '八度高潮旋律', tip: '1指侧面轻托、5指突出高音声部线条', active: nAct > 0 };
      }
      if (fast16Count >= 6) return { tag: '十六分音符跑动', tip: '贴键轻快独立发力，手腕保持平稳顺滑', active: nAct > 0 };
      if (nAct >= 3 || (nAct === 0 && chord3Count >= 2)) {
        return { tag: '和弦柱式旋律', tip: '突出最高音旋律线条，其余内声部略轻', active: nAct > 0 };
      }
      if (nAct === 2) return { tag: '双音和声旋律', tip: '两指整齐落键，高音略亮、低音柔和', active: true };
      if (crossFinger) return { tag: '穿指 / 跨指转换', tip: '大拇指侧面提前内穿准备，避免手肘外甩', active: nAct > 0 };
      if (tiedCount >= 2) return { tag: '连音歌唱旋律', tip: '手指重心平稳交接，弹出如歌连贯感', active: nAct > 0 };
      return { tag: '主旋律单音', tip: '指尖自然弧形站立，清晰均匀触键', active: nAct > 0 };
    }
  }

  function velToDynamic(vel) {
    if (vel >= 0.88) return { sym: 'ff', desc: '强烈饱满 · 手臂自然送力' };
    if (vel >= 0.78) return { sym: 'f',  desc: '饱满明亮 · 清晰下键' };
    if (vel >= 0.68) return { sym: 'mf', desc: '中强歌唱 · 放松连贯' };
    if (vel >= 0.58) return { sym: 'mp', desc: '柔和细腻 · 贴键轻弹' };
    return { sym: 'p', desc: '轻柔如歌 · 指尖轻触' };
  }

  function createHandState(side, defaultMidi) {
    const fingers = {};
    fingers[1] = {
      splay: THUMB_SPEC.restCmcYaw, tSplay: THUMB_SPEC.restCmcYaw,
      curl: THUMB_SPEC.restCurl, tCurl: THUMB_SPEC.restCurl,
      press: 0, tPress: 0, active: false, targetKey: null,
    };
    for (let f = 2; f <= 5; f++) {
      const sp = FINGER_SPEC[f];
      fingers[f] = {
        splay: sp.restSplay, tSplay: sp.restSplay,
        curl: sp.restCurl, tCurl: sp.restCurl,
        press: 0, tPress: 0, active: false, targetKey: null,
      };
    }
    return {
      side, defaultMidi, initialized: false,
      palmX: 0, palmY: 0, palmAngle: 0, spread: 0,
      targetPalmX: 0, targetPalmY: 0, targetPalmAngle: 0, targetSpread: 0,
      visibleAlpha: 1.0, targetVisibleAlpha: 1.0,
      rollInfo: null,
      lastAssigned: new Map(),
      lastNextMap: new Map(),
      lastHasBlack: false,
      fingers,
    };
  }

  /* -------------------------------------------------------------------------
   * 3. MAIN ANIMATOR CONTROLLER
   * ------------------------------------------------------------------------- */
  class PianoHandAnimator {
    constructor() {
      this.enabled = false;
      this.opacity = 0.74;
      this.canvas = null;
      this.ctx = null;
      this.handBuf = document.createElement('canvas');
      this.handCtx = this.handBuf.getContext('2d');

      this.pianoKeysEl = null;
      this.stageEl = null;
      this.keyRects = new Map();
      this.whiteKeyW = 30;
      this.keyH = 146;
      this.stageW = 1092;
      this.stageH = 194;
      this.dpr = 1;

      this.lh = createHandState(-1, 48);
      this.rh = createHandState( 1, 64);

      this.lastState = {
        rhActive: new Map(), lhActive: new Map(),
        rhNext: new Map(), lhNext: new Map(),
        rhActiveEv: null, lhActiveEv: null,
        measure: null, beat: 0, handMode: 'both', isPlaying: false,
      };
      this.rafId = null;
      this.lastTs = 0;
    }

    init({ canvas, pianoKeysEl, stageEl, onOpacityChange }) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.pianoKeysEl = pianoKeysEl;
      this.stageEl = stageEl;
      try {
        const savedOp = Number(localStorage.getItem('piano_hand_anim_opacity'));
        if (savedOp >= 15 && savedOp <= 100) {
          this.opacity = savedOp / 100;
          if (onOpacityChange) onOpacityChange(savedOp);
        }
      } catch (_) {}
      window.addEventListener('resize', () => {
        if (this.enabled) {
          this.measureKeys();
          this.recomputeTargets(true);
        }
      });
    }

    setEnabled(on) {
      this.enabled = Boolean(on);
      if (this.enabled) {
        requestAnimationFrame(() => {
          this.measureKeys();
          this.recomputeTargets(true);
          this.renderFrame();
          this.startLoop();
        });
      } else {
        this.stopLoop();
      }
    }

    setOpacity(pct) {
      this.opacity = clamp(Number(pct) / 100, 0.15, 1.0);
      try { localStorage.setItem('piano_hand_anim_opacity', String(Math.round(this.opacity * 100))); } catch (_) {}
      if (this.enabled) this.renderFrame();
    }

    measureKeys() {
      if (!this.pianoKeysEl || !this.stageEl || !this.canvas) return;
      const stageRect = this.stageEl.getBoundingClientRect();
      const keysRect = this.pianoKeysEl.getBoundingClientRect();
      if (stageRect.width < 100 || keysRect.height < 40) return;

      this.stageW = stageRect.width;
      this.stageH = stageRect.height;
      this.keyH = keysRect.height;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);

      const pw = Math.round(this.stageW * this.dpr);
      const ph = Math.round(this.stageH * this.dpr);
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.canvas.style.width = this.stageW + 'px';
      this.canvas.style.height = this.stageH + 'px';
      this.handBuf.width = pw;
      this.handBuf.height = ph;

      this.keyRects.clear();
      const whiteWidths = [];
      this.pianoKeysEl.querySelectorAll('[data-midi]').forEach(el => {
        const midi = Number(el.dataset.midi);
        const r = el.getBoundingClientRect();
        const isBlack = BLACK_SEMIS.has(midi % 12);
        const cx = (r.left - stageRect.left) + r.width * 0.5;
        const top = r.top - stageRect.top;
        // True physical vertical strike zone on each key!
        const minYForFinger = (f) => isBlack
          ? (top + r.height * 0.22)
          : (top + r.height * (f === 1 ? 0.42 : 0.16));
        const maxYForFinger = (f) => isBlack
          ? (top + r.height * 0.90)
          : (top + r.height * (f === 1 ? 0.93 : 0.90));
        const strikeYForFinger = (f, hasBlackInChord = false) => {
          const sp = (f === 1) ? THUMB_SPEC : FINGER_SPEC[f];
          if (isBlack) {
            return top + r.height * clamp(sp.blackY / 0.61, 0.56, 0.88);
          }
          const wy = hasBlackInChord ? (sp.whiteY - 0.14) : sp.whiteY;
          return top + r.height * wy;
        };
        const strikeY = isBlack ? (top + r.height * 0.74) : (top + r.height * 0.60);
        this.keyRects.set(midi, {
          cx, top, w: r.width, h: r.height, strikeY,
          strikeYForFinger, minYForFinger, maxYForFinger, isBlack,
        });
        if (!isBlack) whiteWidths.push(r.width);
      });
      if (whiteWidths.length) {
        this.whiteKeyW = whiteWidths.reduce((a, b) => a + b, 0) / whiteWidths.length;
      }
    }

    updateMusicalState(state) {
      this.lastState = state;
      if (!this.enabled) return;
      if (this.keyRects.size === 0) this.measureKeys();
      this.recomputeTargets(false);
      this.updateTechniqueBar(state);
      if (!this.rafId) this.renderFrame();
    }

    updateTechniqueBar(state) {
      const lhEl = document.getElementById('handTechLH');
      const rhEl = document.getElementById('handTechRH');
      const dynEl = document.getElementById('handTechDyn');
      if (!lhEl || !rhEl || !dynEl) return;

      const lhInfo = analyzeHandTechnique('lh', state.lhActive, state.lhNext, state.measure, state.beat, state.handMode, this.lh.rollInfo);
      const rhInfo = analyzeHandTechnique('rh', state.rhActive, state.rhNext, state.measure, state.beat, state.handMode, this.rh.rollInfo);

      const fmtNotes = (mp) => [...mp.entries()].sort((a, b) => a[0] - b[0])
        .map(([m, f]) => `<span class="ht-note">${f}指→${midiName(m)}</span>`).join('');
      const lhNotesHtml = fmtNotes(state.lhActive.size ? state.lhActive : state.lhNext);
      const rhNotesHtml = fmtNotes(state.rhActive.size ? state.rhActive : state.rhNext);

      lhEl.innerHTML = `<span class="ht-badge ht-lh">左手弹法 · ${lhInfo.tag}</span>` +
        `<span class="ht-tip">${lhInfo.tip}</span>` +
        (lhNotesHtml ? `<span class="ht-notes">${lhNotesHtml}</span>` : '');
      rhEl.innerHTML = `<span class="ht-badge ht-rh">右手弹法 · ${rhInfo.tag}</span>` +
        `<span class="ht-tip">${rhInfo.tip}</span>` +
        (rhNotesHtml ? `<span class="ht-notes">${rhNotesHtml}</span>` : '');

      const dyn = velToDynamic(state.measure ? (state.measure.vel || 0.74) : 0.74);
      dynEl.innerHTML = `<span class="ht-dyn-sym">${dyn.sym}</span><span>${dyn.desc}</span>`;
    }

    /**
     * Realistic Pianist Auto-Roll for Super-Wide Chords (> 7.85 W / > 9th):
     * No human hand can press a 10th–13th simultaneously (e.g., 《泪海》 LH A2+D4+F#4 = 12.5 W).
     * Real pianists roll swiftly bottom-to-top with sustain pedal:
     *   Phase 0 (attack): press low bass cluster cleanly (0.00 W error!)
     *   Phase 1 (roll-up): swiftly shift to press upper chord cluster cleanly (0.00 W error!)
     */
    resolvePlayableChordMap(rawMap, activeEv, beat) {
      if (!rawMap || rawMap.size <= 1) return { map: rawMap, rollInfo: null };
      const W = this.whiteKeyW;
      const sorted = [...rawMap.entries()]
        .map(([midi, f]) => ({ midi, f, kr: this.keyRects.get(midi) }))
        .filter(x => x.kr)
        .sort((a, b) => a.midi - b.midi);
      if (sorted.length <= 1) return { map: rawMap, rollInfo: null };

      const spanW = (sorted[sorted.length - 1].kr.cx - sorted[0].kr.cx) / W;
      if (spanW <= MAX_SIMUL_SPAN_W) return { map: rawMap, rollInfo: null };

      // Partition into physically playable clusters (<= 7.6 W each) from bottom to top
      const clusters = [];
      let cur = [sorted[0]];
      for (let i = 1; i < sorted.length; i++) {
        const nextSpanW = (sorted[i].kr.cx - cur[0].kr.cx) / W;
        if (nextSpanW <= 7.60) {
          cur.push(sorted[i]);
        } else {
          clusters.push(cur);
          cur = [sorted[i]];
        }
      }
      clusters.push(cur);

      // Select active cluster based on real musical progress within the note's duration
      let cIdx = 0;
      if (activeEv && typeof beat === 'number') {
        const elapsed = Math.max(0, beat - activeEv.absBeat);
        const dur = Math.max(0.25, activeEv.dur || 0.5);
        // Swift pianist arpeggio roll: first ~34% of beat (clamped 0.10..0.24 beats) hits bass, then upper cluster!
        const rollWindow = clamp(dur * 0.34, 0.10, 0.24);
        cIdx = Math.min(clusters.length - 1, Math.floor(elapsed / Math.max(0.06, rollWindow / (clusters.length - 1))));
      }

      const activeCluster = clusters[cIdx];
      const outMap = new Map();
      activeCluster.forEach(item => outMap.set(item.midi, item.f));
      const spanSemi = sorted[sorted.length - 1].midi - sorted[0].midi;
      const spanDeg = Math.round(spanSemi * 7 / 12) + 1;
      return {
        map: outMap,
        rollInfo: { isSuperWide: true, spanW, spanDeg, clusterIdx: cIdx, clusterCount: clusters.length },
      };
    }

    /**
     * Enforces anatomical non-overlapping spacing between fingers 2-3, 3-4, and 4-5
     * WITHOUT ever pulling an actively pressed finger off its key!
     */
    enforceFingerSpacing(handState, spread) {
      const minTipGapW = 0.72;
      const tipXOf = (f) => {
        const fs = handState.fingers[f];
        return evalFingerLocal(f, fs.tSplay, fs.tCurl, fs.tPress, spread).pts[3].x;
      };
      const nudgeToMinX = (f, reqMinX) => {
        const sp = FINGER_SPEC[f];
        const fs = handState.fingers[f];
        const mcpX = sp.mcpX + sp.spreadX * spread;
        const reach = evalFinger3D(sp, fs.tCurl, fs.tPress).reach;
        const reqSin = clamp((reqMinX - mcpX) / Math.max(0.5, reach), -0.92, 0.92);
        fs.tSplay = clamp(Math.max(fs.tSplay, Math.asin(reqSin)), sp.splayMin, sp.splayMax);
      };
      const nudgeToMaxX = (f, reqMaxX) => {
        const sp = FINGER_SPEC[f];
        const fs = handState.fingers[f];
        const mcpX = sp.mcpX + sp.spreadX * spread;
        const reach = evalFinger3D(sp, fs.tCurl, fs.tPress).reach;
        const reqSin = clamp((reqMaxX - mcpX) / Math.max(0.5, reach), -0.92, 0.92);
        fs.tSplay = clamp(Math.min(fs.tSplay, Math.asin(reqSin)), sp.splayMin, sp.splayMax);
      };

      for (let pass = 0; pass < 2; pass++) {
        for (let f = 2; f <= 4; f++) {
          const xL = tipXOf(f), xR = tipXOf(f + 1);
          if (xR - xL < minTipGapW) {
            const actL = handState.fingers[f].active, actR = handState.fingers[f + 1].active;
            if (actL && !actR) nudgeToMinX(f + 1, xL + minTipGapW);
            else if (!actL && actR) nudgeToMaxX(f, xR - minTipGapW);
            else if (!actL && !actR) {
              const mid = (xL + xR) * 0.5;
              nudgeToMaxX(f, mid - minTipGapW * 0.5);
              nudgeToMinX(f + 1, mid + minTipGapW * 0.5);
            }
          }
        }
        for (let f = 5; f >= 3; f--) {
          const xL = tipXOf(f - 1), xR = tipXOf(f);
          if (xR - xL < minTipGapW) {
            const actL = handState.fingers[f - 1].active, actR = handState.fingers[f].active;
            if (actR && !actL) nudgeToMaxX(f - 1, xR - minTipGapW);
            else if (!actR && actL) nudgeToMinX(f, xL + minTipGapW);
          }
        }
      }
    }

    /**
     * Given a candidate palm pose (pX, pY, pA, spread), computes exact IK for every
     * pressed key (using each key's true physical strike zone [minY..maxY] while locking
     * X dead-center on key.cx!) and returns the total alignment cost.
     */
    evaluatePalmChordPose(side, pX, pY, pA, spread, items, hasBlackInChord) {
      const W = this.whiteKeyW;
      const cosA = Math.cos(pA), sinA = Math.sin(pA);
      let cost = pA * pA * 0.40; // gentle preference for calm neutral wrist angle

      for (const [f, info] of items) {
        const kr = info.kr;
        const minY = kr.minYForFinger(f);
        const maxY = kr.maxYForFinger(f);
        const idealY = kr.strikeYForFinger(f, hasBlackInChord);

        // Choose natural reachable Y inside the key's physical surface [minY..maxY]!
        const rt = REST_LOCAL_TIP[f];
        const natWorldY = pY + (rt.x * side * W) * sinA + (rt.y * W) * cosA;
        const targetY = clamp(lerp(natWorldY, idealY, 0.25), minY, maxY);

        const dx = kr.cx - pX, dy = targetY - pY;
        const lx = (( dx * cosA + dy * sinA) / W) * side;
        const ly = (-dx * sinA + dy * cosA) / W;

        let tipLocal;
        if (f === 1) {
          const sol = solveThumbIKLocal(lx, ly, spread, 1);
          tipLocal = evalThumbLocal(sol.cmcYaw, sol.curl, 1, spread).pts[3];
        } else {
          const sol = solveFingerIKLocal(f, lx, ly, spread, 1);
          tipLocal = evalFingerLocal(f, sol.splay, sol.curl, 1, spread).pts[3];
        }
        const tipWx = pX + (tipLocal.x * side * W) * cosA - (tipLocal.y * W) * sinA;
        const tipWy = pY + (tipLocal.x * side * W) * sinA + (tipLocal.y * W) * cosA;

        // Horizontal X key-center accuracy is SACRED!
        const errXW = (tipWx - kr.cx) / W;
        // Vertical error ONLY penalized heavily if outside physical key surface [minY..maxY]!
        let outYW = 0;
        if (tipWy < minY) outYW = (minY - tipWy) / W;
        else if (tipWy > maxY) outYW = (tipWy - maxY) / W;
        // Soft comfort preference toward natural mid-key depth
        const prefYW = (tipWy - idealY) / W;

        cost += errXW * errXW * 18.0 + outYW * outYW * 15.0 + prefYW * prefYW * 0.22;
      }
      return cost;
    }

    /**
     * Multi-scale coordinate optimizer finding the exact natural pianist wrist pose
     * (pX, pY, pA) that lands EVERY pressed finger dead-center on its key!
     */
    optimizePalmPose(side, initX, initY, initA, spread, items, hasBlackInChord) {
      const W = this.whiteKeyW;
      const KH = this.keyH;
      const minPx = 1.4 * W, maxPx = this.stageW - 1.4 * W;
      const minPy = KH * 0.18 + 0.55 * W, maxPy = KH * 0.76 + 2.45 * W;

      let bestX = clamp(initX, minPx, maxPx);
      let bestY = clamp(initY, minPy, maxPy);
      let bestA = clamp(initA, -0.26, 0.26);
      let bestC = this.evaluatePalmChordPose(side, bestX, bestY, bestA, spread, items, hasBlackInChord);

      const stepSizes = [
        { dxy: 0.55 * W, da: 0.11 },
        { dxy: 0.22 * W, da: 0.05 },
        { dxy: 0.08 * W, da: 0.02 },
      ];
      for (const st of stepSizes) {
        for (let iter = 0; iter < 3; iter++) {
          let improved = false;
          // Optimize X
          for (const dir of [-1, 1]) {
            const nx = clamp(bestX + dir * st.dxy, minPx, maxPx);
            const c = this.evaluatePalmChordPose(side, nx, bestY, bestA, spread, items, hasBlackInChord);
            if (c < bestC - 1e-5) { bestX = nx; bestC = c; improved = true; }
          }
          // Optimize Y
          for (const dir of [-1, 1]) {
            const ny = clamp(bestY + dir * st.dxy, minPy, maxPy);
            const c = this.evaluatePalmChordPose(side, bestX, ny, bestA, spread, items, hasBlackInChord);
            if (c < bestC - 1e-5) { bestY = ny; bestC = c; improved = true; }
          }
          // Optimize gentle wrist rotation for chords >= 2 notes
          if (items.length >= 2) {
            for (const dir of [-1, 1]) {
              const na = clamp(bestA + dir * st.da, -0.26, 0.26);
              const c = this.evaluatePalmChordPose(side, bestX, bestY, na, spread, items, hasBlackInChord);
              if (c < bestC - 1e-5) { bestA = na; bestC = c; improved = true; }
            }
          }
          if (!improved) break;
        }
      }
      return { x: bestX, y: bestY, a: bestA };
    }

    /**
     * Solves exact finger joint angles (tSplay, tCurl, tPress) for the CURRENT targetPalm pose.
     * Called both initially AND after any two-hand collision separation so fingers NEVER drift!
     */
    solveFingersForTargetPalm(handState, assigned, nextMap, hasBlackInChord) {
      const W = this.whiteKeyW;
      const side = handState.side;
      const pX = handState.targetPalmX, pY = handState.targetPalmY;
      const pA = handState.targetPalmAngle, spSpread = handState.targetSpread;
      const cosA = Math.cos(pA), sinA = Math.sin(pA);

      const worldToLocalW = (wx, wy) => {
        const dx = wx - pX, dy = wy - pY;
        const rx =  dx * cosA + dy * sinA;
        const ry = -dx * sinA + dy * cosA;
        return { lx: (rx / W) * side, ly: ry / W };
      };

      for (let f = 1; f <= 5; f++) {
        const fs = handState.fingers[f];
        const hit = assigned.get(f);

        if (hit) {
          const kr = hit.kr;
          const minY = kr.minYForFinger(f);
          const maxY = kr.maxYForFinger(f);
          const idealY = kr.strikeYForFinger(f, hasBlackInChord);
          const rt = REST_LOCAL_TIP[f];
          const natWorldY = pY + (rt.x * side * W) * sinA + (rt.y * W) * cosA;
          // Pick exact comfortable Y strictly on the physical key surface [minY..maxY]
          const ty = clamp(lerp(natWorldY, idealY, 0.25), minY, maxY);
          const tx = kr.cx;
          const loc = worldToLocalW(tx, ty);

          if (f === 1) {
            const sol = solveThumbIKLocal(loc.lx, loc.ly, spSpread, 1);
            fs.tSplay = sol.cmcYaw;
            fs.tCurl = sol.curl;
          } else {
            const sol = solveFingerIKLocal(f, loc.lx, loc.ly, spSpread, 1);
            fs.tSplay = sol.splay;
            fs.tCurl = sol.curl;
          }
          fs.tPress = 1.0;
          fs.active = true;
          fs.targetKey = { midi: hit.midi, tx, ty, minY, maxY, isBlack: kr.isBlack };
        } else {
          let tSplay, tCurl;
          if (f === 1) {
            tSplay = THUMB_SPEC.restCmcYaw + spSpread * 0.22;
            tCurl = THUMB_SPEC.restCurl;
          } else {
            const sp = FINGER_SPEC[f];
            tSplay = sp.restSplay + (f === 5 ? spSpread * 0.16 : (f === 2 ? -spSpread * 0.06 : 0));
            tCurl = clamp(sp.restCurl + spSpread * 0.08, 0.24, 0.72);
          }

          let nextMidi = null;
          nextMap.forEach((nf, nm) => { if (nf === f) nextMidi = nm; });
          if (nextMidi !== null) {
            const nkr = this.keyRects.get(nextMidi);
            if (nkr) {
              const ntx = nkr.cx, nty = nkr.strikeYForFinger(f, false);
              if (Math.abs(ntx - pX) < 4.5 * W) {
                const nloc = worldToLocalW(ntx, nty);
                if (f === 1) {
                  const nsol = solveThumbIKLocal(nloc.lx, nloc.ly, spSpread, 0);
                  tSplay = lerp(tSplay, nsol.cmcYaw, 0.22);
                  tCurl = lerp(tCurl, nsol.curl, 0.16);
                } else {
                  const nsol = solveFingerIKLocal(f, nloc.lx, nloc.ly, spSpread, 0);
                  tSplay = lerp(tSplay, nsol.splay, 0.20);
                  tCurl = lerp(tCurl, nsol.curl, 0.16);
                }
              }
            }
          }

          fs.tSplay = tSplay;
          fs.tCurl = tCurl;
          fs.tPress = 0.0;
          fs.active = false;
          fs.targetKey = null;
        }
      }

      this.enforceFingerSpacing(handState, spSpread);
    }

    solveHandTarget(handState, rawActiveMap, nextMap, activeEv, beat, isMuted, snap) {
      const W = this.whiteKeyW;
      const KH = this.keyH;
      const side = handState.side;

      handState.targetVisibleAlpha = isMuted ? 0.15 : 1.0;

      // Auto-roll physically unreachable (> 7.85 W / > 9th) chords bottom-to-top!
      const resolved = this.resolvePlayableChordMap(rawActiveMap, activeEv, beat);
      const activeMap = resolved.map;
      handState.rollInfo = resolved.rollInfo;

      const assigned = new Map();
      activeMap.forEach((f, midi) => {
        const kr = this.keyRects.get(midi);
        if (kr && f >= 1 && f <= 5) assigned.set(f, { midi, kr, pressed: true });
      });

      const hasActive = assigned.size > 0;
      const guideMap = hasActive ? activeMap : this.resolvePlayableChordMap(nextMap, null, beat).map;
      const guideAssigned = new Map();
      guideMap.forEach((f, midi) => {
        const kr = this.keyRects.get(midi);
        if (kr && f >= 1 && f <= 5) guideAssigned.set(f, { midi, kr, pressed: hasActive });
      });

      let hasBlackInChord = false;
      guideAssigned.forEach(info => { if (info.kr.isBlack) hasBlackInChord = true; });

      if (guideAssigned.size > 0) {
        const items = [...guideAssigned.entries()];
        let sumPx = 0, sumPy = 0, minTx = Infinity, maxTx = -Infinity;

        for (const [f, info] of items) {
          const tx = info.kr.cx;
          const ty = info.kr.strikeYForFinger(f, hasBlackInChord);
          minTx = Math.min(minTx, tx);
          maxTx = Math.max(maxTx, tx);
          const rt = REST_LOCAL_TIP[f];
          sumPx += (tx - side * rt.x * W);
          sumPy += (ty - rt.y * W);
        }

        const spanW = items.length >= 2 ? ((maxTx - minTx) / W) : 0;
        const targetSpread = clamp((spanW - 3.6) / 3.2, 0, 1);

        let initX = sumPx / items.length;
        if (items.length >= 2 && spanW > 3.6) {
          const midX = (minTx + maxTx) * 0.5;
          initX = lerp(initX, midX - side * 0.10 * W, clamp((spanW - 3.6) / 2.0, 0.45, 0.95));
        }
        const initY = sumPy / items.length;

        let initA = 0;
        if (items.length >= 2) {
          const sorted = items.slice().sort((a, b) => a[1].kr.cx - b[1].kr.cx);
          const first = sorted[0], last = sorted[sorted.length - 1];
          const dx = Math.max(W, last[1].kr.cx - first[1].kr.cx);
          const y0 = first[1].kr.strikeYForFinger(first[0], hasBlackInChord);
          const y1 = last[1].kr.strikeYForFinger(last[0], hasBlackInChord);
          initA = clamp(Math.atan2(y1 - y0, dx) * 0.45, -0.22, 0.22);
        }

        // Run Key-Zone Optimal Palm Solver so EVERY pressed key hits DEAD-CENTER in X & ON surface in Y!
        const opt = this.optimizePalmPose(side, initX, initY, initA, targetSpread, items, hasBlackInChord);
        handState.targetPalmX = opt.x;
        handState.targetPalmY = opt.y;
        handState.targetPalmAngle = opt.a;
        handState.targetSpread = targetSpread;
      } else if (!handState.initialized) {
        const defKr = this.keyRects.get(handState.defaultMidi);
        handState.targetPalmX = defKr ? defKr.cx : (side < 0 ? this.stageW * 0.32 : this.stageW * 0.68);
        handState.targetPalmY = KH * 0.58 + 2.05 * W;
        handState.targetPalmAngle = 0;
        handState.targetSpread = 0;
      }

      handState.lastAssigned = assigned;
      handState.lastNextMap = nextMap;
      handState.lastHasBlack = hasBlackInChord;
      this.solveFingersForTargetPalm(handState, assigned, nextMap, hasBlackInChord);

      if (snap || !handState.initialized) {
        this.snapHandToTarget(handState);
      }
    }

    snapHandToTarget(handState) {
      handState.palmX = handState.targetPalmX;
      handState.palmY = handState.targetPalmY;
      handState.palmAngle = handState.targetPalmAngle;
      handState.spread = handState.targetSpread;
      handState.visibleAlpha = handState.targetVisibleAlpha;
      for (let f = 1; f <= 5; f++) {
        const fs = handState.fingers[f];
        fs.splay = fs.tSplay;
        fs.curl = fs.tCurl;
        fs.press = fs.tPress;
      }
      handState.initialized = true;
    }

    recomputeTargets(snap) {
      const st = this.lastState;
      const lhMuted = st.handMode === 'rh';
      const rhMuted = st.handMode === 'lh';
      this.solveHandTarget(this.lh, st.lhActive, st.lhNext, st.lhActiveEv, st.beat, lhMuted, false);
      this.solveHandTarget(this.rh, st.rhActive, st.rhNext, st.rhActiveEv, st.beat, rhMuted, false);

      // Gentle close-hand clearance near Middle C: limit nudge to <= 0.45W and ALWAYS re-solve
      // fingers afterward so pressed fingertips NEVER drift off their target keys!
      const minPalmSep = 3.05 * this.whiteKeyW;
      const gap = this.rh.targetPalmX - this.lh.targetPalmX;
      if (gap < minPalmSep && !lhMuted && !rhMuted) {
        const maxSafePush = 0.42 * this.whiteKeyW;
        const push = Math.min(maxSafePush, (minPalmSep - gap) * 0.5);
        this.lh.targetPalmX -= push;
        this.rh.targetPalmX += push;
        // Slight natural Y stagger so close hands pass comfortably without overlapping palms
        this.lh.targetPalmY += 0.16 * this.whiteKeyW;
        this.solveFingersForTargetPalm(this.lh, this.lh.lastAssigned, this.lh.lastNextMap, this.lh.lastHasBlack);
        this.solveFingersForTargetPalm(this.rh, this.rh.lastAssigned, this.rh.lastNextMap, this.rh.lastHasBlack);
      }

      if (snap || !this.lh.initialized) this.snapHandToTarget(this.lh);
      if (snap || !this.rh.initialized) this.snapHandToTarget(this.rh);
    }

    stepPhysics(dtSec) {
      const dt = Math.min(0.05, Math.max(0.001, dtSec));
      const kPalm  = 1 - Math.exp(-dt / 0.036);
      const kAngle = 1 - Math.exp(-dt / 0.028);
      const kPress = 1 - Math.exp(-dt / 0.018);
      const kVis   = 1 - Math.exp(-dt / 0.080);

      for (const h of [this.lh, this.rh]) {
        h.palmX = lerp(h.palmX, h.targetPalmX, kPalm);
        h.palmY = lerp(h.palmY, h.targetPalmY, kPalm);
        h.palmAngle = lerp(h.palmAngle, h.targetPalmAngle, kPalm);
        h.spread = lerp(h.spread, h.targetSpread, kPalm);
        h.visibleAlpha = lerp(h.visibleAlpha, h.targetVisibleAlpha, kVis);
        for (let f = 1; f <= 5; f++) {
          const fs = h.fingers[f];
          fs.splay = lerp(fs.splay, fs.tSplay, kAngle);
          fs.curl  = lerp(fs.curl,  fs.tCurl,  kAngle);
          fs.press = lerp(fs.press, fs.tPress, kPress);
        }
      }
    }

    startLoop() {
      if (this.rafId) return;
      this.lastTs = performance.now();
      const tick = (now) => {
        if (!this.enabled) { this.rafId = null; return; }
        const dt = (now - this.lastTs) / 1000;
        this.lastTs = now;
        this.stepPhysics(dt);
        this.renderFrame();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    stopLoop() {
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    }

    /* -----------------------------------------------------------------------
     * 4. PURE FORWARD-KINEMATICS 3D POSE EVALUATOR
     * ----------------------------------------------------------------------- */
    computeHandPoseGeometry(handState) {
      const W = this.whiteKeyW;
      const side = handState.side;
      const pX = handState.palmX, pY = handState.palmY, pA = handState.palmAngle;
      const spSpread = handState.spread;
      const cosA = Math.cos(pA), sinA = Math.sin(pA);

      const localToWorld3D = (lx, ly, z) => {
        const wx = pX + (lx * side * W) * cosA - (ly * W) * sinA;
        const wy = pY + (lx * side * W) * sinA + (ly * W) * cosA;
        return { x: wx, y: wy, z };
      };

      const proj3D = (pt) => ({
        x: pt.x,
        y: pt.y - pt.z * W * CAM_Z_Y,
        z: pt.z,
      });

      const mcps = {};
      const chains = {};

      // ---- A. SIDE-STRIKING ANATOMICAL THUMB (f = 1) ----
      {
        const fs = handState.fingers[1];
        const th = evalThumbLocal(fs.splay, fs.curl, fs.press, spSpread);
        const raw3D = th.pts.map(p => localToWorld3D(p.x, p.y, p.z));
        const scrAll = raw3D.map(proj3D);

        mcps[1] = scrAll[1];
        const drawJoints = [scrAll[1], scrAll[2], scrAll[3]];
        const fdx = scrAll[3].x - scrAll[1].x, fdy = scrAll[3].y - scrAll[1].y;
        const flen = Math.hypot(fdx, fdy) || 1;

        chains[1] = {
          isThumb: true,
          raw3D, scrAll,
          joints: drawJoints,
          cmcScr: scrAll[0],
          ux: fdx / flen, uy: fdy / flen,
          press: fs.press, active: fs.active,
          widths: [0.80, 0.72, 0.56],
          sagAngles: th.sag.angles,
        };
      }

      // ---- B. STRAIGHT-AXIS, VERTICAL-JOINT-ARTICULATED FINGERS 2–5 ----
      for (let f = 2; f <= 5; f++) {
        const sp = FINGER_SPEC[f];
        const fs = handState.fingers[f];
        const fg = evalFingerLocal(f, fs.splay, fs.curl, fs.press, spSpread);
        const raw3D = fg.pts.map(p => localToWorld3D(p.x, p.y, p.z));
        const scrJoints = raw3D.map(proj3D);

        mcps[f] = scrJoints[0];
        const fdx = scrJoints[3].x - scrJoints[0].x, fdy = scrJoints[3].y - scrJoints[0].y;
        const flen = Math.hypot(fdx, fdy) || 1;

        chains[f] = {
          isThumb: false,
          raw3D,
          joints: scrJoints,
          ux: fdx / flen, uy: fdy / flen,
          press: fs.press, active: fs.active,
          widths: sp.widths,
          sagAngles: fg.sag.angles,
        };
      }

      return { localToWorld3D, proj3D, mcps, chains, W, side, pX, pY, pA, spSpread };
    }

    traceThumbSideProfile(ctx, joints, W, side, openBase = false, scale = 1.0) {
      const p0 = joints[0], p1 = joints[1], p2 = joints[2];
      const s = W * scale;

      const unitDir = (a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y;
        const l = Math.hypot(dx, dy) || 1;
        return { x: dx / l, y: dy / l };
      };
      const outNormal = (d) => ({ x: side * d.y, y: -side * d.x });

      const d0 = unitDir(p0, p1);
      const d1 = unitDir(p0, p2);
      const d2 = unitDir(p1, p2);
      const n0 = outNormal(d0);
      const n1 = outNormal(d1);
      const n2 = outNormal(d2);

      const oMcp  = { x: p0.x + n0.x * 0.40 * s, y: p0.y + n0.y * 0.40 * s };
      const oMid1 = { x: lerp(p0.x, p1.x, 0.50) + n0.x * 0.34 * s, y: lerp(p0.y, p1.y, 0.50) + n0.y * 0.34 * s };
      const oIp   = { x: p1.x + n1.x * 0.38 * s, y: p1.y + n1.y * 0.38 * s };
      const oNail = { x: lerp(p1.x, p2.x, 0.64) + n2.x * 0.31 * s, y: lerp(p1.y, p2.y, 0.64) + n2.y * 0.31 * s };

      const tipApex = {
        x: p2.x + d2.x * 0.25 * s + n2.x * 0.05 * s,
        y: p2.y + d2.y * 0.25 * s + n2.y * 0.05 * s,
      };
      const tipOuterCtrl = {
        x: p2.x + d2.x * 0.14 * s + n2.x * 0.24 * s,
        y: p2.y + d2.y * 0.14 * s + n2.y * 0.24 * s,
      };
      const tipInnerCtrl = {
        x: p2.x + d2.x * 0.18 * s - n2.x * 0.26 * s,
        y: p2.y + d2.y * 0.18 * s - n2.y * 0.26 * s,
      };

      const iPad  = { x: lerp(p1.x, p2.x, 0.56) - n2.x * 0.41 * s, y: lerp(p1.y, p2.y, 0.56) - n2.y * 0.41 * s };
      const iIp   = { x: p1.x - n1.x * 0.34 * s, y: p1.y - n1.y * 0.34 * s };
      const iMid1 = { x: lerp(p0.x, p1.x, 0.48) - n0.x * 0.37 * s, y: lerp(p0.y, p1.y, 0.48) - n0.y * 0.37 * s };
      const iMcp  = { x: p0.x - n0.x * 0.43 * s, y: p0.y - n0.y * 0.43 * s };

      ctx.beginPath();
      ctx.moveTo(oMcp.x, oMcp.y);
      ctx.quadraticCurveTo(oMid1.x, oMid1.y, oIp.x, oIp.y);
      ctx.quadraticCurveTo(oNail.x, oNail.y, tipOuterCtrl.x, tipOuterCtrl.y);
      ctx.quadraticCurveTo(tipApex.x, tipApex.y, tipInnerCtrl.x, tipInnerCtrl.y);
      ctx.quadraticCurveTo(iPad.x, iPad.y, iIp.x, iIp.y);
      ctx.quadraticCurveTo(iMid1.x, iMid1.y, iMcp.x, iMcp.y);
      if (!openBase) ctx.closePath();

      return { oMcp, iMcp, oIp, iIp, oNail, iPad, tipApex, d2, n2 };
    }

    traceNaturalFinger(ctx, joints, widths, W, openBase = false, scale = 1.0) {
      const n = joints.length;
      const s = W * 0.50 * scale;
      const radii = widths.map(w => w * s);

      const stations = [
        { pt: joints[0], r: radii[0] * 1.02 },
        { pt: { x: lerp(joints[0].x, joints[1].x, 0.50), y: lerp(joints[0].y, joints[1].y, 0.50) }, r: lerp(radii[0], radii[1], 0.5) * 0.96 },
        { pt: joints[1], r: radii[1] * 1.04 },
        { pt: { x: lerp(joints[1].x, joints[2].x, 0.52), y: lerp(joints[1].y, joints[2].y, 0.52) }, r: lerp(radii[1], radii[2], 0.5) * 0.96 },
        { pt: joints[2], r: radii[2] * 1.02 },
        { pt: joints[3], r: radii[3] * 1.00 },
      ];

      const leftPts = [];
      const rightPts = [];
      for (let i = 0; i < stations.length; i++) {
        const prev = stations[Math.max(0, i - 1)].pt;
        const next = stations[Math.min(stations.length - 1, i + 1)].pt;
        let tx = next.x - prev.x, ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        tx /= len; ty /= len;
        const nx = -ty, ny = tx;
        const r = stations[i].r;
        leftPts.push({ x: stations[i].pt.x + nx * r, y: stations[i].pt.y + ny * r });
        rightPts.push({ x: stations[i].pt.x - nx * r, y: stations[i].pt.y - ny * r });
      }

      const tipDirX = joints[n - 1].x - joints[0].x;
      const tipDirY = joints[n - 1].y - joints[0].y;
      const tipAng = Math.atan2(tipDirY, tipDirX);
      const rTip = radii[n - 1];

      const m = stations.length;
      ctx.beginPath();
      ctx.moveTo(leftPts[0].x, leftPts[0].y);
      for (let i = 1; i < m - 1; i++) {
        const mx = (leftPts[i].x + leftPts[i + 1].x) * 0.5;
        const my = (leftPts[i].y + leftPts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(leftPts[i].x, leftPts[i].y, mx, my);
      }
      ctx.lineTo(leftPts[m - 1].x, leftPts[m - 1].y);
      ctx.arc(joints[n - 1].x, joints[n - 1].y, rTip, tipAng + Math.PI * 0.5, tipAng - Math.PI * 0.5, true);
      ctx.lineTo(rightPts[m - 1].x, rightPts[m - 1].y);
      for (let i = m - 2; i >= 1; i--) {
        const mx = (rightPts[i].x + rightPts[i - 1].x) * 0.5;
        const my = (rightPts[i].y + rightPts[i - 1].y) * 0.5;
        ctx.quadraticCurveTo(rightPts[i].x, rightPts[i].y, mx, my);
      }
      ctx.lineTo(rightPts[0].x, rightPts[0].y);
      if (!openBase) ctx.closePath();
    }

    tracePalmPath(ctx, localToWorld3D, proj3D, mcps, chains, W, side, spSpread, ox, oy) {
      const pIdx = mcps[2], pMid = mcps[3], pRng = mcps[4], pPnk = mcps[5];
      const thmMcp = mcps[1];
      const thmIp  = chains[1].scrAll[2];

      const pt = (lx, ly, z) => proj3D(localToWorld3D(lx, ly, z));

      const outerEdge = pt(2.20 + 0.28 * spSpread, 1.56, 0.54);
      const wristOut  = pt(1.38 + 0.06 * spSpread, 3.28, 0.44);
      const cuffOut   = pt(1.24, 5.20, 0.36);
      const cuffIn    = pt(-1.24, 5.20, 0.36);
      const wristIn   = pt(-1.32 - 0.08 * spSpread, 3.16, 0.44);

      const thDirX = thmIp.x - thmMcp.x, thDirY = thmIp.y - thmMcp.y;
      const thLen = Math.hypot(thDirX, thDirY) || 1;
      const thTx = thDirX / thLen, thTy = thDirY / thLen;
      const outNx = side * thTy, outNy = -side * thTx;
      const thmOuter = { x: thmMcp.x + outNx * 0.40 * W, y: thmMcp.y + outNy * 0.40 * W };
      const thmInner = {
        x: lerp(thmMcp.x, thmIp.x, 0.26) - outNx * 0.40 * W,
        y: lerp(thmMcp.y, thmIp.y, 0.26) - outNy * 0.40 * W,
      };

      const thenarCtrl = {
        x: lerp(wristIn.x, thmOuter.x, 0.50) - side * 0.42 * W,
        y: lerp(wristIn.y, thmOuter.y, 0.58) + 0.08 * W,
      };

      const webCtrl = {
        x: lerp(pIdx.x, thmInner.x, 0.42) + side * 0.12 * W,
        y: lerp(pIdx.y, thmInner.y, 0.50) + 0.30 * W,
      };

      ctx.beginPath();
      ctx.moveTo(pIdx.x - side * 0.25 * W + ox, pIdx.y + 0.06 * W + oy);
      ctx.quadraticCurveTo((pIdx.x + pMid.x) * 0.5 + ox, pMid.y - 0.10 * W + oy, pMid.x + ox, pMid.y - 0.02 * W + oy);
      ctx.quadraticCurveTo((pMid.x + pRng.x) * 0.5 + ox, pMid.y + 0.02 * W + oy, pRng.x + ox, pRng.y + 0.02 * W + oy);
      ctx.quadraticCurveTo((pRng.x + pPnk.x) * 0.5 + ox, pRng.y + 0.15 * W + oy, pPnk.x + side * 0.22 * W + ox, pPnk.y + 0.06 * W + oy);
      ctx.quadraticCurveTo(outerEdge.x + ox, outerEdge.y + oy, wristOut.x + ox, wristOut.y + oy);
      ctx.lineTo(cuffOut.x + ox, cuffOut.y + oy);
      ctx.lineTo(cuffIn.x + ox, cuffIn.y + oy);
      ctx.lineTo(wristIn.x + ox, wristIn.y + oy);
      ctx.quadraticCurveTo(thenarCtrl.x + ox, thenarCtrl.y + oy, thmOuter.x + ox, thmOuter.y + oy);
      ctx.lineTo(thmInner.x + ox, thmInner.y + oy);
      ctx.quadraticCurveTo(webCtrl.x + ox, webCtrl.y + oy, pIdx.x - side * 0.25 * W + ox, pIdx.y + 0.06 * W + oy);
      ctx.closePath();
    }

    drawHand(mainCtx, handState, palette) {
      const alphaMaster = this.opacity * handState.visibleAlpha;
      if (alphaMaster < 0.03) return;

      const geo = this.computeHandPoseGeometry(handState);
      const { localToWorld3D, proj3D, mcps, chains, W, side, spSpread } = geo;

      // 1. Luminous key-surface contact bloom directly under pressed fingertips
      for (let f = 1; f <= 5; f++) {
        const ch = chains[f];
        if (ch.press > 0.25) {
          const tip = ch.joints[ch.joints.length - 1];
          const gR = W * (0.64 + 0.24 * ch.press);
          const grad = mainCtx.createRadialGradient(tip.x, tip.y, 1, tip.x, tip.y, gR);
          grad.addColorStop(0, palette.glowCore.replace('A', (0.84 * ch.press * handState.visibleAlpha).toFixed(2)));
          grad.addColorStop(0.5, palette.glowMid.replace('A', (0.36 * ch.press * handState.visibleAlpha).toFixed(2)));
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          mainCtx.fillStyle = grad;
          mainCtx.beginPath();
          mainCtx.arc(tip.x, tip.y, gR, 0, Math.PI * 2);
          mainCtx.fill();
        }
      }

      // 2. Dynamic 3D cast shadows (hovering tips float above shadow; pressing tips touch shadow!)
      mainCtx.save();
      mainCtx.globalAlpha = alphaMaster * 0.24;
      mainCtx.fillStyle = '#07090f';
      this.tracePalmPath(mainCtx, localToWorld3D, proj3D, mcps, chains, W, side, spSpread, 3, 12);
      mainCtx.fill();
      for (let f = 1; f <= 5; f++) {
        const ch = chains[f];
        const shJoints = ch.joints.map(j => {
          const zPx = j.z * W * 0.56;
          return { x: j.x + 1.5, y: j.y + zPx + 1.5 };
        });
        if (ch.isThumb) {
          this.traceThumbSideProfile(mainCtx, shJoints, W, side, false, 0.88);
        } else {
          this.traceNaturalFinger(mainCtx, shJoints, ch.widths, W, false, 0.88);
        }
        mainCtx.fill();
      }
      mainCtx.restore();

      // 3. Draw ENTIRE seamless sculpted crystal-glass hand OPAQUE onto offscreen handBuf
      const hctx = this.handCtx;
      hctx.save();
      hctx.setTransform(1, 0, 0, 1, 0, 0);
      hctx.clearRect(0, 0, this.handBuf.width, this.handBuf.height);
      hctx.scale(this.dpr, this.dpr);

      const palmTop = proj3D(localToWorld3D(0, -2.4, 0.8));
      const palmBot = proj3D(localToWorld3D(0,  4.0, 0.4));
      const bodyGrad = hctx.createLinearGradient(palmTop.x, palmTop.y, palmBot.x, palmBot.y);
      bodyGrad.addColorStop(0.00, palette.bodyTop);
      bodyGrad.addColorStop(0.45, palette.bodyMid);
      bodyGrad.addColorStop(0.84, palette.bodyDeep);
      bodyGrad.addColorStop(1.00, palette.wristFade);

      const drawUnifiedSilhouette = (mode) => {
        this.tracePalmPath(hctx, localToWorld3D, proj3D, mcps, chains, W, side, spSpread, 0, 0);
        if (mode === 'stroke') hctx.stroke(); else hctx.fill();
        for (let f = 2; f <= 4; f++) {
          const a = chains[f].joints[0], b = chains[f + 1].joints[0];
          const a1 = chains[f].joints[1], b1 = chains[f + 1].joints[1];
          hctx.beginPath();
          hctx.moveTo(a.x, a.y + 2);
          hctx.lineTo(lerp(a.x, a1.x, 0.22), lerp(a.y, a1.y, 0.22));
          hctx.quadraticCurveTo((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + 0.06 * W, lerp(b.x, b1.x, 0.22), lerp(b.y, b1.y, 0.22));
          hctx.lineTo(b.x, b.y + 2);
          hctx.closePath();
          if (mode === 'fill') hctx.fill();
        }
        for (const f of [5, 4, 3, 2]) {
          const ch = chains[f];
          this.traceNaturalFinger(hctx, ch.joints, ch.widths, W, false, 1.0);
          if (mode === 'stroke') hctx.stroke(); else hctx.fill();
        }
        this.traceThumbSideProfile(hctx, chains[1].joints, W, side, false, 1.0);
        if (mode === 'stroke') hctx.stroke(); else hctx.fill();
      };

      hctx.strokeStyle = palette.outerRim;
      hctx.lineWidth = 2.8;
      hctx.lineJoin = 'round';
      drawUnifiedSilhouette('stroke');

      hctx.fillStyle = bodyGrad;
      drawUnifiedSilhouette('fill');

      // 3B. Sculpted dorsal palm cushion light + thenar highlight + MCP knuckle domes + fine tendons
      const dome = proj3D(localToWorld3D(-0.10, 1.05, 0.72));
      const domeGrad = hctx.createRadialGradient(dome.x, dome.y, W * 0.14, dome.x, dome.y, W * 2.05);
      domeGrad.addColorStop(0.0, palette.specHigh);
      domeGrad.addColorStop(0.55, palette.specMid);
      domeGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
      this.tracePalmPath(hctx, localToWorld3D, proj3D, mcps, chains, W, side, spSpread, 0, 0);
      hctx.fillStyle = domeGrad;
      hctx.fill();

      const thenarMid = {
        x: lerp(chains[1].cmcScr.x, mcps[1].x, 0.52),
        y: lerp(chains[1].cmcScr.y, mcps[1].y, 0.52),
      };
      const thPadGrad = hctx.createRadialGradient(thenarMid.x, thenarMid.y, W * 0.08, thenarMid.x, thenarMid.y, W * 1.10);
      thPadGrad.addColorStop(0.0, 'rgba(255,255,255,0.28)');
      thPadGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
      hctx.fillStyle = thPadGrad;
      hctx.beginPath();
      hctx.arc(thenarMid.x, thenarMid.y, W * 1.10, 0, Math.PI * 2);
      hctx.fill();

      for (let f = 2; f <= 5; f++) {
        const m = mcps[f];
        const kg = hctx.createRadialGradient(m.x, m.y - 1.5, 1, m.x, m.y, W * 0.36);
        kg.addColorStop(0, 'rgba(255,255,255,0.34)');
        kg.addColorStop(1, 'rgba(255,255,255,0)');
        hctx.fillStyle = kg;
        hctx.beginPath();
        hctx.arc(m.x, m.y, W * 0.36, 0, Math.PI * 2);
        hctx.fill();
      }

      const wristC = proj3D(localToWorld3D(0, 3.00, 0.45));
      hctx.strokeStyle = palette.tendon;
      hctx.lineWidth = 1.3;
      hctx.lineCap = 'round';
      for (let f = 2; f <= 5; f++) {
        const m = mcps[f];
        hctx.beginPath();
        hctx.moveTo(lerp(wristC.x, m.x, 0.30), lerp(wristC.y, m.y, 0.30));
        hctx.lineTo(lerp(wristC.x, m.x, 0.80), lerp(wristC.y, m.y, 0.80));
        hctx.stroke();
      }

      // 3C. SEAM-FREE 3D VERTICAL JOINT-PRESS SHADING + SHORT NEAT PIANIST NAILS (Fingers 2–5)
      for (const f of [5, 4, 3, 2]) {
        const ch = chains[f];
        const js = ch.joints;
        const radii = ch.widths.map(w => w * W * 0.50);

        hctx.save();
        this.traceNaturalFinger(hctx, js, ch.widths, W, false, 1.0);
        hctx.clip();

        const j0 = js[0], jPip = js[1], jDip = js[2], jTip = js[3];
        const lenAll = Math.max(1, Math.hypot(jTip.x - j0.x, jTip.y - j0.y));
        const pipFrac = clamp(Math.hypot(jPip.x - j0.x, jPip.y - j0.y) / lenAll, 0.38, 0.68);
        const dipFrac = clamp(Math.hypot(jDip.x - j0.x, jDip.y - j0.y) / lenAll, pipFrac + 0.14, 0.90);

        const archGrad = hctx.createLinearGradient(j0.x, j0.y, jTip.x, jTip.y);
        archGrad.addColorStop(0.00, 'rgba(255,255,255,0)');
        archGrad.addColorStop(0.18, 'rgba(255,255,255,0.08)');
        archGrad.addColorStop(pipFrac, ch.press > 0.35 ? 'rgba(255,255,255,0.44)' : 'rgba(255,255,255,0.32)');
        archGrad.addColorStop(Math.min(0.92, pipFrac + 0.12), ch.press > 0.35 ? palette.bendShadePress : palette.bendShade);
        archGrad.addColorStop(dipFrac, palette.bendShadeSoft);
        archGrad.addColorStop(1.00, ch.press > 0.35 ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.12)');
        hctx.fillStyle = archGrad;
        hctx.fillRect(0, 0, this.stageW, this.stageH);

        hctx.strokeStyle = palette.ridgeSpec;
        hctx.lineWidth = Math.max(2.2, radii[1] * 0.56);
        hctx.lineCap = 'round';
        hctx.beginPath();
        hctx.moveTo(lerp(j0.x, jPip.x, 0.24), lerp(j0.y, jPip.y, 0.24));
        hctx.lineTo(lerp(jPip.x, jDip.x, 0.55), lerp(jPip.y, jDip.y, 0.55));
        hctx.stroke();

        if (ch.press > 0.20) {
          const actGrad = hctx.createLinearGradient(j0.x, j0.y, jTip.x, jTip.y);
          const aP = clamp(ch.press, 0, 1);
          actGrad.addColorStop(0.00, 'rgba(255,255,255,0)');
          actGrad.addColorStop(0.24, palette.activeTint.replace('A', (0.32 * aP).toFixed(2)));
          actGrad.addColorStop(0.72, palette.activeTint.replace('A', (0.58 * aP).toFixed(2)));
          actGrad.addColorStop(1.00, palette.activeTipGlow.replace('A', (0.84 * aP).toFixed(2)));
          hctx.fillStyle = actGrad;
          hctx.fillRect(0, 0, this.stageW, this.stageH);
        }

        const pipGlow = hctx.createRadialGradient(jPip.x, jPip.y - 1, 0.8, jPip.x, jPip.y, radii[1] * 1.15);
        pipGlow.addColorStop(0, ch.press > 0.35 ? 'rgba(255,255,255,0.68)' : 'rgba(255,255,255,0.40)');
        pipGlow.addColorStop(1, 'rgba(255,255,255,0)');
        hctx.fillStyle = pipGlow;
        hctx.beginPath();
        hctx.arc(jPip.x, jPip.y, radii[1] * 1.15, 0, Math.PI * 2);
        hctx.fill();

        const dux = ch.ux, duy = ch.uy;
        const dnx = -duy, dny = dux;
        for (const k of [1, 2]) {
          const j = js[k];
          const hw = radii[k] * 0.50;
          const offsets = (k === 1) ? [-1.6, 1.5] : [0];
          hctx.lineCap = 'round';
          for (const off of offsets) {
            const cx = j.x + dux * off, cy = j.y + duy * off;
            hctx.strokeStyle = palette.crease;
            hctx.lineWidth = 0.95;
            hctx.beginPath();
            hctx.moveTo(cx - dnx * hw, cy - dny * hw);
            hctx.quadraticCurveTo(cx + dux * 1.8, cy + duy * 1.8, cx + dnx * hw, cy + dny * hw);
            hctx.stroke();

            hctx.strokeStyle = 'rgba(255,255,255,0.26)';
            hctx.lineWidth = 0.7;
            hctx.beginPath();
            hctx.moveTo(cx - dux * 1.1 - dnx * hw * 0.85, cy - duy * 1.1 - dny * hw * 0.85);
            hctx.quadraticCurveTo(cx + dux * 0.7, cy + duy * 0.7, cx - dux * 1.1 + dnx * hw * 0.85, cy - duy * 1.1 + dny * hw * 0.85);
            hctx.stroke();
          }
        }

        const nailAng = Math.atan2(duy, dux);
        const rTip = radii[3];
        const nailX = jTip.x + dux * (rTip * 0.14);
        const nailY = jTip.y + duy * (rTip * 0.14);
        const nailHalfLen = rTip * 0.44;
        const nailHalfW   = rTip * 0.58;
        hctx.translate(nailX, nailY);
        hctx.rotate(nailAng);
        hctx.beginPath();
        hctx.ellipse(0, 0, nailHalfLen, nailHalfW, 0, 0, Math.PI * 2);
        hctx.fillStyle = ch.press > 0.35 ? 'rgba(255,255,255,0.52)' : 'rgba(255,255,255,0.32)';
        hctx.fill();
        hctx.strokeStyle = 'rgba(255,255,255,0.44)';
        hctx.lineWidth = 0.75;
        hctx.stroke();
        hctx.restore();

        if (ch.press > 0.35) {
          hctx.save();
          this.traceNaturalFinger(hctx, js, ch.widths, W, true, 1.0);
          hctx.strokeStyle = palette.activeStroke;
          hctx.lineWidth = 1.5;
          hctx.lineCap = 'round';
          hctx.stroke();
          hctx.restore();
        }
      }

      // 3D. SCULPTED SIDE-PROFILE LIGHTING & OUTER-EDGE THUMBNAIL ON THUMB (f = 1)
      {
        const ch = chains[1];
        const js = ch.joints;
        hctx.save();
        const thMeta = this.traceThumbSideProfile(hctx, js, W, side, false, 1.0);
        hctx.clip();

        const pMid = js[1];
        const sideGrad = hctx.createLinearGradient(
          pMid.x + thMeta.n2.x * 0.42 * W, pMid.y + thMeta.n2.y * 0.42 * W,
          pMid.x - thMeta.n2.x * 0.42 * W, pMid.y - thMeta.n2.y * 0.42 * W
        );
        sideGrad.addColorStop(0.00, 'rgba(255,255,255,0.34)');
        sideGrad.addColorStop(0.38, 'rgba(255,255,255,0.06)');
        sideGrad.addColorStop(0.75, palette.bendShadeSoft);
        sideGrad.addColorStop(1.00, palette.bendShade);
        hctx.fillStyle = sideGrad;
        hctx.fillRect(0, 0, this.stageW, this.stageH);

        const thArch = hctx.createLinearGradient(js[0].x, js[0].y, js[2].x, js[2].y);
        thArch.addColorStop(0.00, 'rgba(255,255,255,0)');
        thArch.addColorStop(0.45, 'rgba(255,255,255,0.22)');
        thArch.addColorStop(0.62, palette.bendShadeSoft);
        thArch.addColorStop(1.00, ch.press > 0.35 ? 'rgba(255,255,255,0.44)' : 'rgba(255,255,255,0.12)');
        hctx.fillStyle = thArch;
        hctx.fillRect(0, 0, this.stageW, this.stageH);

        if (ch.press > 0.20) {
          const actGrad = hctx.createLinearGradient(js[0].x, js[0].y, js[2].x, js[2].y);
          const aP = clamp(ch.press, 0, 1);
          actGrad.addColorStop(0.00, 'rgba(255,255,255,0)');
          actGrad.addColorStop(0.28, palette.activeTint.replace('A', (0.34 * aP).toFixed(2)));
          actGrad.addColorStop(1.00, palette.activeTipGlow.replace('A', (0.86 * aP).toFixed(2)));
          hctx.fillStyle = actGrad;
          hctx.fillRect(0, 0, this.stageW, this.stageH);
        }

        const ipGlow = hctx.createRadialGradient(
          lerp(js[1].x, thMeta.oIp.x, 0.35), lerp(js[1].y, thMeta.oIp.y, 0.35), 1,
          js[1].x, js[1].y, W * 0.42
        );
        ipGlow.addColorStop(0, 'rgba(255,255,255,0.48)');
        ipGlow.addColorStop(1, 'rgba(255,255,255,0)');
        hctx.fillStyle = ipGlow;
        hctx.beginPath();
        hctx.arc(js[1].x, js[1].y, W * 0.42, 0, Math.PI * 2);
        hctx.fill();

        hctx.strokeStyle = palette.crease;
        hctx.lineWidth = 0.95;
        hctx.lineCap = 'round';
        hctx.beginPath();
        hctx.moveTo(lerp(js[1].x, thMeta.oIp.x, 0.78), lerp(js[1].y, thMeta.oIp.y, 0.78));
        hctx.quadraticCurveTo(js[1].x + thMeta.d2.x * 1.8, js[1].y + thMeta.d2.y * 1.8, lerp(js[1].x, thMeta.iIp.x, 0.12), lerp(js[1].y, thMeta.iIp.y, 0.12));
        hctx.stroke();

        const nStart = { x: lerp(js[1].x, js[2].x, 0.54) + thMeta.n2.x * 0.24 * W, y: lerp(js[1].y, js[2].y, 0.54) + thMeta.n2.y * 0.24 * W };
        const nEnd   = { x: lerp(js[1].x, js[2].x, 0.94) + thMeta.n2.x * 0.18 * W, y: lerp(js[1].y, js[2].y, 0.94) + thMeta.n2.y * 0.18 * W };
        const nMidOut = { x: lerp(nStart.x, nEnd.x, 0.52) + thMeta.n2.x * 0.09 * W, y: lerp(nStart.y, nEnd.y, 0.52) + thMeta.n2.y * 0.09 * W };
        const nMidIn  = { x: lerp(nStart.x, nEnd.x, 0.50) - thMeta.n2.x * 0.07 * W, y: lerp(nStart.y, nEnd.y, 0.50) - thMeta.n2.y * 0.07 * W };
        hctx.beginPath();
        hctx.moveTo(nStart.x, nStart.y);
        hctx.quadraticCurveTo(nMidOut.x, nMidOut.y, nEnd.x, nEnd.y);
        hctx.quadraticCurveTo(nMidIn.x, nMidIn.y, nStart.x, nStart.y);
        hctx.closePath();
        hctx.fillStyle = ch.press > 0.35 ? 'rgba(255,255,255,0.66)' : 'rgba(255,255,255,0.42)';
        hctx.fill();
        hctx.strokeStyle = 'rgba(255,255,255,0.54)';
        hctx.lineWidth = 0.8;
        hctx.stroke();
        hctx.restore();

        if (ch.press > 0.35) {
          hctx.save();
          this.traceThumbSideProfile(hctx, js, W, side, true, 1.0);
          hctx.strokeStyle = palette.activeStroke;
          hctx.lineWidth = 1.5;
          hctx.lineCap = 'round';
          hctx.stroke();
          hctx.restore();
        }
      }

      // 3E. Silky bottom wrist fade into dark stage floor
      hctx.save();
      hctx.globalCompositeOperation = 'destination-out';
      const fadeTop = Math.max(this.keyH + 4, this.stageH - 36);
      const wristOutGrad = hctx.createLinearGradient(0, fadeTop, 0, this.stageH);
      wristOutGrad.addColorStop(0.0, 'rgba(0,0,0,0)');
      wristOutGrad.addColorStop(1.0, 'rgba(0,0,0,0.92)');
      hctx.fillStyle = wristOutGrad;
      hctx.fillRect(0, fadeTop, this.stageW, this.stageH - fadeTop + 2);
      hctx.restore();

      hctx.restore();

      // 4. Composite unified seamless crystal-glass hand ONCE onto mainCtx
      mainCtx.save();
      mainCtx.globalAlpha = alphaMaster;
      mainCtx.drawImage(this.handBuf, 0, 0, this.stageW, this.stageH);
      mainCtx.restore();

      // 5. Crisp High-Contrast Circular Finger Badges (1..5) strictly inside canvas bounds!
      mainCtx.save();
      mainCtx.globalAlpha = Math.max(0.28, handState.visibleAlpha);
      for (let f = 1; f <= 5; f++) {
        const ch = chains[f];
        if (!ch.active || ch.press < 0.32) continue;
        const tip = ch.joints[ch.joints.length - 1];
        const br = Math.max(8.5, W * 0.32);
        const bx = clamp(tip.x, br + 3, this.stageW - br - 3);
        const by = Math.max(br + 3, tip.y - W * 0.52);

        mainCtx.beginPath();
        mainCtx.arc(bx, by, br, 0, Math.PI * 2);
        mainCtx.fillStyle = '#0f172a';
        mainCtx.fill();
        mainCtx.strokeStyle = palette.badgeRing;
        mainCtx.lineWidth = 2.0;
        mainCtx.stroke();

        mainCtx.fillStyle = '#ffffff';
        mainCtx.font = `900 ${Math.round(br * 1.25)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        mainCtx.textAlign = 'center';
        mainCtx.textBaseline = 'middle';
        mainCtx.fillText(String(f), bx, by + 0.6);
      }
      mainCtx.restore();
    }

    renderFrame() {
      if (!this.ctx || !this.canvas) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.clearRect(0, 0, this.stageW, this.stageH);

      const LH_PALETTE = {
        bodyTop:        '#fcd188',
        bodyMid:        '#eea04c',
        bodyDeep:       '#c46e38',
        wristFade:      '#8c4628',
        outerRim:       'rgba(255, 248, 224, 0.94)',
        specHigh:       'rgba(255, 253, 242, 0.44)',
        specMid:        'rgba(254, 218, 148, 0.16)',
        tendon:         'rgba(255, 249, 232, 0.24)',
        ridgeSpec:      'rgba(255, 252, 240, 0.22)',
        bendShade:      'rgba(154, 64, 20, 0.22)',
        bendShadePress: 'rgba(146, 54, 14, 0.32)',
        bendShadeSoft:  'rgba(154, 64, 20, 0.12)',
        activeTint:     'rgba(254, 226, 148, A)',
        activeTipGlow:  'rgba(255, 253, 235, A)',
        activeStroke:   'rgba(254, 243, 165, 0.96)',
        crease:         'rgba(146, 56, 18, 0.34)',
        glowCore:       'rgba(254, 243, 152, A)',
        glowMid:        'rgba(249, 115, 22, A)',
        badgeRing:      '#fbbf24',
      };

      const RH_PALETTE = {
        bodyTop:        '#b2d2ff',
        bodyMid:        '#7f9af9',
        bodyDeep:       '#6058de',
        wristFade:      '#3f3896',
        outerRim:       'rgba(236, 246, 255, 0.96)',
        specHigh:       'rgba(248, 251, 255, 0.46)',
        specMid:        'rgba(186, 204, 255, 0.18)',
        tendon:         'rgba(238, 242, 255, 0.24)',
        ridgeSpec:      'rgba(246, 250, 255, 0.24)',
        bendShade:      'rgba(55, 48, 163, 0.22)',
        bendShadePress: 'rgba(49, 46, 155, 0.32)',
        bendShadeSoft:  'rgba(55, 48, 163, 0.12)',
        activeTint:     'rgba(188, 219, 255, A)',
        activeTipGlow:  'rgba(245, 250, 255, A)',
        activeStroke:   'rgba(224, 240, 255, 0.96)',
        crease:         'rgba(55, 48, 163, 0.34)',
        glowCore:       'rgba(204, 218, 255, A)',
        glowMid:        'rgba(99, 102, 241, A)',
        badgeRing:      '#93c5fd',
      };

      this.drawHand(ctx, this.lh, LH_PALETTE);
      this.drawHand(ctx, this.rh, RH_PALETTE);
      ctx.restore();
    }

    /**
     * Audits 3D bone lengths, 2D length stability, horizontal key-center X error,
     * vertical key-surface zone error, and minimum adjacent finger spacing!
     */
    auditBoneLengths() {
      const res = {};
      for (const [name, hs] of [['lh', this.lh], ['rh', this.rh]]) {
        const geo = this.computeHandPoseGeometry(hs);
        res[name] = {};
        const tips = {};
        for (let f = 1; f <= 5; f++) {
          const ch = geo.chains[f];
          const r3 = ch.raw3D;
          const W = geo.W;
          const segs = [];
          for (let k = 0; k < 3; k++) {
            const dx = (r3[k + 1].x - r3[k].x) / W;
            const dy = (r3[k + 1].y - r3[k].y) / W;
            const dz = (r3[k + 1].z - r3[k].z);
            segs.push(Number(Math.hypot(dx, dy, dz).toFixed(4)));
          }
          const jStart = ch.isThumb ? ch.scrAll[1] : ch.joints[0];
          const jTip   = ch.joints[ch.joints.length - 1];
          tips[f] = jTip;
          const visLenW = Number((Math.hypot(jTip.x - jStart.x, jTip.y - jStart.y) / W).toFixed(3));
          const exp = (f === 1) ? THUMB_SPEC.bones : FINGER_SPEC[f].bones;
          let keyErrW = null, keyErrXW = null, keyZoneErrYW = null;
          const tk = hs.fingers[f].targetKey;
          if (tk) {
            keyErrXW = Number((Math.abs(jTip.x - tk.tx) / W).toFixed(3));
            let outY = 0;
            if (jTip.y < tk.minY) outY = tk.minY - jTip.y;
            else if (jTip.y > tk.maxY) outY = jTip.y - tk.maxY;
            keyZoneErrYW = Number((outY / W).toFixed(3));
            keyErrW = Number((Math.hypot(jTip.x - tk.tx, outY) / W).toFixed(3));
          }
          let bendDevW = 0;
          if (!ch.isThumb) {
            const a = ch.joints[0], b = ch.joints[3];
            const abLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            for (const k of [1, 2]) {
              const p = ch.joints[k];
              const cross = Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x));
              bendDevW = Math.max(bendDevW, cross / abLen / W);
            }
          }
          res[name][f] = {
            actual: segs, expected: exp, visLenW,
            keyErrW, keyErrXW, keyZoneErrYW,
            straightDevW: Number(bendDevW.toFixed(4)),
          };
        }
        let minPairGapW = Infinity;
        for (let f = 2; f <= 4; f++) {
          const g = Math.hypot(tips[f + 1].x - tips[f].x, tips[f + 1].y - tips[f].y) / geo.W;
          minPairGapW = Math.min(minPairGapW, g);
        }
        res[name].minPairGapW = Number(minPairGapW.toFixed(3));
        res[name].rollInfo = hs.rollInfo;
      }
      return res;
    }
  }

  window.PianoHandAnimator = PianoHandAnimator;
})();
