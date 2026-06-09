/**
 * ClaudeTranscriptLocator — enumerate every configured Claude config
 * directory so session transcripts can be found across accounts.
 *
 * Each Claude provider instance owns an isolated config dir
 * (`<homePath>/.claude`, or the user's default `~/.claude` when no
 * homePath override is set). When a thread switches between Claude
 * accounts mid-conversation, the adapter asks this service for all
 * candidate dirs and copies the session transcript into the target
 * account's dir before resuming (see `ensureClaudeResumeTranscript`).
 *
 * Best-effort by design: settings read failures and malformed instance
 * configs yield an empty/partial list rather than failing the session.
 *
 * @module provider/Services/ClaudeTranscriptLocator
 */
import { ClaudeSettings } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerSettingsService } from "../../serverSettings.ts";
import { resolveClaudeConfigDir } from "../Drivers/ClaudeHome.ts";
import { deriveProviderInstanceConfigMap } from "../Layers/ProviderInstanceRegistryHydration.ts";

export interface ClaudeTranscriptLocatorShape {
  /**
   * Absolute paths of every configured Claude instance's config dir,
   * deduped, in settings-author order. Always includes the default
   * (`~/.claude`) dir so transcripts created before an account had a
   * custom home remain reachable.
   */
  readonly listClaudeConfigDirs: Effect.Effect<ReadonlyArray<string>>;
}

const decodeClaudeSettings = Schema.decodeUnknownEffect(ClaudeSettings);

export class ClaudeTranscriptLocator extends Context.Service<
  ClaudeTranscriptLocator,
  ClaudeTranscriptLocatorShape
>()("t3/provider/Services/ClaudeTranscriptLocator") {
  static readonly layer: Layer.Layer<
    ClaudeTranscriptLocator,
    never,
    Path.Path | ServerSettingsService
  > = Layer.effect(
    ClaudeTranscriptLocator,
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const path = yield* Path.Path;

      const listClaudeConfigDirs = Effect.gen(function* () {
        const dirs: Array<string> = [];
        const pushDir = (dir: string) => {
          if (!dirs.includes(dir)) dirs.push(dir);
        };

        // The default config dir is always a candidate: transcripts created
        // before multi-account setup live there.
        pushDir(yield* resolveClaudeConfigDir({ homePath: "" }));

        const settings = yield* serverSettings.getSettings.pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (settings === undefined) {
          return dirs as ReadonlyArray<string>;
        }

        for (const config of Object.values(deriveProviderInstanceConfigMap(settings))) {
          if (config.driver !== "claudeAgent") continue;
          const claudeSettings = yield* decodeClaudeSettings(config.config ?? {}).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          if (claudeSettings === undefined) continue;
          pushDir(yield* resolveClaudeConfigDir(claudeSettings));
        }

        return dirs as ReadonlyArray<string>;
      }).pipe(Effect.provideService(Path.Path, path));

      return { listClaudeConfigDirs } satisfies ClaudeTranscriptLocatorShape;
    }),
  );

  static readonly layerTest = (configDirs: ReadonlyArray<string>) =>
    Layer.succeed(ClaudeTranscriptLocator, {
      listClaudeConfigDirs: Effect.succeed(configDirs),
    });
}
