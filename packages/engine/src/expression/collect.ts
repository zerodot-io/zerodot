// SPDX-License-Identifier: AGPL-3.0-only
import type { FnNode, Node, Pattern, Stmt } from "./parser";

/** The names that a pattern declares. */
function patternNames(pattern: Pattern | undefined, out: Set<string>): void {
  if (!pattern) return;
  switch (pattern.type) {
    case "id":
      out.add(pattern.name);
      return;
    case "default":
      patternNames(pattern.target, out);
      return;
    case "array":
      for (const element of pattern.elements) patternNames(element ?? undefined, out);
      patternNames(pattern.rest, out);
      return;
    case "object":
      for (const prop of pattern.props) patternNames(prop.value, out);
      patternNames(pattern.rest, out);
      return;
    default:
      return;
  }
}

/** Every name that a list of statements declares, at any depth outside inner functions. */
function declaredNames(stmts: Stmt[], out: Set<string>): void {
  for (const stmt of stmts) {
    switch (stmt.type) {
      case "var":
        for (const decl of stmt.decls) patternNames(decl.target, out);
        break;
      case "fn":
        out.add(stmt.name);
        break;
      case "if":
        declaredNames([stmt.yes], out);
        if (stmt.no) declaredNames([stmt.no], out);
        break;
      case "block":
        declaredNames(stmt.body, out);
        break;
      case "labeled":
        declaredNames([stmt.body], out);
        break;
      case "switch":
        for (const c of stmt.cases) declaredNames(c.body, out);
        break;
      case "for":
        if (stmt.init) declaredNames([stmt.init], out);
        declaredNames([stmt.body], out);
        break;
      case "forof":
      case "forin":
        patternNames(stmt.target, out);
        declaredNames([stmt.body], out);
        break;
      case "while":
      case "dowhile":
        declaredNames([stmt.body], out);
        break;
      case "try":
        declaredNames(stmt.block, out);
        patternNames(stmt.param, out);
        if (stmt.handler) declaredNames(stmt.handler, out);
        if (stmt.finalizer) declaredNames(stmt.finalizer, out);
        break;
      default:
        break;
    }
  }
}

type Walk = (node: Node, locals: Set<string>) => void;

function patternExprs(pattern: Pattern | undefined, walk: Walk, locals: Set<string>): void {
  if (!pattern) return;
  switch (pattern.type) {
    case "default":
      patternExprs(pattern.target, walk, locals);
      walk(pattern.value, locals);
      return;
    case "target":
      walk(pattern.node, locals);
      return;
    case "array":
      for (const element of pattern.elements) patternExprs(element ?? undefined, walk, locals);
      patternExprs(pattern.rest, walk, locals);
      return;
    case "object":
      for (const prop of pattern.props) {
        if (prop.computed) walk(prop.key, locals);
        patternExprs(prop.value, walk, locals);
      }
      patternExprs(pattern.rest, walk, locals);
      return;
    default:
      return;
  }
}

function walkStmts(stmts: Stmt[], walk: Walk, locals: Set<string>): void {
  for (const stmt of stmts) {
    switch (stmt.type) {
      case "expr":
        walk(stmt.expr, locals);
        break;
      case "var":
        for (const decl of stmt.decls) {
          patternExprs(decl.target, walk, locals);
          if (decl.init) walk(decl.init, locals);
        }
        break;
      case "fn":
        walk(stmt.fn, locals);
        break;
      case "return":
        if (stmt.arg) walk(stmt.arg, locals);
        break;
      case "if":
        walk(stmt.test, locals);
        walkStmts([stmt.yes], walk, locals);
        if (stmt.no) walkStmts([stmt.no], walk, locals);
        break;
      case "block":
        walkStmts(stmt.body, walk, locals);
        break;
      case "labeled":
        walkStmts([stmt.body], walk, locals);
        break;
      case "switch":
        walk(stmt.disc, locals);
        for (const c of stmt.cases) {
          if (c.test) walk(c.test, locals);
          walkStmts(c.body, walk, locals);
        }
        break;
      case "for":
        if (stmt.init) walkStmts([stmt.init], walk, locals);
        if (stmt.test) walk(stmt.test, locals);
        if (stmt.update) walk(stmt.update, locals);
        walkStmts([stmt.body], walk, locals);
        break;
      case "forof":
      case "forin":
        patternExprs(stmt.target, walk, locals);
        walk(stmt.right, locals);
        walkStmts([stmt.body], walk, locals);
        break;
      case "while":
      case "dowhile":
        walk(stmt.test, locals);
        walkStmts([stmt.body], walk, locals);
        break;
      case "throw":
        walk(stmt.arg, locals);
        break;
      case "try":
        walkStmts(stmt.block, walk, locals);
        patternExprs(stmt.param, walk, locals);
        if (stmt.handler) walkStmts(stmt.handler, walk, locals);
        if (stmt.finalizer) walkStmts(stmt.finalizer, walk, locals);
        break;
      default:
        break;
    }
  }
}

function enterFunction(node: FnNode, locals: Set<string>, walk: Walk): void {
  const inner = new Set(locals);
  if (node.name) inner.add(node.name);
  for (const param of node.params) patternNames(param, inner);
  patternNames(node.rest, inner);
  if (!node.exprBody) declaredNames(node.body as Stmt[], inner);
  for (const param of node.params) patternExprs(param, walk, inner);
  patternExprs(node.rest, walk, inner);
  if (node.exprBody) walk(node.body as Node, inner);
  else walkStmts(node.body as Stmt[], walk, inner);
}

/** The names that an expression reads and does not declare itself. */
export function collectNames(root: Node, names: Set<string>): void {
  const walk: Walk = (node, locals) => {
    switch (node.type) {
      case "id":
        if (!locals.has(node.name)) names.add(node.name);
        return;
      case "template":
        for (const expr of node.exprs) walk(expr, locals);
        return;
      case "array":
        for (const element of node.elements) walk(element, locals);
        return;
      case "object":
        for (const prop of node.props) {
          if (prop.kind === "spread") walk(prop.arg, locals);
          else {
            if (prop.computed) walk(prop.key, locals);
            walk(prop.value, locals);
          }
        }
        return;
      case "fn":
        enterFunction(node, locals, walk);
        return;
      case "member":
        walk(node.object, locals);
        walk(node.key, locals);
        return;
      case "call":
        walk(node.callee, locals);
        for (const arg of node.args) walk(arg, locals);
        return;
      case "new":
        walk(node.callee, locals);
        for (const arg of node.args) walk(arg, locals);
        return;
      case "chain":
        walk(node.expr, locals);
        return;
      case "spread":
        walk(node.arg, locals);
        return;
      case "unary":
        walk(node.arg, locals);
        return;
      case "update":
        walk(node.target, locals);
        return;
      case "binary":
      case "logical":
        walk(node.left, locals);
        walk(node.right, locals);
        return;
      case "assign":
        patternExprs(node.target, walk, locals);
        if (node.target.type === "id" && !locals.has(node.target.name)) names.add(node.target.name);
        walk(node.value, locals);
        return;
      case "cond":
        walk(node.test, locals);
        walk(node.yes, locals);
        walk(node.no, locals);
        return;
      case "seq":
        for (const item of node.items) walk(item, locals);
        return;
      default:
        return;
    }
  };
  walk(root, new Set());
}
