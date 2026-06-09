# Multiple Claude subscriptions

This fork adds first-class support for running T3 Code against **several
Claude subscriptions at once** — so when one account hits its usage limit,
you switch to another and keep working, even mid-conversation.

## Why

Claude subscriptions have rolling usage windows (5-hour and weekly). Heavy
users run out and either wait or juggle `CLAUDE_CONFIG_DIR` overrides by
hand in separate terminals. T3 Code already supported multiple provider
instances, but three things stood in the way of real multi-account use:

1. **Credential isolation was broken on macOS.** Upstream isolates
   instances by overriding `HOME`, but Claude Code keys its credential
   storage (the macOS Keychain service name) by `CLAUDE_CONFIG_DIR` — not
   `HOME`. Every instance silently shared one login. This fork sets
   `CLAUDE_CONFIG_DIR` per instance, which gives each account its own
   Keychain entry.
2. **Threads were locked to one account.** Claude session transcripts live
   in the account's config dir, so switching accounts mid-thread had no
   way to resume the conversation. This fork copies the session transcript
   into the target account's config dir on switch (transcript paths derive
   only from the project directory, never the account).
3. **No usage visibility.** The Claude Agent SDK reports rate-limit
   observations (`rate_limit_event`) during sessions; upstream dropped
   them. This fork stamps them onto the provider snapshot so the UI can
   show per-account usage and react when a limit is hit.

## Using it

### Add a second account

1. Settings → Providers → **Add provider instance** → choose **Claude**.
2. Give it a label (e.g. "Personal"). On the config step the home path is
   pre-filled with a managed, isolated directory
   (`~/.t3code/accounts/<instanceId>`). Keep it.
3. After adding, the instance card shows a login command like:

   ```bash
   HOME=~/.t3code/accounts/claudeAgent_personal \
   CLAUDE_CONFIG_DIR=~/.t3code/accounts/claudeAgent_personal/.claude \
   claude /login
   ```

   Run it in your terminal and sign in with the other subscription. The
   card shows the account email and plan once the next probe runs.

### Switch accounts

- **From the model picker:** every Claude account appears in the picker
  rail — including mid-thread. Tooltips show who is logged in and current
  usage. Picking a model under another account moves the conversation
  there; the session transcript is copied across so context is preserved.
- **When you run out:** a banner appears over the composer ("… hit its
  5-hour limit") with a one-click **Switch to <account>** button that
  targets the configured account with the most remaining headroom, plus
  the reset countdown.

## How it works

| Piece | Where |
| --- | --- |
| `CLAUDE_CONFIG_DIR` per instance | `apps/server/src/provider/Drivers/ClaudeHome.ts` |
| Rate-limit plumbing (SDK → snapshot) | `ClaudeAdapter.ts` → `ClaudeDriver.ts` → `ServerProvider.rateLimit` |
| Transcript handoff between accounts | `apps/server/src/provider/Drivers/ClaudeTranscripts.ts` + `ClaudeTranscriptLocator` |
| Cross-group switching policy | `supportsHandoff` on `ServerProviderContinuation`; enforced in `ProviderCommandReactor.ts` |
| Switcher UI / banner | `apps/web/src/accountSwitching.ts`, `ChatView.tsx`, `ModelPickerSidebar.tsx` |

### Notes and caveats

- Accounts added before this fork that used a custom `homePath` on macOS
  shared the default Keychain entry; after upgrading they need one
  re-login with the command shown on their card.
- Mid-thread switching starts a fresh Claude process on the new account
  resuming from the copied transcript. Claude-side caches are cold after a
  switch, so the first turn may be slower.
- Usage data appears after the first live session on an account (the SDK
  only reports rate limits during sessions).
