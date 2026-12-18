/**
 * A product photo on its plinth (#4348)
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { BenchThumb } from './bench-thumb';

export interface BenchPhotoProps {
  readonly imageUrl: string | null;
  readonly name: string | null;
  readonly size: number;
  readonly className?: string;
}

export function BenchPhoto({ imageUrl, name, size, className = '' }: BenchPhotoProps): ReactElement {
  return (
    <span
      className={`bench-plinth ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      <BenchThumb className="bench-plinth__img" imageUrl={imageUrl} name={name} />
    </span>
  );
}
