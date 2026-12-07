"use client";

import { signOut } from "next-auth/react";

export function SignOutButton() {
  return (
    <button
      onClick={() => void signOut({ callbackUrl: "/login" })}
      title="Abmelden"
      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
    >
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 1H2a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3" />
        <polyline points="10 10 14 7.5 10 5" />
        <line x1="14" y1="7.5" x2="5" y2="7.5" />
      </svg>
    </button>
  );
}
