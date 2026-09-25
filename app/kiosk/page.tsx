import { KioskApp } from "@/components/kiosk/kiosk-app"

// No session check, no redirect — deliberately reachable with nobody logged
// in. This route stands in for a physical in-store kiosk: the device itself
// has no identity of its own, and a customer using it hasn't authenticated
// yet either. Identity only enters the picture once the device flow started
// by KioskApp completes. Excluded from app/(store)/layout.tsx's chrome by
// living outside the (store) route group — see proxy.ts's matcher for the
// matching auth-middleware exclusion.
export default function KioskPage() {
  return <KioskApp />
}
