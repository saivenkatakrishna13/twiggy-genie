type IconProps = { className?: string };

// Original local SVG symbols. No remote assets or copied delivery branding.

export function SproutMark({ className = "h-9 w-9" }: IconProps) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="44" height="44" rx="14" fill="#20392b" />
      <path
        d="M24 37V22"
        stroke="#fff9ed"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M24 24C24 16 18 12 10 12C10 19 16 24 24 24Z" fill="#a7d8ad" />
      <path d="M24 21C24 14 29 10 38 10C38 17 32 21 24 21Z" fill="#f0a35e" />
    </svg>
  );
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

export function LeafBadge({ vegType, className = "" }: { vegType: string; className?: string }) {
  const color =
    vegType === "nonveg" ? "#9a3412" : vegType === "egg" ? "#a16207" : "#2f6b4a";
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
