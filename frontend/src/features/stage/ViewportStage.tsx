import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { gsap, prefersReducedMotion } from "@/lib/scroll";
import { HERO_FRAME_COUNT, preloadHeroFrames } from "@/lib/frames";
import { TripForm } from "@/features/dispatch/TripForm";
import { fetchTrip, planTrip, PlanError, type TripInput } from "@/lib/api";
import { useAppStore } from "@/lib/store";
import { ScrambleText } from "@/components/ui/ScrambleText";

// The map is heavy and nobody needs it before a plan exists.
const loadResults = () => import("@/features/results/ResultsStage");
const ResultsStage = lazy(loadResults);

// Frame anchors for each state. Scrolling doesn't scrub the video — a gesture
// triggers a self-playing animation from the current anchor to the next.
const HERO_FRAME = 0;
const PLAN_FRAME = Math.round((HERO_FRAME_COUNT - 1) * 0.5); // ~90
const LAST_FRAME = HERO_FRAME_COUNT - 1; // ~179

// How long each background playthrough takes (seconds). Higher = slower/smoother.
const HERO_PLAN_DUR = 2.4;
const PLAN_RESULTS_DUR = 2.2;

// Draw one frame with cover-fit (fills the canvas, no distortion).
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  cw: number,
  ch: number
) {
  if (!img || !img.complete || !img.naturalWidth) return;
  const scale = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
}

// Areas with scrolling or dragging of their own.
const IGNORE_GESTURES = ".chat-dock-panel, [role=listbox], [role=dialog], input[type=range]";

type Phase = "hero" | "plan" | "results";

