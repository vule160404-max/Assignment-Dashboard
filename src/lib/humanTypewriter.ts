/**
 * Unified Realistic Human-Typing Engine
 * -------------------------------------
 * Produces organic, human-like keystroke rhythms (burst fluency, shift/symbol delays,
 * natural punctuation & paragraph breaths, rare micro-hesitations, and adaptive pacing
 * for long academic passages) with zero dependencies and strict reduced-motion support.
 */

export type TypingSpeedPreset = 'cinematic' | 'natural' | 'fast' | 'instant';

export interface TypingSpeedOption {
  value: TypingSpeedPreset;
  label: string;
  shortLabel: string;
  description: string;
}

export const TYPING_SPEED_OPTIONS: TypingSpeedOption[] = [
  {
    value: 'natural',
    label: 'Gõ tự nhiên (Người viết)',
    shortLabel: 'Tự nhiên',
    description: 'Nhịp gõ chân thực như người đánh máy, dừng nhẹ ở dấu phẩy và hết câu.',
  },
  {
    value: 'cinematic',
    label: 'Gõ chậm (Trình chiếu / Quay video)',
    shortLabel: 'Quay video',
    description: 'Nhịp gõ thong thả rõ từng chữ, tối ưu khi quay màn hình hoặc trình chiếu.',
  },
  {
    value: 'fast',
    label: 'Gõ nhanh (Mượt)',
    shortLabel: 'Nhanh',
    description: 'Hiệu ứng chạy chữ nhanh gọn, phù hợp khi xử lý bài dài.',
  },
  {
    value: 'instant',
    label: 'Tức thì (Tắt chạy chữ)',
    shortLabel: 'Tức thì',
    description: 'Hiển thị văn bản ngay lập tức không chờ hiệu ứng gõ.',
  },
];

const SAVED_TYPING_SPEED_KEY = 'assigntrack_human_typing_speed_v1';

export function isValidTypingSpeed(value: unknown): value is TypingSpeedPreset {
  return (
    value === 'cinematic' ||
    value === 'natural' ||
    value === 'fast' ||
    value === 'instant'
  );
}

export function loadSavedTypingSpeed(
  fallback: TypingSpeedPreset = 'natural'
): TypingSpeedPreset {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(SAVED_TYPING_SPEED_KEY);
    if (isValidTypingSpeed(raw)) return raw;
  } catch {
    // Ignore storage restriction
  }
  return fallback;
}

