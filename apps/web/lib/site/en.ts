// The public website's copy, in English (the source). Pages render this object; a second
// language is a second file of the same type. Inline markup in strings: `code`, **bold**
// and [label](href) (lib/site/rich.tsx). Facts come from SKILL.md, plugins/quillpath,
// docs/DECISIONS.md and PLAN.md; prices as the maintainers decided them on 2026-11-14 (USD).

export const SITE = {
  /** The hosted service. */
  host: "quillpath.app",
  origin: "https://quillpath.app",
  repo: "https://github.com/dotlabshq/quillpath",
  app: "/app",
  /** The hosted service's legal pages: dotlabs's, which cover quillpath (seller IXIR SOFTWARE SOLUTIONS SRL). */
  terms: "https://dotlabs.dev/terms.html",
  privacy: "https://dotlabs.dev/privacy.html",
  refunds: "https://dotlabs.dev/refunds.html",
} as const;

export type Block =
  | { kind: "p"; text: string }
  | { kind: "code"; label?: string; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "steps"; items: string[] }
  | { kind: "note"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] };

export interface DocSection {
  id: string;
  title: string;
  blocks: Block[];
}

export interface DocPage {
  title: string;
  lead: string;
  sections: DocSection[];
}

export interface Plan {
  name: string;
  price: string;
  per: string;
  /** The price per month when billed yearly, if there is one. */
  annual?: string;
  blurb: string;
  features: string[];
  cta: string;
  href: string;
  featured?: boolean;
}

const host = SITE.host;

