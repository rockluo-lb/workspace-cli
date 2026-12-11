# React architecture

- Follow the project's component, form, routing, and data-fetching conventions. Locate the nearest existing owner of the behavior and inspect its consumers before changing a shared API.
- Keep transient interaction state at the component that owns the interaction. Derive values from existing inputs when possible. Use the project's data layer for remote state and its cache invalidation. Share state when multiple owners need to coordinate.
- Pass props and callbacks along established boundaries. Use a context or store when cross-tree ownership needs it or the project already uses one for that concern. Extract a hook when it gives a coherent behavior a clear API, such as reusable stateful logic or a lifecycle boundary.
- For changes to asynchronous behavior, check which requests and effects own cleanup, stale results, retries, and reset on route or record changes. Use the focused checks in the plan. Browser and visual acceptance belong to final verification.
