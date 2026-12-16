import { useEffect, useRef } from 'react';
import {
  TypingSpeedPreset,
  computeHumanKeystrokeDelayMs,
  hashStringSeed,
  prefersReducedMotion,
  resolveAdaptiveTypingPacing,
} from '../../lib/humanTypewriter';

export type HumanCaretTone = 'sapphire' | 'emerald' | 'ink';

export interface HumanTypewriterTextProps {
  /** Final, complete text that will be revealed (never mutates parent stored data). */
  text: string;
  /** When false, renders the full `text` statically with zero timers. */
  active?: boolean;
  /** Typing cadence speed preset. */
  speed?: TypingSpeedPreset;
  /** Character offset already visible before typing starts (ideal for continuations/patches). */
  startFrom?: number;
  /**
   * Optional previous text to briefly show selected and sweep-clear before typing `text`
   * (simulates selecting old text in Word -> Backspace -> typing humanized replacement).
   */
  eraseFromText?: string;
  /** Show untyped remainder as faint ghost text (#CBD5E1) for zero layout shift. */
  showFaintGhost?: boolean;
  /** Color tone of the live hairline caret. */
  caretTone?: HumanCaretTone;
  /** Keep the live caret gently scrolled into view while typing long passages. */
  autoScroll?: boolean;
  /** Increment to force-complete immediately (e.g. user clicked "Hiện ngay"). */
  skipNonce?: number;
  /** Keep the blinking caret alive when reaching the end of a partial chunk while more text is still streaming. */
  isStreaming?: boolean;
  /** Optional wrapper class name. */
  className?: string;
  /** Fires once when typing finishes (or immediately on instant/reduced-motion/skip). */
  onComplete?: () => void;
}

const CARET_TONE_CLASS: Record<HumanCaretTone, string> = {
  sapphire: 'human-caret-sapphire',
  emerald: 'human-caret-emerald',
  ink: 'human-caret-ink',
};

/**
 * High-performance live human-typing text renderer.
 * Mutates DOM `textContent` directly inside `requestAnimationFrame` so large Word/A4
 * documents stay at 0 React re-renders per character and smooth 60/120fps.
 * Also preserves live typing position when `text` grows via streaming continuation passes.
 */
