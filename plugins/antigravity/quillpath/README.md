# quillpath for Antigravity

An Antigravity plugin with two parts:

- quillpath's MCP server (`https://quillpath.app/v1/mcp`, Streamable HTTP);
- the `quillpath` skill, which teaches the agent how to work a desk.

## Install

From the Antigravity CLI (`agy`):

```
agy plugin install https://github.com/dotlabshq/quillpath/tree/main/plugins/antigravity/quillpath
```

Or from a local checkout:

```
agy plugin install ./plugins/antigravity/quillpath
```

## Sign in

After installing, open **Skills & Customizations** in Antigravity (or click the
**quillpath** sign-in card in chat) and authenticate with your quillpath
account. The browser opens on `quillpath.app`; sign in, pick the organization
and access (`read`, or `read` and `write`), and Antigravity is connected. No
API key is copied.

The connection appears as an agent (`agent:<client>@<handle>`) on the Agents
tab under `https://quillpath.app/account`, where you can revoke it at any time.

## Validate

```
agy plugin validate --strict ./plugins/antigravity/quillpath
```

## Publish to Antigravity Marketplace

1. Confirm `agy plugin validate --strict ./plugins/antigravity/quillpath` passes
   with zero errors and zero warnings.
2. Push this directory to a public GitHub repository.
3. Submit via the partner intake form at `https://antigravity.google/docs/plugins`.

Once published under `antigravity-plugins-partners`, users can install it with:

- `antigravity://customizations/marketplaces/antigravity-plugins-partners/plugins/quillpath`
- `antigravity://plugin/quillpath?marketplace=antigravity-plugins-partners`
