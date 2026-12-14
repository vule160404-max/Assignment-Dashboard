import { useEffect, useRef, useState } from 'react';

interface DocPlacement {
  opacity: string;
  transform: string;
}

interface RewardChipFrame {
  opacity: string;
  transform: string;
}

interface Case1MorphFrame {
  bodyD: string;
  rimD: string;
  toteOpacity: string;
  shackleOpacity: string;
  shackleD: string;
  shackleTransform: string;
  rippleR: string;
  rippleOpacity: string;
  bar1Width: string;
  bar2Width: string;
  docs: [DocPlacement, DocPlacement, DocPlacement];
  rewards: [
    RewardChipFrame,
    RewardChipFrame,
    RewardChipFrame,
    RewardChipFrame,
    RewardChipFrame,
  ];
}

const REWARD_TARGETS = [
  { dx: 0, dy: -142, delay: 0.0 },
  { dx: -152, dy: -108, delay: 0.05 },
  { dx: 152, dy: -108, delay: 0.09 },
  { dx: -164, dy: -38, delay: 0.13 },
  { dx: 164, dy: -38, delay: 0.16 },
] as const;

const REDUCED_MOTION_OPEN_P = 0.74;
const LIVE_ORDERS_MIN = 38;
const LIVE_ORDERS_MAX = 54;

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeInOut(raw: number): number {
  const u = clamp(raw, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function easeOutQuint(raw: number): number {
  const u = clamp(raw, 0, 1);
  return 1 - Math.pow(1 - u, 5);
}

function easeOutBack(raw: number): number {
  const u = clamp(raw, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

function vesselPath(
  cx: number,
  rawYTop: number,
  rawYBot: number,
  rawHwTop: number,
  rawHwBot: number,
  rawRTop: number,
  rawRBot: number,
  lipDip: number,
  ins = 0
): string {
  const yTop = rawYTop + ins;
  const yBot = rawYBot - ins;
  const hwTop = rawHwTop - ins;
  const hwBot = rawHwBot - ins;
  const rTop = Math.max(4, rawRTop - ins);
  const rBot = Math.max(4, rawRBot - ins);
  const sl = (hwTop - hwBot) * 0.1;

  return [
    'M',
    (cx - hwTop + rTop).toFixed(1),
    yTop.toFixed(1),
    'Q',
    cx.toFixed(1),
    (yTop + lipDip).toFixed(1),
    (cx + hwTop - rTop).toFixed(1),
    yTop.toFixed(1),
    'Q',
    (cx + hwTop).toFixed(1),
    yTop.toFixed(1),
    (cx + hwTop - sl).toFixed(1),
    (yTop + rTop).toFixed(1),
    'L',
    (cx + hwBot).toFixed(1),
    (yBot - rBot).toFixed(1),
    'Q',
    (cx + hwBot).toFixed(1),
    yBot.toFixed(1),
    (cx + hwBot - rBot).toFixed(1),
    yBot.toFixed(1),
    'L',
    (cx - hwBot + rBot).toFixed(1),
    yBot.toFixed(1),
    'Q',
    (cx - hwBot).toFixed(1),
    yBot.toFixed(1),
    (cx - hwBot).toFixed(1),
    (yBot - rBot).toFixed(1),
    'L',
    (cx - hwTop + sl).toFixed(1),
    (yTop + rTop).toFixed(1),
    'Q',
    (cx - hwTop).toFixed(1),
    yTop.toFixed(1),
    (cx - hwTop + rTop).toFixed(1),
    yTop.toFixed(1),
    'Z',
  ].join(' ');
}

function computeDocPlacement(
  u: number,
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  rot: number
): DocPlacement {
  if (u <= 0.01 || u >= 0.99) {
    return { opacity: '0', transform: 'translate(280,222) scale(0.85)' };
  }
  const eu = easeInOut(u);
  const x = lerp(sx, ex, eu);
  const y = lerp(sy, ey, eu);
  const op =
    u < 0.16
      ? u / 0.16
      : y > 182
        ? 0.42 * clamp(1 - (u - 0.72) / 0.28, 0, 1)
        : 1;

  return {
    opacity: op.toFixed(2),
    transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${lerp(
      rot,
      0,
      eu
    ).toFixed(1)}) scale(${lerp(0.92, 0.85, eu).toFixed(2)})`,
  };
}

function computeCase1Frame(
  rawP: number,
  nowMs = 0,
  spreadFactor = 1
): Case1MorphFrame {
  const p = ((rawP % 1) + 1) % 1;

  const m =
    p < 0.38
      ? 0
      : p < 0.48
        ? easeInOut((p - 0.38) / 0.1)
        : p < 0.89
          ? 1
          : 1 - easeInOut((p - 0.89) / 0.11);

  const openA =
    p < 0.57
      ? 0
      : p < 0.89
        ? p < 0.64
          ? easeOutBack((p - 0.57) / 0.07)
          : 1
        : 1 - easeInOut((p - 0.89) / 0.11);

  const docP = p < 0.38 ? p / 0.38 : 1;
  const rwP = p >= 0.57 && p < 0.89 ? (p - 0.57) / 0.32 : 0;

  const bodyD = vesselPath(
    280,
    lerp(180, 174, m),
    lerp(324, 326, m),
    lerp(94, 81, m),
    lerp(75, 81, m),
    lerp(12, 34, m),
    lerp(24, 34, m),
    lerp(6.5, 0, m),
    0
  );

  const rimD = vesselPath(
    280,
    lerp(180, 174, m),
    lerp(324, 326, m),
    lerp(94, 81, m),
    lerp(75, 81, m),
    lerp(12, 34, m),
    lerp(24, 34, m),
    lerp(6.5, 0, m),
    1.5
  );

  const tv = clamp(1 - m * 1.35, 0, 1);
  const shOpacity = clamp((m - 0.25) / 0.75, 0, 1);

  const rLeg = lerp(184, 162, clamp(openA, 0, 1));
  const clampedOpen = clamp(openA, 0, 1.15);
  const shackleD = `M 238 194 L 238 134 A 42 42 0 0 1 322 134 L 322 ${rLeg.toFixed(1)}`;
  const shackleTransform = `translate(0,${(-20 * clampedOpen).toFixed(1)}) rotate(${(-11 * clampedOpen).toFixed(1)} 238 174)`;

  let rippleR = 76;
  let rippleOpacity = 0;
  if (p >= 0.43 && p < 0.57) {
    const ripU = (p - 0.43) / 0.14;
    rippleR = lerp(76, 138, easeOutQuint(ripU));
    rippleOpacity = 0.36 * (1 - ripU);
  }

  const docs: [DocPlacement, DocPlacement, DocPlacement] =
    p < 0.42
      ? [
          computeDocPlacement((docP - 0.0) / 0.58, 168, 34, 266, 222, -12),
          computeDocPlacement((docP - 0.18) / 0.58, 280, 20, 280, 226, 3),
          computeDocPlacement((docP - 0.36) / 0.58, 392, 36, 294, 222, 12),
        ]
      : [
          { opacity: '0', transform: 'translate(266,222) scale(0.85)' },
          { opacity: '0', transform: 'translate(280,226) scale(0.85)' },
          { opacity: '0', transform: 'translate(294,222) scale(0.85)' },
        ];

  const fillW = p < 0.38 ? clamp(0.28 + docP * 0.72, 0.28, 1) : 1;

  const rewards = REWARD_TARGETS.map((it, i) => {
    if (rwP <= 0.01) {
      return {
        opacity: '0',
        transform: 'translate(-50%, -50%) scale(0.60)',
      };
    }
    const u = clamp((rwP - it.delay) / (0.6 - it.delay), 0, 1);
    const fade = rwP > 0.8 ? clamp(1 - (rwP - 0.8) / 0.2, 0, 1) : 1;
    const fly = easeOutQuint(u);
    const bob = nowMs > 0 ? Math.sin(nowMs / 460 + i * 1.2) * 2.4 * u : 0;
    const scaleTarget = spreadFactor <= 0.5 ? 0.74 : spreadFactor < 1 ? 0.86 : 1;

    return {
      opacity: (clamp(u * 2.4, 0, 1) * fade).toFixed(2),
      transform: `translate(calc(-50% + ${(it.dx * spreadFactor * fly).toFixed(1)}px), calc(-50% + ${(it.dy * fly + bob - 8).toFixed(1)}px)) scale(${lerp(0.6, scaleTarget, fly).toFixed(2)})`,
    };
  }) as Case1MorphFrame['rewards'];

  return {
    bodyD,
    rimD,
    toteOpacity: tv.toFixed(2),
    shackleOpacity: shOpacity.toFixed(2),
    shackleD,
    shackleTransform,
    rippleR: rippleR.toFixed(1),
    rippleOpacity: rippleOpacity.toFixed(2),
    bar1Width: (96 * fillW).toFixed(1),
    bar2Width: (70 * fillW).toFixed(1),
    docs,
    rewards,
  };
}

function ShieldSealSvg() {
  return (
    <svg viewBox="0 0 18 18" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
      <path
        d="M9 1.75L3 4.25V8.75C3 12.6 5.55 15.65 9 16.5C12.45 15.65 15 12.6 15 8.75V4.25L9 1.75Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 9.1L8.2 10.8L11.6 7.3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PadlockMiniSvg() {
  return (
    <svg viewBox="0 0 18 18" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
      <rect
        x="4"
        y="8"
        width="10"
        height="7.5"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M6.25 8V6C6.25 4.48 7.48 3.25 9 3.25C10.52 3.25 11.75 4.48 11.75 6V8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StarSolidSvg() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5" aria-hidden="true">
      <path d="M8 1.5l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.3l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.5z" />
    </svg>
  );
}

function FiveStarsInlineSvg() {
  return (
    <span className="v4-svg-5stars" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 1.5l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.3l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.5z" />
        </svg>
      ))}
    </span>
  );
}

export function CrystalToteLockHero() {
  const [activeOrders, setActiveOrders] = useState<number>(47);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<SVGPathElement | null>(null);
  const rimRef = useRef<SVGPathElement | null>(null);
  const rearStrapRef = useRef<SVGPathElement | null>(null);
  const mouthRef = useRef<SVGEllipseElement | null>(null);
  const frontStrapRef = useRef<SVGGElement | null>(null);
  const shackleGrpRef = useRef<SVGGElement | null>(null);
  const shackleRef = useRef<SVGPathElement | null>(null);
  const rippleRef = useRef<SVGCircleElement | null>(null);
  const bar1Ref = useRef<SVGRectElement | null>(null);
  const bar2Ref = useRef<SVGRectElement | null>(null);
  const doc1Ref = useRef<SVGGElement | null>(null);
  const doc2Ref = useRef<SVGGElement | null>(null);
  const doc3Ref = useRef<SVGGElement | null>(null);
  const rw1Ref = useRef<HTMLDivElement | null>(null);
  const rw2Ref = useRef<HTMLDivElement | null>(null);
  const rw3Ref = useRef<HTMLDivElement | null>(null);
  const rw4Ref = useRef<HTMLDivElement | null>(null);
  const rw5Ref = useRef<HTMLDivElement | null>(null);

  const initialFrame = computeCase1Frame(REDUCED_MOTION_OPEN_P, 0, 1);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveOrders((prev) => {
        const delta = Math.random() < 0.5 ? -1 : 1;
        const next = prev + delta;
        if (next < LIVE_ORDERS_MIN) return LIVE_ORDERS_MIN + 1;
        if (next > LIVE_ORDERS_MAX) return LIVE_ORDERS_MAX - 1;
        return next;
      });
    }, 9000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const applyFrameToDom = (frame: Case1MorphFrame) => {
      bodyRef.current?.setAttribute('d', frame.bodyD);
      rimRef.current?.setAttribute('d', frame.rimD);
      rearStrapRef.current?.setAttribute('opacity', frame.toteOpacity);
      mouthRef.current?.setAttribute('opacity', frame.toteOpacity);
      frontStrapRef.current?.setAttribute('opacity', frame.toteOpacity);
      shackleGrpRef.current?.setAttribute('opacity', frame.shackleOpacity);
      shackleRef.current?.setAttribute('d', frame.shackleD);
      shackleGrpRef.current?.setAttribute('transform', frame.shackleTransform);
      rippleRef.current?.setAttribute('r', frame.rippleR);
      rippleRef.current?.setAttribute('opacity', frame.rippleOpacity);
      bar1Ref.current?.setAttribute('width', frame.bar1Width);
      bar2Ref.current?.setAttribute('width', frame.bar2Width);

      const docRefs = [doc1Ref.current, doc2Ref.current, doc3Ref.current];
      docRefs.forEach((el, idx) => {
        if (!el) return;
        el.setAttribute('opacity', frame.docs[idx].opacity);
        el.setAttribute('transform', frame.docs[idx].transform);
      });

      const rwRefs = [
        rw1Ref.current,
        rw2Ref.current,
        rw3Ref.current,
        rw4Ref.current,
        rw5Ref.current,
      ];
      rwRefs.forEach((el, idx) => {
        if (!el) return;
        el.style.opacity = frame.rewards[idx].opacity;
        el.style.transform = frame.rewards[idx].transform;
      });
    };

    const getSpreadFactor = () => {
      if (typeof window === 'undefined') return 1;
      if (window.innerWidth < 480) return 0.46;
      return window.innerWidth < 560 ? 0.56 : 1;
    };

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let prefersReduced = motionQuery.matches;
    let inViewport = true;
    let rafId: number | null = null;
    const t0 = performance.now();

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const renderStatic = () => {
      applyFrameToDom(
        computeCase1Frame(REDUCED_MOTION_OPEN_P, 0, getSpreadFactor())
      );
    };

    const tick = (now: number) => {
      if (prefersReduced || !inViewport) {
        rafId = null;
        return;
      }
      const p = ((now - t0) % 8000) / 8000;
      applyFrameToDom(computeCase1Frame(p, now, getSpreadFactor()));
      rafId = requestAnimationFrame(tick);
    };

    const syncPlayback = () => {
      stopLoop();
      if (prefersReduced) {
        renderStatic();
        return;
      }
      if (inViewport) {
        rafId = requestAnimationFrame(tick);
      }
    };

    let observer: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          inViewport = entry.isIntersecting;
          syncPlayback();
        },
        { threshold: 0.05 }
      );
      observer.observe(stageEl);
    }

    const handleMotionChange = (event: MediaQueryListEvent) => {
      prefersReduced = event.matches;
      syncPlayback();
    };

    const handleResize = () => {
      if (prefersReduced) renderStatic();
    };

    motionQuery.addEventListener('change', handleMotionChange);
    window.addEventListener('resize', handleResize);
    syncPlayback();

    return () => {
      stopLoop();
      observer?.disconnect();
      motionQuery.removeEventListener('change', handleMotionChange);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <div className="hero-reveal hero-delay-2">
      <div className="v4-quiet-pill-row">
        <div className="v4-quiet-pill">
          <span className="v4-quiet-ic" aria-hidden="true">
            <ShieldSealSvg />
          </span>
          <span className="v4-quiet-pill-text">
            THẠC SĨ CHUYÊN NGÀNH ·{' '}
            <strong>{activeOrders} BÀI ĐANG HƯỚNG DẪN</strong> - CHỈ TỪ{' '}
            <strong>200K</strong>
          </span>
          <span className="v4-quiet-ic" aria-hidden="true">
            <PadlockMiniSvg />
          </span>
        </div>
      </div>

      <div className="v4-c1-host">
        <div className="v4-c1-stage" ref={stageRef}>
          <svg
            className="v4-c1-svg"
            viewBox="0 0 560 380"
            fill="none"
            role="img"
            aria-label="Giỏ học thuật pha lê nhận đề bài biến hình thành Ổ khóa bảo mật mở ra điểm HD 85+, báo cáo Turnitin 0% AI và đánh giá 5 sao"
          >
            <defs>
              <radialGradient id="v4C1Halo" cx="50%" cy="54%" r="48%">
                <stop offset="0%" stopColor="#12489B" stopOpacity="0.13" />
                <stop offset="60%" stopColor="#2447E5" stopOpacity="0.03" />
                <stop offset="100%" stopColor="#2447E5" stopOpacity="0" />
              </radialGradient>
              <linearGradient
                id="v4C1Glass"
                x1="195"
                y1="170"
                x2="365"
                y2="330"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.94" />
                <stop offset="60%" stopColor="#F2F6FF" stopOpacity="0.89" />
                <stop offset="100%" stopColor="#E5EEFE" stopOpacity="0.86" />
              </linearGradient>
              <linearGradient
                id="v4C1Mouth"
                x1="280"
                y1="168"
                x2="280"
                y2="194"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#B9CCF9" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#6B8AF2" stopOpacity="0.3" />
              </linearGradient>
              <clipPath id="v4C1Clip">
                <path d="M 80 0 H 480 V 181 L 356 322 H 204 L 80 181 Z" />
              </clipPath>
            </defs>

            <circle cx="280" cy="234" r="146" fill="url(#v4C1Halo)" />
            <ellipse
              cx="280"
              cy="348"
              rx="70"
              ry="8"
              fill="#0D2259"
              fillOpacity="0.07"
            />
            <circle
              ref={rippleRef}
              cx="280"
              cy="248"
              r={initialFrame.rippleR}
              stroke="#2447E5"
              strokeWidth="1.1"
              opacity={initialFrame.rippleOpacity}
            />

            <path
              ref={rearStrapRef}
              d="M 242 178 C 242 108, 318 108, 318 178"
              stroke="#B6CAFA"
              strokeWidth="4.5"
              strokeLinecap="round"
              opacity={initialFrame.toteOpacity}
            />
            <ellipse
              ref={mouthRef}
              cx="280"
              cy="180"
              rx="88"
              ry="10.5"
              fill="url(#v4C1Mouth)"
              stroke="#C6D6FB"
              strokeWidth="1"
              opacity={initialFrame.toteOpacity}
            />

            <g clipPath="url(#v4C1Clip)">
              <g
                ref={doc1Ref}
                opacity={initialFrame.docs[0].opacity}
                transform={initialFrame.docs[0].transform}
              >
                <rect
                  x="-25"
                  y="-31"
                  width="50"
                  height="62"
                  rx="8"
                  fill="#FFFFFF"
                  stroke="#CAD8FA"
                  strokeWidth="1.2"
                />
                <rect
                  x="-18"
                  y="-22"
                  width="22"
                  height="5"
                  rx="2.5"
                  fill="#EEF2FC"
                />
                <line
                  x1="-18"
                  y1="-10"
                  x2="18"
                  y2="-10"
                  stroke="#12489B"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <line
                  x1="-18"
                  y1="-2"
                  x2="14"
                  y2="-2"
                  stroke="#93AFFA"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
                <text
                  x="-18"
                  y="19"
                  fill="#12489B"
                  fontSize="8.5"
                  fontWeight="700"
                >
                  Tiểu luận
                </text>
              </g>

              <g
                ref={doc2Ref}
                opacity={initialFrame.docs[1].opacity}
                transform={initialFrame.docs[1].transform}
              >
                <rect
                  x="-27"
                  y="-32"
                  width="54"
                  height="64"
                  rx="8.5"
                  fill="#FFFFFF"
                  stroke="#BFD0FA"
                  strokeWidth="1.2"
                />
                <rect
                  x="-19"
                  y="-22"
                  width="38"
                  height="21"
                  rx="4"
                  fill="#F2F6FF"
                />
                <line
                  x1="-9"
                  y1="-6"
                  x2="-9"
                  y2="-12"
                  stroke="#12489B"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <line
                  x1="0"
                  y1="-6"
                  x2="0"
                  y2="-16"
                  stroke="#12489B"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <line
                  x1="9"
                  y1="-6"
                  x2="9"
                  y2="-19"
                  stroke="#12489B"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <text
                  x="-18"
                  y="21"
                  fill="#12489B"
                  fontSize="8.5"
                  fontWeight="700"
                >
                  Slide 200k
                </text>
              </g>

              <g
                ref={doc3Ref}
                opacity={initialFrame.docs[2].opacity}
                transform={initialFrame.docs[2].transform}
              >
                <rect
                  x="-25"
                  y="-31"
                  width="50"
                  height="62"
                  rx="8"
                  fill="#FFFFFF"
                  stroke="#CAD8FA"
                  strokeWidth="1.2"
                />
                <polyline
                  points="-16,-6 -6,-15 4,-9 15,-20"
                  fill="none"
                  stroke="#12489B"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <line
                  x1="-17"
                  y1="5"
                  x2="14"
                  y2="5"
                  stroke="#93AFFA"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
                <text
                  x="-17"
                  y="20"
                  fill="#12489B"
                  fontSize="8.5"
                  fontWeight="700"
                >
                  SPSS · Code
                </text>
              </g>
            </g>

            <g
              ref={shackleGrpRef}
              opacity={initialFrame.shackleOpacity}
              transform={initialFrame.shackleTransform}
            >
              <path
                ref={shackleRef}
                d={initialFrame.shackleD}
                stroke="#9BB4FA"
                strokeWidth="9.5"
                strokeLinecap="round"
              />
            </g>

            <path
              ref={bodyRef}
              d={initialFrame.bodyD}
              fill="url(#v4C1Glass)"
              stroke="#CFDDFB"
              strokeWidth="1.4"
            />
            <path
              ref={rimRef}
              d={initialFrame.rimD}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1.6"
              opacity="0.85"
            />

            <g ref={frontStrapRef} opacity={initialFrame.toteOpacity}>
              <circle
                cx="236"
                cy="196"
                r="3.8"
                fill="#FFFFFF"
                stroke="#98B2FA"
                strokeWidth="1.8"
              />
              <circle
                cx="324"
                cy="196"
                r="3.8"
                fill="#FFFFFF"
                stroke="#98B2FA"
                strokeWidth="1.8"
              />
              <path
                d="M 236 196 C 236 106, 324 106, 324 196"
                stroke="#98B2FA"
                strokeWidth="5.2"
                strokeLinecap="round"
              />
            </g>

            <rect x="259" y="218" width="42" height="42" rx="13" fill="#12489B" />
            <path
              d="M 280 232.5 L 276.2 243.5 H 278.7 L 280 239.8 L 281.3 243.5 H 283.8 L 280 232.5 Z"
              fill="#FFFFFF"
            />
            <rect
              x="232"
              y="276"
              width="96"
              height="5"
              rx="2.5"
              fill="#E3EBFC"
            />
            <rect
              ref={bar1Ref}
              x="232"
              y="276"
              width={initialFrame.bar1Width}
              height="5"
              rx="2.5"
              fill="#12489B"
            />
            <rect
              x="232"
              y="287"
              width="96"
              height="5"
              rx="2.5"
              fill="#E6EEFC"
            />
            <rect
              ref={bar2Ref}
              x="232"
              y="287"
              width={initialFrame.bar2Width}
              height="5"
              rx="2.5"
              fill="#6384F8"
            />
          </svg>

          <div className="v4-c1-rewards" aria-hidden="true">
            <div
              ref={rw1Ref}
              className="v4-porcelain-chip is-hero-grade"
              style={{
                opacity: initialFrame.rewards[0].opacity,
                transform: initialFrame.rewards[0].transform,
              }}
            >
              <span className="v4-p-badge-a">A+</span>
              <div>
                <div className="v4-p-title">Điểm HD · 85+</div>
                <div className="v4-p-sub">Chuẩn Rubric ĐH</div>
              </div>
            </div>

            <div
              ref={rw2Ref}
              className="v4-porcelain-chip"
              style={{
                opacity: initialFrame.rewards[1].opacity,
                transform: initialFrame.rewards[1].transform,
              }}
            >
              <span className="v4-p-badge-money">
                <ShieldSealSvg />
              </span>
              <div>
                <div className="v4-p-title v4-p-title-emerald">0% Dấu vết AI</div>
                <div className="v4-p-sub">Báo cáo Turnitin</div>
              </div>
            </div>

            <div
              ref={rw3Ref}
              className="v4-porcelain-chip"
              style={{
                opacity: initialFrame.rewards[2].opacity,
                transform: initialFrame.rewards[2].transform,
              }}
            >
              <span className="v4-p-badge-star">
                <StarSolidSvg />
              </span>
              <div>
                <div className="v4-p-title">
                  <span>5.0</span>
                  <FiveStarsInlineSvg />
                </div>
                <div className="v4-p-sub">Đánh giá xuất sắc</div>
              </div>
            </div>

            <div
              ref={rw4Ref}
              className="v4-porcelain-chip"
              style={{
                opacity: initialFrame.rewards[3].opacity,
                transform: initialFrame.rewards[3].transform,
              }}
            >
              <span className="v4-p-badge-soft">15p</span>
              <div>
                <div className="v4-p-title">Báo giá cố định</div>
                <div className="v4-p-sub">Xem nháp mới trả phí</div>
              </div>
            </div>

            <div
              ref={rw5Ref}
              className="v4-porcelain-chip"
              style={{
                opacity: initialFrame.rewards[4].opacity,
                transform: initialFrame.rewards[4].transform,
              }}
            >
              <span className="v4-p-badge-soft">
                <PadlockMiniSvg />
              </span>
              <div>
                <div className="v4-p-title">Ẩn danh Passcode</div>
                <div className="v4-p-sub">Không lưu kho trường</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
