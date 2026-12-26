import styles from "./app-footer.module.css";

export function AppFooter() {
  return (
    <footer className={styles.footer}>
      <span>© IBPV Alarm System</span>
      <span className={styles.credit}>Desenvolvido por Sergio T. Pimenta</span>
      <a href="https://stpimenta.com" target="_blank" rel="noreferrer">
        stpimenta.com
      </a>
    </footer>
  );
}
