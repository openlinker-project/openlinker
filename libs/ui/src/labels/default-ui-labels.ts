/**
 * Default component labels (English)
 *
 * The text the components print when no `UiLabelsProvider` is mounted: in
 * Storybook, in tests and in a project that has no translations of its own.
 * The admin app mounts a provider fed from its own `ui` translations, so
 * nothing here reaches an OpenLinker screen. The shape is the contract:
 * `apps/web/src/locales/en/ui.json` carries the same groups and keys, and a
 * test in `apps/web` fails when the two drift apart.
 *
 * @module labels
 */
export const DEFAULT_UI_LABELS = {
  "accessDenied": {
    "eyebrow": "No access",
    "message": "Your account's role doesn't include this screen. Ask an administrator if you need it.",
    "title": "You don't have access to this"
  },
  "bulkActionBar": {
    "selected": {
      "one": "selected",
      "other": "selected"
    },
    "selectedCount": {
      "one": "{n} item selected",
      "other": "{n} items selected"
    }
  },
  "combobox": {
    "clearCustom": "Clear custom value",
    "close": "close",
    "customValueTitle": "Custom value (not from list)",
    "filter": "Type to filter…",
    "more": "+{n} more",
    "navigate": "navigate",
    "noMatch": "No options match “{query}”.",
    "optionCount": {
      "one": "{n} option",
      "other": "{n} options"
    },
    "placeholder": "Select…",
    "remove": "Remove {label}",
    "searchCount": {
      "one": "Type to search {n} option…",
      "other": "Type to search {n} options…"
    },
    "searchCountHint": {
      "one": "Type to search {n} option.",
      "other": "Type to search {n} options."
    },
    "searchOrCustom": "Type to search or enter a custom value…",
    "select": "select",
    "selectedCount": {
      "one": "{n} selected",
      "other": "{n} selected"
    },
    "showing": "Showing {shown} of {total}",
    "useCustom": "Use as custom value:"
  },
  "commandPalette": {
    "label": "Command palette",
    "noResults": "No results found.",
    "open": "Open command palette (⌘K)",
    "placeholder": "Search…",
    "results": "Command results",
    "searching": "Searching…",
    "startTyping": "Start typing to search.",
    "trigger": "Search orders, products, connections…"
  },
  "common": {
    "copied": "Copied",
    "copiedId": "Copied {id}",
    "copy": "Copy",
    "copyId": "Copy {id}",
    "loading": "Loading…",
    "retry": "Retry",
    "select": "Select",
    "selected": "Selected",
    "unknown": "Unknown"
  },
  "confirmDialog": {
    "cancel": "Cancel",
    "confirm": "Confirm"
  },
  "dataTable": {
    "collapseRow": "Collapse row details",
    "emptyMessage": "There is no data available for this table yet.",
    "emptyTitle": "No records to display",
    "expandRow": "Expand row details",
    "expandRowShort": "Expand row",
    "hideDetails": "Hide details",
    "scrollable": "Scrollable table",
    "scrollableNamed": "{caption} (scrollable)",
    "viewDetails": "View full details"
  },
  "density": {
    "compact": "Compact density",
    "compactShort": "Compact",
    "cozy": "Cozy density",
    "cozyShort": "Cozy",
    "group": "Row density"
  },
  "documentKind": {
    "fiscalReceipt": "Fiscal receipt",
    "invoice": "Invoice",
    "none": "No document"
  },
  "documentLifecycle": {
    "active": "in progress",
    "done": "done",
    "error": "failed",
    "label": "Document lifecycle",
    "noTime": "No time recorded for {step}",
    "todo": "not yet reached"
  },
  "emptyValue": {
    "label": "No value"
  },
  "feedback": {
    "error": "Error",
    "loading": "Loading"
  },
  "fontSize": {
    "default": "Default",
    "extraLarge": "Largest",
    "group": "Text size",
    "large": "Large",
    "small": "Small"
  },
  "formErrorSummary": {
    "title": "Please correct the highlighted fields."
  },
  "inlineDisclosure": {
    "change": "Change"
  },
  "pagination": {
    "countUnavailable": "(count unavailable)",
    "counting": "Counting the full result set",
    "label": "Pagination",
    "next": "Next",
    "noResults": "No results",
    "previous": "Previous",
    "showing": "Showing {start}–{end} of <total></total>",
    "totalFailed": "The full count could not be loaded. At least this many match."
  },
  "rawPayload": {
    "collapse": "Collapse",
    "content": "Payload content",
    "copied": "Copied payload",
    "copy": "Copy payload",
    "expand": "Expand",
    "title": "Payload"
  },
  "richText": {
    "bold": "Bold",
    "bulletList": "Bullet list",
    "bytes": {
      "one": "{bytes} / {max} byte",
      "other": "{bytes} / {max} bytes"
    },
    "bytesNearLimit": {
      "one": "{bytes} / {max} byte - near the limit",
      "other": "{bytes} / {max} bytes - near the limit"
    },
    "bytesOverLimit": {
      "one": "{bytes} / {max} byte - over the destination limit",
      "other": "{bytes} / {max} bytes - over the destination limit"
    },
    "heading": "Heading {level}",
    "htmlMode": "HTML",
    "htmlSource": "HTML source",
    "htmlSourceNamed": "{label} (HTML source)",
    "italic": "Italic",
    "italicAsBold": "Italic - this destination has no italic tag, so it publishes as bold",
    "link": "Add or edit link",
    "linkTarget": "Link target",
    "loadingFormat": "Loading the destination's formatting rules…",
    "numberedList": "Numbered list",
    "placeholder": "Describe the product…",
    "richMode": "Rich text",
    "strike": "Strikethrough",
    "toolbar": "Formatting",
    "undeclared": "This destination has not declared its description format - showing a safe subset.",
    "underline": "Underline"
  },
  "richTextView": {
    "empty": "No description"
  },
  "settingsIndex": {
    "loading": "Loading…",
    "lockedHint": "Only administrators can open this. Ask an administrator if you need a change.",
    "lockedLabel": "Administrators only",
    "unavailable": "Unavailable"
  },
  "settingsTemplate": {
    "newBadge": "New",
    "onThisPage": "On this page",
    "readOnly": "You have read-only access. An administrator saves changes.",
    "sections": "Page sections"
  },
  "setupStepper": {
    "label": "Setup progress",
    "step": "Step {current} of {total}"
  },
  "sidePanel": {
    "close": "Close"
  },
  "wordBadge": {
    "details": "{status} - details",
    "showDetails": "Status: {status}. Show details"
  },
  "structuredErrors": {
    "copied": "copied",
    "copiedPath": "Copied {path}",
    "copyPath": "Copy field path {path}",
    "label": "Errors",
    "original": "Original message"
  }
} as const;
