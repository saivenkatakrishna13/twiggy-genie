"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/web/bowl-capability";
import {
  createWheelGate,
  decay,
  enterKeyframes,
  exitKeyframes,
  sampleKeyframes,
  swipeDirection,
  wrapIndex,
  type SlideStep,
} from "@/lib/web/hero-motion";
import styles from "./HeroStage.module.css";

// Full-screen landing stage: a split word with a pair of bowls between its
// halves. Slides change the bowls, background and dish. Motion uses the Web
// Animations API and is skipped when reduced motion is requested.

// Dish names, diet and allergens match the official catalogue.
const SLIDES = [
  {
    dish: "Paneer Biryani",
    diet: "Vegetarian",
    allergens: "Contains dairy, tree nut",
    ask: "Budget ₹300 mein accha dinner suggest karo",
    big: "paneer-biryani",
    small: "raita",
  },
  {
    dish: "Veg Hakka Noodles",
    diet: "Vegetarian",
    allergens: "Contains gluten, soy",
    ask: "Noodles under ₹350, and I can’t eat peanuts",
    big: "veg-hakka-noodles",
    small: "veg-manchurian",
  },
  {
    dish: "Dal Makhani",
    diet: "Vegetarian",
    allergens: "Contains dairy",
    ask: "Something warm and filling, delivered soon",
    big: "dal-makhani",
    small: "jeera-rice",
  },
] as const;

const HOLD_MS = 3400;
const COLOR_AT_MS = 470;
const CHANGE_MS = 1030;
const LOAD_MS = 1600;
const ASSET_WAIT_MS = 2500;

const BOWLS = {
  small: { rest: -8, sideIn: 53, tiltIn: 6, sideOut: -50, tiltOut: -8, inDelay: 120, outDelay: 0 },
  big: { rest: -12, sideIn: -25, tiltIn: -8, sideOut: 15, tiltOut: 10, inDelay: 150, outDelay: 15 },
} as const;
type BowlSize = keyof typeof BOWLS;
const SIZES: BowlSize[] = ["small", "big"];

