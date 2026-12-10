"use client";

// Desk | List, with counts, and the Mine/Team scope when the workspace has
// more than one member. The scope applies to both views.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp, useQuery } from "@/lib/app-state";
import { appRoute } from "@/lib/boot";

export function ViewTabs() {
  const { t, adapter, scope, setScope, version, teammates } = useApp();
  const pathname = usePathname();
  const desk = useQuery(() => adapter.getDesk(scope), [adapter, scope, version]);
  const list = useQuery(() => adapter.listDeals({ scope, limit: 1 }), [adapter, scope, version]);
  // Settings and Customers are not views of the deals: no tabs, no scope.
  if (pathname.startsWith(appRoute("/settings")) || pathname.startsWith(appRoute("/customers")))
    return null;
  const tabs = [
    { href: appRoute("/"), label: t("nav.desk"), count: desk.data?.piles.mine.length },
    { href: appRoute("/list"), label: t("nav.list"), count: list.data?.total },
  ];
  return (
    <div className="qp-vtabs">
      <nav className="qp-vtab-row" aria-label={t("view.tabs")}>
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className="qp-vtab"
            aria-current={pathname === tab.href ? "page" : undefined}
          >
            {tab.label}
            <em>{tab.count ?? ""}</em>
          </Link>
        ))}
      </nav>
      {teammates.length > 1 && (
        <div className="qp-scope" role="group" aria-label={t("scope.label")}>
          {(["mine", "team"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)}>
              {t(`scope.${s}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
