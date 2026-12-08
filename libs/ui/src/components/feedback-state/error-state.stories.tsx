/**
 * ErrorState stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, ErrorState } from '../../index';

const DefaultRender = () => (
  <ErrorState
    title="We couldn't reach Allegro"
    message="HTTP 503 from api.allegro.pl. Retry usually clears this."
    action={
      <Button tone="secondary" className="button--sm">
        Retry
      </Button>
    }
  />
);

const NoActionRender = () => (
  <ErrorState
    title="Admin role required"
    message="This page manages agent credentials — it requires an admin session."
  />
);

const CustomEyebrowRender = () => (
  <ErrorState
    eyebrow="Sync job 4a91"
    title="Catalogue replication failed"
    message="The connection returned 401 Unauthorized after the refresh token expired. Re-authorise the connection, then re-run the job."
    action={
      <Button tone="primary" className="button--sm">
        Re-authorise connection
      </Button>
    }
  />
);

const meta: Meta = {
  title: 'Components/ErrorState',
  component: ErrorState,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <DefaultRender /> };
export const NoAction: Story = { render: () => <NoActionRender /> };
export const CustomEyebrow: Story = { render: () => <CustomEyebrowRender /> };
