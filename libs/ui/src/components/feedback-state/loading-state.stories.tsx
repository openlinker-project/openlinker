/**
 * LoadingState stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { LoadingState } from '../../index';

const DefaultRender = () => (
  <LoadingState
    title="Resolving 1,284 mappings"
    message="Building the offer↔product link table. This usually takes 30–60 seconds."
  />
);

const CustomEyebrowRender = () => (
  <LoadingState
    eyebrow="Catalogue sync"
    title="Replicating 6,412 products"
    message="Page 14 of 65 from prestashop.webservice.v1. Progress is resumable — leaving this page is safe."
  />
);

const ShortMessageRender = () => (
  <LoadingState title="Checking connection" message="Reaching api.allegro.pl…" />
);

const meta: Meta = {
  title: 'Components/LoadingState',
  component: LoadingState,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <DefaultRender /> };
export const CustomEyebrow: Story = { render: () => <CustomEyebrowRender /> };
export const ShortMessage: Story = { render: () => <ShortMessageRender /> };
