import { memo, type CSSProperties, type ReactNode } from "react";
export function Icon({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#${name}`} />
    </svg>
  );
}
export function IconDefinitions() {
  return (
    <svg className="icon-definitions" aria-hidden="true">
      <defs>
        <symbol id="star" viewBox="0 0 24 24">
          <path
            d="M12 1.5 14.8 9.2 22.5 12l-7.7 2.8-2.8 7.7-2.8-7.7L1.5 12l7.7-2.8Z"
            fill="currentColor"
            stroke="none"
          />
        </symbol>
        <symbol id="world" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17M12 3.5c5 5 5 12 0 17-5-5-5-12 0-17Z" />
        </symbol>
        <symbol id="folder" viewBox="0 0 24 24">
          <path d="M3 7V5h6l2 3h10v11H3V7Z" />
        </symbol>
        <symbol id="settings" viewBox="0 0 24 24">
          <path d="m9.5 3-.6 2.3-2 .9-2.2-.6L2.8 9l1.7 1.6v2.8L2.8 15l1.9 3.4 2.2-.6 2 .9.6 2.3h4.9l.7-2.3 2-.9 2.2.6 1.9-3.4-1.7-1.6v-2.8L21.2 9l-1.9-3.4-2.2.6-2-.9-.7-2.3Z" />
          <circle cx="12" cy="12" r="3" />
        </symbol>
        <symbol id="chevron" viewBox="0 0 24 24">
          <path d="m9 5 7 7-7 7" />
        </symbol>
        <symbol id="arrow" viewBox="0 0 24 24">
          <path d="M5 12h14m-6-6 6 6-6 6" />
        </symbol>
        <symbol id="external" viewBox="0 0 24 24">
          <path d="M14 4h6v6m0-6L10 14M10 4H4v16h16v-6" />
        </symbol>
        <symbol id="close" viewBox="0 0 24 24">
          <path d="m6 6 12 12M6 18 18 6" />
        </symbol>
        <symbol id="check" viewBox="0 0 24 24">
          <path d="m5 12 4 4L19 6" />
        </symbol>
        <symbol id="restart" viewBox="0 0 24 24">
          <path d="M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7" />
        </symbol>
        <symbol id="play" viewBox="0 0 24 24">
          <path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="bag" viewBox="0 0 24 24">
          <path d="M4 8h16l1 13H3L4 8Zm4 0V6a4 4 0 0 1 8 0v2" />
        </symbol>
        <symbol id="search" viewBox="0 0 24 24">
          <circle cx="10" cy="10" r="6" />
          <path d="m15 15 5 5" />
        </symbol>
        <symbol id="photo" viewBox="0 0 24 24">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8" cy="8" r="1.5" />
          <path d="m3 17 5-5 4 4 4-6 5 7" />
        </symbol>
        <symbol id="moon" viewBox="0 0 24 24">
          <path d="M20 14A8.5 8.5 0 0 1 10 3a9 9 0 1 0 10 11Z" />
        </symbol>
        <symbol id="lock" viewBox="0 0 24 24">
          <rect x="5" y="10" width="14" height="11" rx="2" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3m4 6v2" />
        </symbol>
        <symbol id="youtube" viewBox="0 0 24 24">
          <path
            fill="currentColor"
            stroke="none"
            d="M21.58 7.19a2.72 2.72 0 0 0-1.91-1.93C17.98 4.8 12 4.8 12 4.8s-5.98 0-7.67.46a2.72 2.72 0 0 0-1.91 1.93A28.44 28.44 0 0 0 2 12a28.44 28.44 0 0 0 .42 4.81 2.72 2.72 0 0 0 1.91 1.93c1.69.46 7.67.46 7.67.46s5.98 0 7.67-.46a2.72 2.72 0 0 0 1.91-1.93A28.44 28.44 0 0 0 22 12a28.44 28.44 0 0 0-.42-4.81ZM10 15.28V8.72L15.5 12 10 15.28Z"
          />
        </symbol>
        <symbol id="tiktok" viewBox="0 0 24 24">
          <path
            fill="currentColor"
            stroke="none"
            d="M16.6 3c.28 2.36 1.6 3.76 3.9 3.92v3.02a6.85 6.85 0 0 1-3.82-1.16v5.76c0 3.03-2.1 5.46-5.38 5.46-3.1 0-5.3-2.1-5.3-4.92 0-3.05 2.44-5.16 5.84-4.88v3.1c-1.55-.25-2.62.45-2.62 1.68 0 1.05.86 1.8 2.02 1.8 1.3 0 2.15-.82 2.15-2.48V3h3.21Z"
          />
        </symbol>
        <symbol id="discord" viewBox="0 0 24 24">
          <path
            fill="currentColor"
            stroke="none"
            d="M19.1 5.15A16.2 16.2 0 0 0 15.05 4l-.2.38c1.43.34 2.1.82 2.1.82a13.3 13.3 0 0 0-9.9 0s.67-.48 2.1-.82L8.95 4A16.2 16.2 0 0 0 4.9 5.15C2.33 9 1.64 12.74 2 16.43A16.42 16.42 0 0 0 6.98 19s.6-.72 1.08-1.35a6.97 6.97 0 0 1-1.7-.82l.4-.3c3.28 1.5 6.84 1.5 10.08 0l.4.3c-.55.36-1.12.64-1.7.82.48.63 1.08 1.35 1.08 1.35A16.42 16.42 0 0 0 22 16.43c.42-4.28-.7-7.98-2.9-11.28ZM8.85 14.2c-.98 0-1.79-.9-1.79-2s.79-2 1.79-2c.99 0 1.8.9 1.79 2 0 1.1-.8 2-1.79 2Zm6.3 0c-.98 0-1.79-.9-1.79-2s.79-2 1.79-2c.99 0 1.8.9 1.79 2 0 1.1-.8 2-1.79 2Z"
          />
        </symbol>
        <symbol id="microsoft" viewBox="0 0 24 24">
          <path
            d="M2 2h9v9H2zM13 2h9v9h-9zM2 13h9v9H2zM13 13h9v9h-9z"
            fill="currentColor"
            stroke="none"
          />
        </symbol>
        {/* Design A (Claude Design canvas) icon set. */}
        <symbol id="a-sparkle" viewBox="0 0 24 24">
          <path
            d="M12 2c.5 5.2 4.8 9.5 10 10-5.2.5-9.5 4.8-10 10-.5-5.2-4.8-9.5-10-10 5.2-.5 9.5-4.8 10-10z"
            fill="currentColor"
            stroke="none"
          />
        </symbol>
        <symbol id="a-home" viewBox="0 0 24 24">
          <path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z" />
        </symbol>
        <symbol id="a-globe" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8" />
          <path d="M4 12h16M12 4c2.6 2.8 2.6 13.2 0 16M12 4c-2.6 2.8-2.6 13.2 0 16" />
        </symbol>
        <symbol id="a-cube" viewBox="0 0 24 24">
          <path d="M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9z" />
          <path d="M4.5 7.5 12 11.5l7.5-4M12 11.5v9" />
        </symbol>
        <symbol id="a-image" viewBox="0 0 24 24">
          <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="m4.5 17.5 5-4.5 3.5 3 2.5-2 4 3.5" />
        </symbol>
        <symbol id="a-bag" viewBox="0 0 24 24">
          <path d="M5 8h14l-1 12H6L5 8Z" />
          <path d="M9 8V6a3 3 0 0 1 6 0v2" />
        </symbol>
        <symbol id="a-gear" viewBox="0 0 24 24">
          <path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z" />
          <path d="m19.4 15 .35 2.2-2 1.55-2.05-.85a8.55 8.55 0 0 1-1.25.72L14.15 21h-4.3l-.3-2.38a8.55 8.55 0 0 1-1.25-.72l-2.05.85-2-1.55L4.6 15a8.24 8.24 0 0 1-.18-1.45L2.5 12l1.92-1.55c.03-.5.1-.98.18-1.45l-.35-2.2 2-1.55 2.05.85c.4-.28.82-.52 1.25-.72L9.85 3h4.3l.3 2.38c.43.2.85.44 1.25.72l2.05-.85 2 1.55L19.4 9c.08.47.15.95.18 1.45L21.5 12l-1.92 1.55c-.03.5-.1.98-.18 1.45Z" />
        </symbol>
        <symbol id="a-folder" viewBox="0 0 24 24">
          <path d="M3 6.5h7l2 2h9V19H3V6.5Z" />
        </symbol>
        <symbol id="a-info" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5M12 8h.01" />
        </symbol>
        <symbol id="a-stop" viewBox="0 0 24 24">
          <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="a-upload" viewBox="0 0 24 24">
          <path d="M12 16V5m-4.5 4.5L12 5l4.5 4.5M5 19h14" />
        </symbol>
        <symbol id="a-file" viewBox="0 0 24 24">
          <path d="M7 3.5h7l4 4V20.5H7z" />
          <path d="M14 3.5v4h4" />
        </symbol>
        <symbol id="a-gauge" viewBox="0 0 24 24">
          <path d="M4.5 16.5a7.5 7.5 0 1 1 15 0" />
          <path d="m12 16.5 3.6-4.6" />
        </symbol>
        <symbol id="a-monitor" viewBox="0 0 24 24">
          <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
          <path d="M9 20h6M12 16.5V20" />
        </symbol>
        <symbol id="a-flag" viewBox="0 0 24 24">
          <path d="M6 21V4.5h10l-2 4 2 4H6" />
        </symbol>
        <symbol id="a-cap-min" viewBox="0 0 11 11">
          <path d="M1 5.5h9" />
        </symbol>
        <symbol id="a-cap-max" viewBox="0 0 11 11">
          <rect x="1" y="1" width="9" height="9" rx="1.6" />
        </symbol>
        <symbol id="a-cap-restore" viewBox="0 0 11 11">
          <rect x="1" y="3" width="7" height="7" rx="1.4" />
          <path d="M3 1h5.6A1.4 1.4 0 0 1 10 2.4V8" />
        </symbol>
        <symbol id="a-cap-close" viewBox="0 0 11 11">
          <path d="m1 1 9 9M10 1 1 10" />
        </symbol>
      </defs>
    </svg>
  );
}
const particles = Array.from({ length: 56 }, (_, i) => {
  const spark = i % 3 === 0,
    time = spark ? 13 + (i % 9) : 20 + (i % 13);
  const size = spark ? 8 + (i % 5) * 2.5 : i % 2 ? 1.5 : 2.2;
  return {
    spark,
    style: {
      left: `${(i * 43.73 + 5) % 100}%`,
      top: "-20px",
      width: size,
      height: size,
      "--static-top": `${(i * 29.37 + 3) % 100}%`,
      "--travel-time": `${time}s`,
      "--travel-delay": `-${(i * 7.13) % time}s`,
      "--shimmer-time": `${3 + (i % 6)}s`,
      "--shimmer-delay": `-${i % 8}s`,
      "--star-dim": spark ? 0.34 : 0.2,
      "--star-bright": spark ? 0.8 : 0.52,
    } as CSSProperties,
  };
});
export const Starfield = memo(function Starfield() {
  return (
    <>
      <div id="entry-stars" className="stars" aria-hidden="true">
        {particles.map((p, i) => (
          <span
            key={i}
            className={`entry-particle ${p.spark ? "is-spark" : "is-far"}`}
            style={p.style}
          >
            <i>
              {p.spark && (
                <svg viewBox="0 0 24 24">
                  <path
                    d="M12 0c.62 7.52 4.48 11.38 12 12-7.52.62-11.38 4.48-12 12C11.38 16.48 7.52 12.62 0 12 7.52 11.38 11.38 7.52 12 0Z"
                    fill="currentColor"
                    stroke="none"
                  />
                </svg>
              )}
            </i>
          </span>
        ))}
      </div>
    </>
  );
});

/** Design A page heading: a small eyebrow line over the page title, with optional actions on the right. */
export function PageHead({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="a-page-head a-rise">
      <div className="a-page-title">
        {eyebrow && (
          <p className="a-eyebrow">
            <Icon name="a-sparkle" />
            {eyebrow}
          </p>
        )}
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
