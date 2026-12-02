/**
 * GiftsGuide (#3935)
 *
 * The "How gifts and bundles work" button and its drawer for the surfaces that
 * carry gifts or bundles (orders list and detail, return detail, pack bench,
 * stock movements). The words are per variant in the `gifts` namespace; the
 * mechanics (button, drawer, `?` key) are the shared `PageGuide` and
 * `GuideButton`.
 *
 * @module apps/web/src/features/gifts/components
 */
import { useMemo, type ReactElement, type ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import { DropdownMenuItem } from '../../../shared/ui/dropdown-menu';
import { GuideButton, PageGuide, useGuide, type GuideSection } from '../../../shared/ui/guide-drawer';

export type GiftsGuideVariant = 'list' | 'detail' | 'returns' | 'bench' | 'stock';

export interface GiftsGuideProps {
  variant: GiftsGuideVariant;
  /**
   * When given, the guide wraps these children and renders no button of its
   * own: the caller opens it with `useGuide()` (the bench's account menu item,
   * #4344).
   */
  children?: ReactNode;
}

export function GiftsGuide({ variant, children }: GiftsGuideProps): ReactElement {
  const copy = useMessages('gifts').guide;
  const text = copy.variants[variant];
  const sections = useMemo<GuideSection[]>(
    () =>
      Object.entries(text.sections).map(([id, section], index) => ({
        id: `gifts-${variant}-${id}`,
        number: String(index + 1).padStart(2, '0'),
        title: section.title,
        summary: section.tag,
        items: [],
        extra: (
          <div className="pm-gitem">
            {Object.entries(section)
              .filter(([key]) => /^p\d+$/.test(key))
              .map(([key, paragraph]) => (
                <p key={key}>{paragraph}</p>
              ))}
          </div>
        ),
      })),
    [text, variant],
  );
  const firstId = sections[0]?.id;

  return (
    <PageGuide
      title={text.title}
      lede={text.intro}
      sections={sections}
      {...(firstId === undefined ? {} : { defaultOpen: [firstId] })}
    >
      {children ?? <GuideButton label={text.button} data-testid="gifts-guide-open" />}
    </PageGuide>
  );
}

/** A menu row that opens the surrounding `GiftsGuide` (rendered with children). */
export function GiftsGuideMenuItem({ variant }: { variant: GiftsGuideVariant }): ReactElement | null {
  const openGuide = useGuide();
  const label = useMessages('gifts').guide.variants[variant].button;
  if (openGuide === null) return null;
  return (
    <DropdownMenuItem
      data-testid="gifts-guide-menu-item"
      onSelect={() => {
        openGuide(null);
      }}
    >
      {label}
    </DropdownMenuItem>
  );
}
