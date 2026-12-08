---
name: accessibility
description: Plan, implement, review, or verify accessibility for changed UI semantics, keyboard interaction, focus, and state feedback.
---

# Accessibility

Use for changes to interactive controls, forms, overlays, navigation, dynamic feedback, or content presentation that could affect access. Scope the checks to the affected user flows and the project's accessibility requirements.

- Prefer native elements and established accessible components. Check the accessible name, role and state of each changed control. Use custom semantics only where the interaction requires them.
- Trace the keyboard path from entry to completion and back. For overlays, check initial focus, focus containment when modal, dismissal according to the component's contract, and focus return. Ensure focus stays visible and follows the intended sequence.
- Check label and instruction associations, error identification, and meaningful announcements for asynchronous outcomes. Check applicable contrast or reflow when visual presentation changes. Use the project's existing tools and standards for measurement.

In planning and review, identify the requirement and the relevant code or design evidence. In coding, implement within the step and run appropriate existing checks. In final verification, record the input method, interaction, and observed outcome. Note blocked or untested paths where assistive technology or browser access is needed to establish coverage.
