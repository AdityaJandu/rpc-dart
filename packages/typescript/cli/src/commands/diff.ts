import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  stableStringify,
  type ContractIR,
  type FieldDef,
  type TypeDef,
  type TypeRef,
} from '@rpc-dart/core';
import type { ExtractPolicies } from '@rpc-dart/trpc-adapter';
import { selectAdapter, type AdapterChoice } from '../adapter.js';

export type CompatibilityImpact = 'source' | 'wire' | 'both' | 'none';

export interface DiffEntry {
  kind:
    | 'protocol-changed'
    | 'procedure-removed'
    | 'procedure-renamed'
    | 'procedure-added'
    | 'procedure-kind-changed'
    | 'input-field-added-required'
    | 'input-field-made-required'
    | 'input-field-made-optional'
    | 'input-nullable-changed'
    | 'input-type-changed'
    | 'output-field-removed'
    | 'output-type-changed'
    | 'output-nullable-changed'
    | 'output-optional-changed'
    | 'error-type-changed'
    | 'stream-resume-removed'
    | 'enum-value-removed'
    | 'input-field-added-optional'
    | 'input-field-removed'
    | 'output-field-added'
    | 'enum-value-added';
  path: string;
  detail: string;
  breaking: boolean;
  /** Whether the change breaks generated Dart source, older wire clients, both, or neither. */
  impact?: CompatibilityImpact;
}

export interface DiffResult {
  entries: DiffEntry[];
  breakingCount: number;
  nonBreakingCount: number;
  hasBreaking: boolean;
}

export interface DiffOptions {
  tsconfigPath: string;
  entryFile: string;
  exportName: string;
  adapter?: AdapterChoice;
  transformer?: 'superjson' | 'json';
  policies?: ExtractPolicies;
  /** Path to a committed full-IR snapshot (written by --update-baseline). */
  baselinePath: string;
  updateBaseline?: boolean;
}

/** Compares the current contract against a committed IR snapshot. */
export async function diffContract(options: DiffOptions): Promise<DiffResult> {
  const adapter = await selectAdapter(options);
  const { ir: current } = await adapter.extract(options);

  if (options.updateBaseline) {
    mkdirSync(path.dirname(options.baselinePath), { recursive: true });
    writeFileSync(options.baselinePath, `${JSON.stringify(current, null, 2)}\n`);
    return { entries: [], breakingCount: 0, nonBreakingCount: 0, hasBreaking: false };
  }

  if (!existsSync(options.baselinePath)) {
    throw new Error(
      `baseline snapshot not found at ${options.baselinePath} - run with --update-baseline to write it`,
    );
  }

  const baseline = JSON.parse(readFileSync(options.baselinePath, 'utf-8')) as ContractIR;
  const entries = diffIr(baseline, current);

  const breakingCount = entries.filter((e) => e.breaking).length;
  return {
    entries,
    breakingCount,
    nonBreakingCount: entries.length - breakingCount,
    hasBreaking: breakingCount > 0,
  };
}

function typeSignature(type: TypeRef | TypeDef, ir: ContractIR, seen = new Set<string>()): string {
  return stableStringify(stripRefDeep(type as TypeRef, ir, new Set(seen)));
}

function stripNamesDeep(type: TypeDef, ir: ContractIR, seen: Set<string>): unknown {
  switch (type.kind) {
    case 'object':
      return {
        kind: 'object',
        fields: type.fields.map((f) => ({
          name: f.name,
          type: stripRefDeep(f.type, ir, new Set(seen)),
          optional: f.optional,
          nullable: f.nullable,
        })),
      };
    case 'enum':
    case 'simpleUnion':
      return { kind: type.kind, values: type.values };
    case 'discriminatedUnion':
      return {
        kind: type.kind,
        tagField: type.tagField,
        variants: type.variants.map((v) => ({
          tag: v.tag,
          object: stripRefDeep(v.object, ir, new Set(seen)),
        })),
      };
    case 'list':
    case 'set':
      return { kind: type.kind, element: stripRefDeep(type.element, ir, new Set(seen)) };
    case 'record':
      return {
        kind: type.kind,
        keyType: stripRefDeep(type.keyType, ir, new Set(seen)),
        valueType: stripRefDeep(type.valueType, ir, new Set(seen)),
      };
    case 'tuple':
      return { kind: type.kind, items: type.items.map((t) => stripRefDeep(t, ir, new Set(seen))) };
    case 'nullable':
      return { kind: type.kind, inner: stripRefDeep(type.inner, ir, new Set(seen)) };
    case 'selfRef':
      return { kind: 'selfRef' };
    default:
      return type;
  }
}

