import { useId } from "react";
import { DISH_FAMILY_LABELS, dishFamily, type DishFamily } from "@/lib/web/dish-art";

// Original illustrative dish artwork. One consistent overhead crop, warm
// directional light, cream tabletop and plate scale across all families.
// Illustrative only: never used for allergen, diet or availability decisions.

function Plate({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-plate`} cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="70%" stopColor="#f8eee0" />
          <stop offset="100%" stopColor="#e7d5bf" />
        </radialGradient>
        <radialGradient id={`${id}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#5a3a1d" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#5a3a1d" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-bowl`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#d46a3c" />
          <stop offset="100%" stopColor="#9e3213" />
        </linearGradient>
        <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f9d27b" />
          <stop offset="100%" stopColor="#d89a37" />
        </linearGradient>
        <linearGradient id={`${id}-green`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6fb37c" />
          <stop offset="100%" stopColor="#3c7a4d" />
        </linearGradient>
        <linearGradient id={`${id}-cream`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fffaf0" />
          <stop offset="100%" stopColor="#efdcbd" />
        </linearGradient>
      </defs>
      <rect width="96" height="96" rx="18" fill="var(--food-bg)" />
      <circle cx="50" cy="53" r="40" fill={`url(#${id}-shadow)`} />
      <circle cx="48" cy="48" r="35" fill={`url(#${id}-plate)`} stroke="#e2cfb4" strokeWidth="1.4" />
      <circle cx="48" cy="48" r="29" fill="none" stroke="#ffffff" strokeWidth="1.2" opacity="0.8" />
      {children}
    </>
  );
}

function DosaArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <path
        d="M18 54c2-17 16-27 32-26 14 1 26 9 27 23 1 11-9 19-24 20-18 1-37-3-35-17z"
        fill={`url(#${id}-gold)`}
        stroke="#b9791f"
        strokeWidth="1.2"
      />
      <path
        d="M26 49c6-12 20-18 34-15 8 2 12 7 11 13-2 9-16 14-29 13-10-1-19-4-16-11z"
        fill="#fbe3ad"
        opacity="0.85"
      />
      <ellipse cx="48" cy="53" rx="12" ry="7" fill="#f3c46c" />
      <ellipse cx="48" cy="53" rx="7" ry="3.6" fill="#e8a93c" />
      <g fill="#3f7d4f">
        <ellipse cx="40" cy="43" rx="3.6" ry="1.8" transform="rotate(-24 40 43)" />
        <ellipse cx="55" cy="46" rx="3" ry="1.6" transform="rotate(18 55 46)" />
        <ellipse cx="46" cy="64" rx="3.4" ry="1.6" transform="rotate(-10 46 64)" />
      </g>
      <circle cx="68" cy="35" r="6" fill="#f5d56e" stroke="#c99a2e" strokeWidth="1" />
      <path d="M68 29v12M62 35h12" stroke="#fff5cf" strokeWidth="1.2" />
    </Plate>
  );
}

function RiceArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <circle cx="48" cy="49" r="27" fill={`url(#${id}-bowl)`} />
      <circle cx="48" cy="48" r="23" fill="#fdf6e6" />
      <path
        d="M28 48c4-10 12-15 21-15s16 5 19 15c-4 9-12 14-20 14s-16-5-20-14z"
        fill="#fffdf6"
      />
      <g fill="#f0c75e">
        <rect x="34" y="40" width="9" height="7" rx="2" transform="rotate(-18 34 40)" />
        <rect x="48" y="37" width="10" height="8" rx="2" transform="rotate(14 48 37)" />
        <rect x="43" y="50" width="9" height="7" rx="2" transform="rotate(-8 43 50)" />
      </g>
      <g fill="#c94f2a">
        <path d="M31 55c5-3 11-3 16 0-5 4-11 4-16 0z" />
        <path d="M53 58c4-3 9-3 13 0-4 4-9 4-13 0z" />
      </g>
      <g fill={`url(#${id}-green)`}>
        <ellipse cx="40" cy="35" rx="4" ry="2" transform="rotate(-20 40 35)" />
        <ellipse cx="57" cy="45" rx="3.6" ry="1.8" transform="rotate(25 57 45)" />
        <ellipse cx="41" cy="60" rx="3.2" ry="1.6" transform="rotate(10 41 60)" />
      </g>
      <path d="M63 28l10 2-3 5-9-2z" fill="#f6df8b" stroke="#c6a03a" strokeWidth="0.8" />
    </Plate>
  );
}

function RollArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <g transform="rotate(-24 48 48)">
        <rect x="17" y="35" width="62" height="26" rx="13" fill="#f3d49a" stroke="#c79a52" strokeWidth="1.4" />
        <rect x="17" y="38" width="62" height="9" rx="4.5" fill="#fff1d2" opacity="0.6" />
        <ellipse cx="76" cy="48" rx="6.5" ry="11" fill="#f8e7bf" stroke="#c79a52" strokeWidth="1.2" />
        <g fill="#4f8c4e">
          <ellipse cx="73" cy="45" rx="4" ry="1.8" transform="rotate(30 73 45)" />
          <ellipse cx="75" cy="51" rx="3.4" ry="1.5" transform="rotate(-24 75 51)" />
        </g>
        <g fill="#d4572b">
          <rect x="22" y="39" width="10" height="5" rx="1.5" transform="rotate(24 22 39)" />
          <rect x="34" y="42" width="9" height="5" rx="1.5" transform="rotate(-18 34 42)" />
        </g>
        <path d="M21 48c8 4 19 5 28 2" stroke="#d8a95e" strokeWidth="1.4" fill="none" />
      </g>
      <circle cx="27" cy="66" r="4" fill="#e9c46a" />
      <circle cx="68" cy="24" r="3.2" fill={`url(#${id}-green)`} />
    </Plate>
  );
}

function PizzaArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <circle cx="48" cy="48" r="29" fill={`url(#${id}-gold)`} stroke="#b87a21" strokeWidth="1.4" />
      <circle cx="48" cy="48" r="24" fill="#d94f2b" />
      <circle cx="48" cy="48" r="20.5" fill="#f6d879" />
      <g fill="#fff5df" stroke="#f0d9a5" strokeWidth="0.6">
        <ellipse cx="39" cy="39" rx="5.2" ry="3.6" transform="rotate(-30 39 39)" />
        <ellipse cx="57" cy="42" rx="5.4" ry="3.8" transform="rotate(24 57 42)" />
        <ellipse cx="44" cy="57" rx="5.2" ry="3.6" transform="rotate(12 44 57)" />
        <ellipse cx="60" cy="55" rx="4.4" ry="3.2" transform="rotate(-22 60 55)" />
      </g>
      <g fill="#4c8a4e">
        <ellipse cx="49" cy="39" rx="4" ry="2" transform="rotate(20 49 39)" />
        <ellipse cx="36" cy="50" rx="3.8" ry="1.8" transform="rotate(-28 36 50)" />
        <ellipse cx="55" cy="60" rx="3.6" ry="1.7" transform="rotate(8 55 60)" />
      </g>
      <path d="M48 48l18-14M48 48l-4 22M48 48l19 9" stroke="#c78227" strokeWidth="1.1" opacity="0.65" />
      <circle cx="48" cy="48" r="2.4" fill="#3e7a45" />
    </Plate>
  );
}

function CurryArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <circle cx="48" cy="49" r="27" fill={`url(#${id}-bowl)`} />
      <circle cx="48" cy="48" r="23" fill="#b5431c" />
      <ellipse cx="48" cy="48" rx="19" ry="17" fill="#e57a2f" />
      <g fill="#f8e1b5" stroke="#d8ad68" strokeWidth="0.8">
        <rect x="36" y="38" width="10" height="9" rx="2.4" transform="rotate(-14 36 38)" />
        <rect x="49" y="42" width="10" height="9" rx="2.4" transform="rotate(16 49 42)" />
        <rect x="39" y="51" width="10" height="9" rx="2.4" transform="rotate(8 39 51)" />
        <rect x="52" y="54" width="9" height="8" rx="2.4" transform="rotate(-20 52 54)" />
      </g>
      <path d="M37 48c5-5 13-5 19 0" stroke="#7d2a0f" strokeWidth="1.7" fill="none" opacity="0.55" />
      <path d="M43 42c3-3 8-3 11 0" stroke="#fff4dd" strokeWidth="1.4" fill="none" opacity="0.6" />
      <g fill={`url(#${id}-green)`}>
        <ellipse cx="45" cy="36" rx="4.2" ry="1.9" transform="rotate(-16 45 36)" />
        <ellipse cx="60" cy="47" rx="3.6" ry="1.7" transform="rotate(30 60 47)" />
        <ellipse cx="40" cy="62" rx="3.4" ry="1.5" transform="rotate(6 40 62)" />
      </g>
    </Plate>
  );
}

function NoodlesArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <circle cx="48" cy="49" r="27" fill={`url(#${id}-bowl)`} />
      <circle cx="48" cy="48" r="23" fill="#f7e3b8" />
      <g fill="none" stroke="#e0b56c" strokeWidth="2.4" strokeLinecap="round">
        <path d="M30 42c8-7 20-7 28 0s6 14 0 18-20 6-28-2" />
        <path d="M34 36c8 4 22 5 28 12s-4 15-14 15-18-5-20-13" />
        <path d="M36 55c5-8 18-11 26-4" />
        <path d="M32 48c9-3 20-1 27 6" />
      </g>
      <g fill="#d5572a">
        <rect x="33" y="43" width="8" height="4.4" rx="2" transform="rotate(28 33 43)" />
        <rect x="52" y="52" width="8" height="4.4" rx="2" transform="rotate(-24 52 52)" />
        <rect x="45" y="37" width="7" height="4" rx="2" transform="rotate(10 45 37)" />
      </g>
      <g fill={`url(#${id}-green)`}>
        <ellipse cx="43" cy="61" rx="4" ry="1.8" transform="rotate(-12 43 61)" />
        <ellipse cx="59" cy="43" rx="3.6" ry="1.7" transform="rotate(34 59 43)" />
        <ellipse cx="36" cy="36" rx="3.4" ry="1.6" transform="rotate(18 36 36)" />
      </g>
    </Plate>
  );
}

function SweetsArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <ellipse cx="48" cy="54" rx="26" ry="19" fill="#f0d9b5" stroke="#d9ba8d" strokeWidth="1.2" />
      <g>
        <circle cx="36" cy="45" r="9" fill="#8a4a1d" />
        <circle cx="33" cy="42" r="3" fill="#b9743c" opacity="0.8" />
        <circle cx="51" cy="41" r="9.5" fill="#9a5524" />
        <circle cx="48" cy="38" r="3" fill="#c98648" opacity="0.8" />
        <circle cx="58" cy="54" r="9" fill="#8a4a1d" />
        <circle cx="55" cy="51" r="3" fill="#b9743c" opacity="0.8" />
        <circle cx="42" cy="58" r="8.5" fill="#9a5524" />
        <circle cx="39" cy="55" r="2.8" fill="#c98648" opacity="0.8" />
      </g>
      <g fill="#f6df8b">
        <circle cx="36" cy="45" r="1.2" />
        <circle cx="51" cy="41" r="1.3" />
        <circle cx="58" cy="54" r="1.2" />
        <circle cx="42" cy="58" r="1.2" />
      </g>
      <path d="M30 68c10 3 26 3 36 0" stroke="#cda875" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      <ellipse cx="70" cy="32" rx="5" ry="2.4" transform="rotate(-30 70 32)" fill={`url(#${id}-green)`} />
    </Plate>
  );
}

function DrinksArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <path d="M34 27h28l-4 38a5 5 0 0 1-5 4.5H43a5 5 0 0 1-5-4.5z" fill="#ffffff" opacity="0.75" stroke="#dbc9ad" strokeWidth="1.4" />
      <path d="M35.8 39h24.4l-3.1 26a4 4 0 0 1-4 3.5H43a4 4 0 0 1-4-3.5z" fill="#c98245" />
      <path d="M35.8 39h24.4l-.8 7H36.6z" fill="#e7b47a" opacity="0.8" />
      <rect x="31" y="23" width="34" height="6" rx="3" fill="#e9dbc3" stroke="#cdb99c" strokeWidth="1.2" />
      <path d="M52 23l6-11 4 2-6 10" fill="#f3c55e" stroke="#c99a2e" strokeWidth="1.1" />
      <path d="M40 26c1-5 4-8 8-9" stroke="#3f7d4f" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="48" cy="17" rx="5" ry="2.4" fill={`url(#${id}-green)`} transform="rotate(-18 48 17)" />
      <circle cx="46" cy="52" r="8" fill="#f5d56e" stroke="#d5ab3d" strokeWidth="1.3" />
      <path d="M46 45v14M40 52h12M42 48l8 8M50 48l-8 8" stroke="#fff6d5" strokeWidth="1" />
    </Plate>
  );
}

function FallbackArt({ id }: { id: string }) {
  return (
    <Plate id={id}>
      <path
        d="M24 45c1-10 10-17 24-17s23 7 24 17z"
        fill={`url(#${id}-gold)`}
        stroke="#b9791f"
        strokeWidth="1.3"
      />
      <rect x="20" y="45" width="56" height="5.5" rx="2.7" fill={`url(#${id}-gold)`} stroke="#b9791f" strokeWidth="1.2" />
      <circle cx="48" cy="25" r="4.2" fill={`url(#${id}-bowl)`} />
      <path d="M48 21v-4" stroke="#8f6a3a" strokeWidth="2.2" strokeLinecap="round" />
      <g fill="#3f7d4f">
        <ellipse cx="34" cy="50" rx="4.5" ry="2" transform="rotate(-20 34 50)" />
        <ellipse cx="60" cy="42" rx="4" ry="1.8" transform="rotate(24 60 42)" />
      </g>
    </Plate>
  );
}

const RENDERERS: Record<DishFamily, (props: { id: string }) => React.ReactNode> = {
  dosa: DosaArt,
  rice: RiceArt,
  roll: RollArt,
  pizza: PizzaArt,
  curry: CurryArt,
  noodles: NoodlesArt,
  sweets: SweetsArt,
  drinks: DrinksArt,
  fallback: FallbackArt,
};

export function DishArt({
  name,
  className = "h-16 w-16",
  rounded = "rounded-2xl",
}: {
  name: string;
  className?: string;
  rounded?: string;
}) {
  const rawId = useId();
  const id = `d${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const family = dishFamily(name);
  const Renderer = RENDERERS[family];
  return (
    <span
      className={`inline-block shrink-0 overflow-hidden ${rounded} ${className}`}
      role="img"
      aria-label={DISH_FAMILY_LABELS[family]}
    >
      <svg viewBox="0 0 96 96" className="h-full w-full" aria-hidden="true" focusable="false">
        <Renderer id={id} />
      </svg>
    </span>
  );
}
