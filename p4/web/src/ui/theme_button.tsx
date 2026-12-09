import { nextChoice, type Theme, type ThemeChoice } from '../lib/theme';
import styles from './theme_button.module.css';

const LABEL: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' };

function Icon({ choice, label }: { choice: ThemeChoice; label: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round' as const,
    'stroke-linejoin': 'round' as const,
    'aria-hidden': true,
    focusable: 'false' as const,
  };
  if (choice === 'light') {
    return (
      <svg {...common} data-icon="sun">
        <title>{label}</title>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  if (choice === 'dark') {
    return (
      <svg {...common} data-icon="moon">
        <title>{label}</title>
        <path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z" />
      </svg>
    );
  }
  return (
    <svg {...common} data-icon="half">
      <title>{label}</title>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
    </svg>
  );
}

export function ThemeButton({ theme }: { theme: Theme }) {
  const choice = theme.choice.value;
  const shown = choice === 'system' ? `${LABEL[choice]} (${theme.effective.value})` : LABEL[choice];
  const name = `Theme: ${shown}. Switch to ${LABEL[nextChoice(choice)]}.`;
  return (
    <button type="button" class={styles.button} aria-label={name} onClick={() => theme.cycle()}>
      <Icon choice={choice} label={name} />
    </button>
  );
}
