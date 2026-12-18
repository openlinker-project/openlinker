/**
 * LanguageFlag stories: the inline flags shipped for the language switch.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { LanguageFlag } from '../../index';

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 };

const meta: Meta = { title: 'Components/LanguageFlag', component: LanguageFlag, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Polish: Story = { render: () => <span style={row}><LanguageFlag code="pl" /> Polski</span> };
export const English: Story = { render: () => <span style={row}><LanguageFlag code="en" /> English</span> };
