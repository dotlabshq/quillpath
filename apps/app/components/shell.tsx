"use client";

// quillpath poured into @baseworks/ui's Frame: two modules (Desk, List), the
// workspace switcher and account menu on the rail, New deal and the theme
// toggle in the top bar, the drawer in the frame's aside column, and the
// command palette filled with deals, people and commands on the selected deal.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Button,
  Frame,
  MenuHead,
  MenuItem,
  MenuSeparator,
  Popover,
  RailTip,
  ThemeToggle,
  type Module,
  type PaletteItem,
} from "@baseworks/ui";
import type { SearchHit } from "@quillpath/core";
import { useDealActions } from "@/lib/actions";
import { useApp, useQuery } from "@/lib/app-state";
import { LOCALES } from "@/lib/i18n";
import { BALLS, STAGES, initial, stageLabel } from "@/lib/present";
import { DATA_MODE } from "@/lib/data";
import {
  appUrl,
  SWITCH_PATH,
  accountPagePath,
  appRoute,
  invitationPath,
  logoutPath,
  orgPagePath,
} from "@/lib/boot";
import { resolvedTheme } from "@baseworks/ui";
import { Avatar } from "./avatar";
import { DealDrawer } from "./deal-drawer";
import { ICONS } from "./icons";
import { UndoToast } from "./undo-toast";

export const THEME_PREFIX = "qp";

export function Shell({ children }: { children: ReactNode }) {
  const { t, adapter, scope, version, session, selectedId, teammates, select, boot, locale } =
    useApp();
  const pathname = usePathname();
  const router = useRouter();
  const actions = useDealActions();

  const desk = useQuery(() => adapter.getDesk(scope), [adapter, scope, version]);
  const total = useQuery(() => adapter.listDeals({ scope, limit: 1 }), [adapter, scope, version]);
  const hits = useQuery(() => adapter.search(""), [adapter, version]);
  const selected = useQuery(
    () => (selectedId ? adapter.getDeal(selectedId).catch(() => null) : Promise.resolve(null)),
    [adapter, selectedId, version],
  );

  // "/" opens the palette, as in the prototype. The frame owns the palette's
  // open state and listens for ⌘K/Ctrl+K only, so "/" sends it that key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const modules: Module[] = [
    {
      // Desk and List are two views of the same deals: one rail item, List under it.
      key: "desk",
      href: appRoute("/"),
      title: t("nav.desk"),
      desc: t("nav.deskDesc"),
      items: [
        { label: t("nav.desk"), href: appRoute("/"), countKey: "mine" },
        { label: t("nav.list"), href: appRoute("/list"), countKey: "deals" },
      ],
    },
    {
      // The realm's contact directory (customers-service), decision 74.
      key: "customers",
      href: appRoute("/customers"),
      title: t("nav.customers"),
      desc: t("nav.customersDesc"),
      items: [{ label: t("nav.allCustomers"), href: appRoute("/customers") }],
    },
  ];
  const counts = { mine: desk.data?.piles.mine.length, deals: total.data?.total };

  const commands = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    const d = selected.data;
    if (d) {
      const name = d.title || t("deal.untitled");
      for (const s of STAGES)
        if (s !== d.stage)
          items.push({
            label: t("pal.stage", { deal: name, stage: stageLabel(t, s) }),
            intent: "deal.stage",
            run: () => void actions.setStage(d, s),
          });
      if (d.ball !== null)
        for (const b of BALLS)
          if (b !== d.ball)
            items.push({
              label: t("pal.ball", { deal: name, pile: t(`pile.${b}`) }),
              intent: "deal.ball",
              run: () => void actions.moveBall(d, b),
            });
      for (const m of teammates)
        if (m.id !== d.ownerId && teammates.length > 1)
          items.push({
            label: t("pal.assign", { deal: name, name: m.name }),
            intent: "deal.assign",
            run: () => void actions.assign(d, m.id),
          });
    }
    items.push({
      label: t("pal.newDeal"),
      intent: "deal.create",
      run: () => void actions.create(""),
    });
    items.push({
      label: t("pal.apiKeys"),
      intent: "settings.keys",
      run: () =>
        boot.authMode === "realm"
          ? window.location.assign(
              accountPagePath("keys", { returnTo: appUrl(pathname), lang: locale }),
            )
          : router.push(appRoute("/settings#keys")),
    });
    items.push({
      label: t("pal.webhooks"),
      intent: "settings.webhooks",
      run: () => router.push(appRoute("/settings#webhooks")),
    });
    for (const h of hits.data ?? []) items.push(hitCommand(h));
    return items;

    function hitCommand(h: SearchHit): PaletteItem {
      return {
        label:
          h.kind === "deal"
            ? t("pal.open", { deal: h.label })
            : t("pal.person", { name: h.label, deal: h.sub ?? "" }),
        intent: h.kind === "deal" ? "deal.open" : "person.open",
        run: () => select(h.dealId),
      };
    }
  }, [selected.data, hits.data, teammates, actions, t, select, router, boot, locale, pathname]);

  const workspace = session?.workspace;

  return (
    <>
      <Frame
        modules={modules}
        pathname={pathname}
        onNavigate={(href) => router.push(href)}
        counts={counts}
        icons={ICONS}
        commands={commands}
        railTop={<WorkspaceSwitcher />}
        railBottom={<UserMenu />}
        topbarLeft={
          DATA_MODE === "mock" ? (
            <span className="qp-mode" title={t("app.sample")}>
              <span className="dot" />
              <span className="txt">{t("app.sample")}</span>
            </span>
          ) : undefined
        }
        topbarRight={
          <>
            <ExtensionBadges />
            <Button small onClick={() => void actions.create("")} aria-label={t("deal.new")}>
              <span aria-hidden="true">+</span>
              <span className="qp-hide-narrow">{t("deal.new")}</span>
            </Button>
            <ThemeToggle prefix={THEME_PREFIX} />
          </>
        }
        footer={
          workspace && (
            <>
              <b>{workspace.name}</b>
              <small>{t(`role.${workspace.role}`)}</small>
            </>
          )
        }
        aside={<DealDrawer />}
      >
        {children}
      </Frame>
      <UndoToast />
    </>
  );
}

