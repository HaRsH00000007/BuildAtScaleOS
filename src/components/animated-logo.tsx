import { PRODUCT_NAME } from "./brand";
import { cx } from "./ui";

// The sidebar logo: a static card whose wordmark runs a 10-second loop of letter hop and light sweep (keyframes in globals.css).
// Letters are separate elements so they can hop one after another.
const LETTER_STAGGER_MS = 70;
const letters = [...[..."buildatscale"].map((char) => ({ char, os: false })), ...[..."OS"].map((char) => ({ char, os: true }))];

export function AnimatedLogo() {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-cream px-4 py-3 text-center">
      <span role="img" aria-label={PRODUCT_NAME} className="font-display text-lg font-bold tracking-tight text-ink">
        {letters.map(({ char, os }, i) => (
          <span key={i} aria-hidden className={cx("logo-letter", os && "text-brand-600")} style={{ animationDelay: `${i * LETTER_STAGGER_MS}ms` }}>
            {char}
          </span>
        ))}
      </span>
      <span aria-hidden className="logo-glint" />
    </div>
  );
}
