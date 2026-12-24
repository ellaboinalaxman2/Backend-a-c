"use client";

import Link from "@/lib/navigation";
import { usePathname } from "@/lib/navigation";
import { Code2, Settings } from "lucide-react";

export default function Navbar() {
  const pathname = usePathname();
  const isActive = (href) => (href === "/" ? pathname === "/" : pathname?.startsWith(href));

  return (
    <nav className="navbar">
      <Link href="/" className="brand">
        <span className="brand-icon">
          <Code2 size={20} />
        </span>
        Backend Intelligence
      </Link>
      <div className="nav-links">
        <Link href="/analyzer" className={isActive("/analyzer") ? "active" : ""}>
          Analyzer
        </Link>
        <Link href="/converter" className={isActive("/converter") ? "active" : ""}>
          Converter
        </Link>
        <Link href="/history" className={isActive("/history") ? "active" : ""}>
          History
        </Link>
      </div>
      <Link href="/settings" className={`settings-link ${isActive("/settings") ? "active" : ""}`}>
        <Settings size={15} /> Settings
      </Link>
    </nav>
  );
}
