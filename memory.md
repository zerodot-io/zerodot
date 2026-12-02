# Core Nodes Phase 2 Implementation - Progress

## Current Status

- Branch: feat/core-nodes-phase-2 (created)
- **Phase 2 COMPLETE** ✅
- **PR Created**: #116 - https://github.com/zerodot-io/zerodot/pull/121
- All planned features implemented, reviewed, and tested
- **Model policy**: OK to use all models including training-enabled ones

## Phase 1 (Previously Complete)

- PR #115 - Merged
- Sort node, Respond to Webhook, Wait node, Typed conditions (IF/Switch/Filter)

## Phase 2 Commits

1. `676682e` - Edit Fields: JSON mode, field filtering, dot notation, duplicate support
2. `a7c0535` - Nested condition groups (IF/Filter/Switch)
3. `f6b05de` - Date & Time: extract, round, timezone, input field options
4. `82b137c` - Loop reset, executeOnce, Code per-item mode, webhook suffix
5. `2d94caa` - Aggregate (all item data mode), Remove Duplicates (compare modes), Rename Keys (regex)
6. `c8717a9` - Fix: data.set legacy keepInput migration before config validation
7. `0e9af71` - Fix: logic-switch simple mode fallback, aggregate field collection

## Phase 2 Features - ALL COMPLETE ✅

### 1. Edit Fields Enhancements ✅

- [x] Two modes: Manual Mapping, JSON Output
- [x] includeInOutput: allInputFields, noInputFields, specifiedFields, allFieldsExcept
- [x] Support Dot Notation option
- [x] Ignore Type Conversion Errors option
- [x] Duplicate Item / Count option
- [x] Backward compat via z.preprocess (legacy keepInput migration)

### 2. Nested Condition Groups (IF/Filter/Switch) ✅

- [x] Recursive z.lazy() schema for arbitrary nesting depth
- [x] condition-evaluator.ts handles nested groups
- [x] logic-if.ts conditions accept union of condition/group
- [x] data-filter.ts conditions accept union of condition/group
- [x] logic-switch.ts rules accept nested groups

### 3. Date & Time Enhancements ✅

- [x] Extract Part of Date operation
- [x] Round a Date (up/down) operation
- [x] Timezone support (Intl.DateTimeFormat, no external libs)
- [x] Include Input Fields option
- [x] Format presets: iso, locale, custom

### 4. Aggregate Enhancements ✅

- [x] All Item Data mode
- [x] Individual Fields with field renaming
- [x] Include: all/specified/except
- [x] Merge Lists option
- [x] Disable Dot Notation option
- [x] Keep Missing And Null option
- [x] Backward compat via z.preprocess

### 5. Remove Duplicates Enhancements ✅

- [x] Compare modes: All Fields, All Fields Except, Selected Fields
- [x] Disable Dot Notation option
- [x] Remove Other Fields option
- [x] Backward compat (old fields array → selectedFields)

### 6. Rename Keys Enhancements ✅

- [x] Regex option for pattern-based renaming
- [x] regexReplaceWith with capture group support

### 7. Low Priority ✅

- [x] Loop Over Items: Reset option
- [x] Execute Command: Execute Once toggle
- [x] Code Node: Run Once for Each Item mode ($json)
- [x] Webhook Trigger: Webhook Suffix option

## Bugs Found & Fixed

1. **data.set backward compat** (c8717a9): Legacy `keepInput` field was stripped before normalization when config was a discriminated union. Fixed with `z.preprocess` wrapper.
2. **data.removeDuplicates dot notation** (0e9af71): Logic was inverted — `!dotNotation` used getPath when it should have been the other way around. Fixed.
3. **data.aggregate field collection** (0e9af71): `getPath(item, key)` was incorrectly used to read top-level keys from items — for nested objects this would traverse deeper than intended. Fixed to use direct `item[key]`.

## What's Left (Out of Scope)

- Python support in Code node
- SQL Query mode in Merge node
- JWT Token / Streaming / Response Output Branch in Respond to Webhook (needs infrastructure)
- On Form Submitted mode in Wait node (needs form infrastructure)
- Filter node discarded output (needs engine multi-port support)
- Webhook Streaming response mode (needs streaming infrastructure)

## Next Steps

- PR review and merge
- Phase 3: infrastructure work for out-of-scope features
