# Release policy
Use SemVer; 0.x interfaces may change with documented migration notes. Conventional Commits: feat, fix, docs, test, refactor, perf, ci, chore. main is stable; develop integrates features; feature/*, fix/*, docs/*, release/* and hotfix/* as needed. Use PRs and required CI checks. Pushing a branch is not a release.

Release gates: scoped requirements accepted, critical tests pass, lint/typecheck/build pass, security review, installation verified, README/changelog updated, release notes and owner approval. Only then create annotated vX.Y.Z tag and publish GitHub release/package. Alpha/RC tags also require approval. Never rewrite shared history. For regressions, publish a corrective patch after validation; document known issues.
