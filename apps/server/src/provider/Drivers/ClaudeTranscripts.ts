/**
 * ClaudeTranscripts — locate and copy Claude Code session transcripts
 * between per-account config directories.
 *
 * Claude Code persists session transcripts at
 * `<configDir>/projects/<slug(cwd)>/<sessionId>.jsonl`. The slug derives
 * only from the project working directory — never from the account — so a
 * transcript written under one account's config dir resumes cleanly under
 * another's. This is what makes mid-thread account switching possible:
 * when a thread moves to a Claude instance whose config dir doesn't have
 * the session transcript yet, we copy it over before the SDK resumes.
 *
 * The slug algorithm mirrors Claude Code (v2.x): non-alphanumerics become
 * `-`; paths longer than 200 chars are truncated and suffixed with a
 * base36 Java-style string hash of the original path.
 *
 * @module provider/Drivers/ClaudeTranscripts
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const MAX_PROJECT_SLUG_LENGTH = 200;

function javaStringHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index++) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return hash;
}

export function claudeProjectSlug(projectPath: string): string {
  const slug = projectPath.replace(/[^a-zA-Z0-9]/g, "-");
  if (slug.length <= MAX_PROJECT_SLUG_LENGTH) return slug;
  return `${slug.slice(0, MAX_PROJECT_SLUG_LENGTH)}-${Math.abs(javaStringHash(projectPath)).toString(36)}`;
}

export function claudeSessionTranscriptPath(
  path: Path.Path,
  configDir: string,
  projectCwd: string,
  sessionId: string,
): string {
  return path.join(configDir, "projects", claudeProjectSlug(projectCwd), `${sessionId}.jsonl`);
}

export type EnsureClaudeResumeTranscriptResult =
  | { readonly outcome: "already-present" }
  | { readonly outcome: "copied"; readonly sourceConfigDir: string }
  | { readonly outcome: "not-found" };

/**
 * Make sure the transcript for `sessionId` exists under `configDir` so the
 * SDK can resume it there. When absent, search the other configured Claude
 * config dirs and copy the first match. Lookup failures on individual
 * candidates are swallowed — a half-readable sibling account must not
 * block the session from starting.
 */
export const ensureClaudeResumeTranscript = Effect.fn("ensureClaudeResumeTranscript")(function* (
  input: {
    readonly configDir: string;
    readonly candidateConfigDirs: ReadonlyArray<string>;
    readonly projectCwd: string;
    readonly sessionId: string;
  },
): Effect.fn.Return<
  EnsureClaudeResumeTranscriptResult,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const targetPath = claudeSessionTranscriptPath(
    path,
    input.configDir,
    input.projectCwd,
    input.sessionId,
  );
  const targetExists = yield* fileSystem
    .exists(targetPath)
    .pipe(Effect.orElseSucceed(() => false));
  if (targetExists) {
    return { outcome: "already-present" } as const;
  }

  const resolvedTargetDir = path.resolve(input.configDir);
  for (const candidate of input.candidateConfigDirs) {
    if (path.resolve(candidate) === resolvedTargetDir) continue;
    const sourcePath = claudeSessionTranscriptPath(
      path,
      candidate,
      input.projectCwd,
      input.sessionId,
    );
    const sourceExists = yield* fileSystem
      .exists(sourcePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!sourceExists) continue;

    const copied = yield* fileSystem.makeDirectory(path.dirname(targetPath), { recursive: true }).pipe(
      Effect.flatMap(() => fileSystem.copyFile(sourcePath, targetPath)),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (copied) {
      return { outcome: "copied", sourceConfigDir: candidate } as const;
    }
  }

  return { outcome: "not-found" } as const;
});
