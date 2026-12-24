## Description
<!-- Describe the changes introduced by this PR -->
<!--
Changelog:
- A PR whose base is `develop`, an integration branch merged into `develop`, or a `release/<version>` branch above 5.3.0 delivered by `/payplug:delivery` does not edit `changelog.md` or `CHANGELOG-technical.md`: `/payplug:delivery` generates them from the branch prefix and the commit title.
- Branch prefix: `feature/` gives a merchant Feature line; `fix/` and `hotfix/` give a merchant Bugfix line; any other prefix gives a technical line.
- One commit per PR, titled like the PR, merged with *Squash and merge*, so that the commit ends with `(#NNN)`. For `feature/`, `fix/` and `hotfix/`, the title must read for a merchant, in English.
- A PR whose base is `master` (hotfix), or a `release/<version>` branch cut from `master` and not delivered by `/payplug:delivery`, adds its line to `changelog.md` by hand, under `## Version <version>`, in the `- Feature :` or `- Bugfix :` group: `  - [#NNN](https://github.com/payplug/payplug-prestashop/pull/NNN): text`, without ticket number. A change with no effect for the merchant (refactoring, tests, CI, dependencies) adds no line. The release PR (`release/<version>` into `master`) adds no line of its own.
-->

## Related Issue
<!-- Link to the Jira ticket or GitHub issue -->
Ticket: [PRE-XXXX](https://payplug-prod.atlassian.net/browse/PRE-XXXX)

## Type of Change
<!-- At least one required — replace [ ] with [x] -->
[ ] 🐛 Bug fix
[ ] ✨ New feature
[ ] 💥 Breaking change
[ ] ♻️ Refactor
[ ] 🔧 Configuration / CI
[ ] 🚀 Release (`release/*` branch targeting `master`)
[ ] 📦 Dependency update
[ ] 🔒 Security fix
[ ] 📝 Documentation update

---

## ✅ Quality Checklist

### Local Environment & Hooks
- [ ] Local Git hooks (**CaptainHook**) are installed and executed cleanly.
- [ ] Commit messages strictly follow the `(PRE|SMP)-XXXX: description` pattern.
- [ ] Core configuration files (`phpstan.neon` / `.php-cs-fixer.php`) were generated successfully from `.dist` templates.

### Testing & Code Quality
- [ ] Coding style rules have been applied locally (`composer cs:fix`).
- [ ] Static analysis checks pass with no new regressions (`vendor/bin/phpstan`).
- [ ] I have added/updated unit or integration tests if applicable.
- [ ] I have verified these changes locally on a native PrestaShop environment.

### CI/CD Deployment Context
- [ ] The CI pipeline passes fully on GitHub.
- [ ] **For Release Branches:** If this is a `release/*` branch, I am targeting the correct base branch to allow the automated `apply-release` version bumping job to run.

---

## Screenshots (if applicable)
<!-- Add screenshots or screen recordings if relevant -->

## Notes for Reviewer
<!-- Anything specific the reviewer should pay attention to -->

