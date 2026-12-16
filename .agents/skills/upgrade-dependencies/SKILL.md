---
name: upgrade-dependencies
description: Inventory or upgrade npm workspace dependencies in relewise-sdk-javascript. Use for dependency audits, refreshes and upgrade PRs. Explicit upgrades include validation and shared Trello delivery by default.
---

# Upgrade Dependencies

## Goal
Upgrade direct npm dependencies to latest stable versions for this repository.

## Upgrade scope and delivery

An explicit upgrade invocation authorizes Trello, commit, push and PR creation by default. Never publish packages, merge or deploy. Respect narrower requests.

Choose one path. These scope rules override later Git and delivery instructions.

- Inventory or audit only: run read-only checks and stop before Git changes or external writes.
- Local only: inspect local status and diff, preserve unrelated work and stop on overlapping edits. Skip Git preflight, branch changes, remote Git operations, card requirements, both handoffs and delivery. Use read-only discovery, apply eligible changes locally, run repository validation, report and stop.
- Full delivery: before fresh preflight, inspect local status, branch and diff. Use the global skill for read-only card lookup. Check the task context, existing branches, cards and PRs for a matching unfinished run. This lookup must not create anything. If matched, use Resume. Otherwise use New full delivery.

### Resume: existing full delivery

For a card without an existing branch or implementation, follow New full delivery with that card. Otherwise verify the task, branch, diff and card. Preserve their identifiers and any in-scope edits. Use the existing worktree on the task branch or switch safely to it from a clean checkout. Stop if unrelated work makes this unsafe, the match is ambiguous or the branch cannot be verified. Confirm `git branch --show-current` matches the task branch before continuing. Skip new-run preflight, discovery and branch creation. Continue at the first unfinished step, including validation and delivery even if the updated branch now looks current.

### Read-only discovery

Apply all exclusions, range rules and compatibility policies below before deciding what qualifies. Keep reports outside the checkout. Do not edit manifests or lockfiles during discovery.

- npm: inspect each in-scope manifest and lockfile. Compare direct registry dependencies with stable releases using `npm view <package> versions --json` without installing. If using `npm outdated --json`, exit 1 can indicate outdated packages. Check the JSON and errors before interpreting it. Defer all installs and lockfile regeneration until implementation.

### New full delivery only

1. Apply repository preflight. When a card is supplied, invoke **Start work** in the global `$deliver-pr-with-trello` skill with that card before discovery.
2. Run read-only discovery. Stop and report incomplete results on failure. If no updates qualify, record the result on any supplied card and stop without creating a card, branch or PR.
3. For eligible changes, inspect local and remote branches and all PRs including closed ones. If no card was supplied, invoke **Start work** with that context. This phase must search for matching cards and reuse a confirmed match before considering creation. If an unfinished run is identified, leave this procedure immediately and follow Resume instead of step 4. For a new run, resolve the sequence across all three sources before creating a card. Exclude the supplied or reused task card itself from collision checks. Require a card before implementation and for every PR.
4. Create the selected branch before editing. Apply the repository upgrade rules and validation below.

With the local start date, use `chore/upgrade-dependencies-yyyyMMdd`, PR title `chore: upgrade dependencies (yyyy-MM-dd)` and new card title `Upgrade dependencies (yyyy-MM-dd)` with the shared routing prefix. For another independent run that day use the next unused sequence across branches, PRs and cards, e.g. branch ending `-2` and both titles ending `(2026-12-15 #2)`. Never overwrite an existing branch.

### Full delivery only

After validation, review the diff. Pass only intended dependency and compatibility changes to **Deliver work** in `$deliver-pr-with-trello`, targeting `main`. Supply versions before and after, fixes, deferrals with reasons and validation results for the card and PR. Let the global skill own delivery and review. Report the branch, card and PR links when created.

If `$deliver-pr-with-trello` is unavailable, stop before the first required lookup or handoff. Report the missing skill and resume when it is available. Never bypass the handoff.

## Preflight Git Safety
Run commands from repository root.

1. Require a strict clean worktree:
```powershell
git status --porcelain
```
Abort when any output exists.