function stripRefDeep(type: TypeRef, ir: ContractIR, seen: Set<string>): unknown {
  if (typeof type === 'string') return type;
  if ('$ref' in type) {
    if (seen.has(type.$ref)) return { $ref: 'recursive' };
    const nextSeen = new Set(seen);
    nextSeen.add(type.$ref);
    const def = ir.types[type.$ref];
    if (!def) return { $ref: 'unknown' };
    return stripNamesDeep(def, ir, nextSeen);
  }
  return stripNamesDeep(type as TypeDef, ir, seen);
}

function inputSignature(input: TypeRef | null, ir: ContractIR): string {
  if (input === null) return 'null';
  return typeSignature(input, ir);
}

/** Structural diff between two contract IRs. */
export function diffIr(baseline: ContractIR, current: ContractIR): DiffEntry[] {
  const entries: DiffEntry[] = [];

  if (
    baseline.protocol.kind !== current.protocol.kind ||
    baseline.protocol.version !== current.protocol.version ||
    baseline.protocol.transformer !== current.protocol.transformer
  ) {
    entries.push({
      kind: 'protocol-changed',
      path: '$protocol',
      detail: `${baseline.protocol.kind}@${baseline.protocol.version}/${baseline.protocol.transformer} -> ${current.protocol.kind}@${current.protocol.version}/${current.protocol.transformer}`,
      breaking: true,
      impact: 'wire',
    });
  }

  const baselinePaths = Object.keys(baseline.procedures).sort();
  const currentPaths = Object.keys(current.procedures).sort();

  // Rename detection: removed procedures whose shape reappears under a new path.
  const removed = baselinePaths.filter((p) => !currentPaths.includes(p));
  const added = currentPaths.filter((p) => !baselinePaths.includes(p));
  const consumedAdded = new Set<string>();

  for (const procPath of removed) {
    const oldRecord = baseline.procedures[procPath]!;
    const renamedTo = added.find((candidate) => {
      if (consumedAdded.has(candidate)) return false;
      const newRecord = current.procedures[candidate]!;
      return (
        newRecord.kind === oldRecord.kind &&
        typeSignature(oldRecord.output, baseline) === typeSignature(newRecord.output, current) &&
        inputSignature(oldRecord.input, baseline) === inputSignature(newRecord.input, current)
      );
    });
    if (renamedTo) {
      consumedAdded.add(renamedTo);
      entries.push({
        kind: 'procedure-renamed',
        path: procPath,
        detail: `renamed to ${renamedTo}`,
        breaking: true,
        impact: 'both',
      });
    } else {
      entries.push({
        kind: 'procedure-removed',
        path: procPath,
        detail: 'removed',
        breaking: true,
        impact: 'both',
      });
    }
  }

  for (const procPath of added) {
    if (consumedAdded.has(procPath)) continue;
    entries.push({
      kind: 'procedure-added',
      path: procPath,
      detail: 'added',
      breaking: false,
      impact: 'none',
    });
  }

  for (const procPath of baselinePaths.filter((p) => currentPaths.includes(p))) {
    const before = baseline.procedures[procPath]!;
    const after = current.procedures[procPath]!;
    if (before.kind !== after.kind) {
      entries.push({
        kind: 'procedure-kind-changed',
        path: procPath,
        detail: `${before.kind} -> ${after.kind}`,
        breaking: true,
        impact: 'both',
      });
      continue;
    }

    // Inputs (object or scalar/union/binary).
    if ((before.input === null) !== (after.input === null)) {
      entries.push({
        kind: 'input-type-changed',
        path: procPath,
        detail: 'input presence changed',
        breaking: true,
        impact: 'both',
      });
    } else if (before.input !== null && after.input !== null) {
      const beforeInputDef = resolveDef(before.input, baseline);
      const afterInputDef = resolveDef(after.input, current);
      if (beforeInputDef.kind === 'object' && afterInputDef.kind === 'object') {
        diffInputFields(procPath, beforeInputDef.fields, afterInputDef.fields, entries, baseline, current);
      } else if (typeSignature(before.input, baseline) !== typeSignature(after.input, current)) {
        if (!diffEnumsIfApplicable(procPath, beforeInputDef, afterInputDef, entries)) {
          entries.push({
            kind: 'input-type-changed',
            path: procPath,
            detail: `input type changed (${describeType(beforeInputDef)} -> ${describeType(afterInputDef)})`,
            breaking: true,
            impact: 'both',
          });
        }
      }
    }

    // Outputs (and subscription stream item types).
    if (typeSignature(before.output, baseline) !== typeSignature(after.output, current)) {
      const beforeOutput = resolveDef(before.output, baseline);
      const afterOutput = resolveDef(after.output, current);
      diffOutputTypes(procPath, beforeOutput, afterOutput, entries, baseline, current);
    }

    // Subscription resume metadata.
    if (
      before.kind === 'subscription' &&
      before.meta.extra['supportsLastEventId'] === true &&
      after.meta.extra['supportsLastEventId'] !== true
    ) {
      entries.push({
        kind: 'stream-resume-removed',
        path: procPath,
        detail: 'subscription lastEventId resume support removed',
        breaking: true,
        impact: 'wire',
      });
    }

    // Typed error unions / error data.
    const beforeErr = before.error ?? null;
    const afterErr = after.error ?? null;
    const beforeErrSig = beforeErr === null ? 'null' : typeSignature(beforeErr, baseline);
    const afterErrSig = afterErr === null ? 'null' : typeSignature(afterErr, current);
    if (beforeErrSig !== afterErrSig) {
      entries.push({
        kind: 'error-type-changed',
        path: procPath,
        detail: 'typed error contract changed',
        breaking: true,
        impact: 'both',
      });
    }
  }

  return entries;
}

