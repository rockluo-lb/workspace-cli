---
name: frontend-design-system
description: Plan, implement, or review frontend changes that affect shared UI components, design tokens, or the ownership of component state.
---

# Frontend design system

Use for new or changed component contracts, shared styles, or design-system integrations. Isolated copy changes and business logic with no UI impact can use the task's ordinary instructions.

1. Trace the design and affected interactions to the existing components, tokens and composition patterns. Identify which states and variants the design covers and where requirements need lead's decision.
2. Choose the smallest change that satisfies the interaction. Prefer existing component APIs and tokens. Before extending a shared primitive, inspect consumers, variants and defaults. Record why a shared API change is needed and which callers it affects.
3. Assign state to its natural owner. Keep interaction state local where possible, derive values from existing sources, and keep remote data with the project's existing data layer. Use shared state for behavior that genuinely spans owners.
4. Check the changed behavior at the relevant breakpoints and in applicable loading, empty, error and success states. Call out any change to focus, keyboard behavior, or consumers of a shared component.

Lead records the design decision and any migration or rollback implications. Coding reports the component and token choices and its step checks. Review traces the expected variants through the plan or diff. Verify records the final observations for the assigned behavior. Use the assigned brief and its evidence format at each stage.