2. Ensure `origin` exists:
```powershell
git remote get-url origin
```
Abort on failure.

3. Fetch refs:
```powershell
git fetch origin --prune
```
Abort on failure.

4. Switch to `main`:
```powershell
git switch main
```
Abort if switch is not safe.

5. Fast-forward local `main`:
```powershell
git pull --ff-only origin main
```
Abort if not fast-forward or if pull fails.

Do not continue when any preflight step fails.

## Version Range Preservation Rules
Preserve existing version-range declarations when upgrading dependencies.

- npm: If the current declaration uses comparator-range syntax (for example `>=1.1.6 <2.0.0`), keep it unchanged and do not rewrite it to caret/tilde/exact forms.
- Skip upgrade commands for dependencies already declared as ranges under the rules above.
- You may still report recommended minimum-version bumps when vulnerabilities or critical fixes are identified.

## Fixed Skip List
Skip these direct npm packages during routine dependency upgrades unless the user explicitly asks to upgrade them:

- `swagger-typescript-api`: keep the current declaration unchanged because major upgrades can rewrite generated SDK models and require script/template migration outside a routine dependency refresh.
- `@relewise/client` in integrations is both a peer and the local `file:../client` development dependency. Keep the link and peer range intact.
- `typescript` in `packages/client/tests/compatibility`: keep the older consumer compiler pinned so CI still tests two TypeScript versions.

Record fixed-skip packages in the PR summary and final output.


## Discover npm Manifests
Discover package manifests under `packages/`, excluding `node_modules`.

Preferred command:
```powershell
if (Get-Command rg -ErrorAction SilentlyContinue) {
    $manifestPaths = rg --files -g "packages/**/package.json" -g "!**/node_modules/**"
} else {
    $manifestPaths = Get-ChildItem -Path .\packages -Recurse -Filter package.json |
        Where-Object { $_.FullName -notmatch '\\node_modules\\' } |
        ForEach-Object { $_.FullName }
}
$manifestPaths = @($manifestPaths | Where-Object {
    $manifest = Get-Content -Raw -LiteralPath $_ | ConvertFrom-Json
    $manifest.dependencies -or $manifest.devDependencies
})
$manifestPaths
```

Skip manifests without dependencies, including the `packages/client/serialization` entry point. Keep `packages/client/tests/compatibility` independent and validate both TypeScript versions.

## npm Upgrade Workflow
For each discovered manifest directory:

1. Run the upgrade loop from repository root:
```powershell
foreach ($manifestPath in $manifestPaths) {
    $packageDir = Split-Path -Parent $manifestPath
    Push-Location $packageDir
    try {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw "Install failed in $packageDir." }

        $packageJson = Get-Content -Raw .\package.json | ConvertFrom-Json
        $allPackages = @()
        if ($packageJson.dependencies) { $allPackages += $packageJson.dependencies.PSObject.Properties.Name }
        if ($packageJson.devDependencies) { $allPackages += $packageJson.devDependencies.PSObject.Properties.Name }
        $allPackages = $allPackages | Sort-Object -Unique

        foreach ($pkg in $allPackages) {
            $spec = $packageJson.dependencies.$pkg
            if (!$spec) { $spec = $packageJson.devDependencies.$pkg }
            $consumerCompiler = $pkg -eq 'typescript' -and (Split-Path -Leaf $packageDir) -eq 'compatibility'
            if ($consumerCompiler -or $pkg -eq 'swagger-typescript-api' -or $spec -match '^(file:|[<>])') {
                Write-Host "Keeping $pkg $spec in $packageDir"
                continue
            }
            Write-Host "Updating npm package $pkg in $packageDir"
            $options = @()
            if ((Split-Path -Leaf $packageDir) -eq 'compatibility') { $options += '--save-exact' }
            npm install "$pkg@latest" @options
            if ($LASTEXITCODE -ne 0) {
                throw "Failed to update npm package $pkg in $packageDir."
            }
        }

        npm outdated
    } finally {
        Pop-Location
    }
}
```

