import type { JSONRuleVisitor } from '@eslint/json';

export type DocumentNode = Parameters<NonNullable<JSONRuleVisitor['Document']>>[0];
export type ValueNode = DocumentNode['body'];
export type ObjectNode = Extract<ValueNode, { type: 'Object' }>;
export type ArrayNode = Extract<ValueNode, { type: 'Array' }>;
export type StringNode = Extract<ValueNode, { type: 'String' }>;
export type MemberNode = ObjectNode['members'][number];

/** One entry of turbo.json's `tasks` object: its name, the member holding it and, when it is an object, its body. */
export interface TaskNode {
  readonly name: string;
  readonly member: MemberNode;
  readonly body: ObjectNode | undefined;
}

function keyOf(member: MemberNode): string {
  return member.name.type === 'String' ? member.name.value : member.name.name;
}

/** The value of `key` in an object node, or undefined when the key is absent. */
export function property(object: ObjectNode, key: string): ValueNode | undefined {
  return object.members.find((member) => keyOf(member) === key)?.value;
}

/** The tasks declared under the document's top-level `tasks` object; empty when the document has none. */
export function tasksOf(document: DocumentNode): readonly TaskNode[] {
  if (document.body.type !== 'Object') {
    return [];
  }
  const tasks = property(document.body, 'tasks');
  if (tasks?.type !== 'Object') {
    return [];
  }

  return tasks.members.map((member) => ({ body: member.value.type === 'Object' ? member.value : undefined, member, name: keyOf(member) }));
}

/** The string elements of an array node; other element types are left out. */
export function stringsOf(array: ArrayNode): readonly StringNode[] {
  return array.elements.flatMap((element) => (element.value.type === 'String' ? [element.value] : []));
}
