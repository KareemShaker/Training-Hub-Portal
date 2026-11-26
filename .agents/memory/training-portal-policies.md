---
name: Training portal policies
description: Initial role setup, attendance completion, and confirmation-delivery rules for this product.
---

The first registered portal account becomes the initial HR administrator. Later signups receive the employee role; HR assigns instructor and additional HR roles.

**Why:** The project has no separate HR invitation or bootstrap identity configured, and allowing every signup to choose a privileged role would be unsafe. The first-account behavior is disclosed during registration.

**How to apply:** Keep role assignment server-controlled. If the product gets an approved invite or setup flow, replace the first-account bootstrap rather than allowing self-selected privileged roles.

Course completion and prerequisite eligibility use a 75% attendance threshold.

**Why:** The initial portal UI selected 75%; no numerical attendance policy was supplied, so API and UI behavior must remain consistent with that displayed value.

**How to apply:** Keep enrollment prerequisites, completion state, employee progress, and HR reports aligned if the threshold changes.
