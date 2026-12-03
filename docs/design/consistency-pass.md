# Consistency pass: shell, forms, buttons and vocabulary

Status: implemented (2026-11-28), from two rounds of UI/UX test findings. Extends `design-system.md`.

## Page frame
- **One frame.** Every signed-in page renders the sidebar (brand, navigation, profile card), a content column and
  the mobile navigation. New pages use `src/components/navigation/app-shell.tsx` (`AppShell`) rather than
  rebuilding that markup. Administration now uses it, so the navigation stays available there.
- **One top bar.** `WorkspaceTopbar` (`navigation/workspace-topbar.tsx`): organisation name on the left, page
  actions (Refresh) and the theme toggle on the right. Asset pages keep their own bar because it carries the
  view search, and they use the same `ThemeToggle`.
- **One sidebar width:** `--sidebar-width` (240px) in `src/app/workspace-design.css`. The sidebar scrolls as one
  column, and the profile card sits after the navigation instead of covering it.
- Module tabs (Overview, Employees, Assets, ...) are hidden on Dispatch, which is its own sidebar module.
- Each module has its own one-line subtitle. Text must not be copied between pages.

## Forms
- **Grid:** two equal columns (`minmax(0,1fr)`), rows aligned to the top, 16px column and 14px row gaps.
  Textareas, pickers with two controls, errors and action rows span both columns. Single column below 720px.
  Applied to Repairs, Dispatch, Locations and dialog forms.
- **Actions:** the primary action is the last element, at the right end, sized to its label. Secondary actions
  (Cancel) sit to its left. A disabled primary action shows an `.action-hint` that says what is missing.
- **Validation:** required fields carry a red `*` before anyone submits. Forms use `noValidate` plus
  `validateWholeForm()` (`components/shared/form-validation.ts`), which lists every incomplete field in one message
  and marks each with `aria-invalid`. The browser's light-themed, one-at-a-time bubbles are not used. The server
  repeats every rule.
- **Pickers** that must resolve to an existing record use `components/shared/combobox.tsx`, never a native
  `<datalist>`. It is themed, matches any word, and behaves the same in every browser. Free-text suggestion fields
  (Administration geography, stocktake brand/model) still use native lists for now.
- A field whose options come from Administration says so, and links there for people allowed to open it.

## Buttons and copy
- Sentence case for every button, title and label ("Add asset", "Save dispatch request"). Product, module and
  role names keep their capitals (Asset Management, Employees, Organisation Admin).
- A button's label matches the title of what it opens ("Add asset" opens "Add asset").

## Vocabulary
| Concept | Use | Do not use |
| --- | --- | --- |
| HR person on a request | HR contact, HR email | HR representative, HR name, HR contact name |
| Employee's manager | Reporting manager, Reporting manager email | Manager name, Manager email |
| Where someone works or a device is | Location (always a list of configured locations) | Employee location, free text |
| Count of a site | Stocktake, Stocktake name, Create stocktake | Campaign |
| Employee identifier | Employee ID / HR ticket (generated EMP-00001 when blank) | Ticket number |
| Asset identifier | Asset tag: barcode, else LOC-BRAND-SERIAL, else AST-00001 | internal record IDs |
| Onboarding and offboarding section label | People operations | Employee operations |

## First run
Overview shows "Get set up" until locations, brands and models, employees and assets each have at least one record.
Departments are listed as optional. Administration steps link to Administration → Organisation lists.