export function saveTypingSpeed(speed: TypingSpeedPreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SAVED_TYPING_SPEED_KEY, speed);
  } catch {
    // Ignore storage restriction
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

interface PresetTimingProfile {
  baseCharMs: number;
  minCharMs: number;
  maxTargetDurationMs: number;
  maxCharsPerTick: number;
  eraseDurationMs: number;
}

const PRESET_PROFILES: Record<Exclude<TypingSpeedPreset, 'instant'>, PresetTimingProfile> = {
  cinematic: {
    baseCharMs: 42,
    minCharMs: 14,
    maxTargetDurationMs: 16500,
    maxCharsPerTick: 2,
    eraseDurationMs: 320,
  },
  natural: {
    baseCharMs: 26,
    minCharMs: 7,
    maxTargetDurationMs: 8500,
    maxCharsPerTick: 3,
    eraseDurationMs: 210,
  },
  fast: {
    baseCharMs: 11,
    minCharMs: 4,
    maxTargetDurationMs: 2800,
    maxCharsPerTick: 6,
    eraseDurationMs: 110,
  },
};

const FAST_HOME_ROW_CHARS = new Set([
  ' ',
  'a',
  's',
  'd',
  'f',
  'j',
  'k',
  'l',
  'e',
  't',
  'i',
  'o',
  'n',
  'r',
]);

/** Deterministic fast hash in [0, 1) so cadence is organic without Math.random unpredictability in tests */
function seededUnitNoise(index: number, seed: number): number {
  let x = Math.imul(index + 1, 374761393) ^ Math.imul(seed + 17, 668265263);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

/**
 * Computes an adaptive pace multiplier & burst step size so short sentences type
 * character-by-character at pure human speed while 500-word essay sections still
 * finish inside a comfortable duration without feeling robotic.
 */
export function resolveAdaptiveTypingPacing(
  remainingChars: number,
  speed: TypingSpeedPreset
): { paceScale: number; baseStepChars: number; eraseDurationMs: number } {
  if (speed === 'instant' || remainingChars <= 0) {
    return { paceScale: 0, baseStepChars: Math.max(1, remainingChars), eraseDurationMs: 0 };
  }

  const profile = PRESET_PROFILES[speed];
  // Rough unscaled estimate including ~1.28x overhead for punctuation/thought pauses
  const rawEstimatedMs = remainingChars * profile.baseCharMs * 1.28;
  if (rawEstimatedMs <= profile.maxTargetDurationMs) {
    return {
      paceScale: 1,
      baseStepChars: 1,
      eraseDurationMs: profile.eraseDurationMs,
    };
  }

  const compressionRatio = profile.maxTargetDurationMs / rawEstimatedMs;
  const minRatioByFrame = profile.minCharMs / profile.baseCharMs;

  if (compressionRatio >= minRatioByFrame) {
    return {
      paceScale: compressionRatio,
      baseStepChars: 1,
      eraseDurationMs: profile.eraseDurationMs,
    };
  }

  const neededCharsPerTick = Math.ceil(minRatioByFrame / Math.max(compressionRatio, 0.01));
  const clampedStep = Math.max(1, Math.min(profile.maxCharsPerTick, neededCharsPerTick));
  const adjustedScale = Math.max(
    0.16,
    Math.min(1, compressionRatio * clampedStep)
  );

  return {
    paceScale: adjustedScale,
    baseStepChars: clampedStep,
    eraseDurationMs: profile.eraseDurationMs,
  };
}

/**
 * Computes the realistic human keystroke delay (ms) AFTER typing character at `charIndex`.
 * Captures:
 * - Natural burst rhythm (sine fluency wave + micro-jitter)
 * - Fast double-taps (`ll`, `ss`, `ee`) and home-row characters
 * - Slight Shift/reach delay for uppercase, digits, parentheses, and accented glyphs
 * - Clause breath (`,`, `;`, `:`), citation open `(`, sentence-end breath (`.`, `!`, `?`),
 *   and paragraph newline pause (`\n`)
 * - Occasional brief micro-hesitation at word starts (~2% chance)
 */
export function computeHumanKeystrokeDelayMs(
  text: string,
  charIndex: number,
  speed: TypingSpeedPreset,
  options?: {
    paceScale?: number;
    seed?: number;
  }
): number {
  if (speed === 'instant') return 0;
  const profile = PRESET_PROFILES[speed];
  const paceScale = options?.paceScale ?? 1;
  const seed = options?.seed ?? 42;
  const ch = text[charIndex] || '';
  const prevCh = charIndex > 0 ? text[charIndex - 1] : '';
  const nextCh = charIndex + 1 < text.length ? text[charIndex + 1] : '';

  const noise = seededUnitNoise(charIndex, seed);
  // Smooth burst-and-settle fluency wave (humans speed up mid-phrase, ease slightly across words)
  const fluencyWave =
    1 + 0.14 * Math.sin(charIndex * 0.27 + seed * 0.13) + (noise - 0.5) * 0.36;

  let multiplier = fluencyWave;

  // 1. Character physical reach / rhythm
  if (ch === prevCh && /[a-zA-Z]/.test(ch)) {
    // Quick repeated-key double tap
    multiplier *= 0.66;
  } else if (FAST_HOME_ROW_CHARS.has(ch)) {
    multiplier *= 0.84;
  } else if (/[A-Z]/.test(ch)) {
    // Shift key chord
    multiplier *= 1.24;
  } else if (/[0-9%$@#&*=+]/.test(ch)) {
    // Top number row reach
    multiplier *= 1.32;
  } else if (ch.charCodeAt(0) > 127) {
    // Vietnamese/diacritic or typographic symbol composition
    multiplier *= 1.12;
  }

  let delay = profile.baseCharMs * multiplier * paceScale;

  // 2. Natural punctuation & structural pauses
  const isSentenceEnd =
    (ch === '.' || ch === '!' || ch === '?') &&
    (!nextCh || nextCh === ' ' || nextCh === '\n' || nextCh === '"' || nextCh === ')' || nextCh === '”');

  if (ch === '\n') {
    const isParagraphBreak = nextCh === '\n' || prevCh === '\n';
    delay += (isParagraphBreak ? 6.8 : 4.2) * profile.baseCharMs * Math.max(0.45, paceScale);
  } else if (isSentenceEnd) {
    // Natural breath after finishing a sentence
    delay += (5.2 + noise * 2.2) * profile.baseCharMs * Math.max(0.42, paceScale);
  } else if (ch === ',' || ch === ';' || ch === ':') {
    // Brief clause pause
    delay += (2.8 + noise * 1.4) * profile.baseCharMs * Math.max(0.45, paceScale);
  } else if (ch === '(' || ch === '—' || ch === '–') {
    // Slight hesitation when inserting parenthetical citation or dash
    delay += (2.2 + noise * 0.9) * profile.baseCharMs * Math.max(0.45, paceScale);
  } else if (ch === ' ' && nextCh && nextCh !== ' ') {
    // Rare natural micro-hesitation (~2.4% of word starts) as if choosing the next word
    const wordNoise = seededUnitNoise(charIndex * 7 + 3, seed + 101);
    if (wordNoise > 0.976) {
      delay += (3.8 + (wordNoise - 0.976) * 80) * profile.baseCharMs * Math.max(0.4, paceScale);
    }
  }

  return Math.max(profile.minCharMs * Math.min(1, paceScale + 0.25), Math.round(delay));
}

/**
 * Estimates total duration (ms) for animating `text` starting from `startFrom`
 * (including optional erase beat). Useful for playback timeouts & progress telemetry.
 */
export function estimateHumanTypingDurationMs(
  text: string,
  speed: TypingSpeedPreset,
  options?: { startFrom?: number; hasErasePhase?: boolean }
): number {
  if (speed === 'instant' || prefersReducedMotion()) return 0;
  const startFrom = Math.max(0, Math.min(text.length, options?.startFrom ?? 0));
  const remaining = text.length - startFrom;
  if (remaining <= 0) return 0;

  const { paceScale, baseStepChars, eraseDurationMs } = resolveAdaptiveTypingPacing(
    remaining,
    speed
  );
  const profile = PRESET_PROFILES[speed];
  const approxTicks = Math.ceil(remaining / baseStepChars);
  // Sample punctuation density for a close duration bound
  const slice = text.slice(startFrom);
  const sentenceBreaks = (slice.match(/[.!?](?:\s|$)/g) || []).length;
  const clauseBreaks = (slice.match(/[,;:(\n]/g) || []).length;

  const baseMs = approxTicks * profile.baseCharMs * paceScale;
  const pauseMs =
    (sentenceBreaks * 6.0 + clauseBreaks * 3.1) *
    profile.baseCharMs *
    Math.max(0.42, paceScale);

  return Math.round(
    (options?.hasErasePhase ? eraseDurationMs : 0) + baseMs + pauseMs
  );
}

/**
 * Finds the longest shared prefix length between two strings so continuation/patch
 * typing animations resume cleanly right at the edited point instead of restarting from 0.
 */
export function computeCommonPrefixLength(prevText: string, nextText: string): number {
  if (!prevText || !nextText) return 0;
  const limit = Math.min(prevText.length, nextText.length);
  let i = 0;
  while (i < limit && prevText.charCodeAt(i) === nextText.charCodeAt(i)) {
    i += 1;
  }
  // Snap back to a clean word boundary when diverging mid-word so the newly typed word looks natural
  if (i > 0 && i < limit && !/\s/.test(nextText[i - 1])) {
    const lastSpace = nextText.lastIndexOf(' ', i - 1);
    const lastNl = nextText.lastIndexOf('\n', i - 1);
    const boundary = Math.max(lastSpace, lastNl);
    if (boundary >= 0 && i - boundary <= 28) {
      return boundary + 1;
    }
  }
  return i;
}

/**
 * Computes a clean numeric seed from any string so different paragraphs have
 * unique yet natural typing cadences.
 */
export function hashStringSeed(input: string): number {
  let h = 5381;
  const len = Math.min(input.length, 96);
  for (let i = 0; i < len; i += 1) {
    h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 9973;
}
