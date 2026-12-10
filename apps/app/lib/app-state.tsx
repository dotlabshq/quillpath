"use client";

// UI state shared by the screens: which workspace and adapter, who is signed
// in, the Mine/Team scope, the selected deal, the language, and the toast.
// Writes go through run(), which calls the adapter, refreshes every query and
// offers Undo. With live data it also follows the change feed and refreshes
// when someone else changed something. Nothing here decides a business rule;
// the adapter does.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { DeskScope, MutationResult, Role, Teammate, Workspace } from "@quillpath/core";
import { loginPath, switchOrgPath, type Boot, type OrgSummary } from "./boot";
import { AdapterError, adapterFor, resetWorkspace, type DataAdapter, type Session } from "./data";
import { followFeed } from "./live-refresh";
import { DEFAULT_LOCALE, isLocale, translator, type Locale, type Translate } from "./i18n";

/** Where the language was kept before the realm's cookie; read once, so nobody loses theirs. */
const LEGACY_LOCALE_KEY = "qp.locale";
/**
 * The language is the realm's, one setting for every page on the host: auth's, org's and iam's
 * pages read and write this cookie (iam's /account saves it), and so does quillpath. No second
 * setting of our own.
 */
const REALM_LANG_COOKIE = "bw_lang";

function realmLanguage(): Locale | null {
  const m = document.cookie.match(/(?:^|;\s*)bw_lang=([^;]*)/);
  const v = m ? decodeURIComponent(m[1]!) : null;
  return isLocale(v) ? v : null;
}

function rememberRealmLanguage(l: Locale) {
  document.cookie = `${REALM_LANG_COOKIE}=${l}; Path=/; SameSite=Lax; Max-Age=31536000`;
}
const UNDO_MS = 9000;
const NOTICE_MS = 4000;
/** How often the live app asks the change feed for news while the tab is visible. */
export const POLL_MS = 4000;

export interface ToastState {
  message: string;
  commandId?: string;
  id: number;
}

interface AppState {
  boot: Boot;
  t: Translate;
  locale: Locale;
  setLocale: (l: Locale) => void;

  adapter: DataAdapter;
  session: Session | null;
  teammates: Teammate[];
  teammate: (id: string | undefined) => Teammate | undefined;
  switchWorkspace: (orgId: string) => void;
  resetSampleData: () => void;

  scope: DeskScope;
  setScope: (s: DeskScope) => void;

  selectedId: string | null;
  select: (id: string | null, opts?: { focusTitle?: boolean }) => void;
  focusTitle: boolean;

  /** Bumps after every write; queries depend on it. */
  version: number;
  /** The deal a write just moved to another pile, for the drop-in animation. */
  justMoved: string | null;

  run: (
    write: (a: DataAdapter) => Promise<MutationResult>,
    message: string | ((r: MutationResult) => string),
    opts?: { moves?: boolean },
  ) => Promise<MutationResult | undefined>;
  notify: (message: string) => void;
  toast: ToastState | null;
  undoToast: () => void;
  dismissToast: () => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp must be used inside AppProvider");
  return c;
}

const ROLE_OF: Record<OrgSummary["role"], Role> = {
  owner: "admin",
  admin: "admin",
  member: "member",
  viewer: "read_only",
};

/** Realm mode: the switcher lists the person's orgs; only the current one has a member count. */
function realmWorkspaces(orgs: OrgSummary[], current: Workspace): Workspace[] {
  return orgs.map((o) =>
    o.id === current.id
      ? { ...current, name: o.name }
      : { id: o.id, name: o.name, memberCount: 0, role: ROLE_OF[o.role] },
  );
}