Notes:
- Upgrade only direct `dependencies` and `devDependencies` by default.
- Do not auto-upgrade `peerDependencies` unless explicitly requested.
- Keep lockfile updates generated by npm commands.
- Ignore nested lockfiles that do not have a sibling `package.json`.

Before running `npm install "$pkg@latest"` for each package, inspect the current declaration in `dependencies` or `devDependencies`:
- If the package is listed in the fixed skip list, skip that package and keep the declaration unchanged.
- If the current declaration uses comparator-range syntax (for example `>=1.1.6 <2.0.0`), skip that package and keep the declaration unchanged.
- Do not rewrite comparator ranges to caret, tilde, or exact-version declarations.
- Record skipped fixed-skip and ranged npm packages, plus any recommended minimum-version bumps, in both PR summary and final output.

## Resolve Upgrade Fallout
Fix compatibility issues directly caused by dependency upgrades:
- API or signature changes
- type errors
- build/test failures
- lint failures

Pause and ask for collaborative direction when fixes become extensive, such as broad refactors or behavior changes.

## Script Compatibility Smoke Checks (Required Before First Commit)
Dependency upgrades can break npm script contracts even when build/tests pass. Run these checks before creating the first commit on the branch:

1. If `packages/client/package.json` changed and includes script/tooling updates, record the current generated files and run:
```powershell
npm --prefix .\packages\client run gen-api
```
2. Treat failures as blocking and fix before commit/push.
3. Compare the generated models, binary contracts and fixtures against their pre-check state. Revert only unrelated changes caused by this check. Preserve any pre-existing edits.
4. Record whether `gen-api` was run and passed in the PR validation section.

## Validation (Required)
Run validation per touched package and treat failures as blocking unless the user explicitly accepts known failures.

Build the client and declarations before integrations. For serializer or bundler changes, validate both SDKs and run the [packed consumer checks](../../../packages/client/dev.guide.md#building-from-a-checkout). Refresh the integrations lockfile after client metadata changes and verify the sibling link remains intact.

For `packages/client`:
```powershell
npm --prefix .\packages\client run gen-api -- --check
node --test ./packages/client/tests/generation.test.cjs
npm --prefix .\packages\client run lint
npm --prefix .\packages\client run build
npm --prefix .\packages\client run build:types
node --test ./packages/client/tests/serialization.test.mjs
npm --prefix .\packages\client test
```

For `packages/integrations`:
```powershell
npm --prefix .\packages\integrations run lint
npm --prefix .\packages\integrations run build
npm --prefix .\packages\integrations run build:types
node ./packages/integrations/tests/shared-client.cjs
npm --prefix .\packages\integrations test
```

For `packages/code-analyzer`:
```powershell
npm --prefix .\packages\code-analyzer run lint
npm --prefix .\packages\code-analyzer test
```

Integration tests are conditional:
- Run when API behavior/contracts are changed and required secrets are available.
- Configure a [dedicated test dataset](../../../packages/client/dev.guide.md#testing). Seed the client fixtures before the client suite. The integrations suite runs independently.

```powershell
npm --prefix .\packages\client run integration-seed
npm --prefix .\packages\client run integration-test
npm --prefix .\packages\integrations run integration-test
```
- If secrets are unavailable, report integration tests as not run.

## Repository PR content

Include these details below the card link. Replace placeholders with actual results.

### Summary
- <short summary of upgraded dependencies and compatibility fixes>
- <skipped fixed-skip/ranged dependencies kept unchanged, plus recommended minimum-version bumps (if any)>

### Validation
- Client serialization and packed SDK compatibility checks: <results>
- `packages/client`: <lint/build/test result or not touched>
- `packages/integrations`: <lint/build/test result or not touched>
- `packages/code-analyzer`: <lint/test results or not touched>
- `integration tests`: <result or not run>

### Notes
- <known issues or limitations>

## Output Expectations
Provide a final summary with:
- branch name, card and PR links for full delivery
- upgraded npm packages grouped by manifest path with previous and new versions
- compatibility fixes applied
- results for each validation command
- skipped fixed-skip/ranged dependencies kept unchanged, with recommended minimum-version bumps when applicable.
