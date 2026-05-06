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

  global.gestureClassifier = {
    CONFIG,
    LM,
    _internals: { clamp, vec, len, dot, angleDeg, handScale, geometricMean }
  };
})(typeof window !== 'undefined' ? window : globalThis);
