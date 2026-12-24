import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { render } from 'preact';
import { startTheme } from './lib/theme';
import { Shell } from './shell/shell';
import { startAuth } from './state/auth';
import { startBoardStore } from './state/board';

/** Shared theme state; the shell passes it to <ThemeButton theme={theme} />. */
export const theme = startTheme(window);

const root = document.getElementById('app');
if (root) {
  startAuth();
  startBoardStore();
  render(<Shell theme={theme} />, root);
}
