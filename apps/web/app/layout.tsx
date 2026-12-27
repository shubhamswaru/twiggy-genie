import type { ReactNode } from 'react';
import './style.css';
export const metadata = {title: 'Twiggy Genie · Account'};
export default function Layout({children}: {children: ReactNode}) {
  return <html lang="en"><body><header>Twiggy <em>Genie</em></header><main>{children}</main></body></html>;
}
