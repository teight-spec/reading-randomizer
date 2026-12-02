# Frontend Conventions

The renderer UI runs inside Electron with a strict local-only Content Security Policy (`default-src 'self'; script-src 'self'; style-src 'self'`).

## Invariants

1. **Strict CSP & zero external assets.** `src/renderer/index.html` contains no inline `<style>`, `style=""`, or `on*=` attributes, and renderer stylesheets contain no external URLs.
2. **Visible keyboard focus.** Global `:focus-visible` rules cover `a`, `button`, `input`, `select`, `textarea`, `summary`, and focusable containers without stripping native outlines unless replaced by `:focus-visible`.
3. **Reduced motion.** `@media (prefers-reduced-motion: reduce)` collapses transitions and animations to `1ms` and resets `scroll-behavior` to `auto`.
4. **Accessible dialogs & zen mode.** Modal dialogs trap focus and restore focus to their opener on close; zen mode marks collapsed sidebar/topbar chrome `inert` and hidden from focus order.
5. **Explicit async & uncertainty states.** Loading, empty, error, and partial truncation states render readable text, and estimates (reading duration, word totals) are labeled as estimates.
6. **Clickable controls & spacing.** Interactive buttons keep at least `32px` height on desktop, and toast action controls restore `pointer-events: auto` while visible.

## Verification

Run `npm run verify` (`npm run check && npm test`) to validate file structure, CSP compliance, focus/motion stylesheet invariants, and all renderer/service tests.
