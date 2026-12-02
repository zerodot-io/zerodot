# Comprehensive Core Nodes Feature Parity Audit

## Task

Check all core nodes for 1:1 feature parity with n8n. One by one.

---

## 1. IF Node (`logic-if.ts`)

### n8n Features

- Typed conditions (String, Number, Date & Time, Boolean, Array, Object) with type-specific operators
- AND/OR combinator with nested grouping
- **Options:** Ignore Case, Convert types where required (loose type validation)
- String operators: exists, not exists, empty, not empty, equals, not equals, contains, not contains, starts with, ends with, matches regex
- Number operators: equals, not equals, greater than, less than, gte, lte
- Date operators: equals, not equals, after, before, after or equal, before or equal
- Boolean operators: is true, is false, equals, not equals
- Array operators: contains, not contains, length comparisons
- Object operators: exists, not exists, empty, not empty

### Our Implementation

- Raw expression-based conditions only (e.g., `{{ $input.status == 200 }}`)
- AND/OR combinator with grouping
- No typed condition builder
- No Ignore Case / loose type options

### Gaps

- ❌ Typed condition builder with type-specific operators
- ❌ Ignore Case option
- ❌ Convert types where required option
- ❌ Nested condition groups

---

## 2. Switch Node (`logic-switch.ts`)

### n8n Features

- Two modes: Rules and Expression
- Rules mode: typed conditions per rule (same as IF), rename output per rule
- Expression mode: number of outputs + expression returning output index
- **Options:** Fallback Output (None, Extra Output, Output 0), Ignore Case, Less Strict Type Validation, Send data to all matching outputs

### Our Implementation

- Simple string matching against cases (1-20 cases)
- Default port for unmatched
- Expression-based value

### Gaps

- ❌ Rules mode with typed conditions
- ❌ Expression mode (return output index programmatically)
- ❌ Fallback Output option (None, Extra, Output 0)
- ❌ Ignore Case option
- ❌ Less Strict Type Validation option
- ❌ Send data to all matching outputs option
- ❌ Rename output per rule

---

## 3. Edit Fields / Set Node (`data-set.ts`)

### n8n Features

- Two modes: Manual Mapping, JSON Output
- Manual Mapping: field types (String, Number, Boolean, Array, Object), fixed or expression values
- JSON Output: write raw JSON with expressions
- **Include in Output:** All Input Fields, No Input Fields, Specified Fields, All Fields Except
- **Options:** Include Binary Data, Ignore Type Conversion Errors, Support Dot Notation
- Keep Only Set Fields
- Duplicate Item / Duplicate Item Count

### Our Implementation

- Simple field map (key-value pairs)
- keepInput boolean
- Expression support via `{{ }}`

### Gaps

- ❌ JSON Output mode
- ❌ Field types (String, Number, Boolean, Array, Object)
- ❌ Include in Output options (specified fields, except)
- ❌ Include Binary Data option
- ❌ Ignore Type Conversion Errors option
- ❌ Support Dot Notation option
- ❌ Duplicate Item option

---

## 4. Filter Node (`data-filter.ts`)

### n8n Features

- Typed conditions (same as IF node)
- AND/OR combinator
- Two outputs: Kept, Discarded
- **Options:** Ignore Case, Less Strict Type Validation

### Our Implementation

- Raw expression-based condition
- Single output (kept items only)

### Gaps

- ❌ Typed condition builder
- ❌ AND/OR combinator with multiple conditions
- ❌ Discarded output branch
- ❌ Ignore Case option
- ❌ Less Strict Type Validation option

---

## 5. Merge Node (`data-merge.ts`)

### n8n Features

- Append, Combine (by Fields, by Position, All Combinations), SQL Query, Choose Branch
- 2+ inputs (up to any number for Append/SQL)
- Combine by Fields: multiple field pairs, different names, output type (Keep Matches, Keep Non-Matches, Keep Everything, Enrich Input 1/2)
- **Options:** Clash Handling (prefer Input 1/2, add suffix), Fuzzy Compare, Disable Dot Notation

### Our Implementation

- ✅ Append
- ✅ Combine by Position (with includeUnpaired)
- ✅ Combine by Field (with join types, fuzzy compare, dot notation disable)
- ✅ Combine All
- ✅ Choose Branch
- ✅ Clash handling (preferInput1/2, suffix)
- ✅ 2-10 inputs

### Gaps

- ❌ SQL Query mode
- ✅ Most features covered. Minor: no SQL Query mode.

---

## 6. Aggregate Node (`data-aggregate.ts`)

### n8n Features

- Two modes: Individual Fields, All Item Data
- Individual Fields: field name, rename field, output field name
- All Item Data: put output in field, Include (All/Specified/Except)
- **Options:** Disable Dot Notation, Merge Lists, Include Binaries, Keep Only Unique Binaries, Keep Missing And Null Values

### Our Implementation

- list, fields array, outputField, skipMissing

### Gaps

