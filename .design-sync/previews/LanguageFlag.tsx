// Ported from libs/ui/src/components/language-flag/language-flag.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { LanguageFlag } from '@openlinker/ui';

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 };


export const Polish = () => <span style={row}><LanguageFlag code="pl" /> Polski</span>;
export const English = () => <span style={row}><LanguageFlag code="en" /> English</span>;
