import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeAnswer } from '../lib/bench-answer';
import { BenchAnswerRow } from './bench-answer-row';

describe('BenchAnswerRow (#4348)', () => {
  it('should speak ok and info politely', () => {
    render(<BenchAnswerRow answer={makeAnswer('ok', 'Check', 'Mug · 1 of 2', 'One unit left.')} pending={0} />);

    expect(screen.getByTestId('bench-answer-polite')).toHaveTextContent('Mug · 1 of 2. One unit left.');
    expect(screen.getByTestId('bench-answer-assertive')).toBeEmptyDOMElement();
  });

  it('should speak warn and err assertively', () => {
    render(<BenchAnswerRow answer={makeAnswer('err', 'X', 'Wrong product')} pending={0} />);

    expect(screen.getByTestId('bench-answer-assertive')).toHaveTextContent('Wrong product');
    expect(screen.getByTestId('bench-answer-polite')).toBeEmptyDOMElement();
  });

  it('should say it is saving when only gestures in flight are known', () => {
    render(<BenchAnswerRow answer={null} pending={2} />);

    expect(screen.getByTestId('bench-answer')).toHaveTextContent('Saving the scan…');
    expect(screen.getByTestId('bench-answer')).toHaveTextContent('in flight: 2');
  });

  it('should render nothing with no answer and nothing in flight', () => {
    render(<BenchAnswerRow answer={null} pending={0} />);

    expect(screen.queryByTestId('bench-answer')).not.toBeInTheDocument();
  });
});
