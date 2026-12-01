// SPDX-License-Identifier: AGPL-3.0-only

export class ExpressionError extends Error {
  constructor(
    readonly detail: string,
    readonly path?: string,
  ) {
    super(path ? `${detail} (at ${path})` : detail);
    this.name = "ExpressionError";
  }
}

/** The step budget or the depth limit is used up. A `try` in an expression cannot catch it. */
export class BudgetError extends ExpressionError {
  constructor(detail: string) {
    super(detail);
    this.name = "BudgetError";
  }
}