export function ViewportStage({
  onProgress,
  onReady,
  booted
}: {
  onProgress?: (progress: number) => void;
  onReady?: () => void;
  booted?: boolean;
} = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  const imagesRef = useRef<HTMLImageElement[]>([]);
  const lastValueRef = useRef(0); // last drawn frame value (fractional)
  const busyRef = useRef(false); // a transition (or load) is in progress
  const phaseRef = useRef<Phase>("hero");

  const [phase, setPhase] = useState<Phase>("hero");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<PlanError | null>(null);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);

  const { plan, showPlan } = useAppStore();

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const reduced = typeof window !== "undefined" && prefersReducedMotion();

  // ---- Canvas drawing (with sub-frame blending for continuous motion) ------
  const draw = useCallback((value: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const { width: cw, height: ch } = canvas;
    const max = HERO_FRAME_COUNT - 1;
    const v = value < 0 ? 0 : value > max ? max : value;
    lastValueRef.current = v;

    const f0 = Math.floor(v);
    const f1 = Math.min(max, f0 + 1);
    const frac = v - f0;
    const imgs = imagesRef.current;
    // Still loading? Hold the closest earlier frame rather than flash black.
    const loadedAt = (i: number) => {
      while (i > 0 && !(imgs[i]?.complete && imgs[i].naturalWidth)) i--;
      return imgs[i];
    };

    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cw, ch);
    drawCover(ctx, loadedAt(f0), cw, ch);
    if (frac > 0.001 && f1 !== f0) {
      ctx.globalAlpha = frac; // crossfade toward the next frame
      drawCover(ctx, loadedAt(f1), cw, ch);
      ctx.globalAlpha = 1;
    }
  }, []);

  // Generic transition: play the background from one frame to another while
  // cross-fading the outgoing overlay out and the incoming overlay in.
  const playTransition = useCallback(
    (opts: {
      to: number;
      out?: HTMLElement | null;
      show?: HTMLElement | null;
      duration: number;
      onDone: () => void;
    }) => {
      busyRef.current = true;
      const { to, out, show, duration, onDone } = opts;
      const proxy = { f: lastValueRef.current };
      const tl = gsap.timeline({
        onComplete: () => {
          onDone();
          // brief cooldown so scroll momentum can't instantly re-trigger
          window.setTimeout(() => (busyRef.current = false), 220);
        },
      });
      tl.to(proxy, { f: to, duration, ease: "power2.inOut", onUpdate: () => draw(proxy.f) }, 0);
      if (out) {
        tl.to(out, { autoAlpha: 0, y: -24, duration: duration * 0.4, ease: "power2.in" }, 0);
      }
      if (show) {
        gsap.set(show, { y: 24 });
        tl.to(
          show,
          { autoAlpha: 1, y: 0, duration: duration * 0.5, ease: "power3.out" },
          duration * 0.45
        );
      }
      return tl;
    },
    [draw]
  );

  // ---- The four gesture-driven / action-driven transitions -----------------
  const goHeroToPlan = useCallback(() => {
    playTransition({
      to: PLAN_FRAME,
      out: heroRef.current,
      show: planRef.current,
      duration: HERO_PLAN_DUR,
      onDone: () => setPhase("plan"),
    });
  }, [playTransition]);

  const goPlanToHero = useCallback(() => {
    playTransition({
      to: HERO_FRAME,
      out: planRef.current,
      show: heroRef.current,
      duration: HERO_PLAN_DUR,
      onDone: () => setPhase("hero"),
    });
  }, [playTransition]);

  const goToResults = useCallback(() => {
    if (reduced) {
      setPhase("results"); // ResultsStage scrolls itself into view once mounted
      return;
    }
    // Rig can replace a trip that is already on screen.
    if (phaseRef.current === "results") {
      scrollAreaRef.current?.scrollTo({ top: 0 });
      return;
    }
    playTransition({
      to: LAST_FRAME,
      // Rig and shared links can jump here straight from the hero.
      out: phaseRef.current === "hero" ? heroRef.current : planRef.current,
      show: resultsRef.current,
      duration: PLAN_RESULTS_DUR,
      onDone: () => {
        setPhase("results");
        // The focused form is gone; don't leave keyboard users nowhere.
        if (!useAppStore.getState().rigOpen)
          resultsRef.current?.querySelector("h2")?.focus({ preventScroll: true });
      },
    });
  }, [playTransition, reduced]);

  const goResultsToPlan = useCallback(() => {
    if (reduced) {
      setPhase("plan");
      document.getElementById("plan-form")?.scrollIntoView();
      return;
    }
    playTransition({
      to: PLAN_FRAME,
      out: resultsRef.current,
      show: planRef.current,
      duration: PLAN_RESULTS_DUR,
      onDone: () => setPhase("plan"),
    });
  }, [playTransition, reduced]);

  // ---- Preload frames, set the initial state -------------------------------
  useEffect(() => {
    const canvas = canvasRef.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const { images, ready: readyPromise } = preloadHeroFrames(
      HERO_FRAME_COUNT,
      PLAN_FRAME + 2,
      (loaded, total) => {
        const p = loaded / total;
        setProgress(p);
        onProgress?.(p);
      }
    );
    imagesRef.current = images;

    const resize = () => {
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      draw(lastValueRef.current);
    };
    window.addEventListener("resize", resize);
    resize();

    readyPromise.then(() => {
      setReady(true);
      onReady?.();
      draw(reduced ? LAST_FRAME : HERO_FRAME);
      if (!reduced) {
        // hero visible; plan + results hidden until their transition plays.
        gsap.set(heroRef.current, { autoAlpha: 1, y: 0 });
        gsap.set(planRef.current, { autoAlpha: 0 });
        if (resultsRef.current) gsap.set(resultsRef.current, { autoAlpha: 0 });
      }
    });

    return () => window.removeEventListener("resize", resize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Hero Boot Animation -------------------------------------------------
  useEffect(() => {
    if (!booted || reduced) return;

    const ctx = gsap.context(() => {
      if (!heroRef.current) return;
      const eyebrow = heroRef.current.querySelector(".eyebrow");
      const h1 = heroRef.current.querySelector("h1");
      const p = heroRef.current.querySelector("p");
      const scroller = heroRef.current.querySelector(".scroll-indicator");
      const brandBar = document.querySelector(".brand-bar");

      gsap.set([eyebrow, h1, p, scroller, brandBar], { autoAlpha: 0 });

      const tl = gsap.timeline({ delay: 0.1 });

      tl.to(brandBar, { autoAlpha: 1, duration: 1, ease: "power2.out" }, 0);

      tl.fromTo(
        eyebrow,
        { autoAlpha: 0, y: 15 },
        { autoAlpha: 1, y: 0, duration: 1, ease: "power3.out", clearProps: "all" },
        0.2
      );

      tl.fromTo(
        h1,
        { autoAlpha: 0, y: 30, scale: 0.98, filter: "blur(12px)" },
        { 
          autoAlpha: 1, 
          y: 0, 
          scale: 1,
          filter: "blur(0px)", 
          duration: 1.4, 
          ease: "expo.out",
          clearProps: "all" // Fixes the disappearances
        },
        0.3
      );

      const greenText = h1?.querySelector(".text-green");
      if (greenText) {
        tl.fromTo(
          greenText,
          { opacity: 0 },
          { 
            opacity: 1, 
            duration: 0.1, 
            repeat: 4, // Even number guarantees it ends on opacity: 1
            yoyo: true, 
            ease: "steps(1)",
            clearProps: "all"
          },
          0.6
        );
      }

      tl.fromTo(
        p,
        { autoAlpha: 0, y: 20 },
        { autoAlpha: 1, y: 0, duration: 1, ease: "power3.out", clearProps: "all" },
        0.5
      );

      tl.fromTo(
        scroller,
        { autoAlpha: 0, y: 10 },
        { autoAlpha: 1, y: 0, duration: 1, ease: "power2.out", clearProps: "all" },
        0.8
      );
    }, heroRef);

    return () => ctx.revert();
  }, [booted, reduced]);

  // Lock the document while the locked stage is active (motion mode only).
  useEffect(() => {
    if (reduced) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [reduced]);

  // ---- One gesture = one transition to the adjacent state ------------------
  const handleGesture = useCallback(
    (dir: 1 | -1) => {
      if (reduced || busyRef.current || loading || useAppStore.getState().logsOpen) return;
      const p = phaseRef.current;
      if (p === "hero" && dir > 0) goHeroToPlan();
      else if (p === "plan" && dir < 0) goPlanToHero();
      // plan + down = stay (user fills the form; "Plan My Haul" advances)
      // results + up/down = handled by native scrolling, or Edit button.
    },
    [reduced, loading, goHeroToPlan, goPlanToHero]
  );

  useEffect(() => {
    if (reduced) return;

    // On short screens the form scrolls. Only a gesture that *starts* at the
    // top leaves it, so scrolling back up doesn't throw the driver out.
    const atTop = () => (planRef.current?.scrollTop ?? 0) <= 0;
    let startedAtTop = true;
    let lastWheel = 0;

    const onWheel = (e: WheelEvent) => {
      if (e.timeStamp - lastWheel > 250) startedAtTop = atTop();
      lastWheel = e.timeStamp;
      const el = e.target as HTMLElement | null;
      if (el?.closest(IGNORE_GESTURES)) return;
      if (Math.abs(e.deltaY) < 4) return;
      if (e.deltaY > 0) handleGesture(1);
      else if (startedAtTop) handleGesture(-1);
    };

    let startY = 0;
    const onTouchStart = (e: TouchEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest(IGNORE_GESTURES)) return;
      startY = e.touches[0]?.clientY ?? 0;
      startedAtTop = atTop();
    };
    const onTouchEnd = (e: TouchEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest(IGNORE_GESTURES)) return;
      const endY = e.changedTouches[0]?.clientY ?? startY;
      const dy = startY - endY; // swipe up = advance
      if (Math.abs(dy) < 40) return;
      if (dy > 0) handleGesture(1);
      else if (startedAtTop) handleGesture(-1);
    };

    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return; // don't hijack typing
      if (e.key === " " && (tag === "BUTTON" || tag === "A")) return; // that's a click
      if (["ArrowDown", "PageDown", " ", "Spacebar"].includes(e.key)) handleGesture(1);
      else if (["ArrowUp", "PageUp"].includes(e.key) && atTop()) handleGesture(-1);
    };

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("keydown", onKey);
    };
  }, [reduced, handleGesture]);

  // ---- Submit: load the plan first, THEN play into the results -------------
  const handlePlan = useCallback(
    async (input: TripInput) => {
      setLoading(true);
      setError(null);
      try {
        const [result] = await Promise.all([planTrip(input), loadResults()]);
        showPlan(result); // the effect below plays the reveal, as it does for Rig
      } catch (e) {
        setError(e instanceof PlanError ? e : new PlanError("Something went wrong. Try again."));
      } finally {
        setLoading(false);
      }
    },
    [showPlan]
  );

  // A new plan, whoever made it, plays the video into the results.
  useEffect(() => {
    if (!plan) return;
    const url = new URL(window.location.href);
    if (plan.trip_id) url.searchParams.set("trip", plan.trip_id);
    else url.searchParams.delete("trip");
    window.history.replaceState(null, "", url);

    let cancelled = false;
    loadResults().then(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => !cancelled && goToResults()))
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  // Open a shared trip (/?trip=...) once the intro has finished.
  const openedLink = useRef(false);
  useEffect(() => {
    if (!booted || openedLink.current) return;
    openedLink.current = true;
    const id = new URLSearchParams(window.location.search).get("trip");
    if (!id) return;
    fetchTrip(id).then(showPlan, (e) => {
      setError(e);
      window.history.replaceState(null, "", window.location.pathname);
      if (!reduced) goHeroToPlan();
    });
  }, [booted, reduced, showPlan, goHeroToPlan]);

  const form = (
    <>
      {error && !error.field?.endsWith("_location") && <FormError message={error.message} />}
      <TripForm onSubmit={handlePlan} loading={loading} error={error} plan={plan} />
    </>
  );

  // -------------------------------------------------------------------------
  // Reduced-motion: accessible stacked flow over a static poster frame.
  // -------------------------------------------------------------------------
  if (reduced) {
    return (
      <main className="relative min-h-svh bg-void text-white">
        <canvas
          ref={canvasRef}
          className="fixed inset-0 -z-10 h-full w-full opacity-40"
          aria-hidden="true"
        />
        <section className="mx-auto flex min-h-svh max-w-2xl flex-col justify-center px-6 py-24 text-center">
          <span className="eyebrow mx-auto">Night Haul · HOS Planner</span>
          <h1 className="mt-5 text-balance text-4xl font-extrabold leading-[1.05] tracking-tightest sm:text-6xl">
            The open road,
            <br />
            <span className="text-green text-glow">planned to the minute.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-md text-lg leading-relaxed text-gray">
            Tell us where you&apos;re headed. Get a route with every break, fuel stop
            and reset placed, and every log sheet already drawn.
          </p>
        </section>
        <section id="plan-form" className="mx-auto w-full max-w-xl scroll-mt-6 px-6 pb-24">{form}</section>
        {plan && (
          <Suspense>
            <ResultsStage plan={plan} onEdit={goResultsToPlan} />
          </Suspense>
        )}
      </main>
    );
  }

  // -------------------------------------------------------------------------
  // Motion path: viewport-locked stage; gestures trigger self-playing moves.
  // -------------------------------------------------------------------------
  return (
    <>
      <div className="fixed inset-0 z-0 overflow-hidden bg-void">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />

        {/* legibility scrims */}
        <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-void via-void/25 to-void/50" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] h-40 bg-gradient-to-t from-void to-transparent" />

        {/* Brand bar */}
        <div className="brand-bar pointer-events-none absolute inset-x-0 top-0 z-[6] flex items-center justify-between px-6 py-6 sm:px-10">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="HAULR Icon" className="h-7 w-7 drop-shadow-md" />
            <img src="/wordmark.svg" alt="HAULR" className="h-5 w-auto pt-0.5" />
          </div>
          <span className="font-mono text-[0.7rem] uppercase tracking-[0.25em] text-gray-dim">
            <ScrambleText text={ready ? "70 hr / 8 day" : `Loading route · ${Math.round(progress * 100)}%`} start={booted} delay={100} duration={600} />
          </span>
        </div>

        {/* Hero copy */}
        <div ref={heroRef} className="absolute inset-0 z-[4] flex items-center justify-center px-6">
          <div className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_50%,rgba(0,0,0,0.72),transparent)]" />
          <div className="relative max-w-4xl text-center">
            <div className="eyebrow min-h-[1.5em] block">
              <ScrambleText text="Night Haul · HOS Planner" start={booted} delay={200} duration={800} />
            </div>
            <h1 className="mt-5 text-balance text-5xl font-extrabold leading-[1.02] tracking-tightest sm:text-7xl">
              The open road,
              <br />
              <span className="text-green text-glow inline-block">planned to the minute.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-md text-lg leading-relaxed text-gray-200">
              Tell us where you&apos;re headed. Get a route with every break, fuel stop
              and reset placed, and every log sheet already drawn.
            </p>
            <button
              type="button"
              className="scroll-indicator mx-auto mt-10 flex flex-col items-center gap-2 rounded-lg px-6 py-3 text-gray transition-colors hover:text-white"
              onClick={() => handleGesture(1)}
            >
              <span className="font-mono text-[0.65rem] uppercase tracking-[0.3em]">
                <ScrambleText text="Scroll to plan" start={booted} delay={1200} duration={600} />
              </span>
              <ChevronDown size={18} className="animate-bounce text-green" />
            </button>
          </div>
        </div>

        {/* Plan form (centered) */}
        <div
          ref={planRef}
          className="absolute inset-0 z-[4] overflow-y-auto overscroll-contain"
          style={{ opacity: 0, visibility: "hidden" }}
        >
          <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center px-4 pb-24 pt-20 sm:px-6 sm:pb-10">
            {form}
          </div>
        </div>

        {/* Results (mounted once a plan exists; played in over the video) */}
        {plan && (
          <div ref={resultsRef} className="absolute inset-0 z-[5]" style={{ opacity: 0, visibility: "hidden" }}>
            <div className="absolute inset-0 bg-gradient-to-b from-void/80 via-void/90 to-void" />
            <div ref={scrollAreaRef} className="relative h-full overflow-y-auto overflow-x-hidden">
              <Suspense>
                <ResultsStage plan={plan} onEdit={goResultsToPlan} fit />
              </Suspense>
            </div>
          </div>
        )}
      </div>

      {/* ARIA live announcement */}
      <div className="sr-only" role="status" aria-live="polite">
        {phase === "results" ? "Haul planned. Results ready." : ""}
      </div>
    </>
  );
}

function FormError({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="mb-3 flex items-start gap-2.5 rounded-lg border border-danger/50 bg-[#1a0a0a] px-4 py-3 text-sm text-red-300"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
