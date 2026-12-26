import styles from "./spinner.module.css";

export type SpinnerSize = "sm" | "lg" | "emblem";

interface SpinnerProps {
  size?: SpinnerSize;
  className?: string;
}

export function Spinner({ size = "sm", className }: SpinnerProps) {
  const classes = [styles.spinner, styles[size], className].filter(Boolean).join(" ");
  return <span className={classes} aria-hidden="true" />;
}
