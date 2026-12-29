# ADR-092: Return photos live in Postgres until a blob store exists

- **Status**: Accepted
- **Date**: 2026-12-21
- **Authors**: @norbert-kulus-blockydevs

## Context

Opening a returned parcel, the operator photographs what came back: a used shirt, a cracked mug, the defect a complaint is about. The photo is the evidence a refund, a refusal or a complaint decision rests on (#4624 E3). OpenLinker has no object or blob store; every byte it keeps is in Postgres.

## Decision

Photos are stored in Postgres, in `return_line_photos` (`bytea`), with hard limits enforced by `ReturnPhotoService`: at most five per return line, at most 1.5 MB each, JPEG, PNG or WebP only. The browser scales each photo to 1600 px JPEG before upload, so a typical photo is 200-400 kB. The bytes never travel on a list read (`select: false`); one endpoint serves one photo.

## Alternatives considered

- **Add an object store (S3-compatible) now**: rejected for this change - a new runtime dependency, credentials and a backup story every install must take on, for a feature whose worst case is five small photos per line.
- **Filesystem volume**: rejected - not shared between API replicas and not in the database backup, so a restore would leave records pointing at missing files.
- **Store only a link to a photo hosted elsewhere**: rejected - the operator has nowhere else to put it, and evidence that can vanish is not evidence.

## Consequences

**Pros:**
- One backup and one restore covers the evidence with the return it belongs to.
- No new infrastructure for any install.

**Cons / trade-offs:**
- Database size grows with photo volume: at the limits, about 7.5 MB per return line in the worst case, far less in practice.
- Large-scale photo use (thousands of returns a day) would want a blob store; the limits bound the damage until then.

**Migration path (if applicable):**
- When a blob store lands, move `content` out behind the same `ReturnPhotoRepositoryPort`; callers do not change.

## References

- Related issues: #4624
- Primary doc section: [docs/architecture-overview.md](../../architecture-overview.md) § 22 Returns