- ❌ All Item Data mode
- ❌ Field renaming
- ❌ Disable Dot Notation option
- ❌ Merge Lists option
- ❌ Include Binaries option
- ❌ Keep Only Unique Binaries option
- ❌ Keep Missing And Null Values option
- ❌ Include specified fields / except fields

---

## 7. Date & Time Node (`data-date-time.ts`)

### n8n Features

- Operations: Add to Date, Extract Part of Date, Format Date, Get Current Date, Get Time Between Dates, Round a Date (Up/Down), Subtract From Date
- Format presets + custom format (Luxon tokens)
- **Options per operation:** Include Input Fields, From Date Format, Use Workflow Timezone
- Timezone support

### Our Implementation

- Actions: now, add, subtract, startOf, difference, format, toTimestamp
- Basic format tokens (YYYY, MM, DD, etc.)
- UTC only

### Gaps

- ❌ Extract Part of Date operation
- ❌ Round a Date (up/down) operation
- ❌ Include Input Fields option
- ❌ From Date Format option (parse input)
- ❌ Timezone support
- ❌ Format presets

---

## 8. Code Node (`code-js.ts`)

### n8n Features

- JavaScript and Python
- Two modes: Run Once for All Items, Run Once for Each Item
- Built-in variables: $input, $json, $now, $today, $('NodeName'), $execution, $binary
- External libraries (self-hosted, allowlisted)
- Promises support
- console.log for debugging

### Our Implementation

- JavaScript only (sandbox)
- Built-in variables: $input, $trigger, $node, $vars, $run
- Timeout support
- Sandbox isolation

### Gaps

- ❌ Python support
- ❌ Run Once for Each Item mode
- ❌ External library imports
- ❌ $now, $today helpers
- (Python/library support may be intentionally scoped out)

---

## 9. Wait Node (`flow-delay.ts`)

### n8n Features

- Resume modes: After Time Interval, At Specified Time, On Webhook Call, On Form Submitted
- Webhook auth: Basic, Header, JWT, None
- HTTP Method for webhook
- Response Code
- Respond mode: Immediately, When Last Node Finishes, Using Respond to Webhook Node
- Limit Wait Time
- Webhook Suffix

### Our Implementation

- Time mode: amount + unit (seconds/minutes/hours/days)
- Webhook mode: timeout + resume URL
- Max 30 days

### Gaps

- ❌ At Specified Time mode
- ❌ On Form Submitted mode
- ❌ Authentication on webhook resume (Basic, Header, JWT)
- ❌ HTTP Method option
- ❌ Response Code option
- ❌ Limit Wait Time option
- ❌ Webhook Suffix option

---

## 10. Loop Over Items (`flow-loop.ts`)

### n8n Features

- Batch Size
- Reset option (treat incoming data as new set)
- Two outputs: done, loop
- Context variables: currentRunIndex, noItemsLeft

### Our Implementation

- list, batchSize
- Two outputs: done, loop
- Stateful tracking

### Gaps

- ❌ Reset option

---

## 11. Respond to Webhook (`flow-respond.ts`)

### n8n Features

- Respond With: All Incoming Items, Binary File, First Incoming Item, JSON, JWT Token, No Data, Redirect, Text
- Response Code
- Response Headers
- Put Response in Field
- Enable Streaming
- Enable Response Output Branch

### Our Implementation

- Respond With: json, text, noData
- Response Code
- Response Headers

### Gaps

- ❌ All Incoming Items option
- ❌ Binary File option
- ❌ First Incoming Item option
- ❌ JWT Token option
- ❌ Redirect option
- ❌ Put Response in Field option
- ❌ Enable Streaming option
- ❌ Response Output Branch

---

## 12. Execute Command (`core-execute-command.ts`)

### n8n Features

- Execute Once toggle
- Command (supports multi-line, &&)
- Returns: exitCode, stderr, stdout

### Our Implementation

- Command
- Timeout (1-600s)
- failOnError toggle
- Returns: exitCode, stdout, stderr
- Requires ZERODOT_ENABLE_EXECUTE_COMMAND

### Gaps

- ❌ Execute Once toggle
- (Otherwise quite similar)

---

## 13. Sort Node (`data-sort.ts`)

### n8n Features

- Three types: Simple, Random, Code
- Simple: multiple sort fields, ascending/descending per field
- Random: shuffle
- Code: custom JavaScript comparator
- Disable Dot Notation option

### Our Implementation

- Single field sort
- Ascending/descending
- Dot notation field paths

### Gaps

- ❌ Random sort type
- ❌ Code (custom comparator) type
- ❌ Multi-field sort
- ❌ Disable Dot Notation option

---

## 14. Limit Node (`data-limit.ts`)

### n8n Features

- Max Items
- Keep: First Items, Last Items

### Our Implementation

- max, keep (first/last)

### Gaps

- ✅ **Complete**

---

## 15. Remove Duplicates (`data-remove-duplicates.ts`)

### n8n Features

- Compare: All Fields, All Fields Except, Selected Fields
- **Options:** Disable Dot Notation, Remove Other Fields
- Cross-execution deduplication (Value Is New, Value Is Higher, Value Is Date Later)
- Scope: Node or Workflow
- History Size

