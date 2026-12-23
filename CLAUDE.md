# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

PayPlug's official PrestaShop payment module (PHP 7.4+, PrestaShop 1.7+/8.x/9.x, Symfony DI container via YAML). It integrates PayPlug payment processing through multiple payment methods: standard card, Oney financing, Bancontact, Scalapay, Apple Pay, American Express, iDEAL, MyBank, Satispay, Wero, Bizum, installment plans, one-click (saved card), email link, and SMS link. All API calls go through `payplug/payplug-php`; there is no Payum.

## Commands

### PHP

```bash
composer install          # installs deps, installs CaptainHook git hooks, builds webpack assets
composer stan              # phpstan analyse (src/ and classes/, level 1)
composer cs-lint           # php-cs-fixer dry-run (check only)
composer cs-forbidden      # phpcs (phpcs.xml.dist): rejects serialize()/unserialize()/eval(), refused by the PrestaShop Addons validator
composer cs:fix            # php-cs-fixer, applies fixes (also runs automatically on pre-commit)
composer test              # phpunit -c tests/phpunit.xml (runs every test under tests/)
composer hooks:install     # reinstall CaptainHook hooks if needed
```

Run a single PHPUnit test file or method directly (composer's `test` script has no way to pass args):

```bash
php vendor/bin/phpunit -c tests/phpunit.xml tests/actions/PaymentAction/SomeTest.php
php vendor/bin/phpunit -c tests/phpunit.xml --filter testSomeMethod
```

`phpstan.dist.neon` excludes `src/utilities/services/Mcp.php` (uses PHP 8 attributes, incompatible with the PHP 7.4 baseline used for static analysis).

### JS / assets

```bash
npm run build    # webpack build (dev/js, dev/css -> versioned bundles)
npm run watch     # webpack --watch
npm run lint      # eslint dev/js/
```

The admin configuration UI itself (Vue.js) lives in a separate repo (`payplug-ui-plugins`) and is not built from this repo — see [README.md](README.md) for the local dev proxy setup and the commands used to rebuild and copy its output into `dev/dist/payplug/views` and `dev/dist/pspaylater/views`.

## Git workflow

- Branch names must match `(feature|fix|hotfix|refactor)/(PRE|SMP)-<number>...` or `(release|patch)/<semver>` (enforced by CaptainHook `pre-commit`).
- Commit messages must match `^(PRE|SMP)-\d+:\s.+$` (enforced by CaptainHook `commit-msg`), e.g. `PRE-3622: Add Unified hosted fields configuration`.
- `composer cs:fix` runs automatically on every commit via CaptainHook; `.php-cs-fixer.dist.php`/`phpstan.dist.neon` are copied to the untracked `.php-cs-fixer.php`/`phpstan.neon` on checkout/merge.
- Changelog: PRs to `develop`, to an integration branch merged into `develop`, or to a `release/<version>` above 5.3.0 delivered by `/payplug:delivery` write no line; it generates `changelog.md` (merchant) and `CHANGELOG-technical.md` from the branch prefix and the commit title (one commit per PR, Squash and merge). Only a `master` hotfix, or a `release/<version>` cut from `master` and not delivered by `/payplug:delivery`, gets its line by hand, under `## Version <version>` in the `- Feature :` or `- Bugfix :` group: `  - [#NNN](<PR URL>): text`, without ticket number; a change with no effect for the merchant gets none.

## Architecture

### Bootstrap / dependency injection

`payplug.php` is the module entry point. On construction it instantiates `PayPlug\classes\DependenciesClass`, which is the root of a hand-rolled DI graph (separate from the `config/services.yml` Symfony container used for hook/action services registered there):

1. `DependenciesClass` builds validators and helpers, then instantiates `src/application/dependencies/PluginInit`.
2. `PluginInit` (extends `BaseClass`) constructs every adapter, action, model class, and repository, then wires them all onto a single `PluginEntity` via fluent setters (`setCardAction()`, `setAddress()`, `setOrderRepository()`, ...). This `PluginEntity` is the object graph everything else reads from (`$dependencies->getPlugin()`).
3. `DependenciesClass` also builds a set of legacy top-level classes (`AdminClass`, `CartClass`, `ConfigClass`, `HookClass`, `MediaClass`, `OrderClass`, `PaymentClass`, `PayplugLock`, `AmountCurrencyClass`) that wrap/delegate into the same plugin graph — these are what `payplug.php` and `classes/` code call directly (e.g. `$this->payplug_dependencies->hookClass->...`).

**`PluginInit`/`PluginEntity` is legacy — do not add new collaborators to it.** The steps above describe what already exists and why `$dependencies->getPlugin()->getXxx()` still works for old collaborators; they are not instructions for new code. Every new collaborator (repository, adapter, model class, action) is registered directly in `config/services.yml` instead — no `PluginInit` constructor line, no `PluginEntity` property/getter/setter. Resolve it either via the module (`$this->dependencies->getPlugin()->getModule()->getInstanceByName($this->dependencies->name)->getService('service.id')`) or, for any class that already exposes `$dependencies`, via the `ServiceGetter` trait (`src/utilities/traits/ServiceGetter.php`): `$this->getService('service.id')`. A service used but not registered fails at runtime with `ServiceNotFoundException`.

For a class whose constructor already expects an injected `$dependencies` (e.g. anything extending `EntityRepository`/`QueryRepository` — their base constructor is `__construct($dependencies = null)`, stored as-is with **no fallback** to building its own), register it with an explicit argument reference to the existing `payplug.dependencies_class` service, e.g.:

```yaml
  payplug.models.repositories.unified_operation:
    class: PayPlug\src\models\repositories\UnifiedOperationRepository
    arguments: ['@payplug.dependencies_class']
    public: true
```

Omitting `arguments` here is a silent runtime bug, not a simplification — the container then calls the constructor with zero arguments, `$dependencies` is `null`, and the first `$this->dependencies->getPlugin()->...` call inside the class fatals. Classes that instead build their own `new DependenciesClass()` internally (the established convention for `src/actions/*Action`, `src/utilities/services/*`, and `src/models/classes/*` — see `HookAction`, `API`, `Merchant`) take no constructor argument and need no `arguments` key at all.

Usage from calling code stays the same either way:

```php
$operation_repository = $this->dependencies
    ->getPlugin()
    ->getModule()
    ->getInstanceByName($this->dependencies->name)
    ->getService('payplug.models.repositories.unified_operation');
// or, inside a class using ServiceGetter:
$operation_repository = $this->getService('payplug.models.repositories.unified_operation');
```

### Layers under `src/`

- `src/actions/` — business logic entry points (`PaymentAction`, `ValidationAction`, `OrderAction`, `CartAction`, `OneyAction`, `CardAction`, `QueueAction`, `HookAction`, ...). Controllers and hooks call into these rather than touching models/adapters directly.
- `src/application/adapter/` — thin wrappers around **CMS-native classes** (PrestaShop's `Product`, `Order`, `Cart`, `Context`, `Tools`, ...), each with a matching interface in `src/interfaces/`. The criterion for a file/method belonging here is narrow: it must directly call a CMS core class/static. E.g. `ProductAdapter::getIdProductAttributeByIdAttributes()` calls `\Product::getIdProductAttributeByIdAttributes(...)` directly — if this module were ported to a CMS where the equivalent class is `Item`, only that one line inside the adapter changes (`\Product::...` → `\Item::...`); every business-logic call site (`$this->productAdapter->getIdProductAttributeByIdAttributes(...)`) stays identical. This indirection exists for testability and CMS-version/CMS-portability isolation; do not bypass it to call CMS core statics directly from business logic. Conversely, a class that only orchestrates *other* module classes/repositories (no direct CMS static/class call of its own) is not a CMS adapter, even if it implements a third-party vendor interface (e.g. a `payplug/unified-plugin-core` contract) — it does not belong here. The implementations of UPC's contracts live in `src/unified/contract/` instead (see below).
- `src/unified/` — the module's side of `payplug/unified-plugin-core` (UPC): `contract/` holds the implementations of UPC's contracts (`UnifiedLock`, `UnifiedLogger`, `UnifiedTokenCache`, `UnifiedOrderStateMutator`, `UnifiedConfigurationRepository`, `UnifiedHttpClient`), `helpers/` holds `UnifiedRefundExecCode`, and `UnifiedApiPaymentServiceFactory` (`payplug.unified.payment_service_factory`) wires them into UPC's `UnifiedApiPaymentService`. The Unified flow's actions stay in `src/actions/` (`UnifiedPaymentAction`, `UnifiedOrderAction`, `UnifiedRefundAction`, `UnifiedAliasAction`) and its persistence in `src/models/repositories/` (`UnifiedOperationRepository`, `UnifiedAliasRepository`, `UnifiedLockRepository`, `UnifiedRefundRepository`, all `EntityRepository` subclasses).
- `src/models/classes/` — domain model classes (`Order`, `Configuration`, `ApiRest`, `Merchant`, ...) and, under `paymentMethod/`, one class per payment method extending `PaymentMethod`.
- `src/models/repositories/` and `src/repositories/` — two parallel repository layers (the `models/repositories` ones are the newer, DI-wired versions constructed in `PluginInit::setRepositories()`; `src/repositories/*` plus `classes/*` are older repositories still constructed directly in `PluginInit::setOldRepositories()`/`DependenciesClass`). Check which one a given entity already uses before adding new persistence code for it.
- `src/utilities/services/` — cross-cutting services: `API.php` (the only allowed entry point to the PayPlug PHP SDK — never instantiate SDK classes directly elsewhere), `Core.php`, `Mail.php`, `PhoneNumber.php`, `Routes.php` (reads the overrides in `payplugroutes/.env`, which the production zip doesn't ship; `SCALAPAY_WIDGET_ENVIRONMENT=integration` is the local setting that adds `environment="integration"` to the Scalapay widget for QA merchant tokens, any other value or none leaves the production widget; a non-empty `ScalapayWidgetAction::WIDGET_ENVIRONMENT`, written by the QA zip build from template-ci's `scalapay-env` input, wins over it), `MerchantTelemetry.php`, `Mcp.php` (MCP integration, PHP 8+ only, excluded from phpstan/cs-fixer on PHP < 8).
- `classes/` — legacy top-level classes predating the `src/` restructure (`ConfigClass`, `HookClass`, `PayplugLock`, `CartClass`, `OrderClass`, `PaymentClass`, `MediaClass`, `AdminClass`, `AmountCurrencyClass`, `DependenciesClass`).
- `controllers/front/` — front-office endpoints: `ipn.php` (webhook), `validation.php` (return from payment), `ajax.php`, `dispatcher.php`, `cards.php`, `applepaypaymentrequest.php`, `unified.php` (unified hosted fields — create/challenge/return, see "Unified Hosted Fields (UHF)" below), `notify.php` (UHF's async webhook, `ipn.php`'s counterpart for the Unified API), `oauthcallback.php`.
- `controllers/admin/` — `AdminPayplugController` (main config) and `AdminPayPlugInstallmentController`.

### Intentional patterns (do not "fix" these)

- `PayplugLock` uses a `sleep()`-based polling loop by design, to prevent a race between the IPN webhook and the customer redirect both trying to finalize the same order.
- IPN payloads must go through `PayPlug\classes\ConfigClass::setNotification()->treat()` — this wraps `php://input` reading and SDK signature verification. Never read/act on raw `php://input` outside of it.
- `AmountHelper::convertAmount($amount, $from_cents = false, $iso_code = 'EUR')` delegates to UPC's currency-aware `AmountHelper::toCents()`/`fromCents()` (PRE-3531) — don't reimplement the arithmetic locally. It applies the shop's `PS_PRICE_ROUND_MODE` (half-* modes go to UPC's rounding mode; `PS_ROUND_UP`/`DOWN` scale by the currency's minor-unit factor, then `ps_round`). The PayPlug APIs expect integer amounts in the currency's minor units (100 per unit for EUR, 1 for JPY; UPC rejects 3-decimal currencies); `convertAmount($amount, true, $iso_code)` converts back to a float. Always pass the real currency outside the EUR-only Retail flow. Passing an unconverted float, converting twice, or converting with the wrong currency is a bug.
- Payment methods that don't support saved cards (iDEAL, MyBank, Bancontact, Satispay, Apple Pay, email link, SMS link, installment) explicitly unset/force `allow_save_card = false` — expected, not an oversight.
- Front-office URLs (checkout error page, payment return, order confirmation, shop home) are built with `ContextAdapter::getPageLink($page, $args)` (`$plugin->getContext()->getPageLink(...)`: HTTPS, context language), never hardcoded as `index.php?controller=...` (breaks URL rewriting, PRE-3778) nor through a direct `$context->link->getPageLink()` call.
- Front-office controllers/AJAX endpoints under `controllers/front/` must respond with JSON containing `redirect_url` rather than an HTTP redirect, for headless-storefront compatibility. `validation.php` and `dispatcher.php` are known pre-existing exceptions — don't replicate that pattern in new code.
- `ScalapayWidgetAction::WIDGET_ENVIRONMENT` stays `''` in the repository, and `widgetEnvironmentTest` fails if it is not. template-ci's `presta-zip-generation.yml` writes the value of its `scalapay-env` input into it (default `prod`: the file is left unchanged). The module's QA zip callers (`build-qa-zip` in `github-actions.yml`, `presta-rc-prerelease.yml` and `presta-release.yml`) pass `scalapay-env: integration`, because the merchant token of the PayPlug QA account only has a widget configuration on Scalapay's integration CDN; the prod zip job (`build-prod-zip`) passes nothing. A QA caller that omits the input ships a QA zip whose widget has no `environment` attribute. Local docker shops run the git tree, not a zip, and use `SCALAPAY_WIDGET_ENVIRONMENT` in `payplugroutes/.env`, which lives outside the module directory, so no zip can ship it.
- New payment methods need: a class extending `PaymentMethod` in `src/models/classes/paymentMethod/`, correct `allow_save_card` handling, currency validation before the API call (EUR-only enforcement), `payment_context.cart` in the payload for Oney/Scalapay-style financing, registration in `config/services.yml`, templates, and translations in all 8 locales (`en`, `gb`, `fr`, `de`, `it`, `es`, `nl`, `pt`).

### Unified Hosted Fields (UHF)

New, in-progress payment flow for non-EUR carts (PRE-3622/PRE-3623), gated behind the `feature_hosted_fields` flag in `features.json`. It coexists with the existing Retail API flow rather than replacing it.

Naming rule: `Unified` names anything that talks to the Unified API or implements its flow (actions, repositories, tables `payplug_unified_operation`/`_alias`/`_lock`/`_refund`, the UPC contract implementations in `src/unified/contract/`); `HostedFields` names only the card tokenization UI (`hosted_fields.tpl`, the `hosted_fields` JS module, `Routes::getHostedFieldsUrl()`, `setHostedFieldsPaymentOption()`, `feature_hosted_fields`, the `hosted_fields` configuration key).

- **Config**: a single `Configuration` key, `hosted_fields` (JSON, defaults to `{}`), maps lowercase currency ISO code → UHF identifier for that currency (e.g. `{"usd":"...","gbp":"..."}`). `ConfigurationAction::saveAction()` derives one `payplug_identifier_<iso>` field per active non-EUR currency and merges each into that JSON blob (merge, not replace — don't collapse this back into a single flat key).
- **Admin UI gating**: `CurrencyAdapter::hasOtherCurrency()` (shop has at least one non-EUR active currency) controls whether the per-currency identifier inputs are even shown on `StandardPaymentMethod::getOption()`. Conversely, `PaymentMethod::getAvailablePaymentMethod()` returns only `['standard']` when `feature_hosted_fields` is on and the shop has **no** EUR currency at all — other payment methods are EUR-only and get disabled outright in that case. `StandardPaymentMethod::getOption()` was refactored to extract `getEmbeddedOptions()` / `getWarningOptions()` / `getAliasingOptions()`; the `integrated`/`popup`/`redirect` embedded-mode selector itself (`getEmbeddedOptions()`) is hidden whenever the shop has no EUR currency, since it's meaningless for non-EUR-only shops.
- **Checkout routing**: `PrestashopAdapter17::displayPaymentOption()` branches on the cart's currency, not the shop's — the existing `integrated` embedded mode is now explicitly restricted to `'EUR' === $this->context->currency->iso_code`; otherwise, a cart whose currency `PrestashopAdapter17::canServeHostedFields($iso_code)` accepts goes through `setHostedFieldsPaymentOption()` (mirrors `setIntegratedPaymentOption()`), whatever `embedded_mode`. `canServeHostedFields()` holds every currency-level condition: `feature_standard` and `feature_hosted_fields` valid, a non-EUR currency, an identifier configured for it (`isHostedFieldsIdentifierConfigured()`) and a non-empty hosted fields SDK URL (`isHostedFieldsSdkUrlConfigured()`, which logs an error otherwise; see Routes below). It renders `views/templates/hook/checkout/payment/hosted_fields.tpl`. Upstream, `PaymentMethod::getPaymentOption()` (and `OneyPaymentMethod`'s own override) only offers a method when the cart currency is in the merchant's `currencies` configuration (PRE-3777); the one exception is `standard` when `PaymentMethod::isCartCurrencyServedByHostedFields()` holds, i.e. the same `canServeHostedFields()` gate, so the two never disagree. `getPaymentOptionCollection()` logs (`info`, once per checkout render, not per payment method) only a cart currency that is neither supported nor served by the hosted fields. `getDefaultPaymentTab()` keeps the same currency check when the Retail resource is created. The Apple Pay express button (product/cart pages) follows the same rule: `CartAction::renderPaymentCTA()` renders nothing when the applepay `PaymentMethod::isSupportedCurrency()` is false (no hosted-fields exception).
- **Front controllers**: `controllers/front/unified.php` (`PayplugUnifiedModuleFrontController`,
  replaced `uhf.php` in an earlier ticket) dispatches the three browser-facing UHF operations, on an
  `action` request parameter: `create` (receives `hfToken`/`selectedBrand`/`save_card`/`id_cart`
  from the client-side SDK, creates the Unified API payment), `challenge` (serves the cached 3DS
  challenge HTML), and `return` (resolves the bank's 3DS return synchronously — a single
  `getOperation()` call, not a polling loop). All three dispatch to `UnifiedPaymentAction`
  (`payplug.action.unified_payment`); the controller itself does no business logic, only HTTP response
  shaping per action. The async webhook confirmation (PRE-3626, see below) has its own dedicated,
  parameter-free `controllers/front/notify.php` (`PayplugNotifyModuleFrontController`, exposed at
  `module/payplug/notify`) instead of a fourth `unified.php?action=notify` branch — mirroring the
  pre-existing `ipn.php` precedent for the classic Retail API webhook. It was split out from
  `unified.php` after `?action=notify` was flagged as fragile to hand off to support/Cockpit for
  the Receiver configuration (a forgotten or mistyped query string fails silently — no
  notification, no error anywhere) and as mixing a server-to-server webhook with browser-facing
  endpoints on one URL, two different trust domains. It calls the exact same
  `UnifiedPaymentAction::notifyAction()` via the same service, unchanged.
- **Order creation rule (PRE-3557, applies to UHF)**: an order is created only for a `PAID`
  outcome. `FAILED` creates nothing, and neither does `THREE_DS_PENDING`, from any path
  (`createAction()`'s synchronous result, `reconcilePendingOperation()`, `returnAction()`,
  `notifyAction()`), with no 3DS exception: a cardholder back from 3DS already knows its result.
  `UnifiedOrderAction::createFromOutcome()` refuses any non-`PAID` outcome when no order exists
  (it validates the order in the module's `pending` state, then applies `PAID`: an implementation
  detail, never a resting state). A return landing while the operation is still `THREE_DS_PENDING`
  mirrors the Retail return of an unresolved payment (`ValidationAction::checkAction()`): no order,
  redirect to the checkout error page with the "transaction was not completed" payment error
  cookie; the `uhf_pending_operation`/token/challenge/pending-alias cache entries are kept, so a
  later return, a retry (which resumes the same challenge) or the `PAID` notification
  (`createOrderWithLock()`) still finishes the payment.
- **Back-office resync of a pending UHF order**: a UHF order left in the module's `pending` state
  (its `PAID` state could not be applied, or the notification was lost) is brought up to date when
  opened in the BO, as the Retail payment methods already do from `getResourceDetail()`
  (`EmailLinkPaymentMethod`/`SmsLinkPaymentMethod`/`OneyPaymentMethod::updateOrderStateFromPendingToPaid()`,
  then `redirectAdmin` to reload the order page). `OrderAction::renderDetail()` calls
  `resyncPendingUnifiedOrder()` before `renderUnifiedDetail()`: only for an order in the pending
  state (read from `sandbox_mode`, like `UnifiedOrderStateMutator`), it calls
  `UnifiedPaymentAction::resyncPendingOrder()`, which re-reads the order's operation
  (`getPaidByOrderId()`, else `getByOrderId()`; none for a Retail order, so no API call) with
  `getOperation()`, runs the same orderId/amount cross-check, routes `PAID`/`FAILED` through
  `createOrderWithLock()` (existing-order branch of `createFromOutcome()`, then `markTreated()`),
  and leaves a `THREE_DS_PENDING` order as is. The page reloads only when the order actually left
  the pending state; any failure is logged and the order page still renders.
- **BO payment details, label and transaction id (PRE-3747)**: a paid UHF order shows the same
  "Payplug payment details" block as a Retail order (`details.tpl`, unchanged). `renderUnifiedDetail()`
  adds a `payment` key built by `UnifiedOrderDetailAction::buildPayment()`
  (`payplug.action.unified_order_detail`), in the shape of `PaymentMethod::getResourceDetail()`: `id` =
  the recorded `payment_id` (key absent when none, never the operation id), status
  `paid`/`partially_refunded`/`refunded` derived from the operation amount vs
  `UnifiedRefundRepository::getRefundedAmount()`, amounts converted with the order's currency, mode
  from `sandbox_mode`, "Paid at" = the operation row's `date_add` (else the order's), card brand/mask/
  expiry and 3-D Secure (`authentication.globalStatus` `OK` -> yes, any other value -> no, absent ->
  line hidden). No card country, exchange rate nor EUR counter-value: no `getOperation()` field
  carries them. Card/3DS data come from the `payment_details` JSON column of
  `payplug_unified_operation` (`savePaymentDetails()`/`getPaymentDetails()`, never written by
  `save()`; mapping in `src/unified/helpers/UnifiedPaymentDetails`, also used for aliases), recorded
  by `UnifiedPaymentAction::recordPaidOperation()` next to `backfillPaymentId()` on every path that
  re-reads a `PAID` operation (never from a webhook body, never for `FAILED`/`THREE_DS_PENDING`/
  refunds). An order without snapshot (frictionless payment, order whose operation was never re-read,
  column missing on an install that ran an rc of `upgrade-5.2.0.php`) gets one `getOperation()` at render,
  persisted only for a `PAID` response; a failure is logged and the block shows the locally known fields.
  A failed or non-`PAID` fetch, or a fetched snapshot that cannot be saved (still shown for that view),
  sets the token-cache marker `uhf_details_fetch_failed:<operation_id>` (300 s): no fetch while it is
  present, so a BO view never waits on the API more than once per 5 minutes per order; a cache error is
  logged and never breaks the render. `buildPayment()` has no side effect. The block is built in its
  own `try/catch`: the refund form never depends on it. `UnifiedOrderAction::createFromOutcome()` validates the order with
  `getOrderTranslations()['module_name']['default']` (the EUR card label) and with the recorded
  `payment_id` as `transaction_id` (none when unknown). The order being validated in the pending
  state, PrestaShop creates its `order_payment` row only when the paid state is applied, with no
  transaction id: `UnifiedOrderAction::syncOrderPayment()` then fills, on the rows with an empty
  `transaction_id` whose `payment_method` is the module's `displayName` (set by core
  `OrderHistory`) or the order label (set by `addOrderPayment()`) only, the payment id and the label
  (a payment the merchant added from the BO is never touched), and replaces an order label still equal to
  the module name. It runs after a `PAID` outcome is applied (`persistAndApplyOutcome()`), from
  `recordPaidOperation()` once the operation belongs to an order whose `id_cart` is the cart paid (a
  mismatch is logged as an error, nothing synced), and from `OrderAction::renderUnifiedDetail()` at each
  BO render with a known `payment_id` (own `try/catch`), which heals orders created before this change
  when they are opened.
- **Asynchronous confirmation (PRE-3626)**: `UnifiedPaymentAction::notifyAction()`, reached via
  `controllers/front/notify.php` (`module/payplug/notify`) — a fixed URL, no per-order parameter,
  matching PayPlug's Unified API notifier ("Receiver"), which is configured once per merchant
  account, not per payment. Parses/
  validates the webhook via the vendor's `WebhookNotificationHelper::parse()`/`ExecCodeMapper`
  (`payplug/unified-plugin-core`) — no duplicated verification/mapping logic. A `THREE_DS_PENDING`
  outcome (execCode `0001`) is a strict no-op: it must never consume `UnifiedOperationRepository`'s
  `isTreated()`/`markTreated()` idempotency tracking, since a genuine async webhook can carry this
  code *before* the real, final notification for the same operation (a known PayPlug platform
  behavior, documented on the vendor's `WebhookNotificationHelper` itself). `PaymentOutcome::REFUNDED`
  (sent by the classic/GM API on a different route — `ipn.php` — never the Unified API this
  module parses) is structurally unreachable here. A terminal outcome
  reuses `UnifiedOrderAction::createFromOutcome()` — the same order-creation/confirmation sequence
  `createAction()`/`returnAction()` already use — via the shared `UnifiedPaymentAction::createOrderWithLock()`
  helper, which acquires `UnifiedLock` under the same `'uhf_cart:<id_cart>'` key with a short bounded
  retry before calling `createFromOutcome()`, and always releases it via `finally`; `notifyAction()`
  uses the same helper with a longer budget (`NOTIFY_LOCK_RETRY_ATTEMPTS`, ~8s: its payment
  notification typically lands while `returnAction()` holds the cart lock, and the Receiver does
  not retry a `409` — observed on staging, 2026-09-29) and returns a `409` only if the lock still
  can't be acquired after that. When the outcome could not be applied to the order
  (`UnifiedOrderStateMutator::apply()` throws, except for its documented already-paid/already-refunded
  no-op guards), `notifyAction()` answers `500` without `markTreated()`, so a redelivery is
  reprocessed. `notifyAction()` also cross-checks the webhook's
  `amount` against the amount requested at payment creation (`requested_amount` on the
  `payplug_unified_operation` row, recorded by `bindPaymentId()`, or by `bindRequestedAmount()` when
  the creation response has no payment id; the cart's live total only for a row without it) before
  creating an order (there's no independent
  `id_cart` to cross-check `orderId` against in that server-to-server context — `orderId` itself
  *is* the cart id there); `returnAction()`/the `createAction()` reconciliation path run the same
  amount check and additionally cross-check `orderId`. A paid amount other than the requested one
  is refused with a "manual review" error log; a requested amount paid on a cart edited during 3DS
  still creates the order, in "Payment error": `UnifiedOrderAction` validates it in the paid state so
  `validateOrder()` flags it (as the Retail flow does), and never lets a PAID outcome mark paid an
  order whose total differs from the amount captured. A `PAID` operation that passed the cross-check
  gets its payment id recorded from the re-read (`backfillPaymentId()`, see Refund below) before
  `createOrderWithLock()`, so it is kept even on a `409`/`500`; the `THREE_DS_PENDING` no-op filter
  and the refund diversion run before it, unchanged. `UnifiedLock::acquire()`'s steal-an-expired-lock path is now an atomic
  `UPDATE ... WHERE lock_key = ? AND expires_at < ?` (via `UnifiedLockRepository::stealExpired()` +
  `QueryAdapter::getAffectedRows()`), closing the prior two-concurrent-stealers race. Signature
  verification (`WebhookNotificationHelper::verifySignature()`) is currently *fail-open*: no admin
  UI exists yet to configure a webhook secret, matching the vendor library's own documented,
  deliberate, temporary stance on this (see `vendor/payplug/unified-plugin-core`'s own `CLAUDE.md`,
  `WebhookNotificationHelper` entry).
- **Refund (PRE-3627)**: `UnifiedRefundAction::refundAction()` (`payplug.action.unified_refund`),
  reached from the existing BO refund AJAX call in `AdminPayplugController` when the panel's hidden
  `payment_type` field is `uhf` — set by `OrderAction::renderDetail()`'s `renderUnifiedDetail()`
  branch for an order with no `payplug_payment` row but a `PAID` `payplug_unified_operation` row
  (`UnifiedOperationRepository::getPaidByOrderId()`, not `getByOrderId()`: an order can also carry a
  `FAILED` operation). The refund endpoint is keyed by the payment's own `id` from the
  payment-creation response, which differs from `operationIds[0]` (stored as `operation_id`,
  used by `getOperation()`/the webhook): `UnifiedPaymentAction::createAction()` binds it right
  after payment creation via
  `UnifiedOperationRepository::bindPaymentId()` (new nullable `payment_id` column; creates a pending
  `order_id = 'cart:<id>'` placeholder row when no row exists yet, which `save()` completes later
  without touching `payment_id`, and that `bind()` (shared by `bindPaymentId()` and `bindRequestedAmount()`) purges once older than 24 h; a failed
insert retries as an update, in case the frictionless notification `save()`d the row meanwhile); sending the operation id instead gets a 400 "The reference
  transaction has not been found." (found in QA, 2026-09-29). A creation response without a top-level
  `id` is logged and still records `requested_amount`, via `bindRequestedAmount()` (same private
  `bind()` row handling as `bindPaymentId()`), so the amount cross-checks don't fall back to the live
  cart total. Such a payment's id is recovered afterwards by `UnifiedPaymentAction::backfillPaymentId()`
  from the top-level `id` of the module-fetched `getOperation()` response, only when its
  `operationType` is `PAYMENT` and the `id` differs from the operation id (format-checked), on every path that re-reads a `PAID` operation and passed the orderId/amount cross-check:
  `notifyAction()`, `returnAction()`, `reconcilePendingOperation()`, `resyncPendingOrder()`, and the
  redelivered notification of an already treated operation whose `payment_id` is still empty (one
  `getOperation()`, no order work, no `markTreated()`, always `200`; a treated operation that has a
  `payment_id` makes no API call). Write-once, via `UnifiedOperationRepository::bindPaymentIdIfMissing()`
  (conditional `UPDATE ... WHERE payment_id IS NULL OR payment_id = ''` + `getAffectedRows()`, or the
  placeholder row); a recorded value that differs is kept and the mismatch logged. Never read from the
  raw webhook body (signature verification is fail-open), never for `FAILED`, `THREE_DS_PENDING` or
  refund notifications; a binding failure is logged and changes neither the answer nor the order flow.
  A paid re-read without a usable payment id, none recorded, logs one info line. An order without a recorded `payment_id` fails the refund before any lock/API call, with
  the dedicated `refund.error.no_payment_id` BO message (the refund form stays visible). The refund
  row is recorded `pending` under an
  `intent:<uniqid>` id *before* `createRefund()` (no idempotency key on that endpoint: a refund the
  API processed but whose answer was lost must still count as refunded), then renamed to the
  refund's `operationIds[0]` (`UnifiedRefundRepository::bindRefundOperationId()`) — never the response's
  top-level `id`, which is the refunded payment's (staging, 2026-09-29). Refund `execCode`s, sync or
  notified, go through `UnifiedRefundExecCode`, not `ExecCodeMapper` (which maps every unknown code to
  `FAILED`, freeing an amount that may have left): `0000`/`0002`/`0003`/`5004` accepted (`5004` =
  timeout, result notified later), only the codes the platform's EXECCODES catalog documents as
  failures decline (row `failed`, order state untouched), anything else is unknown. An unknown sync
  code, a timeout (`ApiException` status 0), a 5xx or a 409 keep the row `pending`, leave the order
  state alone and answer `refund.error.uncertain` (check the portal before retrying) instead of a
  plain failure; a 4xx/local validation error marks it `failed`. `renderDetail()` checks for a
  `PAID` UPC operation *before* the Retail `payplug_payment` lookup, because an abandoned Retail
  attempt leaves that row on the cart — inside a `try/catch`, since it runs for Retail orders too. `payplug_unified_refund` is created on install only because
  `ConfigurationAction::forceAutoloadUnifiedRepositories()` loads its repository. The Retail refund flow is untouched. The Unified API exposes no refundable
  amount, so refunds are tracked locally in `payplug_unified_refund` (`UnifiedRefundRepository`, statuses
  `pending`/`confirmed`/`failed`; `failed` rows don't count as refunded). `createRefund()` is called
  under a `UnifiedLock` (`uhf_refund:<id_order>`, TTL 90 s, not 30: token fetch + POST + 401 refresh +
  POST at a 15 s cURL timeout each can exceed 30 s), with `orderId` = cart id (mirrors the payment),
  `currency` = the order's ISO code, `submerchantExternalId` = `null`; a response without
  `operationIds[0]` keeps its `intent:` id (logged — its notification can't be matched). Order state moves to `order_state_refund[_test]` when nothing is
  left to refund, `order_state_partial_refund[_test]` otherwise; it is updated inside the locked
  section. If the intent row can't be recorded, nothing is sent; if renaming it fails after a successful
  `createRefund()`, it is logged ("not recorded locally") and the BO still gets success, because the
  money already moved. Refund notifications arrive on
  `notify.php` with a payment-shaped body: `notifyAction()` matches them against
  `payplug_unified_refund` right after its `THREE_DS_PENDING` filter and settles the row only (never the
  order state, never `markTreated()`); a refund `getOperation()` re-read missing `execCode` or
  `amount` returns `500` (row untouched; whether the Receiver retries a 5xx is unconfirmed); a re-read accepted-but-not-`0000` or unknown
  `execCode` is a `200` no-op that leaves the row `pending` (unknown ones logged for a manual check);
  an amount mismatch also leaves it `pending` (logged). `UnifiedOrderStateMutator::apply()` skips any transition on an order already in the
  refund or partial-refund state, so a late PAID webhook of the same operation can't push a refunded
  order back to "Payment accepted". An operation targeting an order
  already paid by *another* operation (checked *before* the cart-amount cross-check, which a partial
  refund never passes) is most likely a refund notification that beat `refundAction()` renaming its
  row: `notifyAction()` waits for the `uhf_refund:<id_order>` lock (`UnifiedRefundAction::LOCK_KEY_PREFIX`,
  same ~8 s budget as the cart lock, only probed) and matches it again. Still unmatched, a `PAID`
  one gets a `409` and an error log (the Receiver does not retry a `409`, so manual check — e.g. a
  refund that kept its `intent:` id), any other outcome a `200` no-op. Known limits: no idempotency key on
  UPC's refund endpoint (a timed-out-but-processed refund retried refunds twice); refunds made from
  the merchant portal are sent in `apiVersion=1` and never notified, so the local refunded amount
  can be under-estimated (the API still rejects over-refunds with a 400); an asynchronously failed
  refund doesn't restore the order state. Refunds/payments missing from the PayPlug portal while the Unified API returns
  `0000`: the Retail API's operation ingestion fails on IPv6 client IPs (`attempts.remote_ip` is
  `varchar(16)`, platform bug reported 2026-09-30) — `browser.ip` must stay the real client IP
  (`Tools::getRemoteAddr()`); don't "fix" it by sending `REMOTE_ADDR`/a proxy or fake IPv4.
- **Return/challenge cart resolution is token-based, not `id_cart`-based**: `challengeAction()` and
  `returnAction()` are reached via an unauthenticated cross-site ACS POST/redirect — there's no live
  PrestaShop session to check a cart id against (unlike `createAction()`'s own
  `$id_cart === $context->cart->id` guard). `createAction()` therefore mints a high-entropy opaque
  token (`bin2hex(random_bytes(32))`) per payment attempt, puts it (not `id_cart`) in `successUrl`/
  `cancelUrl` and the challenge redirect URL, and caches both directions of the mapping
  (`uhf_token_cart:<token>` → cart, `uhf_cart_token:<cart>` → token, same 600s TTL as the pending-
  operation/challenge-HTML entries they're tied to). `returnAction()`/`challengeAction()` resolve
  `id_cart` server-side via `UnifiedPaymentAction::resolveIdCartFromToken()` and reject an unknown/expired
  token outright; `returnAction()` deletes both cache directions once it reaches a terminal outcome
  (single-use). Without this, a client-supplied `id_cart` alone was enough to reach another
  customer's `returnAction()`, and once that cart's order existed,
  `UnifiedOrderAction::confirmationUrl()`'s `secure_key`+`id_order` — exactly what
  `order-confirmation` accepts — could leak via `handleReturn()`'s JSON branch
  (`wantsJsonResponse()`/`&ajax=1`).
- **Failed-cart marker**: `uhf_failed_cart:<cart>` (value: the failed operation id, TTL 600 s) is
  written by `createOrderWithLock()` on a `FAILED` outcome, from any path (return, reconciliation,
  notification, BO resync), before it clears `uhf_pending_operation:<cart>`/`uhf_challenge_html:<cart>`,
  and only when the cached pending operation is absent or is the one handled: the late notification
  of an earlier attempt leaves the current attempt's entries alone (logged), and an unreadable pending
  entry skips the whole cleanup (logged). `createAction()` clears the marker whenever it caches a new
  pending operation. `returnAction()` consumes it when no pending operation is cached, to show the
  generic payment error and invalidate the return tokens; without a marker, it logs an error and shows
  no message.
- **`createAction()` request checks and failures**: `createAction()` only accepts a POST carrying the
  customer static token (`Tools::getToken(false)`) in its body, checked with `hash_equals` (CSRF); the
  token is never put in the URL. On a `createPayment()` failure, an `ApiException` with status 0, 408,
  409 or 5xx is "uncertain" and gets the "Please check with your bank before trying again" message;
  any other failure gets "your card was not charged". Once `createPayment()` has returned, every failure
  (no operation id, a pending-state cache write that fails or doesn't read back, a synchronous
  `THREE_DS_PENDING` result) gets the "check with your bank" message, never "not charged".
- **Amounts**: `AmountHelper::convertAmount()` takes the currency ISO code (default `EUR`) and the UHF
  call sites pass the cart's or order's currency, so JPY and other 0-decimal currencies are converted
  correctly.
- **`createAction()` re-entrancy**: if `createAction()` runs again for a cart that already has an
  in-flight UPC payment (e.g. the customer abandoned a 3DS challenge and hit back/refresh, or opened
  a second tab), it no longer creates a second payment. It checks `uhf_pending_operation:<cart>`
  *before* acquiring its own double-submit lock and, if found, reconciles via
  `UnifiedPaymentAction::reconcilePendingOperation()`: a terminal outcome goes through the same
  `createOrderWithLock()` path `returnAction()`/`notifyAction()` use; a still-`THREE_DS_PENDING`
  outcome redirects back to the *same* challenge (same token, via the `uhf_cart_token` reverse
  mapping) instead of starting a duplicate one. A new payment is created only when `getOperation()`
  answers 404 (or the operation `FAILED`, with `execCode` and `amount` present); any other
  `getOperation()` failure, a response that is not JSON or lacks `execCode`/`amount`, or a missing
  `uhf_cart_token` mapping, creates nothing and returns the "check with your bank" message. A
  synchronous `THREE_DS_PENDING` creation result (no redirect) also caches `uhf_pending_operation`,
  so a retry reconciles it.
- **Card alias**: read from the operation's `paymentMethod.storedId`, falling back to
  `paymentMethod.id` (Unified API contract change, PRE-3717/PRE-3721; UPC `^1.2.1`).
- **JS SDK**: `dev/js/front.js` gained a `hosted_fields` submodule initializing the `dalenys.hostedFields` widget (card/expiry/CVV fields), with per-field validation, brand allow-listing, an anti-double-submit guard with a safety timeout, and tokenization before POSTing to `unified.php?action=create`, with the customer static token (`prestashop.static_token`, set by PrestaShop core on every front page) in the POST body for both the card and saved-alias submits (the URL is server-injected as `hosted_fields_uhf_url`/`payplug_hosted_fields_uhf_url`, built by `PrestashopAdapter17::setHostedFieldsPaymentOption()` — the JS-side variable name kept its original `uhf` naming even though it no longer points at `uhf.php`).
- **Routes**: `Routes::getHostedFieldsUrl()` reads `HOSTED_FIELDS_URL` from `payplugroutes/.env` and falls back to the production hosted fields SDK URL (`https://payment.payplug.com/ui/hosted-fields-lib/hosted-fields/v2.2.0/hosted-fields.min.js`) when it is unset or empty. `PrestashopAdapter17::isHostedFieldsSdkUrlConfigured()` still refuses the hosted fields option, with an error log, if `getSourceUrl()['hosted_fields']` ends up empty.
- The pre-existing Retail API flow (`dispatcher.php`, `PaymentAction`, resource creation) is untouched by this work so far.

### Apple Pay domain association (PRE-3657)

The module answers `/.well-known/apple-developer-merchantid-domain-association` itself, from a copy
of PayPlug's production file kept in the database; nothing is written under the web root. Fetching
and validating the file is UPC's `DomainAssociationService` (PRE-3655, UPC `^1.3.1`).

- **Route**: `payplug.php::hookActionDispatcherBefore()` (hook `actionDispatcherBefore`, fires before
  any controller is instantiated) matches the path of `REQUEST_URI` with the static
  `ApplePayDomainAssociationAction::isWellKnownRequest()` (exact path, so no other request builds the
  container or the action) and only then delegates to `HookClass::actionDispatcherBefore()`, which resolves
  `ApplePayDomainAssociationAction` (`payplug.action.apple_pay_domain_association`) and calls
  `serveAction()`: `getRouteResponse()` builds the response (exact path match, `GET`/`HEAD` only, 200
  `text/plain` + `Cache-Control: public, max-age=3600` with the stored bytes unchanged; with nothing
  valid stored, or a service that cannot be built, it returns `null` and the request falls through to
  PrestaShop, so the module never claims the path on a shop without a stored file), then output buffers are discarded (stopping at one that cannot be
  removed) and status, headers and body sent.
  The hook only `exit`s when `serveAction()` returns `true`; any exception is logged and falls through
  to PrestaShop.
  Install and `upgrade/upgrade-5.3.0.php` register the hook without a shop list, so
  `Hook::registerHook()` registers it on every shop (`Shop::getCompleteListOfShopsID()`) whatever the
  shop context; it then runs on each shop where the module is enabled (`module_shop`).
- **Storage**: `src/unified/contract/UnifiedDomainAssociationStorage` (UPC's `IDomainAssociationStorage`),
  global `Configuration` keys `PAYPLUG_APPLE_PAY_WELL_KNOWN` (content, **base64**, so `Db::escape()`'s
  `strip_tags`/`nl2br` and HTMLPurifier can't alter it) and `PAYPLUG_APPLE_PAY_WELL_KNOWN_STATUS`
  (JSON with `JSON_HEX_*` flags, for the same reason). One copy for every shop of a multishop. Both
  keys are outside `Configuration::$configurations` and are removed by `uninstallAction()` via `purge()`.
- **Sync triggers** (no cron, no sync on every upgrade): the end of a successful
  `ConfigurationAction::installAction()` and `upgrade/upgrade-5.3.0.php` call `ensureStoredAction()`
  (downloads only when nothing valid is stored; a failure never blocks the install/upgrade, and is
  logged as an error in `log/install-log.csv` on install, like a failed `purge()` on uninstall, and
  through the module logger on upgrade, including a service that cannot be built); the BO REST route `apple_pay_resync` (`ApiRest::dispatch()`) and the console
  command `payplug:apple-pay:refresh-well-known` (`src/console/RefreshAppleDomainAssociationCommand`,
  `console.command` tag, no constructor dependency so `bin/console list` never builds the module)
  call `refreshAction()`.
- **Diagnostics**: `ApplepayPaymentMethod::getOption()` adds `domain_association` (`state`, dates,
  `last_error` already HTML-escaped server-side, `root_file_present`, `texts`); the Vue panel that
  renders it lives in `payplug-ui-plugins`.
- `UnifiedApiPaymentServiceFactory::createDomainAssociationService()` reuses `UnifiedHttpClient` (no
  bearer, TLS verified, 15 s timeout) and `UnifiedLogger`.

### Design docs

Feature specs and implementation plans produced via the `superpowers` skill workflow live under [docs/superpowers/specs/](docs/superpowers/specs/) and [docs/superpowers/plans/](docs/superpowers/plans/).
