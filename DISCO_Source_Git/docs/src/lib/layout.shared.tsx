import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { base, repository } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="brand">
          <img src={`${base}/images/disco-mark.svg`} alt="" className="dark:hidden" />
          <img src={`${base}/images/disco-mark-dark.svg`} alt="" className="hidden dark:block" />
          DISCO
        </span>
      ),
    },
    githubUrl: repository,
  };
}
