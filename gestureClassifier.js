;(function (global) {
  'use strict';

  const CONFIG = {
    LONG_FINGER_BENT_DEG: 110,
    LONG_FINGER_EXT_DEG: 160,
    THUMB_JOINT_EXT_DEG: 150,
    THUMB_ABDUCTION_MIN: 0.20,
    THUMB_ABDUCTION_FULL: 0.40,
    SIGN_CONFIDENCE_MIN: 0.75,
    SIGN_MARGIN_MIN: 0.10,
    STABILIZER_WINDOW: 6,
    STABILIZER_VOTES_NEEDED: 4,
    STABILIZER_COOLDOWN_MS: 150,
    SEQUENCE_WINDOW_MS: 3000
  };

  const LM = {
    WRIST: 0,
    THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
    INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
    MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
    RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
    PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20
  };

  function clamp(x, lo, hi) {
    return x < lo ? lo : x > hi ? hi : x;
  }

  function vec(a, b) {
    return { x: b.x - a.x, y: b.y - a.y, z: (b.z || 0) - (a.z || 0) };
  }

  function len(v) {
    return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function angleDeg(p1, p2, p3) {
    const a = vec(p2, p1);
    const b = vec(p2, p3);
    const denom = len(a) * len(b);
    if (denom < 1e-9) return 180;
    const c = clamp(dot(a, b) / denom, -1, 1);
    return Math.acos(c) * 180 / Math.PI;
  }

  function handScale(lm) {
    return len(vec(lm[LM.WRIST], lm[LM.MIDDLE_MCP]));
  }

  // Geometric mean penalises a single weak finger more than arithmetic mean —
  // exactly what we want for sign confidence. Epsilon avoids log(0).
  function geometricMean(values) {
    if (!values.length) return 0;
    const eps = 1e-3;
    let s = 0;
    for (const v of values) s += Math.log(v + eps);
    return Math.exp(s / values.length) - eps;
  }

  function extScore(theta) {
    const lo = CONFIG.LONG_FINGER_BENT_DEG;
    const hi = CONFIG.LONG_FINGER_EXT_DEG;
    return clamp((theta - lo) / (hi - lo), 0, 1);
  }

  function longFingerScore(lm, mcpIdx, pipIdx, tipIdx) {
    const theta = angleDeg(lm[mcpIdx], lm[pipIdx], lm[tipIdx]);
    const ext = extScore(theta);
    return { ext, bent: 1 - ext, angle: theta };
  }

  // Thumb bends sideways, not forward, so PIP-angle alone is insufficient.
  // Combine joint-angle (CMC-MCP-IP and MCP-IP-TIP) with abduction distance
  // (thumb tip → index MCP, normalised by hand scale). Take the MIN so both
  // signals must agree before declaring the thumb extended.
  function thumbScore(lm) {
    const a1 = angleDeg(lm[LM.THUMB_CMC], lm[LM.THUMB_MCP], lm[LM.THUMB_IP]);
    const a2 = angleDeg(lm[LM.THUMB_MCP], lm[LM.THUMB_IP], lm[LM.THUMB_TIP]);
    const jointMin = Math.min(a1, a2);
    const jointExt = clamp(
      (jointMin - CONFIG.LONG_FINGER_BENT_DEG) /
        (CONFIG.THUMB_JOINT_EXT_DEG - CONFIG.LONG_FINGER_BENT_DEG),
      0, 1
    );

    const scale = handScale(lm) || 1e-6;
    const abduction = len(vec(lm[LM.THUMB_TIP], lm[LM.INDEX_MCP])) / scale;
    const abdExt = clamp(
      (abduction - CONFIG.THUMB_ABDUCTION_MIN) /
        (CONFIG.THUMB_ABDUCTION_FULL - CONFIG.THUMB_ABDUCTION_MIN),
      0, 1
    );

    const ext = Math.min(jointExt, abdExt);
    return { ext, bent: 1 - ext, jointMin, abduction };
  }

  const SIGN_TEMPLATES = {
    tiger:  { thumb: 'ext',  index: 'bent', middle: 'bent', ring: 'bent', pinky: 'bent' },
    hare:   { thumb: 'bent', index: 'ext',  middle: 'ext',  ring: 'bent', pinky: 'bent' },
    monkey: { thumb: 'bent', index: 'bent', middle: 'bent', ring: 'bent', pinky: 'bent' },
    ram:    { thumb: 'bent', index: 'ext',  middle: 'bent', ring: 'bent', pinky: 'ext'  }
  };

  const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'];

  function scoreSign(fingers, template) {
    const perFinger = FINGER_NAMES.map((name) => fingers[name][template[name]]);
    return geometricMean(perFinger);
  }

  function analyzeFingers(lm) {
    return {
      thumb:  thumbScore(lm),
      index:  longFingerScore(lm, LM.INDEX_MCP,  LM.INDEX_PIP,  LM.INDEX_TIP),
      middle: longFingerScore(lm, LM.MIDDLE_MCP, LM.MIDDLE_PIP, LM.MIDDLE_TIP),
      ring:   longFingerScore(lm, LM.RING_MCP,   LM.RING_PIP,   LM.RING_TIP),
      pinky:  longFingerScore(lm, LM.PINKY_MCP,  LM.PINKY_PIP,  LM.PINKY_TIP)
    };
  }

  function classifyHand(landmarks) {
    if (!landmarks || landmarks.length < 21) {
      return { sign: null, confidence: 0, scores: {}, fingers: null };
    }

    const fingers = analyzeFingers(landmarks);
    const scores = {};
    for (const name of Object.keys(SIGN_TEMPLATES)) {
      scores[name] = scoreSign(fingers, SIGN_TEMPLATES[name]);
    }

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [topName, topScore] = ranked[0];
    const runnerUp = ranked[1] ? ranked[1][1] : 0;

    const accepted =
      topScore >= CONFIG.SIGN_CONFIDENCE_MIN &&
      (topScore - runnerUp) >= CONFIG.SIGN_MARGIN_MIN;

    return {
      sign: accepted ? topName : null,
      confidence: topScore,
      scores,
      fingers
    };
  }

  global.gestureClassifier = {
    CONFIG,
    LM,
    SIGN_TEMPLATES,
    analyzeFingers,
    classifyHand,
    _internals: {
      clamp, vec, len, dot, angleDeg, handScale, geometricMean,
      extScore, longFingerScore, thumbScore, scoreSign
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
