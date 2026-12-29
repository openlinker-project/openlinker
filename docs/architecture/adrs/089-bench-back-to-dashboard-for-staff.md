# ADR-089: The bench links back to the dashboard for operator and admin

- **Status**: Accepted
- **Date**: 2026-11-30
- **Authors**: @norbert-kulus-blockydevs

## Context

`bench.route.tsx` documents that the bench links nowhere on purpose: the idle lock clears the session, and a link into the rest of the app would bounce a half-verified parcel to `/login`. Operators and admins who open the bench to help pack have no way back except the browser's back button. The v7 redesign (#4340) adds "Wróć do panelu".

## Decision

- Operator and admin get a back link. **Packers get nothing**; the bench is their whole app.
- It is **never offered under the idle lock**: the session is anonymous there, so the bounce to `/login` cannot happen.
- Leaving is safe: verified units are stored server-side and survive, and the parcel stays assigned to the person.
- If a box is open the link asks for confirmation first (#4343).
- The target is the page the user entered the bench from, otherwise `/orders`.
- The route header in `bench.route.tsx` is rewritten in the same change as #4343 so the comment stops being false.

## Alternatives considered

- **Keep the bench as a dead end**: rejected. Staff have no legitimate reason to be stranded.
- **Show the link to everyone**: rejected. A packer's session is bench-only, and the guest and app layouts already send them back.

## Consequences

**Pros:**
- Staff can leave and return without losing verified work.

**Cons / trade-offs:**
- The route header and the lock behaviour must stay in step; the link is hidden whenever the session is anonymous.

## References

- Related issues: #4340, #4343, #4376
