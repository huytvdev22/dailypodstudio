# Daily Podcast Studio: Agent Development Guide

## Required verification

After changing application code or layout, run:

```powershell
npm run verify
```

Do not report a task as complete while type checking, tests, CSS linting,
or the production build is failing.

## CSS architecture

### Global CSS

Global CSS is reserved for:

- Design tokens
- Reset and document defaults
- Typography defaults
- Shared layout utilities
- Shared primitives such as buttons, inputs, cards, badges, and toasts
- Application shell elements used across multiple surfaces

Do not add surface-specific or feature-specific selectors to
`src/styles.css`.

### Component and surface CSS

- A React component owns a colocated `<ComponentName>.module.css` file.
- A surface owns a colocated `<SurfaceName>.module.css` file.
- Import the module directly from the corresponding TSX file.
- Use camelCase class names in CSS Modules.
- Prefer one clear class over chains of global utility overrides.
- Do not use global selectors from a CSS Module unless integration with a
  third-party or shared primitive requires it.

### Design tokens

- Reuse variables from `src/tokens.css`.
- Do not add arbitrary spacing, radius, color, or control-height values when
  an existing token is suitable.
- Add a reusable token only when the same design decision is expected to be
  shared by multiple components.

### Selector rules

- Search the repository before creating a global selector.
- Do not duplicate a global selector in multiple locations.
- Do not append override blocks at the bottom of a file to repair an earlier
  declaration. Update or move the source declaration instead.
- Avoid `!important`. When interoperability requires it, add a comment that
  explains the constraint.
- Avoid selectors that depend on DOM position such as `:first-child` when an
  explicit class can express the role.
- Avoid layout behavior that depends only on CSS `:has()` when React already
  owns the state.

### Collapsible sections

- The toggle must be a native `button`.
- Set `aria-expanded` to the current state.
- Do not render the section body while collapsed.
- Do not preserve minimum height on a collapsed container.
- The collapsed and expanded states must use the same outer card dimensions,
  header padding, and alignment as sibling sections.

### Embedded browser surfaces

- Use `EmbeddedBrowserShell` for tabs, toolbar, viewport states, zoom,
  visibility, navigation, reload, and optional Inspect.
- Use `useEmbeddedBrowserController` for bounds, lifecycle, subscriptions,
  tab switching, zoom, loading, and errors.
- Feature hosts provide only an `EmbeddedBrowserAdapter`, fallback tabs,
  labels, and URL/navigation behavior. Do not duplicate shell or controller
  logic.
- Keep automation, partitions, URL validation, and task execution in the
  relevant Electron host.
- Toolbar order: tabs, zoom, visibility, home, reload, optional Inspect.
- Inspect targets the active worker and opens detached DevTools.
- New Web Views must use this shared contract.

### Removing components

When removing or replacing a component:

1. Remove all imports and routes.
2. Remove the obsolete TSX file.
3. Remove selectors that belonged only to that component.
4. Search for stale labels, comments, stage IDs, and CSS classes.
5. Run the required verification command.

## File size guidance

- Prefer component CSS files below 300 lines.
- Prefer surface files below 700 lines.
- When a file exceeds the guideline, extract by responsibility rather than
  adding another region or override block.

## Migration policy

- Migrate one surface or component family per commit.
- Do not mix visual redesign with mechanical CSS extraction unless the task
  explicitly requires both.
- Preserve behavior during CSS migration.
- Delete global rules immediately after the equivalent module rules are in
  use. Do not keep two active sources of truth.

## Git discipline

- Keep each migration commit focused and reversible.
- Do not commit generated output.
- Do not amend or rewrite existing commits unless explicitly requested.
