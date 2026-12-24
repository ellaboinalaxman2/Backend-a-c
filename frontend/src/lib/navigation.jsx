import React from 'react';

export function Link({ href, children, ...props }) {
  return <a href={href} {...props}>{children}</a>;
}
export default Link;
export function usePathname() { return window.location.pathname; }
export function useSearchParams() { return new URLSearchParams(window.location.search); }
