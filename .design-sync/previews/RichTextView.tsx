// Ported from libs/ui/src/components/rich-text-view/rich-text-view.stories.tsx (the design book) for design-sync.
import { RichTextView } from '@openlinker/ui';


export const Default = () => (
    <RichTextView html="<h2>Cotton T-shirt</h2><p>100% organic cotton, <strong>200 g/m²</strong>.</p><ul><li>Machine wash 40°C</li><li>Sizes S-XXL</li></ul>" />
  );
export const Empty = () => <RichTextView html={null} />;
export const CustomEmptyLabel = () => <RichTextView html="  " emptyLabel="PrestaShop sent no description" />;
