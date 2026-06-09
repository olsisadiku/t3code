import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  claudeProjectSlug,
  claudeSessionTranscriptPath,
  ensureClaudeResumeTranscript,
} from "./ClaudeTranscripts.ts";

const SESSION_ID = "11111111-2222-4333-8444-555555555555";

it.layer(NodeServices.layer)("ClaudeTranscripts", (it) => {
  describe("claudeProjectSlug", () => {
    it("replaces every non-alphanumeric character with a dash", () => {
      expect(claudeProjectSlug("/Users/olsi/Desktop/My Projects")).toBe(
        "-Users-olsi-Desktop-My-Projects",
      );
      expect(claudeProjectSlug("/srv/app_v2.1")).toBe("-srv-app-v2-1");
    });

    it("truncates long paths and appends a base36 hash of the original", () => {
      const longPath = `/very/${"a".repeat(220)}`;
      const slug = claudeProjectSlug(longPath);
      expect(slug.length).toBeLessThanOrEqual(200 + 1 + 8);
      expect(slug.startsWith(`-very-${"a".repeat(194)}`)).toBe(true);
      expect(slug).toMatch(/-[0-9a-z]+$/);
      // Deterministic: same input, same slug.
      expect(claudeProjectSlug(longPath)).toBe(slug);
    });
  });

  describe("ensureClaudeResumeTranscript", () => {
    const setup = Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "claude-transcripts-" });
      const accountA = path.join(root, "account-a", ".claude");
      const accountB = path.join(root, "account-b", ".claude");
      const cwd = path.join(root, "workspace", "demo");
      return { fileSystem, path, accountA, accountB, cwd };
    });

    it.effect("copies the transcript from a sibling account config dir", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { fileSystem, path, accountA, accountB, cwd } = yield* setup;
          const sourcePath = claudeSessionTranscriptPath(path, accountA, cwd, SESSION_ID);
          yield* fileSystem.makeDirectory(path.dirname(sourcePath), { recursive: true });
          yield* fileSystem.writeFileString(sourcePath, '{"type":"summary"}\n');

          const result = yield* ensureClaudeResumeTranscript({
            configDir: accountB,
            candidateConfigDirs: [accountA, accountB],
            projectCwd: cwd,
            sessionId: SESSION_ID,
          });

          expect(result).toEqual({ outcome: "copied", sourceConfigDir: accountA });
          const targetPath = claudeSessionTranscriptPath(path, accountB, cwd, SESSION_ID);
          expect(yield* fileSystem.readFileString(targetPath)).toBe('{"type":"summary"}\n');
        }),
      ),
    );

    it.effect("is a no-op when the transcript already exists in the target dir", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { fileSystem, path, accountA, accountB, cwd } = yield* setup;
          const targetPath = claudeSessionTranscriptPath(path, accountB, cwd, SESSION_ID);
          yield* fileSystem.makeDirectory(path.dirname(targetPath), { recursive: true });
          yield* fileSystem.writeFileString(targetPath, "existing\n");
          const sourcePath = claudeSessionTranscriptPath(path, accountA, cwd, SESSION_ID);
          yield* fileSystem.makeDirectory(path.dirname(sourcePath), { recursive: true });
          yield* fileSystem.writeFileString(sourcePath, "other-account\n");

          const result = yield* ensureClaudeResumeTranscript({
            configDir: accountB,
            candidateConfigDirs: [accountA, accountB],
            projectCwd: cwd,
            sessionId: SESSION_ID,
          });

          expect(result).toEqual({ outcome: "already-present" });
          expect(yield* fileSystem.readFileString(targetPath)).toBe("existing\n");
        }),
      ),
    );

    it.effect("reports not-found when no candidate has the transcript", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { accountA, accountB, cwd } = yield* setup;

          const result = yield* ensureClaudeResumeTranscript({
            configDir: accountB,
            candidateConfigDirs: [accountA, accountB],
            projectCwd: cwd,
            sessionId: SESSION_ID,
          });

          expect(result).toEqual({ outcome: "not-found" });
        }),
      ),
    );
  });
});