type Run = { animations: Animation[]; timers: number[]; settle: () => void };

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function HeroStage({
  onSignIn,
  onCreateAccount,
  paused = false,
}: {
  onSignIn: () => void;
  onCreateAccount: () => void;
  paused?: boolean;
}) {
  const heroRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const bowlRefs = useRef<Partial<Record<string, HTMLDivElement | null>>>({});
  const indexRef = useRef(0);
  const runRef = useRef<Run | null>(null);
  const [shown, setShown] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [cycle, setCycle] = useState(0);
  const slide = SLIDES[shown];

  const finishRun = useCallback(() => {
    const run = runRef.current;
    if (!run) return;
    runRef.current = null;
    run.timers.forEach((timer) => window.clearTimeout(timer));
    run.settle();
    run.animations.forEach((animation) => animation.cancel());
  }, []);

  // Distances are measured from the untransformed layout box.
  const travel = useCallback((bowl: HTMLElement, step: SlideStep) => {
    const hero = heroRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!hero || !frame) return { up: 0, down: 0 };
    const top = frame.top - hero.top + bowl.offsetTop;
    const above = -(top + bowl.offsetHeight + 40);
    const below = hero.height - top + 40;
    return step === 1 ? { up: above, down: below } : { up: below, down: above };
  }, []);

  const go = useCallback(
    (target: number, step: SlideStep) => {
      finishRun();
      const from = indexRef.current;
      if (target === from) return;
      indexRef.current = target;
      setCycle((value) => value + 1);
      const pair = (index: number) =>
        SIZES.map((size) => ({ size, el: bowlRefs.current[`${index}-${size}`] }));
      const place = () => {
        for (let index = 0; index < SLIDES.length; index++) {
          for (const { el } of pair(index)) {
            if (el) el.style.visibility = index === target ? "visible" : "hidden";
          }
        }
        setShown(target);
      };
      if (prefersReducedMotion()) {
        place();
        return;
      }

      const unit = (frameRef.current?.offsetWidth ?? 1440) / 1440;
      const animations: Animation[] = [];
      for (const { size, el } of pair(from)) {
        if (!el) continue;
        const bowl = BOWLS[size];
        animations.push(
          el.animate(
            exitKeyframes({ outY: travel(el, step).up, sideX: bowl.sideOut, rest: bowl.rest, tilt: bowl.tiltOut }),
            { duration: 280, delay: bowl.outDelay, fill: "both" },
          ),
        );
      }
      for (const { size, el } of pair(target)) {
        if (!el) continue;
        const bowl = BOWLS[size];
        el.style.visibility = "visible";
        animations.push(
          el.animate(
            enterKeyframes({ fromY: travel(el, step).down, sideX: bowl.sideIn * unit, rest: bowl.rest, tilt: bowl.tiltIn }),
            { duration: 750, delay: bowl.inDelay, fill: "both" },
          ),
        );
      }
      runRef.current = {
        animations,
        settle: place,
        timers: [
          window.setTimeout(() => setShown(target), COLOR_AT_MS),
          window.setTimeout(finishRun, CHANGE_MS),
        ],
      };
    },
    [finishRun, travel],
  );

  const move = useCallback(
    (step: SlideStep) => go(wrapIndex(indexRef.current, step, SLIDES.length), step),
    [go],
  );

  // Entrance: wait briefly for the display font and first bowls, then play.
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    let cancelled = false;
    const first = Array.from(hero.querySelectorAll<HTMLImageElement>("[data-first] img"));
    const assets = Promise.allSettled([
      document.fonts?.load('100px "League Gothic"') ?? Promise.resolve(),
      ...first.map((image) => image.decode()),
    ]);
    void Promise.race([assets, wait(ASSET_WAIT_MS)]).then(() => {
      if (cancelled) return;
      if (prefersReducedMotion()) {
        setPlaying(false);
        setReady(true);
        return;
      }
      const animations: Animation[] = [];
      const width = hero.clientWidth;
      const unit = (frameRef.current?.offsetWidth ?? 1440) / 1440;
      const slow = decay(5.5, 1);
      for (const [selector, delay] of [["[data-word='1']", 233], ["[data-word='2']", 300]] as const) {
        const word = hero.querySelector<HTMLElement>(selector);
        if (!word) continue;
        const box = word.getBoundingClientRect();
        const start = delay === 233 ? -box.right - 4 : width - box.left + 4;
        animations.push(
          word.animate(
            sampleKeyframes(1, (t) => ({ transform: `translateX(${start * slow(t)}px)` })),
            { duration: 1000, delay, fill: "both" },
          ),
        );
      }
      for (const size of SIZES) {
        const el = bowlRefs.current[`0-${size}`];
        if (!el) continue;
        const bowl = BOWLS[size];
        animations.push(
          el.animate(
            enterKeyframes(
              { fromY: travel(el, 1).down, sideX: bowl.sideIn * unit, rest: bowl.rest, tilt: bowl.tiltIn },
              0.9,
              6.2,
            ),
            { duration: 900, delay: size === "small" ? 400 : 430, fill: "both" },
          ),
        );
      }
      hero.querySelectorAll<HTMLElement>("[data-enter]").forEach((el) => {
        animations.push(
          el.animate(
            [
              { opacity: 0, transform: "translateY(14px)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 420, delay: Number(el.dataset.enter), easing: "cubic-bezier(.2,.75,.25,1)", fill: "both" },
          ),
        );
      });
      runRef.current = {
        animations,
        settle: () => {},
        timers: [window.setTimeout(finishRun, LOAD_MS)],
      };
      setReady(true);
    });
    return () => {
      cancelled = true;
      finishRun();
    };
  }, [finishRun, travel]);

  // Autoplay restarts after every change and waits while the tab is hidden.
  useEffect(() => {
    if (!ready || !playing || paused) return;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(() => move(1), (cycle === 0 ? LOAD_MS : CHANGE_MS) + HOLD_MS);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [cycle, move, paused, playing, ready]);

  // The wheel changes slides only when there is nothing on the page to scroll.
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const gate = createWheelGate();
    const onWheel = (event: WheelEvent) => {
      const root = document.documentElement;
      if (event.ctrlKey || root.scrollHeight > root.clientHeight + 1) return;
      event.preventDefault();
      const step = gate(event.deltaX, event.deltaY, event.timeStamp);
      if (step !== 0) move(step);
    };
    hero.addEventListener("wheel", onWheel, { passive: false });
    return () => hero.removeEventListener("wheel", onWheel);
  }, [move]);

  // Drag to change slides, and let the bowls lean gently toward a mouse.
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    let start: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      const onControl = (event.target as Element).closest("a, button");
      start = event.isPrimary && !onControl ? { x: event.clientX, y: event.clientY } : null;
    };
    const onUp = (event: PointerEvent) => {
      if (!start) return;
      const step = swipeDirection(event.clientX - start.x, event.clientY - start.y);
      start = null;
      if (step !== 0) move(step);
    };
    const onCancel = () => {
      start = null;
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || prefersReducedMotion()) return;
      const box = hero.getBoundingClientRect();
      hero.style.setProperty("--px", ((event.clientX - box.left) / box.width - 0.5).toFixed(3));
      hero.style.setProperty("--py", ((event.clientY - box.top) / box.height - 0.5).toFixed(3));
    };
    hero.addEventListener("pointerdown", onDown);
    hero.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      hero.removeEventListener("pointerdown", onDown);
      hero.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [move]);

  return (
    <section
      ref={heroRef}
      aria-labelledby="signed-out-heading"
      className={styles.hero}
      data-ready={ready}
      data-slide={shown}
    >
      {SLIDES.map((item, index) => (
        <div
          key={item.big}
          aria-hidden="true"
          className={styles.background}
          data-tone={index}
          data-active={index === shown}
        />
      ))}

      <div className={styles.intro}>
        <h1 id="signed-out-heading" className={styles.title} data-enter="420">
          What are you craving?
        </h1>
        <p className={styles.lead} data-enter="567">
          Tell Genie your diet, allergies and budget. It finds food that fits you from real menus,
          checks every total and asks before placing an order.
        </p>
      </div>

      <div className={styles.stage}>
        <div ref={frameRef} className={styles.frame}>
          <p aria-hidden="true" className={`${styles.word} ${styles.wordBack}`} data-word="1">
            <span>Twiggy</span>
          </p>
          <div className={styles.bowls}>
            {SLIDES.map((item, index) =>
              SIZES.map((size) => (
                <div
                  key={`${item.big}-${size}`}
                  ref={(el) => {
                    bowlRefs.current[`${index}-${size}`] = el;
                  }}
                  aria-hidden="true"
                  className={`${styles.bowl} ${styles[size]}`}
                  data-first={index === 0 ? "" : undefined}
                >
                  <Image
                    src={`/hero/${item[size]}.webp`}
                    alt=""
                    fill
                    unoptimized
                    draggable={false}
                    loading="eager"
                    fetchPriority={index === 0 ? "high" : "low"}
                  />
                </div>
              )),
            )}
          </div>
          <p aria-hidden="true" className={`${styles.word} ${styles.wordFront}`} data-word="2">
            <span>Genie</span>
          </p>
        </div>
      </div>

      <div className={styles.start}>
        <div data-enter="867">
          <p className={styles.eyebrow}>Try asking</p>
          <p key={slide.ask} className={`${styles.ask} ${styles.swap}`}>
            “{slide.ask}”
          </p>
        </div>
        <div className={styles.actions} data-enter="967">
          <button type="button" className={styles.primary} onClick={onCreateAccount}>
            Create account
          </button>
          <button type="button" className={styles.secondary} onClick={onSignIn}>
            Sign in
          </button>
        </div>
        <p className={styles.note} data-enter="1033">
          Orders are simulated. No real payment is taken.
        </p>
      </div>

      <div className={styles.info} data-enter="733">
        <p className={styles.eyebrow}>On the menu</p>
        <div key={slide.dish} className={styles.swap}>
          <p className={styles.dish}>{slide.dish}</p>
          <ul className={styles.pills} aria-label="Diet and declared allergens">
            <li>{slide.diet}</li>
            <li>{slide.allergens}</li>
          </ul>
        </div>
      </div>

      <div className={styles.controls} role="group" aria-label="Featured dishes" data-enter="1100">
        {SLIDES.map((item, index) => (
          <button
            key={item.dish}
            type="button"
            className={styles.dot}
            aria-label={`Show ${item.dish}`}
            aria-current={index === shown ? "true" : undefined}
            onClick={() => go(index, index > indexRef.current ? 1 : -1)}
          />
        ))}
        <button
          type="button"
          className={styles.pause}
          aria-label={playing ? "Pause slides" : "Play slides"}
          onClick={() => setPlaying((value) => !value)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
            {playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M5 3l8 5-8 5z" />}
          </svg>
        </button>
      </div>
    </section>
  );
}
