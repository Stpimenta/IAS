import styles from "./toggle-switch.module.css";

interface ToggleSwitchProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (nextChecked: boolean) => void;
}

export function ToggleSwitch({ checked, disabled = false, label, onChange }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={[styles.track, checked ? styles.trackChecked : ""].filter(Boolean).join(" ")}
      onClick={() => onChange(!checked)}
    >
      <span
        className={[styles.thumb, checked ? styles.thumbChecked : ""].filter(Boolean).join(" ")}
      />
    </button>
  );
}