### Our Implementation

- list, fields array

### Gaps

- ❌ All Fields Except option
- ❌ Disable Dot Notation option
- ❌ Remove Other Fields option
- ❌ Cross-execution deduplication (multiple operations)

---

## 16. Rename Keys (`data-rename-keys.ts`)

### n8n Features

- Current Key Name / New Key Name pairs
- **Options:** Regex (Regular Expression + Replace With)

### Our Implementation

- keys record (old name -> new name)

### Gaps

- ❌ Regex option for pattern-based renaming

---

## 17. Replace Text (`data-replace-text.ts`)

### n8n Features

- n8n doesn't have a standalone "Replace Text" node
- This functionality is handled by Edit Fields or Code node

### Our Implementation

- Field, search, replacement, regex support, flags, replaceAll, outputField

### Status

- ✅ Extra functionality not in n8n core

---

## 18. Crypto Node (`data-crypto.ts`)

### n8n Features

- n8n doesn't have a standalone "Crypto" node
- This functionality is handled by Code node

### Our Implementation

- Hash, HMAC, Random String, UUID
- Multiple algorithms, encoding options

### Status

- ✅ Extra functionality not in n8n core

---

## 19. XML Node (`data-xml.ts`)

### n8n Features

- n8n doesn't have a standalone "XML" node

### Our Implementation

- XML to JSON, JSON to XML
- Attribute prefix, text key, explicit array, root name

### Status

- ✅ Extra functionality not in n8n core

---

## 20. HTML Extract (`data-html-extract.ts`)

### n8n Features

- n8n doesn't have a standalone "HTML Extract" node

### Our Implementation

- CSS selectors, return value types, return array

### Status

- ✅ Extra functionality not in n8n core

---

## 21. Webhook Trigger (`trigger-webhook.ts`)

### n8n Features

- HTTP Methods: GET, POST, PUT, PATCH, DELETE, HEAD
- Path
- Authentication: None, Basic, Header, JWT
- Response modes: Immediately, When Last Node Finishes, Using Respond to Webhook, Streaming
- Allowed Origins (CORS)
- IP Allowlist
- Only Run If
- Raw Body
- Binary Property
- Response Code
- Response Data
- Response Headers
- Ignore Bots
- Webhook Suffix

### Our Implementation

- HTTP Methods: GET, POST, PUT, PATCH, DELETE, HEAD ✅
- Path ✅
- Authentication: none, basic, header, jwt ✅
- Response modes: immediate, lastNode, respondNode ✅
- Allowed Origins ✅
- IP Allowlist ✅
- Only Run If ✅
- Raw Body ✅
- Binary Property ✅
- Response Code ✅
- Response Data ✅
- Response Headers ✅
- Ignore Bots ✅
- No Response Body ✅

### Gaps

- ❌ Streaming response mode
- ❌ Webhook Suffix
- (Otherwise very complete)

---

## 22. Schedule Trigger (`trigger-cron.ts`)

### n8n Features

- Cron expression
- Timezone support

### Our Implementation

- Cron expression
- Timezone support

### Status

- ✅ **Complete**

---

## 23. Manual Trigger (`trigger-manual.ts`)

### Status

- ✅ **Complete**

---

## 24. Error Trigger (`trigger-error.ts`)

### Status

- ✅ **Complete**

---

## Summary: Priority Gaps

### HIGH Priority (common n8n features missing)

1. **IF node:** Typed condition builder, Ignore Case, loose type validation
2. **Switch node:** Rules mode, Expression mode, fallback options, send to all matching
3. **Filter node:** Typed conditions, AND/OR, Discarded output
4. **Sort node:** Random, Code, multi-field sort
5. **Respond to Webhook:** Binary, JWT, Redirect, All/First Incoming Items, Streaming
6. **Wait node:** At Specified Time, On Form Submitted, authentication, Limit Wait Time
7. **Remove Duplicates:** All Fields Except, cross-execution dedup, Remove Other Fields

### MEDIUM Priority

8. **Edit Fields:** JSON mode, field types, Include in Output options, Dot Notation
9. **Aggregate:** All Item Data mode, field renaming, Merge Lists, Disable Dot Notation
10. **Date & Time:** Extract Part, Round, timezone, Include Input Fields
11. **Rename Keys:** Regex option
12. **Execute Command:** Execute Once toggle
13. **Loop Over Items:** Reset option
14. **Webhook trigger:** Streaming response mode, Webhook Suffix

### LOW Priority (nice to have)

15. **Merge node:** SQL Query mode
16. **Code node:** Python support, Run Once for Each Item
17. **IF/Switch:** Nested condition groups

### Already Complete

- Limit node ✅
- Schedule trigger ✅
- Manual trigger ✅
- Error trigger ✅
- Replace Text (extra, not in n8n) ✅
- Crypto (extra, not in n8n) ✅
- XML (extra, not in n8n) ✅
- HTML Extract (extra, not in n8n) ✅
- Merge node (nearly complete) ✅
