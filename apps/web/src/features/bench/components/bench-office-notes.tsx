/**
 * Notes from the office (D12, scenario G03-6)
 *
 * Internal order notes an office user flagged "Show to packer", shown read
 * only above the item being packed. Absent when there are none, so an
 * ordinary parcel carries no empty block. Newest first, each with its author
 * and a calendar-relative time whose absolute form is on the `<time>` itself.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { Alert } from '../../../shared/ui/alert';
import type { BenchPackerNote } from '../api/bench-parcel.types';
import { describeBenchNoteTime, orderBenchOfficeNotes } from '../lib/bench-office-notes';

export interface BenchOfficeNotesProps {
  readonly notes: readonly BenchPackerNote[];
}

export function BenchOfficeNotes({ notes }: BenchOfficeNotesProps): ReactElement | null {
  const copy = useMessages('bench').parcel.officeNotes;
  if (notes.length === 0) return null;

  // One note reads as the mock's single line (author and time in the heading,
  // the text under it); two or more keep the list, which has to order them.
  if (notes.length === 1) {
    const [only] = notes;
    const time = describeBenchNoteTime(only.createdAt);
    return (
      <Alert
        tone="info"
        title={interpolate(copy.singleTitle, { author: only.authorUsername, time: time.label })}
        className="bench-office-note"
        data-testid="bench-office-notes"
      >
        <span className="bench-office-note__body" data-testid="bench-office-note">
          {only.body}
        </span>
      </Alert>
    );
  }

  return (
    <Alert
      tone="info"
      title={interpolate(copy.title, { count: notes.length })}
      className="bench-office-note"
      data-testid="bench-office-notes"
    >
      <ul className="bench-office-note__list">
        {orderBenchOfficeNotes(notes).map((note) => {
          const time = describeBenchNoteTime(note.createdAt);
          return (
            <li key={note.id} className="bench-office-note__item" data-testid="bench-office-note">
              <span className="bench-office-note__body">{note.body}</span>
              <span className="bench-office-note__meta">
                {note.authorUsername} ·{' '}
                <time dateTime={note.createdAt} title={time.full}>
                  {time.label}
                </time>
              </span>
            </li>
          );
        })}
      </ul>
    </Alert>
  );
}
