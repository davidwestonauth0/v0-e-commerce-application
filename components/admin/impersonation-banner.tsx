// Shown when the current session's ID token carries an `act` claim — i.e.
// this is a delegated Session Delegation session, not a normal login. Auth0
// adds this claim automatically once api.authentication.setActor() runs in
// custom-token-exchange-impersonation.js; no extra Post-Login Action needed.
interface ImpersonationBannerProps {
  targetName: string
  actorEmail?: string
}

export function ImpersonationBanner({ targetName, actorEmail }: ImpersonationBannerProps) {
  return (
    <div className="w-full bg-amber-500 text-amber-950 text-sm">
      <div className="container mx-auto px-4 py-2 flex items-center justify-between gap-4">
        <p>
          Viewing as <strong>{targetName}</strong>
          {actorEmail && (
            <>
              {" "}— delegated by <strong>{actorEmail}</strong>
            </>
          )}
        </p>
        <a href="/auth/logout" className="underline font-medium whitespace-nowrap">
          End session
        </a>
      </div>
    </div>
  )
}