/** An extension route's answer may name a page to open; only https (or http on localhost). */
const openable = (url: string | undefined) =>
  !!url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(url);

/**
 * Status badges extensions add (placement `status`): a short text in the top bar, and an action
 * when the extension offers one. quillpath itself has none; with no extension nothing shows.
 */
function ExtensionBadges() {
  const { session, adapter, notify, t } = useApp();
  const hrefs = (session?.extensions ?? [])
    .filter((l) => l.placement === "status" && l.href.startsWith("/v1/x/"))
    .map((l) => l.href);
  const key = hrefs.join(" ");
  const [badges, setBadges] = useState<{ id: string; text: string; cta?: string; href?: string }[]>(
    [],
  );
  useEffect(() => {
    let live = true;
    void Promise.all(
      hrefs.map((href) =>
        adapter.openExtension(href).then(
          (r) => (typeof r.text === "string" && r.text ? { id: href, ...r, text: r.text } : null),
          () => null, // a status that cannot be read is simply not shown
        ),
      ),
    ).then((all) => live && setBadges(all.filter((b): b is NonNullable<typeof b> => !!b)));
    return () => {
      live = false;
    };
  }, [adapter, key]);
  if (!badges.length) return null;
  const act = async (href: string) => {
    try {
      const { url } = await adapter.openExtension(href);
      if (openable(url)) window.location.assign(url!);
    } catch (e) {
      notify(t("app.error", { message: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <>
      {badges.map((b) => (
        <span key={b.id} className="qp-ext-badge">
          <span className="txt">{b.text}</span>
          {b.cta && b.href?.startsWith("/v1/x/") && (
            <button type="button" className="cta" onClick={() => void act(b.href!)}>
              {b.cta}
            </button>
          )}
        </span>
      ))}
    </>
  );
}

function WorkspaceSwitcher() {
  const { t, session, switchWorkspace, boot, locale } = useApp();
  const current = session?.workspace;
  return (
    <Popover
      align="rail"
      label={t("workspace.menu")}
      trigger={({ toggle }) => (
        <button
          type="button"
          className="org-rail-btn"
          onClick={toggle}
          aria-label={t("workspace.menu")}
        >
          {initial(current?.name)}
          <span className="org-rail-caret">▾</span>
          {(boot.invitations?.length ?? 0) > 0 && (
            <span
              className="qp-invite-dot"
              aria-label={t("workspace.invitationsWaiting", { n: boot.invitations!.length })}
            />
          )}
          <RailTip title={current?.name ?? "…"} desc={t("workspace.menu")} />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuHead>{t("workspace.menu")}</MenuHead>
          {session?.workspaces.map((w) => (
            <MenuItem
              key={w.id}
              selected={w.id === current?.id}
              onClick={() => {
                close();
                switchWorkspace(w.id);
              }}
            >
              <span className="org-mark sm">{initial(w.name)}</span>
              <span className="qp-menu-text">
                {w.name}
                <small>
                  {w.memberCount === 0
                    ? t(`role.${w.role}`)
                    : w.memberCount > 1
                      ? t("workspace.team", { n: w.memberCount })
                      : t("workspace.personal")}
                </small>
              </span>
            </MenuItem>
          ))}
          {(boot.invitations?.length ?? 0) > 0 && (
            <>
              <MenuSeparator />
              <MenuHead>{t("workspace.invitations", { n: boot.invitations!.length })}</MenuHead>
              {boot.invitations!.map((inv) => (
                <MenuItem
                  key={inv.id}
                  onClick={() => {
                    close();
                    window.location.assign(invitationPath(inv.id, { lang: locale }));
                  }}
                >
                  <span className="org-mark sm">{initial(inv.orgName)}</span>
                  <span className="qp-menu-text">
                    {inv.orgName}
                    <small>
                      {inv.invitedBy
                        ? t("workspace.invitedBy", { role: inv.role, name: inv.invitedBy })
                        : t("workspace.invitedAs", { role: inv.role })}
                    </small>
                  </span>
                  <span className="qp-menu-out">↗</span>
                </MenuItem>
              ))}
            </>
          )}
          <MenuSeparator />
          {boot.authMode === "realm" ? (
            <MenuItem
              onClick={() => {
                close();
                window.location.assign(
                  orgPagePath("new", {
                    returnTo: SWITCH_PATH,
                    lang: locale,
                    theme: resolvedTheme(),
                  }),
                );
              }}
            >
              {t("workspace.new")}
            </MenuItem>
          ) : (
            <NotInPreview label={t("workspace.new")} close={close} />
          )}
        </>
      )}
    </Popover>
  );
}

function NotInPreview({ label, close }: { label: string; close: () => void }) {
  const { t, notify } = useApp();
  return (
    <MenuItem
      onClick={() => {
        close();
        notify(t("app.notInPreview"));
      }}
    >
      {label}
    </MenuItem>
  );
}

function UserMenu() {
  const { t, session, locale, setLocale, resetSampleData, adapter, boot, notify } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const user = session?.user;
  // Links the api's extensions add (none in quillpath itself). An api link answers the page to
  // open; it is asked with the org header, which a plain link would not carry.
  const extensionLinks = (session?.extensions ?? []).filter((l) => l.placement === "settings");
  const openExtension = async (href: string) => {
    if (/^https:\/\//.test(href)) return window.location.assign(href);
    try {
      const { url } = await adapter.openExtension(href);
      // Only https (http on localhost, for a local realm): never javascript: or plain http.
      if (openable(url)) window.location.assign(url!);
    } catch (e) {
      notify(t("app.error", { message: e instanceof Error ? e.message : String(e) }));
    }
  };
  // The active org as org-service's pages address it (slug, else id).
  const orgRef = boot.orgs
    ? (boot.orgs.find((o) => o.id === boot.orgId)?.slug ?? boot.orgId)
    : undefined;
  const openOrgPage = (page: "members" | "settings") =>
    window.location.assign(
      orgPagePath(page, {
        org: orgRef,
        returnTo: appUrl(pathname),
        lang: locale,
        theme: resolvedTheme(),
      }),
    );
  const openAccountPage = (page: "profile" | "tokens" | "keys") =>
    window.location.assign(
      accountPagePath(page, { returnTo: appUrl(pathname), lang: locale, theme: resolvedTheme() }),
    );
  return (
    <Popover
      align="rail"
      menuStyle={{ top: "auto", bottom: 0 }}
      label={t("user.menu")}
      trigger={({ toggle }) => (
        <button type="button" className="qp-user-btn" onClick={toggle} aria-label={t("user.menu")}>
          {user ? <Avatar id={user.id} name={user.name} size="lg" /> : "…"}
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="qp-menu-who">
            <b>{user?.name}</b>
            <small>
              {session && `${t(`role.${session.workspace.role}`)} · ${session.workspace.name}`}
            </small>
          </div>
          {/* The person's own account is iam-service's: its pages, outside quillpath (decision 71). */}
          <MenuHead>{t("user.sectionYou")}</MenuHead>
          {boot.authMode === "realm" ? (
            <>
              <MenuItem onClick={() => openAccountPage("profile")}>
                {t("user.profile")} <span className="qp-menu-out">↗</span>
              </MenuItem>
              <MenuItem onClick={() => openAccountPage("tokens")}>
                {t("user.tokens")} <span className="qp-menu-out">↗</span>
              </MenuItem>
            </>
          ) : (
            <NotInPreview label={t("user.profile")} close={close} />
          )}
          <MenuSeparator />
          {/* The workspace (org) is org-service's: these open its pages, outside quillpath (decision 69). */}
          <MenuHead>{t("user.sectionWorkspace")}</MenuHead>
          {boot.authMode === "realm" && orgRef ? (
            <>
              <MenuItem onClick={() => openOrgPage("members")}>
                {t("user.members")} <span className="qp-menu-out">↗</span>
              </MenuItem>
              <MenuItem onClick={() => openOrgPage("settings")}>
                {t("user.orgSettings")} <span className="qp-menu-out">↗</span>
              </MenuItem>
              {extensionLinks.map((l) => (
                <MenuItem key={l.id} onClick={() => void openExtension(l.href)}>
                  {l.label} <span className="qp-menu-out">↗</span>
                </MenuItem>
              ))}
            </>
          ) : (
            <NotInPreview label={t("user.members")} close={close} />
          )}
          <MenuSeparator />
          <MenuHead>{t("user.sectionConnections")}</MenuHead>
          <NotInPreview label={t("user.connections")} close={close} />
          {boot.authMode === "realm" ? (
            <MenuItem onClick={() => openAccountPage("keys")}>
              {t("user.apiKeys")} <span className="qp-menu-out">↗</span>
            </MenuItem>
          ) : (
            <MenuItem
              onClick={() => {
                close();
                router.push(appRoute("/settings#keys"));
              }}
            >
              {t("user.apiKeys")}
            </MenuItem>
          )}
          <MenuItem
            onClick={() => {
              close();
              router.push(appRoute("/settings#keys"));
            }}
          >
            {t("user.connectAgent")}
          </MenuItem>
          <MenuItem
            onClick={() => {
              close();
              router.push(appRoute("/settings#webhooks"));
            }}
          >
            {t("user.webhooks")}
          </MenuItem>
          <MenuSeparator />
          <MenuHead>{t("user.language")}</MenuHead>
          {LOCALES.map((l) => (
            <MenuItem
              key={l.id}
              selected={l.id === locale}
              onClick={() => {
                close();
                setLocale(l.id);
              }}
            >
              {l.label}
            </MenuItem>
          ))}
          <MenuSeparator />
          {adapter.mode === "mock" && (
            <MenuItem
              onClick={() => {
                close();
                resetSampleData();
              }}
            >
              {t("user.reset")}
            </MenuItem>
          )}
          {boot.authMode === "realm" ? (
            <MenuItem
              onClick={() => {
                close();
                window.location.assign(logoutPath("/"));
              }}
            >
              {t("user.signOut")}
            </MenuItem>
          ) : (
            <NotInPreview label={t("user.signOut")} close={close} />
          )}
        </>
      )}
    </Popover>
  );
}
