// Ported from libs/ui/src/components/setup-stepper/setup-stepper.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { SetupStepper } from '@openlinker/ui';

const steps = ['Platform', 'Credentials', 'Capabilities', 'Review'];

export const Horizontal = () => {
  const [current, setCurrent] = useState(2);
  return <SetupStepper steps={steps} currentStep={current} completedSteps={new Set([0, 1])} maxReachedStep={2} onSelectStep={setCurrent} />;
};
export const Vertical = () => (
  <SetupStepper orientation="vertical" steps={steps} currentStep={1} completedSteps={new Set([0])} stepMeta={['Allegro', 'OAuth pending', 'Not set', '']} />
);
export const Attention = () => (
  <SetupStepper steps={steps} currentStep={3} completedSteps={new Set([0, 2])} attentionSteps={new Set([1])} attentionLabel="Token expired" />
);
