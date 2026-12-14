"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
export default function AdminNav({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [session, setSession] = useState<{ configured: boolean; username?: string }>();
  useEffect(() => {
    void fetch("/api/admin/session")
      .then((r) => r.json())
      .then(setSession)
      .catch(() => setSession({ configured: false }));
  }, []);
  return (
    <>
      <nav className="admin-links" aria-label="Badge admin">
        {(
          [
            ["Design", "/admin"],
            ["Production", "/admin/produce"],
            ["Inventory", "/admin/inventory"],
          ] as const
        ).map(([label, href]) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
            {label}
          </Link>
        ))}
        {session?.configured ? (
          <a
            className="login"
            onClick={() => {
              if (!session.username && /^#handoff=[a-f0-9]{64}$/.test(location.hash))
                sessionStorage.setItem("badge-handoff", location.hash);
            }}
            href={session.username ? "/api/admin/session?logout=1" : "/api/admin/session?login=1"}
          >
            {session.username ? session.username + " · Sign out" : "Sign in with Discord"}
          </a>
        ) : (
          <span className="login">Local drafts</span>
        )}
      </nav>
      {children}
    </>
  );
}
