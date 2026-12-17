"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * While a payment is settling, re-render the page from the server every few seconds, so a bank payment's
 * webhook (succeeded or failed) shows without a reload. Client state and the scroll position stay.
 */
export function RefreshWhilePending({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