function resolveDef(type: TypeRef, ir: ContractIR): TypeDef {
  if (typeof type === 'string') {
    return { kind: 'primitive', name: type as never };
  }
  if ('$ref' in type) {
    const def = ir.types[type.$ref];
    if (!def) throw new Error(`missing registry entry ${type.$ref}`);
    return def;
  }
  return type as TypeDef;
}

function describeType(def: TypeDef): string {
  if (def.kind === 'primitive') return String(def.name);
  return def.kind;
}

function diffEnumsIfApplicable(
  pathStr: string,
  before: TypeDef,
  after: TypeDef,
  entries: DiffEntry[],
): boolean {
  if (
    (before.kind !== 'enum' && before.kind !== 'simpleUnion') ||
    (after.kind !== 'enum' && after.kind !== 'simpleUnion')
  ) {
    return false;
  }
  const beforeSet = new Set(before.values.map(String));
  const afterSet = new Set(after.values.map(String));
  for (const value of beforeSet) {
    if (!afterSet.has(value)) {
      entries.push({
        kind: 'enum-value-removed',
        path: pathStr,
        detail: `enum value "${value}" removed`,
        breaking: true,
        impact: 'both',
      });
    }
  }
  for (const value of afterSet) {
    if (!beforeSet.has(value)) {
      entries.push({
        kind: 'enum-value-added',
        path: pathStr,
        detail: `enum value "${value}" added`,
        breaking: false,
        impact: 'source',
      });
    }
  }
  return true;
}

