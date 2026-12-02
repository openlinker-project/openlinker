/**
 * Dashboard Glow
 *
 * The brand light behind the signed-in app, the quiet sibling of the login glow
 * (#4029): the same two accent orbs that breathe slowly out of step, but dimmer,
 * because a dense page needs less light than a form. It floats in two ways:
 *
 *   - on every page change the orbs drift to a new place nearby
 *     (`pickGlowSpots`), slowly, so it reads as the light settling;
 *   - with a mouse, the orbs lean a little towards and away from the pointer,
 *     in opposite directions, so the two read as layers at different depths.
 *
 * Four layers per orb (see the CSS), and every one of them moves only by
 * transform, so nothing here costs a layout:
 *   __lean   the size of the viewport, translated to the page's spot;
 *   __drift  the size of the viewport, translated by the pointer;
 *   __pos    pins the orb's centre to the top-left corner;
 *   __orb    breathes (CSS keyframes): two breaths after each page change,
 *            then still, so an idle page draws no frames. Remounting the orb
 *            on a page change starts the breathing again.
 *
 * The pointer never re-renders React: it writes two motion values, and the
 * springs behind them run on Motion's frame loop only while they are moving,
 * so an idle pointer costs nothing. Touch screens and reduced motion get no
 * pointer layer; reduced motion also gets no travel and no breathing.
 *
 * The operator can switch it off in the account menu (`useBackgroundGlow`).
 * It then fades out and goes quiet: no pointer listener, no travel, and the
 * breathing pauses where it is, so turning it back on resumes without a jump.
 *
 * Rendered before `.shell`, which is positioned and so paints over it; the
 * shell's content area is transparent, the sidebar and top bar stay solid.
 *
 * @module app
 */
import {
  motion,
  useMotionValue,
  useReducedMotionConfig,
  useSpring,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import {
  GLOW_BENCH_SPOTS,
  GLOW_CLOSED_SPOTS,
  GLOW_START_SPOTS,
  pickGlowSpots,
  type GlowSpots,
} from './dashboard-glow-spots';
import { useBackgroundGlow } from './hooks/use-background-glow';

// Duration-based springs with no bounce: they settle in a known time, so the
// animation (and its frame callbacks) ends a few seconds after a page change.
// `lean` is how far, in % of the screen, the orb follows the pointer from the
// centre to an edge; opposite signs move the orbs apart, which reads as depth.
const ORBS = [
  { key: 'a', visualDuration: 3.2, lean: 3.5 },
  // Slower and the other way: the two arrive out of step.
  { key: 'b', visualDuration: 4.2, lean: -5 },
] as const;

// Soft and slow, so the light trails the pointer instead of tracking it.
const POINTER_SPRING = { stiffness: 22, damping: 18, mass: 1.2 } as const;

const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';

function useFinePointer(): boolean {
  const [fine, setFine] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(FINE_POINTER_QUERY).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia(FINE_POINTER_QUERY);
    const onChange = (): void => setFine(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return fine;
}

function usePointerLean(enabled: boolean): {
  x: MotionValue<number>;
  y: MotionValue<number>;
} {
  // -1..1 across the window, 0 in the centre.
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);

  // A hybrid device can gain or lose a mouse while the app is open.
  const finePointer = useFinePointer();

  useEffect(() => {
    if (!enabled || !finePointer) {
      rawX.set(0);
      rawY.set(0);
      return;
    }
    const onMove = (event: PointerEvent): void => {
      rawX.set((event.clientX / window.innerWidth) * 2 - 1);
      rawY.set((event.clientY / window.innerHeight) * 2 - 1);
    };
    // Back to rest when the pointer leaves the window.
    const onLeave = (): void => {
      rawX.set(0);
      rawY.set(0);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [enabled, finePointer, rawX, rawY]);

  return { x: useSpring(rawX, POINTER_SPRING), y: useSpring(rawY, POINTER_SPRING) };
}

function GlowOrb({
  orb,
  spot,
  still,
  breath,
  pointer,
  bench,
}: {
  orb: (typeof ORBS)[number];
  spot: GlowSpots[number];
  still: boolean;
  breath: number;
  pointer: { x: MotionValue<number>; y: MotionValue<number> };
  bench: boolean;
}): ReactElement {
  // The breath this orb finished; a page change bumps `breath`, remounts the
  // orb and so starts it (and its will-change) again.
  const [restedBreath, setRestedBreath] = useState<number | null>(null);
  const range = [-orb.lean, orb.lean];
  const x = useTransform(
    pointer.x,
    [-1, 1],
    range.map((v) => `${v}%`)
  );
  const y = useTransform(
    pointer.y,
    [-1, 1],
    range.map((v) => `${v}%`)
  );

  return (
    <motion.div
      className={`dashboard-glow__lean dashboard-glow__lean--${orb.key}`}
      initial={false}
      animate={{ x: `${spot.x}%`, y: `${spot.y}%` }}
      transition={
        still
          ? { duration: 0 }
          : bench
            ? // The pack bench's light follows the mockup's own curve: 1.6 s, decelerating, so it settles behind the finished parcel.
              { duration: 1.6, ease: [0.22, 1, 0.36, 1] }
            : { type: 'spring', visualDuration: orb.visualDuration, bounce: 0 }
      }
    >
      <motion.div className="dashboard-glow__drift" style={{ x, y }}>
        <div className="dashboard-glow__pos">
          <div
            key={breath}
            className={[
              'dashboard-glow__orb',
              `dashboard-glow__orb--${orb.key}`,
              restedBreath === breath ? 'dashboard-glow__orb--rested' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onAnimationEnd={() => setRestedBreath(breath)}
          />
        </div>
      </motion.div>
    </motion.div>
  );
}

export function DashboardGlow({ closed }: { closed?: boolean } = {}): ReactElement {
  // `closed` is only passed by the pack bench, whose light rests in fixed places
  // instead of wandering on every page change.
  const bench = closed !== undefined;
  const still = useReducedMotionConfig() ?? false;
  const [enabled] = useBackgroundGlow();
  const { pathname } = useLocation();
  const [spots, setSpots] = useState<GlowSpots>(GLOW_START_SPOTS);
  const [breath, setBreath] = useState(0);
  const lastPathname = useRef(pathname);
  const pointer = usePointerLean(!still && enabled);

  useEffect(() => {
    if (lastPathname.current === pathname) {
      return;
    }
    lastPathname.current = pathname;
    if (!still && enabled) {
      setSpots((previous) => pickGlowSpots(previous));
      setBreath((previous) => previous + 1);
    }
  }, [pathname, still, enabled]);

  return (
    <div
      className={[
        'dashboard-glow',
        still ? 'dashboard-glow--still' : '',
        enabled ? '' : 'dashboard-glow--off',
        closed === true ? 'is-closed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-hidden="true"
      data-testid="dashboard-glow"
    >
      {ORBS.map((orb, index) => (
        <GlowOrb
          key={orb.key}
          orb={orb}
          spot={(bench ? (closed ? GLOW_CLOSED_SPOTS : GLOW_BENCH_SPOTS) : spots)[index]}
          still={still}
          breath={breath}
          pointer={pointer}
          bench={bench}
        />
      ))}
    </div>
  );
}
