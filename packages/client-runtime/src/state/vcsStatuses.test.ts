import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { GitCommandError } from "@t3tools/contracts/git";
import { describe, expect, it } from "vite-plus/test";

import { isRetryableVcsStatusError, type VcsStatusError } from "./vcsStatuses.ts";

describe("isRetryableVcsStatusError", () => {
  it("retries transient git command errors", () => {
    const error = new GitCommandError({
      operation: "status",
      command: "git status",
      cwd: "/tmp/repo",
      detail: "Unable to create .git/index.lock: File exists",
    });
    expect(isRetryableVcsStatusError(error as VcsStatusError)).toBe(true);
  });

  it("does not retry authorization errors", () => {
    const error = new EnvironmentAuthorizationError({
      requiredScope: "filesystem:read",
      message: "Forbidden",
    });
    expect(isRetryableVcsStatusError(error as VcsStatusError)).toBe(false);
  });
});