export function AppProvider({ boot, children }: { boot: Boot; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);
  const [orgId, setOrgId] = useState(boot.orgId);
  const [generation, setGeneration] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [teammates, setTeammates] = useState<Teammate[]>([]);
  const [scope, setScope] = useState<DeskScope>("mine");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusTitle, setFocusTitle] = useState(false);
  const [version, setVersion] = useState(0);
  const [justMoved, setJustMoved] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Commands this tab wrote: their events need no refresh, run() already did one. */
  const ownCommands = useRef(new Set<string>());

  // `generation` is in the deps on purpose: bumping it recreates the mock after a reset.
  const adapter = useMemo(() => adapterFor(orgId), [orgId, generation]);
  const t = useMemo(() => translator(locale), [locale]);

  useEffect(() => {
    const realm = realmLanguage();
    if (realm) return setLocaleState(realm);
    try {
      const saved = localStorage.getItem(LEGACY_LOCALE_KEY);
      if (isLocale(saved)) {
        setLocaleState(saved);
        rememberRealmLanguage(saved);
      }
    } catch {
      /* storage blocked: stay in English */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const show = useCallback((next: Omit<ToastState, "id">, ms: number) => {
    setToast({ ...next, id: Date.now() });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const notify = useCallback((message: string) => show({ message }, NOTICE_MS), [show]);

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof AdapterError && e.code === "unauthenticated" && boot.authMode === "realm") {
        notify(t("app.signedOut"));
        window.location.assign(loginPath(window.location.pathname));
        return;
      }
      const message = e instanceof AdapterError || e instanceof Error ? e.message : String(e);
      notify(t("app.error", { message }));
    },
    [notify, t, boot.authMode],
  );

  const failRef = useRef(fail);
  failRef.current = fail;

  useEffect(() => {
    let live = true;
    Promise.all([adapter.session(), adapter.listTeammates()]).then(
      ([s, tm]) => {
        if (!live) return;
        setSession(boot.orgs ? { ...s, workspaces: realmWorkspaces(boot.orgs, s.workspace) } : s);
        setTeammates(tm);
      },
      (e: unknown) => live && failRef.current(e),
    );
    return () => {
      live = false;
    };
  }, [adapter, boot.orgs]);

  // Live refresh (lib/live-refresh.ts): a change this tab did not make
  // refetches every query, since they all depend on `version`.
  useEffect(() => {
    if (adapter.mode !== "live") return;
    const feed = followFeed(adapter, (id) => ownCommands.current.has(id));
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || stopped || document.visibilityState === "hidden") return;
      busy = true;
      try {
        if ((await feed.tick()) && !stopped) setVersion((v) => v + 1);
      } catch {
        /* offline or signed out: the next tick tries again; screens show their own errors */
      } finally {
        busy = false;
      }
    };
    void tick();
    const id = setInterval(() => void tick(), POLL_MS);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [adapter]);

  const run = useCallback<AppState["run"]>(
    async (write, message, opts) => {
      try {
        const result = await write(adapter);
        ownCommands.current.add(result.commandId);
        setVersion((v) => v + 1);
        setJustMoved(opts?.moves ? (result.dealId ?? null) : null);
        show(
          {
            message: typeof message === "function" ? message(result) : message,
            commandId: result.commandId,
          },
          UNDO_MS,
        );
        return result;
      } catch (e) {
        fail(e);
        return undefined;
      }
    },
    [adapter, show, fail],
  );

  const undoToast = useCallback(async () => {
    const commandId = toast?.commandId;
    if (!commandId) return;
    try {
      const result = await adapter.undo(commandId);
      ownCommands.current.add(result.commandId);
      setVersion((v) => v + 1);
      setJustMoved(result.dealId ?? null);
      notify(t("toast.undone"));
    } catch (e) {
      fail(e);
    }
  }, [toast, adapter, notify, fail, t]);

  const value = useMemo<AppState>(
    () => ({
      boot,
      t,
      locale,
      setLocale: (l) => {
        setLocaleState(l);
        rememberRealmLanguage(l);
      },
      adapter,
      session,
      teammates,
      teammate: (id) => teammates.find((m) => m.id === id),
      switchWorkspace: (id) => {
        if (id === orgId) return;
        if (boot.orgs) {
          // Realm: the server keeps the active org (qp_org cookie) and re-checks membership.
          window.location.assign(switchOrgPath(id));
          return;
        }
        setOrgId(id);
        setSelectedId(null);
        setSession(null);
        const name = session?.workspaces.find((w) => w.id === id)?.name ?? id;
        notify(t("workspace.switched", { name }));
      },
      resetSampleData: () => {
        resetWorkspace(orgId);
        setSelectedId(null);
        setGeneration((g) => g + 1);
        setVersion((v) => v + 1);
        setToast(null);
      },
      scope: teammates.length > 1 ? scope : "team",
      setScope,
      selectedId,
      select: (id, opts) => {
        setSelectedId(id);
        setFocusTitle(!!opts?.focusTitle);
      },
      focusTitle,
      version,
      justMoved,
      run,
      notify,
      toast,
      undoToast,
      dismissToast: () => setToast(null),
    }),
    [
      boot,
      t,
      locale,
      adapter,
      session,
      teammates,
      orgId,
      scope,
      selectedId,
      focusTitle,
      version,
      justMoved,
      run,
      notify,
      toast,
      undoToast,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Runs a read and re-runs it when `deps` change; keeps the last data while it reloads. */
export function useQuery<T>(
  read: () => Promise<T>,
  deps: readonly unknown[],
): { data: T | undefined; error: unknown; loading: boolean } {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({
    data: undefined,
    error: undefined,
    loading: true,
  });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    read().then(
      (data) => live && setState({ data, error: undefined, loading: false }),
      (error: unknown) => live && setState({ data: undefined, error, loading: false }),
    );
    return () => {
      live = false;
    };
    // The caller owns the dependency list.
  }, deps);
  return state;
}