function diffInputFields(
  procPath: string,
  before: FieldDef[],
  after: FieldDef[],
  entries: DiffEntry[],
  baseline: ContractIR,
  current: ContractIR,
): void {
  const beforeByName = new Map(before.map((f) => [f.name, f]));
  const afterByName = new Map(after.map((f) => [f.name, f]));
  for (const [name, beforeField] of beforeByName) {
    const fieldPath = `${procPath}#${name}`;
    const afterField = afterByName.get(name);
    if (!afterField) {
      entries.push({
        kind: 'input-field-removed',
        path: fieldPath,
        detail: 'input field removed',
        breaking: false,
        impact: 'source',
      });
      continue;
    }
    if (beforeField.optional && !afterField.optional) {
      entries.push({
        kind: 'input-field-made-required',
        path: fieldPath,
        detail: 'optional -> required',
        breaking: true,
        impact: 'both',
      });
    } else if (!beforeField.optional && afterField.optional) {
      entries.push({
        kind: 'input-field-made-optional',
        path: fieldPath,
        detail: 'required -> optional',
        breaking: false,
        impact: 'source',
      });
    }
    if (beforeField.nullable && !afterField.nullable) {
      entries.push({
        kind: 'input-nullable-changed',
        path: fieldPath,
        detail: 'nullable -> non-nullable',
        breaking: true,
        impact: 'both',
      });
    } else if (!beforeField.nullable && afterField.nullable) {
      entries.push({
        kind: 'input-nullable-changed',
        path: fieldPath,
        detail: 'non-nullable -> nullable',
        breaking: false,
        impact: 'source',
      });
    }
    if (typeSignature(beforeField.type, baseline) !== typeSignature(afterField.type, current)) {
      const beforeDef = resolveDef(beforeField.type, baseline);
      const afterDef = resolveDef(afterField.type, current);
      if (beforeDef.kind === 'object' && afterDef.kind === 'object') {
        diffInputFields(fieldPath, beforeDef.fields, afterDef.fields, entries, baseline, current);
      } else if (!diffEnumsIfApplicable(fieldPath, beforeDef, afterDef, entries)) {
        entries.push({
          kind: 'input-type-changed',
          path: fieldPath,
          detail: 'input field type changed',
          breaking: true,
          impact: 'both',
        });
      }
    }
  }
  for (const [name, afterField] of afterByName) {
    if (!beforeByName.has(name)) {
      entries.push({
        kind: afterField.optional ? 'input-field-added-optional' : 'input-field-added-required',
        path: `${procPath}#${name}`,
        detail: afterField.optional ? 'optional input field added' : 'required input field added',
        breaking: !afterField.optional,
        impact: afterField.optional ? 'none' : 'both',
      });
    }
  }
}

function diffOutputTypes(
  procPath: string,
  before: TypeDef,
  after: TypeDef,
  entries: DiffEntry[],
  baseline: ContractIR,
  current: ContractIR,
): void {
  if (diffEnumsIfApplicable(procPath, before, after, entries)) {
    return;
  }
  if (before.kind !== 'object' || after.kind !== 'object') {
    entries.push({
      kind: 'output-type-changed',
      path: procPath,
      detail: `output type changed (${describeType(before)} -> ${describeType(after)})`,
      breaking: true,
      impact: 'both',
    });
    return;
  }
  const beforeByName = new Map(before.fields.map((f) => [f.name, f]));
  const afterByName = new Map(after.fields.map((f) => [f.name, f]));
  for (const [name, beforeField] of beforeByName) {
    const fieldPath = `${procPath}#${name}`;
    const afterField = afterByName.get(name);
    if (!afterField) {
      entries.push({
        kind: 'output-field-removed',
        path: fieldPath,
        detail: 'output field removed',
        breaking: true,
        impact: 'both',
      });
      continue;
    }
    if (!beforeField.optional && afterField.optional) {
      entries.push({
        kind: 'output-optional-changed',
        path: fieldPath,
        detail: 'required -> optional',
        breaking: true,
        impact: 'both',
      });
    } else if (beforeField.optional && !afterField.optional) {
      entries.push({
        kind: 'output-optional-changed',
        path: fieldPath,
        detail: 'optional -> required',
        breaking: false,
        impact: 'source',
      });
    }
    if (beforeField.nullable !== afterField.nullable) {
      entries.push({
        kind: 'output-nullable-changed',
        path: fieldPath,
        detail: beforeField.nullable ? 'nullable -> non-nullable' : 'non-nullable -> nullable',
        breaking: true,
        impact: 'both',
      });
    }
    if (typeSignature(beforeField.type, baseline) !== typeSignature(afterField.type, current)) {
      const beforeDef = resolveDef(beforeField.type, baseline);
      const afterDef = resolveDef(afterField.type, current);
      if (beforeDef.kind === 'object' && afterDef.kind === 'object') {
        diffOutputTypes(fieldPath, beforeDef, afterDef, entries, baseline, current);
      } else if (!diffEnumsIfApplicable(fieldPath, beforeDef, afterDef, entries)) {
        entries.push({
          kind: 'output-type-changed',
          path: fieldPath,
          detail: 'output field type changed',
          breaking: true,
          impact: 'both',
        });
      }
    }
  }
  for (const name of afterByName.keys()) {
    if (!beforeByName.has(name)) {
      entries.push({
        kind: 'output-field-added',
        path: `${procPath}#${name}`,
        detail: 'output field added',
        breaking: false,
        impact: 'none',
      });
    }
  }
}
