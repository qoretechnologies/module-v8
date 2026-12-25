// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// Finds the api_function of actions that read option values from context.opts.  The module calls an action with the
// values of its options in the first argument and gives the action's context no opts (see getCallContextInfo() in
// TypeScriptActionApiDataProvider::doRequestImpl()), so such a value is missing for every connection.  An action that
// needs a helper that reads context.opts gives it { ...context, opts: obj }.
//
// Followed: reads of <context>.opts in the body, getQoreContextRequiredValues() with option fields and the bare context,
// and functions that the body passes the bare context (or { context }, or { ...context } without its own opts) to, to a
// depth of four calls.
import * as path from 'path';
import * as ts from 'typescript';

export interface IContextOptsFinding {
  file: string;
  /** the line of the action's api_function */
  line: number;
  reasons: string[];
}

type TFunction =
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.FunctionDeclaration
  | ts.MethodDeclaration;

const isFunction = (node: ts.Node | undefined): node is TFunction =>
  !!node &&
  (ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node));

const unwrap = (expr: ts.Expression | undefined): ts.Expression | undefined => {
  while (
    expr &&
    (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr))
  ) {
    expr = expr.expression;
  }
  return expr;
};

/** Returns the actions in the given files whose api_function reads option values from context.opts */
export const findActionsReadingContextOpts = (
  fileNames: string[],
  compilerOptions: ts.CompilerOptions,
  root: string
): IContextOptsFinding[] => {
  const program = ts.createProgram(fileNames, { ...compilerOptions, noEmit: true });
  const checker = program.getTypeChecker();
  const memo = new Map<string, string[]>();

  const where = (node: ts.Node) => {
    const sf = node.getSourceFile();
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    return `${path.relative(root, sf.fileName)}:${line + 1}`;
  };

  // the function that an expression refers to, if it is one of the program's own
  const functionOf = (expr: ts.Expression): TFunction | undefined => {
    let sym = checker.getSymbolAtLocation(expr);
    if (!sym) return undefined;
    if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    for (const decl of sym.declarations ?? []) {
      if (isFunction(decl)) return decl;
      if (
        (ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl)) &&
        isFunction(unwrap(decl.initializer))
      ) {
        return unwrap(decl.initializer) as TFunction;
      }
    }
    return undefined;
  };

  const refersTo = (node: ts.Node | undefined, sym: ts.Symbol) =>
    !!node && ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === sym;

  // how an object literal carries the context: the name of its property, '...' for a spread without its own opts
  const carriedBy = (obj: ts.ObjectLiteralExpression, sym: ts.Symbol): string | undefined => {
    let carried: string | undefined;
    let ownOpts = false;
    for (const prop of obj.properties) {
      if (
        ts.isShorthandPropertyAssignment(prop) &&
        checker.getShorthandAssignmentValueSymbol(prop) === sym
      ) {
        carried = prop.name.text;
      } else if (ts.isPropertyAssignment(prop) && refersTo(unwrap(prop.initializer), sym)) {
        carried = prop.name.getText();
      } else if (ts.isSpreadAssignment(prop) && refersTo(unwrap(prop.expression), sym)) {
        carried = '...';
      }
      if (
        (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
        prop.name.getText() === 'opts'
      ) {
        ownOpts = true;
      }
    }
    return carried === '...' && ownOpts ? undefined : carried;
  };

  // the reasons why fn reads the opts of its parameter at index (or of the property key of that parameter)
  const readsOpts = (
    fn: TFunction,
    index: number,
    key: string | undefined,
    depth: number
  ): string[] => {
    const id = `${fn.getSourceFile().fileName}:${fn.pos}:${index}:${key ?? ''}`;
    const known = memo.get(id);
    if (known) return known;
    memo.set(id, []);
    const param = fn.parameters[index];
    if (!param || !fn.body) return [];
    let sym: ts.Symbol | undefined;
    if (key) {
      if (!ts.isObjectBindingPattern(param.name)) return [];
      const element = param.name.elements.find((e) => (e.propertyName ?? e.name).getText() === key);
      sym = element ? checker.getSymbolAtLocation(element.name) : undefined;
    } else {
      sym = checker.getSymbolAtLocation(param.name);
    }
    if (!sym) return [];
    const contextSym = sym;
    const reasons: string[] = [];

    const visit = (node: ts.Node): void => {
      if (
        (ts.isPropertyAccessExpression(node) &&
          node.name.text === 'opts' &&
          refersTo(unwrap(node.expression), contextSym)) ||
        (ts.isElementAccessExpression(node) &&
          ts.isStringLiteral(node.argumentExpression) &&
          node.argumentExpression.text === 'opts' &&
          refersTo(unwrap(node.expression), contextSym))
      ) {
        reasons.push(`${where(node)} reads ${node.getText()}`);
      }
      if (ts.isCallExpression(node) && depth < 4) {
        const callee = unwrap(node.expression);
        if (callee) {
          const name = callee.getText();
          node.arguments.forEach((argument, i) => {
            const arg = unwrap(argument);
            if (!arg) return;
            if (
              name.endsWith('getQoreContextRequiredValues') &&
              ts.isObjectLiteralExpression(arg)
            ) {
              const fields = arg.properties.find(
                (p): p is ts.PropertyAssignment =>
                  ts.isPropertyAssignment(p) && p.name.getText() === 'optionFields'
              );
              const hasFields =
                !!fields &&
                !(
                  ts.isArrayLiteralExpression(fields.initializer) &&
                  fields.initializer.elements.length === 0
                );
              if (hasFields && carriedBy(arg, contextSym)) {
                reasons.push(
                  `${where(arg)} getQoreContextRequiredValues() with option fields and the context`
                );
              }
              return;
            }
            const target = functionOf(callee);
            if (!target) return;
            if (refersTo(arg, contextSym)) {
              readsOpts(target, i, undefined, depth + 1).forEach((r) =>
                reasons.push(`${name}() -> ${r}`)
              );
            } else if (ts.isObjectLiteralExpression(arg)) {
              const carried = carriedBy(arg, contextSym);
              if (carried) {
                readsOpts(target, i, carried === '...' ? undefined : carried, depth + 1).forEach(
                  (r) => reasons.push(`${name}() -> ${r}`)
                );
              }
            }
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(fn.body);
    memo.set(id, reasons);
    return reasons;
  };

  const findings: IContextOptsFinding[] = [];
  const wanted = new Set(fileNames.map((f) => path.resolve(f)));
  for (const sf of program.getSourceFiles()) {
    if (!wanted.has(path.resolve(sf.fileName))) continue;
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'api_function') {
        const init = unwrap(node.initializer);
        const fn = isFunction(init) ? init : init ? functionOf(init) : undefined;
        if (fn && fn.parameters.length >= 3) {
          const reasons = readsOpts(fn, 2, undefined, 0);
          if (reasons.length) {
            findings.push({
              file: path.relative(root, sf.fileName),
              line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
              reasons: [...new Set(reasons)],
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return findings;
};