export const en = {
  meta: {
    title: "quillpath — whose turn is it?",
    description:
      "A CRM for small service businesses that answers one question for every deal: whose turn is it? Agents keep it current, people decide. Open source.",
  },

  nav: {
    product: "Product",
    claude: "Claude",
    docs: "Docs",
    pricing: "Pricing",
    github: "GitHub",
    signIn: "Sign in",
    open: "Open quillpath",
    menu: "Menu",
    skip: "Skip to content",
  },

  home: {
    eyebrow: "A CRM for service businesses of 1 to 10 people",
    title: "Whose turn is it?",
    lead: "quillpath answers that for every piece of client work. Each deal sits in one of three piles: **Mine**, **Theirs**, **Done**. Your agents keep the piles current. You look, correct, and decide.",
    ctaPrimary: "Open quillpath",
    ctaSecondary: "Run it yourself",
    heroNote: "Open source · Works with Claude · Every change can be undone",

    desk: {
      label: "A quillpath desk",
      piles: [
        {
          name: "Mine",
          note: "oldest 8 days",
          sheets: [
            ["Orbit Health", "8d", "old"],
            ["Northwind Studio", "4d", ""],
            ["Corvid Analytics", "3d", ""],
            ["Pinecrest Dental", "new", ""],
          ],
        },
        {
          name: "Theirs",
          note: "oldest 19 days",
          sheets: [
            ["Kestrel Labs", "19d", "late"],
            ["Halden Legal", "6d", ""],
          ],
        },
        {
          name: "Done",
          note: "this week",
          sheets: [
            ["Fernhill Architects", "✓", "done"],
            ["Kite Education", "✓", "done"],
          ],
        },
      ],
      today: "Halden Legal · The proposal has had no reply for 6 days. A short reminder is ready.",
      todayActions: ["Send", "Later"],
    },

    problem: {
      title: "Work is not lost for lack of a pipeline chart.",
      body: "It is lost because a reply was owed and forgotten, a proposal went quiet and nobody noticed, or nobody knew which teammate had it. quillpath is built around those three failures, not around a sales funnel.",
    },

    ball: {
      title: "One question per deal. Two separate answers.",
      items: [
        {
          term: "The ball",
          text: "Who must act next: **mine** (we owe something), **theirs** (we are waiting on the client), or **done**. Sheets yellow as they wait; past ten days the count turns red.",
        },
        {
          term: "The owner",
          text: "Which teammate is responsible. Handing a deal to someone never moves the ball, and moving the ball never changes the owner. Drop a sheet on a teammate to delegate it.",
        },
      ],
    },

    principles: {
      title: "Agents enter the data. People decide.",
      lead: "Data entry is the reason CRMs die. In quillpath, agents do it: through the MCP server, the API, or the mail connector. People look at the desk and correct it.",
      items: [
        {
          title: "Nothing goes to a client on its own",
          text: "No agent emails, books or posts. To propose a follow-up, a question or a new deal, an agent raises a suggestion, and a person accepts it, edits it, or says later.",
        },
        {
          title: "Every write can be undone",
          text: "Every change, by a person or an agent, is an event in the organization's log, recorded under who made it. Undo takes back a whole command.",
        },
        {
          title: "What you set stays set",
          text: "A field a person edits is locked. Agents and imports respect the lock and never overwrite it.",
        },
        {
          title: "It explains itself",
          text: "Anything the system inferred keeps where it came from and how sure it is, so the drawer can answer “why does it say this?” in one line.",
        },
      ],
    },

    features: {
      title: "The whole product is one screen.",
      items: [
        {
          title: "The desk",
          text: "Three piles, longest-waiting on top. Drag a sheet to another pile, onto a teammate, or onto a day to put a meeting on it. On a phone, a tap does the same.",
        },
        {
          title: "Today",
          text: "A short list of suggestions with their evidence: a follow-up draft, a proposal that went quiet, a deal to confirm. Clear it in a couple of minutes.",
        },
        {
          title: "The list and the drawer",
          text: "Every deal, sortable and filterable. Open one to edit any field in place, add a note, and read its timeline.",
        },
        {
          title: "The command palette",
          text: "⌘K or `/`: find a deal or a person, change a stage, hand it off, create a deal. Undo is always one click away.",
        },
      ],
    },

    claude: {
      eyebrow: "Works with Claude",
      title: "Your desk, from your assistant.",
      lead: `quillpath is a Claude plugin. Its MCP server is at \`https://${host}/v1/mcp\`, and Claude signs in with OAuth: you approve in the browser, choose the organization and the access (read, or read and write), and no key is ever copied.`,
      steps: [
        "Add the plugin in Claude Code, or add the server as a custom connector in Claude Desktop.",
        "Sign in when Claude asks. The connection shows up as your agent on your account page, where you can remove it.",
        "Ask what is waiting on you, hand in a thread, schedule a meeting, or keep deals in step with another system. Claude raises suggestions; you decide.",
      ],
      code: "/plugin marketplace add dotlabshq/quillpath\n/plugin install quillpath@dotlabs-quillpath",
      codeLabel: "Claude Code",
      more: "Set it up",
    },

    mail: {
      title: "Mail from one shared inbox.",
      text: "People CC or BCC the organization's mailbox (for example `crm@yourcompany.com`) on what quillpath should see. A small connector on your side reads that mailbox and hands each message to quillpath, which finds the deal and sets whose turn it is. The mailbox password never leaves your machine, and only the subject and a short summary are kept.",
      badge: "Early",
    },

    api: {
      title: "A data source, not a silo.",
      items: [
        "REST API under `/v1`, with keys scoped to read or write.",
        "Signed webhooks with retries and a delivery log.",
        "A change feed: everything that happened since your last call.",
        "External ids, so another system can keep deals current by its own ids.",
      ],
    },

    open: {
      eyebrow: "Open source",
      title: "Run it yourself, or let us run it.",
      lead: "The whole stack is open: the web app, the API, and the services it signs in through. Try it on your own machine with Docker Compose in a few minutes.",
      selfTitle: "Self-host",
      selfItems: [
        "One `docker compose up`: web, api, and the realm (auth, org, iam, customers, foldbase).",
        "Your data stays on your server, in two volumes.",
        "Free. Upgrade by changing a version number.",
      ],
      selfCta: "Self-hosting guide",
      hostedTitle: "Hosted",
      hostedItems: [
        "Backups, security updates and availability taken care of.",
        `Sign in at ${host}; nothing to install.`,
        "The same code you can read and run yourself.",
      ],
      hostedCta: "See pricing",
    },

    notList: {
      title: "What quillpath is not.",
      lead: "Saying no keeps it calm.",
      items: [
        "Invoices, payments or accounting",
        "Lead scoring, forecasts or health scores",
        "Custom field builders and dashboard builders",
        "Points, badges or leaderboards",
      ],
    },

    final: {
      title: "Clear your desk.",
      text: "An empty Mine pile is the whole reward. No confetti.",
      cta: "Open quillpath",
      secondary: "Read the docs",
    },
  },

  pricing: {
    title: "Pricing",
    lead: "Priced per workspace, not per seat. Self-hosting is free. Every new workspace starts on Free and stays there unless you pick a plan.",
    // The maintainers, 2026-12-07: prices include VAT. Compliance's wording, the same on dotlabs.dev.
    tax: "All prices are in US dollars (USD), per organization per month, including VAT.",
    note: "Early access",
    noteText: "Paid plans open soon; nothing can be bought here yet.",
    annualLabel: "billed yearly",
    plans: [
      {
        name: "Free",
        price: "$0",
        per: "forever",
        blurb: "Try the desk on your own work.",
        features: [
          "1 person",
          "Up to 25 open deals",
          "REST API and MCP: bring your own AI",
          "Undo and the event log",
        ],
        cta: "Start free",
        href: SITE.app,
      },
      {
        name: "Starter",
        price: "$9",
        per: "per month",
        annual: "$7",
        blurb: "For a freelancer or a pair.",
        features: [
          "Up to 3 people",
          "Unlimited deals",
          "Mail from your organization's inbox, matched by rules",
          "Calendar links and .ics",
          "Hand deals to a teammate",
        ],
        cta: "Start with Starter",
        href: SITE.app,
      },
      {
        name: "Pro",
        price: "$19",
        per: "per month",
        annual: "$15",
        blurb: "For a small studio.",
        features: [
          "Up to 10 people",
          "Everything in Starter",
          "Webhooks",
          "Organization API keys for scripts and agents",
          "Email support",
        ],
        cta: "Start with Pro",
        href: SITE.app,
        featured: true,
      },
      {
        name: "Team",
        price: "$49",
        per: "per month",
        annual: "$39",
        blurb: "For a growing team.",
        features: [
          "Up to 25 people",
          "Everything in Pro",
          "Team mail visibility controls (coming)",
          "Priority email support",
        ],
        cta: "Start with Team",
        href: SITE.app,
      },
    ] satisfies Plan[],
    self: {
      title: "Self-hosted",
      text: "The same software on your own server, free. You run the backups, the updates and the uptime.",
      cta: "Self-hosting guide",
    },
    faq: [
      {
        q: "Is the hosted version different from the open source one?",
        a: "No. It is the same code, run for you, with backups and updates handled.",
      },
      {
        q: "Do agents cost extra?",
        a: "No. Connecting Claude, a local model or another MCP client is part of every plan; your assistant's own subscription is separate. quillpath runs no AI on your data: your agent does the thinking, under your own security policy.",
      },
      {
        q: "What happens when a workspace reaches the Free limit?",
        a: "Nothing is deleted and everything keeps working; you just cannot open more than 25 deals at once until you close some or pick a plan.",
      },
      {
        q: "Can I move from hosted to self-hosted?",
        a: "That is the intent: data export is planned before paid plans open.",
      },
    ],
  },

  docs: {
    title: "Docs",
    lead: "Run quillpath yourself, and connect Claude to it.",
    nav: "Documentation",
    pages: [
      {
        href: "/docs/self-hosting",
        title: "Self-hosting with Docker Compose",
        text: "Requirements, settings, first sign-in, upgrades and backups.",
      },
      {
        href: "/docs/claude",
        title: "Claude and MCP",
        text: "The plugin, the MCP server and how sign-in works.",
      },
    ],
    onThisPage: "On this page",
  },

  selfHosting: {
    title: "Self-hosting with Docker Compose",
    lead: "The whole stack on one machine: the quillpath web app and API, and the realm services they sign in through. Everything is in the repository's `selfhost/` folder.",
    sections: [
      {
        id: "what",
        title: "What runs",
        blocks: [
          {
            kind: "table",
            head: ["Service", "Image", "Does"],
            rows: [
              [
                "gateway",
                "`traefik`",
                "The one address the browser opens; routes each path to a service",
              ],
              [
                "web",
                "`ghcr.io/dotlabshq/quillpath-web`",
                "This website at `/` and the app at `/app`",
              ],
              [
                "api",
                "`ghcr.io/dotlabshq/quillpath-api`",
                "REST at `/v1`, MCP at `/v1/mcp`, webhooks; quillpath's database",
              ],
              [
                "auth",
                "`ghcr.io/dotlabshq/auth-service`",
                "Sign-in at `/auth`, tokens, OAuth for MCP clients",
              ],
              [
                "org",
                "`ghcr.io/dotlabshq/org-service`",
                "Organizations, members and roles, at `/org`",
              ],
              [
                "iam",
                "`ghcr.io/dotlabshq/iam-service`",
                "People, personal tokens and organization keys, at `/account`",
              ],
              [
                "customers",
                "`ghcr.io/dotlabshq/customers-service`",
                "The contact directory: companies and people",
              ],
              ["foldbase", "`ghcr.io/dotlabshq/foldbase`", "The realm's event store"],
            ],
          },
          {
            kind: "p",
            text: "Data lives in two Docker volumes: `api-data` (deals, events, webhooks) and `foldbase-data` (organizations, people, keys, contacts).",
          },
        ],
      },
      {
        id: "requirements",
        title: "Requirements",
        blocks: [
          {
            kind: "list",
            items: [
              "Docker with Compose v2 (`docker compose version`).",
              "`openssl` and `git`, to fetch the files and make the secrets.",
              "About 2 GB of free memory for the eight containers.",
              "On Apple silicon the realm images run under emulation (they are published for `linux/amd64`); that works, a little slower.",
              "To serve other people: a host name and HTTPS in front of the gateway (any reverse proxy).",
            ],
          },
        ],
      },
      {
        id: "start",
        title: "Start",
        blocks: [
          {
            kind: "code",
            text: `git clone ${SITE.repo}.git\ncd quillpath/selfhost\n./secrets.sh\ndocker compose up -d --wait`,
          },
          {
            kind: "p",
            text: "`./secrets.sh` copies `.env.example` to `.env` and fills in fresh keys; running it again keeps what is there. Then open [http://localhost:8080](http://localhost:8080): the website is at `/`, the app at `/app`.",
          },
        ],
      },
      {
        id: "env",
        title: "Settings in .env",
        blocks: [
          {
            kind: "table",
            head: ["Setting", "Default", "Meaning"],
            rows: [
              [
                "`QUILLPATH_ORIGIN`",
                "`http://localhost:8080`",
                "The address people open. It is also the token issuer, so changing it later signs everyone out",
              ],
              [
                "`QUILLPATH_BIND`, `QUILLPATH_PORT`",
                "`127.0.0.1`, `8080`",
                "Where the gateway listens on this machine",
              ],
              [
                "`QUILLPATH_WEB_VERSION`, `QUILLPATH_APP_VERSION`, `QUILLPATH_API_VERSION`",
                "the current release",
                "Image versions; upgrading is changing these",
              ],
              [
                "`REALM_NODE_ENV`",
                "`development`",
                "`production` once the site is served over HTTPS",
              ],
              [
                "`AUTH_DEV_MODE`",
                "`1`",
                "`1`: one account with a built-in username and password form. `0`: your OIDC provider",
              ],
              [
                "`OIDC_ISSUER`, `OIDC_CLIENT_ID`",
                "empty",
                "Your OIDC provider, with `QUILLPATH_ORIGIN/auth/oidc/callback` as the redirect URI",
              ],
            ],
          },
          {
            kind: "note",
            text: "`.env` holds every key of your installation. Keep it out of version control and back it up with the data.",
          },
        ],
      },
      {
        id: "sign-in",
        title: "First sign-in",
        blocks: [
          {
            kind: "steps",
            items: [
              "Open `/app`. You are sent to the sign-in page at `/auth/login`.",
              "Sign in as `admin` with the `AUTH_DEV_PASSWORD` from `.env`.",
              "Create your organization when asked. You are its owner.",
              "You land on an empty desk. Create a deal with **New deal**, or connect Claude and let it fill the desk.",
            ],
          },
          {
            kind: "p",
            text: "The built-in form signs in a single account, which is right for trying quillpath alone. For a team, set `AUTH_DEV_MODE=0` and an OIDC provider (Google Workspace, Zitadel, Keycloak and the like), then invite teammates from the organization page at `/org`.",
          },
        ],
      },
      {
        id: "https",
        title: "Serving it on a domain",
        blocks: [
          {
            kind: "steps",
            items: [
              "Point a host name at the machine and put a TLS reverse proxy in front of port `8080`. Keep `QUILLPATH_BIND=127.0.0.1` when the proxy runs on the same machine: Docker publishes ports past ufw and similar firewalls.",
              "Set `QUILLPATH_ORIGIN=https://crm.example.com` and `REALM_NODE_ENV=production` in `.env`.",
              "Set `QUILLPATH_TRUSTED_PROXIES` to the address your proxy connects from, so the gateway trusts its forwarded headers.",
              "For more than one person, switch sign-in to your OIDC provider (`AUTH_DEV_MODE=0`).",
              "Run `docker compose up -d` again. The api's log warns while any of these is still at its development default.",
            ],
          },
          {
            kind: "p",
            text: "The MCP server is then at `https://crm.example.com/v1/mcp`, and Claude can sign in to it (Claude Desktop needs HTTPS for sign-in).",
          },
        ],
      },
      {
        id: "upgrade",
        title: "Upgrade",
        blocks: [
          {
            kind: "code",
            text: "cd quillpath/selfhost\ngit pull\n# set the new QUILLPATH_WEB_VERSION, QUILLPATH_APP_VERSION and QUILLPATH_API_VERSION in .env\ndocker compose pull\ndocker compose up -d --wait",
          },
          {
            kind: "p",
            text: "The api migrates its database when it starts. Back up first; going back to an older version after a migration is not supported.",
          },
        ],
      },
      {
        id: "backup",
        title: "Back up and restore",
        blocks: [
          {
            kind: "p",
            text: "Both stores are SQLite files inside the volumes. Stop the services that write them, copy the volumes, start again:",
          },
          {
            kind: "code",
            label: "Back up",
            text: 'docker compose stop api foldbase\nfor v in api-data foldbase-data; do\n  docker run --rm -v quillpath_$v:/data -v "$PWD":/backup alpine \\\n    tar czf /backup/$v-$(date +%F).tgz -C /data .\ndone\ndocker compose start api foldbase',
          },
          {
            kind: "code",
            label: "Restore",
            text: 'docker compose down\nfor v in api-data foldbase-data; do\n  docker run --rm -v quillpath_$v:/data -v "$PWD":/backup alpine \\\n    sh -c "rm -rf /data/* && tar xzf /backup/$v-<date>.tgz -C /data"\ndone\ndocker compose up -d --wait',
          },
          {
            kind: "note",
            text: "Keep the `.env` that belongs to a backup with it: the keys in it sign the tokens and services that the data refers to.",
          },
        ],
      },
      {
        id: "claude",
        title: "Connect Claude",
        blocks: [
          {
            kind: "p",
            text: "Point the plugin at your server with `QUILLPATH_URL`, or add `<your origin>/v1/mcp` as a connector. See [Claude and MCP](/docs/claude).",
          },
        ],
      },
      {
        id: "trouble",
        title: "When something is off",
        blocks: [
          {
            kind: "list",
            items: [
              "`docker compose ps` shows what is up; `docker compose logs -f <service>` shows why something is not.",
              "org, iam and customers restart until foldbase and auth answer; that is normal for the first minute.",
              "Signed out in a loop: `QUILLPATH_ORIGIN` must be exactly the address in the browser bar.",
            ],
          },
        ],
      },
    ],
  } satisfies DocPage,

  claudeDocs: {
    title: "Claude and MCP",
    lead: "quillpath is a Claude plugin: an MCP server for your desk, and a skill that teaches Claude how to work it.",
    sections: [
      {
        id: "plugin",
        title: "Claude Code",
        blocks: [
          {
            kind: "code",
            text: "/plugin marketplace add dotlabshq/quillpath\n/plugin install quillpath@dotlabs-quillpath",
          },
          {
            kind: "p",
            text: "Then open `/mcp` and choose quillpath › Authenticate. The browser opens on quillpath: sign in, choose the organization and the access (read, or read and write), and Claude is connected. No key is copied.",
          },
          {
            kind: "p",
            text: `The plugin talks to the hosted service by default. For your own server, set \`QUILLPATH_URL\` before starting Claude, for example \`QUILLPATH_URL=https://crm.example.com\`.`,
          },
          { kind: "p", text: "Without the plugin:" },
          {
            kind: "code",
            text: `claude mcp add --transport http quillpath https://${host}/v1/mcp`,
          },
        ],
      },
      {
        id: "desktop",
        title: "Claude Desktop",
        blocks: [
          {
            kind: "list",
            items: [
              "**Plugins:** Customize › Plugins can add the same marketplace by its repository. The MCP server then shows on the plugin's Connectors tab.",
              `**Connector by URL:** Customize › Connectors › Add custom connector, with \`https://${host}/v1/mcp\`. On Team and Enterprise plans an owner can add it once for the organization; each member signs in for themselves.`,
            ],
          },
          {
            kind: "note",
            text: "Claude Desktop opens only an https sign-in page, so a server on plain `http://localhost` is reached from Claude Code instead.",
          },
        ],
      },
      {
        id: "how",
        title: "How sign-in works",
        blocks: [
          {
            kind: "list",
            items: [
              "Without a token, `/v1/mcp` answers 401 and points the client at its metadata; the client discovers the authorization server on the same host.",
              "You approve in the browser. The client gets a short-lived access token for `/v1/mcp` and a rotating refresh token, for one organization and the access you chose.",
              "A read connection sees only the reading tools. Writes are recorded with actor type `mcp`, under your agent.",
              "The connection is listed as your agent on the Agents tab under `/account`. Removing it there ends it.",
            ],
          },
        ],
      },
      {
        id: "keys",
        title: "Scripts and connectors",
        blocks: [
          {
            kind: "p",
            text: "For headless use, make an organization key at `/account/keys` and send it as `Authorization: Bearer bwt_…` to the same endpoint. Keep keys in the environment or a secret manager, never in a repository or a prompt.",
          },
        ],
      },
      {
        id: "tools",
        title: "What Claude can do",
        blocks: [
          {
            kind: "table",
            head: ["Read", "Write"],
            rows: [
              [
                "`quillpath_get_desk`: the three piles",
                "`quillpath_move_ball`: say whose turn it is",
              ],
              [
                "`quillpath_list_deals`, `quillpath_search`",
                "`quillpath_create_deal`, `quillpath_update_deal`",
              ],
              [
                "`quillpath_get_deal`: timeline, locks, provenance",
                "`quillpath_assign_owner`, `quillpath_add_note`",
              ],
              ["`quillpath_list_meetings`", "`quillpath_schedule_meeting`"],
              [
                "`quillpath_changes_since`: what changed",
                "`quillpath_ingest_message`: hand in one email",
              ],
              [
                "`quillpath_lookup_external`",
                "`quillpath_upsert_deals`: keep deals in step by external id",
              ],
              ["`quillpath_list_suggestions`", "`quillpath_raise_suggestion`: a person decides"],
            ],
          },
          {
            kind: "p",
            text: "Every write returns a `commandId`, and `quillpath_undo` takes the command back. No tool sends anything to a client, and deciding a suggestion is always a person's step.",
          },
        ],
      },
    ],
  } satisfies DocPage,

  footer: {
    tagline: "Whose turn is it?",
    product: "Product",
    resources: "Resources",
    links: {
      app: "Open the app",
      pricing: "Pricing",
      selfHost: "Self-hosting",
      claude: "Claude and MCP",
      source: "Source code",
      terms: "Terms",
      privacy: "Privacy",
      refunds: "Refunds and withdrawal",
    },
    legal: "Legal",
    by: "by dotlabs",
    openSource: "Open source",
  },
} as const;

export type SiteCopy = typeof en;
