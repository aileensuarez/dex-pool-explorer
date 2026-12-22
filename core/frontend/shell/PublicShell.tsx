import type { ReactNode } from 'react';
import NavLinks, { type NavItem } from './NavLinks';
import ProjectFooter from './ProjectFooter';

type Props = { name: string; links: NavItem[]; current?: string; header?: ReactNode; footer?: ReactNode; children: ReactNode };

// Nav + footer for public pages.
export default function PublicShell({ name, links, current, header, footer, children }: Props) {
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <header className="bar">
        <nav aria-label="Main">
          <a className="brand" href="/">{name}</a>
          <NavLinks links={links} current={current} />
          {header}
        </nav>
      </header>
      <main id="content" className="page" tabIndex={-1}>{children}</main>
      <footer className="bar foot">
        {footer}
        <ProjectFooter
          name={name}
          year={new Date().getUTCFullYear()}
          projectId="dex-pool-explorer"
          sourceHref="https://github.com/aileensuarez/dex-pool-explorer"
          notesPath="/notes/comparing-dex-pool-prices-across-networks"
          about={{ label: 'About', href: '/about' }}
          privacyHref="/privacy#privacy"
          projectLinks={[{ label: 'Historical replay', href: '/disagreements#portfolio-event' }]}
        />
      </footer>
    </>
  );
}
