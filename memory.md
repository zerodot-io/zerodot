# Core Nodes Feature Parity - Completion Summary

## Phase 2 (PR #116 - Merged)

**Branch:** `feat/core-nodes-phase-2`  
**PR:** https://github.com/zerodot-io/zerodot/pull/116

### Implemented Features

#### Data Manipulation Nodes

- **Edit Fields (Set)**: JSON mode, dot notation support, field inclusion/exclusion, duplicate item support
- **Aggregate**: All Item Data mode, field renaming, merge lists, disable dot notation
- **Remove Duplicates**: Compare modes (allFields/allFieldsExcept/selectedFields), disable dot notation, removeOtherFields option
- **Rename Keys**: Regex pattern matching with capture group support

#### Logic Nodes

- **IF/Filter/Switch**: Nested condition groups with recursive evaluation (z.lazy() schemas)
- **Switch**: Fallback routing options (none/extra/first)

#### Date & Time Node

- Extract part of date (year/month/day/hour/minute/second/weekday/timestamp)
- Round up/down to nearest unit
- Timezone support via Intl.DateTimeFormat
- Include input fields option
- Format presets (iso/locale/custom)

#### Flow Control

- **Loop Over Items**: Reset option to restart iteration
- **Execute Command**: Schema-only executeOnce field (engine handles via node.executeOnce)
- **Code Node**: runOnceForEach mode with $json variable per item
- **Webhook Trigger**: Webhook suffix configuration field

#### Condition Evaluator

- Shared typed condition evaluation across IF/Filter/Switch
- Type-specific operators (string/number/boolean/datetime/array/object)
- AND/OR combinators with nested group support

### Bug Fixes (Phase 2)

- **Data Set**: Fixed legacy keepInput migration before config validation (commit c8717a9)
- **Data Set**: Added backward compat for outputField in individualFields mode
- **Logic Switch**: Fixed simple mode fallback to default port
- **Data Aggregate**: Fixed field collection to use direct key access
- **Data Remove Duplicates**: Fixed inverted dot notation logic

---

## Phase 3 (PR #117 - Open)

**Branch:** `feat/core-nodes-phase-3`  
**PR:** https://github.com/zerodot-io/zerodot/pull/117

### Engine Enhancements

- **additionalOutputs**: NodeResult field for routing data to multiple output ports simultaneously
- Walk function updated to handle additionalOutputs in execution flow

### New Features

- **Wait Node**: Form submission mode with HTML form generation at resume URL
  - Supports 9 field types: text, number, email, password, date, checkbox, radio, select, textarea
  - Form validation and parsing
- **Respond to Webhook**: JWT token response mode
  - HS256/384/512 (HMAC) and RS256/384/512 (RSA) algorithms
  - Configurable secret/private key and custom payload

### Phase 3 Bug Fixes (commit 9f6bf32)

- **Aggregate**: Fixed outputField config for individualFields mode
- **Code**: Fixed runOnceForEach to iterate all items correctly
- **Execute Command**: Removed duplicate executeOnce config (engine-level setting)
- **Date & Time**: Fixed weekday calculation with timezone support
- **Webhook Trigger**: Removed unimplemented webhookSuffix config

---

## Overall Status

**Total Commits:** 10 feature commits + 2 fix commits  
**Tests:** 377/377 passing  
**Type Checks:** Clean across all packages  
**Backward Compatibility:** Maintained for all existing workflows

### What's NOT Implemented (Out of Scope)

The following n8n features were identified but not implemented due to infrastructure requirements:

1. **Code Node**: Python support (requires Python sandbox)
2. **Merge Node**: SQL Query mode (requires SQL execution engine)
3. **Respond to Webhook**:
   - Streaming response mode (requires streaming infrastructure)
   - Response Output Branch (needs additionalOutputs wiring in webhook handler)
4. **Wait Node**: On Form Submitted mode (form mode is implemented, but auto-triggering needs work)
5. **Filter Node**: Discarded output port (port defined but engine needs additionalOutputs wiring)
6. **Webhook Trigger**: Streaming response mode (requires streaming infrastructure)

These features can be added in future phases as infrastructure support is developed.

---

## Technical Notes

### Model Usage

- Phase 2 implementation: Free tier models (general subagents)
- Phase 2 audit: Qwen3.8-Flash (opencode-go/qwen3.8-flash)
- Phase 3: Implemented based on audit findings

### Code Quality

- All nodes follow discriminatedUnion pattern for mode switching
- Backward compatibility via z.preprocess for legacy config migration
- Comprehensive meta() descriptions for all config fields
- Type-safe schemas with zod validation
