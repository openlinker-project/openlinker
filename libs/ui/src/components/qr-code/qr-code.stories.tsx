/**
 * QrCode stories: a pairing code at default and large sizes, and high error correction.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QrCode } from '../../index';

const meta: Meta = { title: 'Components/QrCode', component: QrCode, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const url = 'https://app.openlinker.io/bench/pair?code=PK-4F7Q-9XZ2';

export const Default: Story = { render: () => <QrCode value={url} ariaLabel="Pair this pack station" /> };
export const Large: Story = { render: () => <QrCode value={url} size={240} ariaLabel="Pair this pack station" /> };
export const HighErrorCorrection: Story = {
  render: () => <QrCode value="ORD-2026-118342" errorCorrectionLevel="H" ariaLabel="Order ORD-2026-118342" />,
};
