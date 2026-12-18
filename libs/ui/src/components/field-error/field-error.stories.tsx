/**
 * FieldError stories: the inline validation message under a form field.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FieldError } from '../../index';

const meta: Meta = { title: 'Components/FieldError', component: FieldError, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <FieldError id="nip-error" message="NIP must be 10 digits." /> };
