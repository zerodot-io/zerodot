// SPDX-License-Identifier: AGPL-3.0-only

/** The key of the budget in a scope. A copy of the scope with `{ ...scope }` keeps it. */
export const BUDGET = Symbol.for("zerodot.expression.budget");

/**
 * One budget for all the expressions of one node attempt: the config fields, the supply nodes and
 * the per-item expressions of a node such as Filter. Each evaluation also has its own limits.
 */
export class ExpressionBudget {
  steps = 0;
  bytes = 0;
  readonly deadlineAt: number;
  readonly maxSteps: number;
  readonly maxBytes: number;

  constructor(options: { deadlineMs?: number; maxSteps?: number; maxBytes?: number } = {}) {
    this.deadlineAt = Date.now() + (options.deadlineMs ?? 5000);
    this.maxSteps = options.maxSteps ?? 10_000_000;
    this.maxBytes = options.maxBytes ?? 200_000_000;
  }
}
