/**
 * KpiCard stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { KpiCard } from '../../index';

/**
 * Ported from /dev/ui (primitives-section.tsx "KPI & metric cards" + the
 * patterns-section settings strip). Tone is a real axis: `.kpi-card--{tone}`
 * recolours the top accent rule, the label, the value and the description.
 */

const grid4 = { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 } as const;
const grid2 = { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 } as const;

const TonesRender = () => (
  <div style={grid4}>
    <KpiCard label="Mappings synced" value="1,284" tone="neutral" />
    <KpiCard label="Pending review" value="6" tone="warning" />
    <KpiCard label="Conflicts" value="0" tone="success" />
    <KpiCard label="Sync failures · 24h" value="14" tone="error" />
  </div>
);

const WithDescriptionRender = () => (
  <div style={grid4}>
    <KpiCard label="Revenue · MTD" value="€184,902" tone="success" description="▲ 8.1% vs April" />
    <KpiCard label="Sync failures · 24h" value="14" tone="error" description="▲ 3 since 02:00" />
    <KpiCard
      label="Active offers"
      value="8,412"
      tone="neutral"
      description="Allegro 4,902 · PrestaShop 3,510"
    />
    <KpiCard label="Last full sync" value="3 m ago" tone="neutral" description="Allegro · Main" />
  </div>
);

const WithSparklineRender = () => (
  <div style={grid2}>
    <KpiCard
      label="Orders · 7d"
      value="2,847"
      tone="success"
      sparkline={[18, 22, 19, 27, 31, 26, 34, 30, 38, 41, 37, 45, 49, 52]}
      sparklineAriaLabel="Orders trend over 14 days"
      description="▲ 12.4% vs previous 7d"
    />
    <KpiCard
      label="Webhook rejections · 7d"
      value="63"
      tone="error"
      sparkline={[2, 3, 1, 4, 6, 5, 9, 7, 12, 11, 14, 18, 22, 27]}
      sparklineAriaLabel="Webhook rejection trend over 14 days"
      description="▲ 41 since Monday"
    />
  </div>
);

const WithValueSuffixRender = () => (
  <div style={grid2}>
    <KpiCard label="Ingest lag · p95" value="42" valueSuffix="s" tone="warning" />
    <KpiCard label="Channels live" value="4" valueSuffix="/ 6" tone="neutral" />
  </div>
);

const LinkedRender = () => (
  <div style={grid4}>
    <KpiCard label="Integration health" value="6 / 6" tone="warning" href="#connections" description="1 connection with failing jobs" />
    <KpiCard label="System health" value="OK" tone="success" href="#infrastructure" description="PostgreSQL, Redis, Worker" />
    <KpiCard label="Failed jobs" value="45" tone="error" href="#jobs" description="45 jobs need attention" />
    <KpiCard label="Queued jobs" value="0" tone="neutral" href="#queue" description="Queue empty" />
  </div>
);

const meta: Meta = {
  title: 'Components/KpiCard',
  component: KpiCard,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Tones: Story = { render: () => <TonesRender /> };
export const WithDescription: Story = { render: () => <WithDescriptionRender /> };
export const WithSparkline: Story = { render: () => <WithSparklineRender /> };
export const WithValueSuffix: Story = { render: () => <WithValueSuffixRender /> };
/** A card with `href` or `to`: corner arrow, lift on hover, press settle (#4526). */
export const Linked: Story = { render: () => <LinkedRender /> };
