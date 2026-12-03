import { render, screen } from '@testing-library/preact';
import { h } from 'preact';
import { describe, expect, it } from 'vitest';
import { Placeholder } from '../src/main';

describe('main', () => {
  describe('Placeholder', () => {
    describe('when rendered', () => {
      it('shows the OTBR heading', () => {
        render(h(Placeholder, {}));
        expect(screen.getByText('OTBR')).toBeTruthy();
      });
    });
  });
});
