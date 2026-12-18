/**
 * SetupStepper stories: a connection wizard horizontally, vertically with meta, and with an attention step.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SetupStepper } from '../../index';

const meta: Meta = { title: 'Components/SetupStepper', component: SetupStepper, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const steps = ['Platform', 'Credentials', 'Capabilities', 'Review'];

const ClickableRender = () => {
  const [current, setCurrent] = useState(2);
  return <SetupStepper steps={steps} currentStep={current} completedSteps={new Set([0, 1])} maxReachedStep={2} onSelectStep={setCurrent} />;
};

export const Horizontal: Story = { render: () => <ClickableRender /> };
export const Vertical: Story = {
  render: () => (
    <SetupStepper orientation="vertical" steps={steps} currentStep={1} completedSteps={new Set([0])} stepMeta={['Allegro', 'OAuth pending', 'Not set', '']} />
  ),
};
export const Attention: Story = {
  render: () => (
    <SetupStepper steps={steps} currentStep={3} completedSteps={new Set([0, 2])} attentionSteps={new Set([1])} attentionLabel="Token expired" />
  ),
};
