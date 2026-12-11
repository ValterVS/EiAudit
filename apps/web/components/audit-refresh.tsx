"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function AuditRefresh() {
  const router = useRouter();
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [router]);
  return null;
}
