"use client";
import Link from "next/link";
import {
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuLink,
} from "@/components/ui/kobra-navigation";
import { Glider } from "@/components/ph/glider";
import { Icon } from "@/components/ph/icon";
import "./workshop.css";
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
      <header className="kb-mast">
        <div className="kb-bar">
          <Link href="/" className="kb-brand">
            <Glider />
            <span>Badge workshop</span>
          </Link>
          <NavigationMenu aria-label="Badge admin" className="kb-nav">
            <NavigationMenuList>
              {(
                [
                  ["Design", "/admin"],
                  ["Trotec Ruby", "/admin/produce"],
                  ["Stock", "/admin/inventory"],
                ] as const
              ).map(([label, href]) => (
                <NavigationMenuItem key={href}>
                  <NavigationMenuLink
                    active={path === href}
                    href={href}
                    aria-current={path === href ? "page" : undefined}
                  >
                    <Icon
                      name={
                        href === "/admin" ? "grid" : href === "/admin/produce" ? "bolt" : "bars"
                      }
                    />
                    {label}
                  </NavigationMenuLink>
                </NavigationMenuItem>
              ))}
            </NavigationMenuList>
          </NavigationMenu>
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
        </div>
      </header>
      <div className="kb-body">{children}</div>
    </>
  );
}
