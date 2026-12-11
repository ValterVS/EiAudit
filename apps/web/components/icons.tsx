import type { ReactNode } from "react";

const shapes = {
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
  link: <><path d="m10 13 4-4"/><path d="m8 15-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 2 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 1)"/></>,
  performance: <><path d="M4 17a9 9 0 1 1 16 0H4Z"/><path d="m12 13 4-4"/></>,
  seo: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
  accessibility: <><circle cx="12" cy="5" r="2"/><path d="m4 9 8 2 8-2m-8 2v4m0 0-4 6m4-6 4 6"/></>,
  passive_security: <><path d="M12 3 20 6v5c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Z"/><path d="m9 12 2 2 4-4"/></>,
  responsiveness: <><rect x="3" y="4" width="17" height="12" rx="2"/><path d="M9 20h4m-2-4v4"/><rect x="16" y="10" width="5" height="10" rx="1" fill="var(--surface)"/></>,
  ui_ux: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-11 0v11"/></>,
  conversion: <><path d="M4 20V4m0 16h16M8 15l4-5 4 2 4-6m-4 0h4v4"/></>,
  report: <><path d="M7 3h7l4 4v14H6V3h1Z"/><path d="M14 3v5h4M9 12h6m-6 4h6"/></>,
  history: <><path d="M4 11a8 8 0 1 1 2 6m-2-6V6m0 5h5m3-4v5l3 2"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
} satisfies Record<string, ReactNode>;

export function Icon({ name, size = 20 }: { name: keyof typeof shapes; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      {shapes[name]}
    </svg>
  );
}
