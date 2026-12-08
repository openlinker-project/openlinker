// Ported from libs/ui/src/components/rich-text-editor/rich-text-editor.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { MASTER_DESCRIPTION_FORMAT, RichTextEditor } from '@openlinker/ui';


const noop = () => {};
const initial = '<h2>Cotton T-shirt</h2><p>100% organic cotton, <strong>200 g/m²</strong>.</p><ul><li>Machine wash 40°C</li><li>Sizes S-XXL</li></ul>';

const EditableRender = () => {
  const [value, setValue] = useState(initial);
  return <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value={value} onChange={setValue} aria-label="Product description" />;
};

export const Editable = () => <EditableRender />;
export const Disabled = () => <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value={initial} onChange={noop} disabled aria-label="Product description" />;
export const Empty = () => <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value="" onChange={noop} placeholder="Describe the product for buyers" aria-label="Product description" />;
export const FormatLoading = () => <RichTextEditor format={null} value="" onChange={noop} aria-label="Product description" />;
