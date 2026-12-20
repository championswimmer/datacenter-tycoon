import styles from "./InsufficientFunds.module.css";
import { formatMoney } from "../../store/formatMoney.js";

interface InsufficientFundsProps {
  /** How much more cash is needed (positive number). */
  shortfall: number;
  /** Render as a compact inline badge (default) vs a larger block. */
  size?: "sm" | "md";
}

export function InsufficientFunds({ shortfall, size = "sm" }: InsufficientFundsProps) {
  return (
    <span
      className={[styles.badge, styles[`size-${size}`]].join(" ")}
      role="status"
      aria-label={`Insufficient funds — need ${formatMoney(shortfall)} more`}
    >
      <span className={styles.icon}>⚠</span>
      Need {formatMoney(shortfall)} more
    </span>
  );
}
