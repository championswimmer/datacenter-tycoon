import { attributionCredits, credits as defaultCredits, type CreditsData } from "./credits";
import styles from "./CreditsPanel.module.css";

export interface CreditsPanelProps {
  /** Override the data (tests, storybook-style galleries). Defaults to `assets/credits.json`. */
  data?: CreditsData;
  onClose?: () => void;
  /** Inside a HUD dialog (which has its own title, scrolling and close button): drop the card chrome and the duplicate header. */
  embedded?: boolean;
}

/** In-game credits: generated assets, third-party kits (CC-BY entries always listed with author + licence). */
export function CreditsPanel({ data = defaultCredits, onClose, embedded = false }: CreditsPanelProps) {
  const attribution = attributionCredits(data);
  return (
    <section className={embedded ? `${styles.panel} ${styles.embedded}` : styles.panel} aria-labelledby="credits-title" data-testid="credits-panel">
      <header className={styles.header}>
        <h2 id="credits-title">Credits</h2>
        {onClose ? (
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close credits">
            ×
          </button>
        ) : null}
      </header>
      <p className={styles.lead}>
        {data.project.name} is licensed under the {data.project.license} licence. All 3D models are generated in code
        {data.thirdParty.length === 0 ? "; no third-party model kits are used." : ", plus the third-party packs below."}
      </p>
      <h3>Made in-house</h3>
      <ul className={styles.list}>
        {data.generated.map((g) => (
          <li key={g.id}>
            <strong>{g.name}</strong> — {g.description} <span className={styles.meta}>{g.author} · {g.license}</span>
          </li>
        ))}
      </ul>
      {data.thirdParty.length > 0 ? (
        <>
          <h3>Third-party assets</h3>
          <ul className={styles.list} data-testid="third-party-credits">
            {data.thirdParty.map((t) => (
              <li key={t.id}>
                <strong>{t.name}</strong> by {t.author} ·{" "}
                {t.licenseUrl ? (
                  <a href={t.licenseUrl} target="_blank" rel="noreferrer noopener">
                    {t.license}
                  </a>
                ) : (
                  t.license
                )}
                {t.usedFor ? <span className={styles.meta}> — {t.usedFor}</span> : null}
                {attribution.includes(t) ? <span className={styles.badge}>attribution</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
