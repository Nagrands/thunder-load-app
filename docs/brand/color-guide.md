# Thunder Color Guide

The tile runs from #24223D to #090817. The bolt runs from #ADAFFF through #9573FF to #923CFF. Interface colors stay unchanged.

## Primary

| Token               | Hex       | Use                             |
| ------------------- | --------- | ------------------------------- |
| `thunder-blue-600`  | `#2D9CFF` | Primary action, active state    |
| `thunder-blue-500`  | `#4AA8FF` | Hover, progress, highlights     |
| `thunder-blue-300`  | `#85C9FF` | Links on dark surfaces          |
## Neutral

| Token       | Hex       | Use             |
| ----------- | --------- | --------------- |
| `ink-950`   | `#040813` | Deep background |
| `ink-900`   | `#0D1118` | App background  |
| `ink-800`   | `#151D29` | Surface         |
| `ink-700`   | `#223149` | Raised surface  |
| `slate-300` | `#CFE1FA` | Muted text      |
| `slate-100` | `#F4F8FF` | Primary text    |

## Semantic

| Token         | Hex       | Use                           |
| ------------- | --------- | ----------------------------- |
| `success-500` | `#3EE36B` | Success                       |
| `warning-500` | `#FFD43B` | Warning                       |
| `danger-500`  | `#FF5D58` | Error and destructive actions |
| `info-500`    | `#5EC4FF` | Informational state           |

## Hierarchy

- Background: `ink-950`, `ink-900`.
- Surface: `ink-800`, `ink-700`.
- Border: `#2A384C`, `#354965`.
- Text: `slate-100`, `slate-300`, `#667184`.
- Focus: `thunder-blue-500` outline with a soft blue glow.
- Keep the bolt silhouette clear of decorative glow.
- Semantic colors may appear in status UI, never in the core logo.

## Identity Surfaces

Windows tray surfaces follow the operating-system light/dark palette. Thunder
accent colors may identify focus, while background, text, border, hover, and
shadow values track the active Windows theme.

Light-background lockups use a dark #171428 wordmark with the violet symbol.
