type IconProps = { className?: string };

// Original local SVG symbols. No remote assets, emoji or copied branding.
// One consistent 1.8px stroke for UI icons.

export function BowlMark({
  className = "h-9 w-9",
  withTile = false,
}: IconProps & { withTile?: boolean }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {withTile ? (
        <rect x="0.5" y="0.5" width="39" height="39" rx="12" fill="var(--brand-bowl)" />
      ) : null}
      <g transform={withTile ? "translate(5 5) scale(0.75)" : undefined}>
        {/* steam curls */}
        <path
          d="M16.5 11.5c-1.6-1.9.9-3 .2-5.1"
          stroke={withTile ? "var(--on-action)" : "var(--brand-steam)"}
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M23.5 11.2c-1.7-2 .9-3.2.1-5.6"
          stroke={withTile ? "var(--on-action)" : "var(--brand-steam)"}
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
          opacity="0.85"
        />
        {/* four-point sparkle */}
        <path
          d="M31.5 6.2l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"
          fill={withTile ? "var(--on-action)" : "var(--brand-spark)"}
        />
        {/* bowl body */}
        <path
          d="M5.5 18.5h29c0 7.2-5.4 12.2-11.8 12.2h-5.4C10.9 30.7 5.5 25.7 5.5 18.5z"
          fill={withTile ? "var(--on-action)" : "var(--brand-bowl)"}
        />
        {/* rim */}
        <rect
          x="3.8"
          y="15.6"
          width="32.4"
          height="4.2"
          rx="2.1"
          fill={withTile ? "var(--brand-bowl)" : "var(--brand-rim)"}
          stroke={withTile ? "var(--on-action)" : "var(--brand-bowl)"}
          strokeWidth={withTile ? 0 : 1.4}
        />
        {/* cream stripe */}
        <path
          d="M10.6 25.6c2.2 1.4 5.4 2.2 9.4 2.2s7.2-.8 9.4-2.2"
          fill="none"
          stroke={withTile ? "var(--brand-bowl)" : "var(--brand-rim)"}
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.9"
        />
        {/* foot ring */}
        <path
          d="M15.8 32.8h8.4"
          stroke={withTile ? "var(--on-action)" : "var(--brand-bowl)"}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

// Legacy name kept for existing imports.
export function SproutMark(props: IconProps) {
  return <BowlMark {...props} />;
}

function baseProps(className: string) {
  return {
    viewBox: "0 0 24 24",
    className,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: "false" as const,
  };
}

export function CartIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.5-1.1L21 8H6" />
      <circle cx="9.5" cy="19.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="19.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SendIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 12l16-8-5.5 16-3.2-6.3L4 12z" />
      <path d="M11.3 13.7L20 4" />
    </svg>
  );
}

export function StopIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SearchIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  );
}

export function CheckIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M5 12.5l4.3 4.3L19 7" />
    </svg>
  );
}

export function CloseIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function ChevronLeftIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M14.5 5.5L8 12l6.5 6.5" />
    </svg>
  );
}

export function ChevronRightIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M9.5 5.5L16 12l-6.5 6.5" />
    </svg>
  );
}

export function ChevronDownIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M5.5 9.5L12 16l6.5-6.5" />
    </svg>
  );
}

export function ArrowRightIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  );
}

export function TrashIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4.5 7h15M9.5 7V5h5v2M7 7l.8 12h8.4L17 7" />
      <path d="M10.3 11v4.5M13.7 11v4.5" />
    </svg>
  );
}

export function PlusIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function MinusIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function SunIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
    </svg>
  );
}

export function MoonIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2z" />
    </svg>
  );
}

export function MonitorIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

export function MicIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" />
    </svg>
  );
}

export function VolumeIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.6 7.6 0 0 1 0 11" />
    </svg>
  );
}

export function VolumeOffIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </svg>
  );
}

export function MapPinIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M12 21s6.5-5.4 6.5-10.3a6.5 6.5 0 1 0-13 0C5.5 15.6 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2.3" />
    </svg>
  );
}

export function ClockIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

export function StarIcon({ className = "h-4 w-4", filled = true }: IconProps & { filled?: boolean }) {
  return (
    <svg
      {...baseProps(className)}
      fill={filled ? "currentColor" : "none"}
      strokeWidth={1.4}
    >
      <path d="M12 3.6l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z" />
    </svg>
  );
}

export function SparkleIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
      <path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
    </svg>
  );
}

export function SlidersIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function AlertIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M12 4l8.5 15h-17z" />
      <path d="M12 10v4M12 16.6v.2" />
    </svg>
  );
}

export function RefreshIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M20 11a8 8 0 0 0-14.7-3.6L4 9M4 4.5V9h4.5M4 13a8 8 0 0 0 14.7 3.6L20 15M20 19.5V15h-4.5" />
    </svg>
  );
}

export function MenuIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function ScooterIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...baseProps(className)}>
      <circle cx="5.5" cy="17" r="2.4" />
      <circle cx="18.5" cy="17" r="2.4" />
      <path d="M7.9 17h8.2M13 5h3l2.5 12M13 9h4.2M9 11h4l1 6M7.5 13H4l1-3h3" />
    </svg>
  );
}

export function LeafBadge({ vegType, className = "" }: { vegType: string; className?: string }) {
  const color =
    vegType === "nonveg" ? "#9a3412" : vegType === "egg" ? "#a16207" : "#226044";
  return (
    <span
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] ${className}`}
      style={{ borderColor: color }}
      aria-hidden="true"
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
    </span>
  );
}

// A tiny original delivery scooter drawn in a 64x40 viewBox for order tracking.
export function DeliveryScooterSvg({ className = "h-8 w-12" }: IconProps) {
  return (
    <svg viewBox="0 0 64 40" className={className} aria-hidden="true" focusable="false">
      <circle cx="15" cy="30" r="7" fill="var(--surface)" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="50" cy="30" r="7" fill="var(--surface)" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="15" cy="30" r="2.2" fill="currentColor" />
      <circle cx="50" cy="30" r="2.2" fill="currentColor" />
      <path
        d="M21 29h20c2 0 3.5-1.2 4.4-3.2l2-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M41 12h5l3.2 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M38 20v9H23.5c-1.6 0-2.8-1.1-3-2.6L19.5 20a3 3 0 0 1 3-3.4H35a3 3 0 0 1 3 3.4z"
        fill="var(--action)"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path d="M26 15.5h10v4H26z" fill="var(--surface)" opacity="0.85" />
    </svg>
  );
}
