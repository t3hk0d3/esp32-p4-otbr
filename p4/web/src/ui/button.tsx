import type { ButtonHTMLAttributes } from 'preact';
import styles from './button.module.css';

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'type'> & {
  variant?: 'primary' | 'plain';
  /** `submit` for the button of a form. */
  type?: 'button' | 'submit';
};

/** A button; `primary` for the one action a banner or panel asks for. */
export function Button({ variant = 'plain', ...rest }: ButtonProps) {
  return <button type="button" class={`${styles.button} ${styles[variant]}`} {...rest} />;
}
