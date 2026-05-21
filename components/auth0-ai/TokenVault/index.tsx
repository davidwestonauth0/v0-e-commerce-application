"use client";

import { useEffect, useState } from "react";

import { TokenVaultConsentPopup } from "./popup";
import { TokenVaultConsentRedirect } from "./redirect";
import type { TokenVaultAuthProps } from "./TokenVaultAuthProps";

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobile(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return isMobile;
}

export function TokenVaultConsent(props: TokenVaultAuthProps) {
  const { mode } = props;
  const isMobile = useIsMobile();

  switch (mode) {
    case "popup":
      return <TokenVaultConsentPopup {...props} />;
    case "redirect":
      return <TokenVaultConsentRedirect {...props} />;
    case "auto":
    default:
      return isMobile ? (
        <TokenVaultConsentRedirect {...props} />
      ) : (
        <TokenVaultConsentPopup {...props} />
      );
  }
}
