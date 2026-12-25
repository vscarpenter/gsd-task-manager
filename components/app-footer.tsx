"use client";

import Link from "next/link";

const footerLinkClass =
  "touch-target inline-flex items-center rounded-xs text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function FooterSep() {
  return <span aria-hidden="true">{" · "}</span>;
}

function FooterExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={footerLinkClass}>
      {children}
    </a>
  );
}

export function AppFooter() {
  const buildNumber = process.env.NEXT_PUBLIC_BUILD_NUMBER || "dev";
  const buildDate = process.env.NEXT_PUBLIC_BUILD_DATE || "unknown";

  return (
    <footer
      className="border-t border-border/70 bg-background px-4 py-3 text-xs text-foreground-muted sm:px-9"
    >
      <p className="text-center">
        Created by{" "}
        <FooterExternalLink href="https://vinny.dev/">
          {/* Non-breaking space keeps the name whole. At 320px the footer
              otherwise breaks it as "Vinny / Carpenter". */}
          Vinny&nbsp;Carpenter
        </FooterExternalLink>
        <FooterSep />
        <FooterExternalLink href="https://github.com/vscarpenter/gsd-task-manager">
          GitHub
        </FooterExternalLink>
        <FooterSep />
        <span className="whitespace-nowrap text-foreground-muted">
          v{buildNumber} · {buildDate}
        </span>
        <FooterSep />
        <Link href="/settings#feedback" className={footerLinkClass}>
          Send feedback
        </Link>
      </p>
    </footer>
  );
}
