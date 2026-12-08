// Ported from libs/ui/src/components/form-error-summary/form-error-summary.stories.tsx (the design book) for design-sync.
import { FormErrorSummary } from '@openlinker/ui';


export const MultipleErrors = () => (
    <FormErrorSummary
      errors={['Shop URL must start with https://', 'Webservice key is required', 'Stock safety buffer must be 0 or more']}
    />
  );
export const SingleError = () => <FormErrorSummary errors={['Allegro client ID is required']} />;
export const CustomTitle = () => <FormErrorSummary title="Could not save the connection" errors={['Margin must be below 100%']} />;