export function HumanTypewriterText({
  text,
  active = true,
  speed = 'natural',
  startFrom = 0,
  eraseFromText,
  showFaintGhost = false,
  caretTone = 'sapphire',
  autoScroll = false,
  skipNonce = 0,
  isStreaming = false,
  className,
  onComplete,
}: HumanTypewriterTextProps) {
  const typedSpanRef = useRef<HTMLSpanElement | null>(null);
  const ghostSpanRef = useRef<HTMLSpanElement | null>(null);
  const eraseSpanRef = useRef<HTMLSpanElement | null>(null);
  const caretSpanRef = useRef<HTMLSpanElement | null>(null);
  const displayedTextRef = useRef<string>('');
  const isStreamingRef = useRef<boolean>(isStreaming);
  isStreamingRef.current = isStreaming;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const isInstant = !active || speed === 'instant' || prefersReducedMotion();
  const initialIndex = isInstant
    ? text.length
    : Math.max(0, Math.min(text.length, startFrom));

  useEffect(() => {
    const typedEl = typedSpanRef.current;
    const ghostEl = ghostSpanRef.current;
    const eraseEl = eraseSpanRef.current;
    const caretEl = caretSpanRef.current;
    if (!typedEl) return;

    const finishImmediately = (notify: boolean) => {
      typedEl.textContent = text;
      displayedTextRef.current = text;
      if (ghostEl) ghostEl.textContent = '';
      if (eraseEl) {
        eraseEl.textContent = '';
        eraseEl.style.display = 'none';
      }
      if (caretEl) {
        caretEl.style.display = 'none';
        caretEl.classList.remove('human-caret-idle');
      }
      if (notify) {
        onCompleteRef.current?.();
      }
    };

    if (!active) {
      finishImmediately(false);
      return;
    }

    if (speed === 'instant' || prefersReducedMotion() || skipNonce > 0) {
      finishImmediately(true);
      return;
    }

    // If `text` grew via a continuation append while mid-typing, seamlessly continue from
    // whatever prefix is already visibly typed instead of restarting or snapping backwards!
    const prevDisplayed = displayedTextRef.current;
    const canContinueSeamless =
      prevDisplayed.length > 0 &&
      prevDisplayed.length <= text.length &&
      text.startsWith(prevDisplayed);

    const safeStart = canContinueSeamless
      ? prevDisplayed.length
      : Math.max(0, Math.min(text.length, startFrom));

    if (safeStart >= text.length) {
      if (isStreamingRef.current) {
        typedEl.textContent = text;
        displayedTextRef.current = text;
        if (ghostEl) ghostEl.textContent = '';
        if (caretEl) {
          caretEl.style.display = 'inline-block';
          caretEl.classList.add('human-caret-idle');
        }
        return;
      }
      finishImmediately(true);
      return;
    }

    const remaining = text.length - safeStart;
    const { paceScale, baseStepChars, eraseDurationMs } =
      resolveAdaptiveTypingPacing(remaining, speed);
    const seed = hashStringSeed(text);

    const hasErasePhase =
      !canContinueSeamless &&
      Boolean(eraseFromText) &&
      eraseFromText!.length > 0 &&
      safeStart === 0 &&
      eraseDurationMs > 0;

    let cancelled = false;
    let rafId: number | null = null;
    let cursor = safeStart;
    let lastTimestamp: number | null = null;
    let lastScrollAt = 0;

    // Phase state: brief select-and-clear of original text before human typing begins
    let phase: 'erasing' | 'typing' = hasErasePhase ? 'erasing' : 'typing';
    const eraseSource = hasErasePhase ? eraseFromText! : '';
    let eraseElapsed = 0;
    let nextKeystrokeWaitMs = 0;

    // Initialize DOM nodes cleanly
    if (phase === 'erasing') {
      typedEl.textContent = '';
      displayedTextRef.current = '';
      if (ghostEl) ghostEl.textContent = '';
      if (eraseEl) {
        eraseEl.style.display = 'inline';
        eraseEl.textContent = eraseSource;
      }
      if (caretEl) {
        caretEl.style.display = 'inline-block';
        caretEl.classList.remove('human-caret-idle');
      }
    } else {
      const initialSlice = text.slice(0, safeStart);
      typedEl.textContent = initialSlice;
      displayedTextRef.current = initialSlice;
      if (ghostEl) {
        ghostEl.textContent = showFaintGhost ? text.slice(safeStart) : '';
      }
      if (eraseEl) {
        eraseEl.textContent = '';
        eraseEl.style.display = 'none';
      }
      if (caretEl) {
        caretEl.style.display = 'inline-block';
        caretEl.classList.remove('human-caret-idle');
      }
    }

    const maybeScrollCaret = (now: number) => {
      if (!autoScroll || !caretEl || now - lastScrollAt < 520) return;
      const rect = caretEl.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      if (rect.bottom > vh - 110 || rect.top < 95) {
        lastScrollAt = now;
        caretEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    const tick = (now: number) => {
      if (cancelled) return;
      const dt =
        lastTimestamp === null
          ? 16
          : Math.min(120, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;

      if (phase === 'erasing') {
        eraseElapsed += dt;
        const holdPortion = Math.min(110, eraseDurationMs * 0.42);
        if (eraseElapsed >= eraseDurationMs) {
          phase = 'typing';
          if (eraseEl) {
            eraseEl.textContent = '';
            eraseEl.style.display = 'none';
          }
          if (ghostEl && showFaintGhost) {
            ghostEl.textContent = text;
          }
          nextKeystrokeWaitMs = 55;
        } else if (eraseEl && eraseElapsed > holdPortion) {
          // Crisp Word-style backspace sweep from the end
          const eraseProgress =
            (eraseElapsed - holdPortion) / Math.max(1, eraseDurationMs - holdPortion);
          const eased = eraseProgress * eraseProgress;
          const keepLen = Math.max(0, Math.round(eraseSource.length * (1 - eased)));
          eraseEl.textContent = eraseSource.slice(0, keepLen);
        }
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      nextKeystrokeWaitMs -= dt;

      if (nextKeystrokeWaitMs <= 0 && cursor < text.length) {
        let advanced = 0;
        let lastDelay = 0;

        while (nextKeystrokeWaitMs <= 0 && cursor < text.length && advanced < 14) {
          const step = Math.min(baseStepChars, text.length - cursor);
          // Stop cleanly right on sentence-ending punctuation or newline so pauses always land
          let actualStep = 1;
          if (step > 1) {
            for (let k = 0; k < step; k += 1) {
              const ch = text[cursor + k];
              actualStep = k + 1;
              if (ch === '.' || ch === '!' || ch === '?' || ch === ',' || ch === '\n') {
                break;
              }
            }
          }
          const landedIdx = cursor + actualStep - 1;
          cursor += actualStep;
          advanced += actualStep;
          lastDelay = computeHumanKeystrokeDelayMs(text, landedIdx, speed, {
            paceScale,
            seed,
          });
          nextKeystrokeWaitMs += lastDelay;
        }

        const nextSlice = text.slice(0, cursor);
        typedEl.textContent = nextSlice;
        displayedTextRef.current = nextSlice;
        if (ghostEl && showFaintGhost) {
          ghostEl.textContent = text.slice(cursor);
        }

        // Solid caret while actively typing, gentle blink during natural punctuation pauses
        if (caretEl) {
          if (lastDelay >= 135) {
            caretEl.classList.add('human-caret-idle');
          } else {
            caretEl.classList.remove('human-caret-idle');
          }
        }

        maybeScrollCaret(now);
      }

      if (cursor >= text.length) {
        if (ghostEl) ghostEl.textContent = '';
        if (caretEl) {
          if (isStreamingRef.current) {
            caretEl.classList.add('human-caret-idle');
          } else {
            caretEl.style.display = 'none';
            caretEl.classList.remove('human-caret-idle');
          }
        }
        if (!isStreamingRef.current) {
          onCompleteRef.current?.();
        }
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [active, text, speed, startFrom, eraseFromText, showFaintGhost, autoScroll, skipNonce, isStreaming]);

  const safeDisplayed =
    !isInstant &&
    displayedTextRef.current.length > 0 &&
    text.startsWith(displayedTextRef.current)
      ? displayedTextRef.current
      : text.slice(0, initialIndex);

  return (
    <span className={className}>
      <span
        ref={eraseSpanRef}
        style={{ display: 'none' }}
        className="bg-blue-200/70 text-slate-500 line-through decoration-blue-500/50 rounded-xs"
      />
      <span ref={typedSpanRef}>{safeDisplayed}</span>
      <span
        ref={caretSpanRef}
        aria-hidden="true"
        style={{
          display:
            isInstant || (!isStreaming && safeDisplayed.length >= text.length)
              ? 'none'
              : 'inline-block',
        }}
        className={`human-caret ${CARET_TONE_CLASS[caretTone]}`}
      />
      {showFaintGhost && (
        <span ref={ghostSpanRef} className="text-[#CBD5E1] select-none">
          {isInstant ? '' : text.slice(safeDisplayed.length)}
        </span>
      )}
    </span>
  );
}
