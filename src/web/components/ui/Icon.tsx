import styles from "./icon.module.css";

export type IconName =
  | "shield-brand"
  | "shield-login"
  | "shield-armed"
  | "shield-disarmed"
  | "shield-offline"
  | "history"
  | "wifi"
  | "wifi-off"
  | "user"
  | "close"
  | "clock"
  | "refresh"
  | "alert"
  | "check"
  | "eye"
  | "eye-off";

export type IconSize = "sm" | "md" | "brand" | "login" | "emblem";

interface IconProps {
  name: IconName;
  size?: IconSize;
  className?: string;
}

const SIZE_CLASS: Record<IconSize, string> = {
  sm: styles.iconSm ?? "",
  md: styles.icon ?? "",
  brand: styles.iconBrand ?? "",
  login: styles.iconLogin ?? "",
  emblem: styles.iconEmblem ?? "",
};

export function Icon({ name, size = "md", className }: IconProps) {
  const classes = [styles.icon, SIZE_CLASS[size], className].filter(Boolean).join(" ");

  return (
    <span className={classes} aria-hidden="true">
      {renderSvg(name)}
    </span>
  );
}

function renderSvg(name: IconName) {
  switch (name) {
    case "shield-brand":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M12 2.5L4.5 5.8v5.5c0 5.1 3.2 9.6 7.5 11.1 4.3-1.5 7.5-6 7.5-11.1V5.8L12 2.5z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <rect x="8.8" y="10.5" width="6.4" height="5.2" rx="1.2" fill="currentColor" />
          <path
            d="M10.2 10.5V9a1.8 1.8 0 0 1 3.6 0v1.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case "shield-login":
      return (
        <svg viewBox="0 0 64 64" width="100%" height="100%" fill="none">
          <path
            d="M32 6L10 15.2v15.4c0 14.3 9.4 27.1 22 30.9 12.6-3.8 22-16.6 22-30.9V15.2L32 6z"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <rect x="22.5" y="28.5" width="19" height="14.5" rx="3" fill="currentColor" />
          <path
            d="M26.5 28.5v-4.2a5.5 5.5 0 0 1 11 0v4.2"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="32" cy="35.8" r="2.2" fill="var(--color-chrome)" />
        </svg>
      );

    case "shield-armed":
      return (
        <svg viewBox="0 0 64 64" width="100%" height="100%" fill="none">
          <path
            d="M32 6L10 15.2v15.4c0 14.3 9.4 27.1 22 30.9 12.6-3.8 22-16.6 22-30.9V15.2L32 6z"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <rect x="22.5" y="28.5" width="19" height="15" rx="3" fill="currentColor" />
          <path
            d="M26.5 28.5v-4.2a5.5 5.5 0 0 1 11 0v4.2"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M28.5 36l2.4 2.4 4.8-4.8"
            stroke="var(--color-chrome)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "shield-disarmed":
      return (
        <svg viewBox="0 0 64 64" width="100%" height="100%" fill="none">
          <path
            d="M32 6L10 15.2v15.4c0 14.3 9.4 27.1 22 30.9 12.6-3.8 22-16.6 22-30.9V15.2L32 6z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <rect x="22.5" y="29.5" width="19" height="14.5" rx="3" fill="currentColor" />
          <path
            d="M26.5 29.5v-5a5.5 5.5 0 0 1 10.7-1.8"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="32" cy="36.8" r="2.2" fill="var(--color-chrome)" />
        </svg>
      );

    case "shield-offline":
      return (
        <svg viewBox="0 0 64 64" width="100%" height="100%" fill="none">
          <path
            d="M32 6L10 15.2v15.4c0 14.3 9.4 27.1 22 30.9 12.6-3.8 22-16.6 22-30.9V15.2L32 6z"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeDasharray="5 4"
          />
          <path
            d="M32 22v13"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <circle cx="32" cy="42" r="2.4" fill="currentColor" />
        </svg>
      );

    case "history":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4 4.5v4.2h4.2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 8v4.2l2.8 1.6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "wifi":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M4.5 9.5a11.5 11.5 0 0 1 15 0M7.8 13a7 7 0 0 1 8.4 0M11 16.5a2.5 2.5 0 0 1 2 0"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="19.2" r="1.2" fill="currentColor" />
        </svg>
      );

    case "wifi-off":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M3.5 3.5l17 17"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M8.5 8.5a11.2 11.2 0 0 1 11 1M5 10a11.4 11.4 0 0 1 2-1.4M8.5 13.5a7 7 0 0 1 5.5-.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="19" r="1.2" fill="currentColor" />
        </svg>
      );

    case "user":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <circle cx="12" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M5.5 19.5c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case "close":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M6 6l12 12M18 6L6 18"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "clock":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M12 7.5v4.8l3.2 1.8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "refresh":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M19.5 4.5V9H15"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "alert":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M12 4L3.5 19h17L12 4z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M12 9.5v4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="12" cy="16.5" r="1" fill="currentColor" />
        </svg>
      );

    case "check":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "eye":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M2.5 12s3.6-6.5 9.5-6.5S21.5 12 21.5 12s-3.6 6.5-9.5 6.5S2.5 12 2.5 12z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );

    case "eye-off":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
          <path
            d="M3 3l18 18"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M10.5 5.7A10.6 10.6 0 0 1 12 5.5c5.9 0 9.5 6.5 9.5 6.5a17.7 17.7 0 0 1-3.3 4.3M6.6 6.6A17.7 17.7 0 0 0 2.5 12s3.6 6.5 9.5 6.5c1.7 0 3.2-.4 4.5-1.1"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M9.9 9.9a3 3 0 0 0 4.2 4.2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}
