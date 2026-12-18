/**
 * FormErrorSummary stories: a validation summary above a connection form.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FormErrorSummary } from '../../index';

const meta: Meta = { title: 'Components/FormErrorSummary', component: FormErrorSummary, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const MultipleErrors: Story = {
  render: () => (
    <FormErrorSummary
      errors={['Shop URL must start with https://', 'Webservice key is required', 'Stock safety buffer must be 0 or more']}
    />
  ),
};
export const SingleError: Story = { render: () => <FormErrorSummary errors={['Allegro client ID is required']} /> };
export const CustomTitle: Story = {
  render: () => <FormErrorSummary title="Could not save the connection" errors={['Margin must be below 100%']} />,
};
