// Ported from libs/ui/src/components/option-list/option-list.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { LanguageFlag, OptionList, TruckIcon } from '@openlinker/ui';


const noop = () => {};

function Languages() {
  const [value, setValue] = useState<'pl' | 'en'>('en');
  return (
    <OptionList
      options={[
        { value: 'pl', label: 'Polski', icon: <LanguageFlag code="pl" />, lang: 'pl' },
        { value: 'en', label: 'English', icon: <LanguageFlag code="en" /> },
      ]}
      value={value}
      onSelect={setValue}
      onDismiss={noop}
      autoFocus={false}
      entrance={false}
    />
  );
}

function Carriers() {
  const [value, setValue] = useState<'inpost' | 'dpd' | 'allegro'>('inpost');
  return (
    <OptionList
      options={[
        { value: 'inpost', label: 'InPost Paczkomat', icon: <TruckIcon />, meta: '12.99 PLN', badge: 'Default' },
        { value: 'dpd', label: 'DPD Courier', icon: <TruckIcon />, meta: '18.50 PLN' },
        { value: 'allegro', label: 'Allegro One Box', icon: <TruckIcon />, meta: '9.99 PLN', extra: 'Only for Allegro orders' },
      ]}
      value={value}
      onSelect={setValue}
      onDismiss={noop}
      autoFocus={false}
      entrance={false}
      showCheck={false}
    />
  );
}

export const WithIcons = () => <Languages />;
export const WithMetaAndBadges = () => <Carriers />;
