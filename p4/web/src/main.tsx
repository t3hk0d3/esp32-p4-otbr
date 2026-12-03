import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { render } from 'preact';
import { startTheme } from './lib/theme';

/** Shared theme state; the shell passes it to <ThemeButton theme={theme} />. */
export const theme = startTheme(window);

export function Placeholder() {
  return <h1>OTBR</h1>;
}

const root = document.getElementById('app');
if (root) {
  render(<Placeholder />, root);
}
