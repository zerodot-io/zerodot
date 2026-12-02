# Core Nodes Phase 1 Implementation - Progress

## Current Status

- Branch: feat/http-request-node
- Need to: commit gap analysis, create Phase 1 branch

## Phase 1 Plan (Critical Features)

### 1. Typed Condition Builder (IF/Switch/Filter)

- [ ] Add condition types: String, Number, Boolean, Date, Array, Object
- [ ] Add operators per type (equals, contains, gt, lt, etc.)
- [ ] Add Ignore Case option
- [ ] Add loose type validation option
- [ ] Update IF node to use typed conditions
- [ ] Update Switch node to use typed conditions in Rules mode
- [ ] Update Filter node to use typed conditions + add Discarded output

### 2. Sort Node Enhancements

- [ ] Add Random sort type
- [ ] Add Code sort type (custom comparator)
- [ ] Add multi-field sort
- [ ] Add Disable Dot Notation option

### 3. Respond to Webhook - Missing Modes

- [ ] Add: All Incoming Items
- [ ] Add: First Incoming Item
- [ ] Add: Binary File response
- [ ] Add: JWT Token response
- [ ] Add: Redirect response
- [ ] Add: Put Response in Field option
- [ ] Add: Enable Streaming option
- [ ] Add: Response Output Branch

### 4. Wait Node Enhancements

- [ ] Add: At Specified Time mode
- [ ] Add: On Form Submitted mode
- [ ] Add: Webhook authentication (Basic, Header, JWT)
- [ ] Add: HTTP Method option for webhook
- [ ] Add: Response Code option
- [ ] Add: Limit Wait Time option

## Implementation Order

1. Sort node (simplest, standalone)
2. Respond to Webhook (self-contained)
3. Wait node (needs webhook auth infrastructure)
4. Typed conditions (most complex, affects multiple nodes)

## Notes

- Track each subtask completion
- Test each feature before moving to next
- Keep gap-analysis.md updated as we complete features
