/**
 * A callback typed `void | Promise<void>` can be implemented by a function
 * that returns nothing. Callers that await it then continue before the write
 * finishes. The completion control and the drawer save latch both did.
 */

function unwrap(node) {
  return node?.type === "TSParenthesizedType" ? unwrap(node.typeAnnotation) : node;
}

function isVoid(node) {
  node = unwrap(node);
  return node?.type === "TSVoidKeyword";
}

// These are fired and not awaited on purpose: the palette must close without
// waiting, and a post-pull listener must not hold the sync queue.
const FIRE_AND_FORGET = new Set(["onExecute", "PulledListener"]);

function isFireAndForget(node) {
  let current = node.parent;
  for (let depth = 0; current && depth < 6; depth += 1, current = current.parent) {
    const name = current.key?.name ?? current.id?.name;
    if (FIRE_AND_FORGET.has(name)) return true;
  }
  return false;
}

function isPromiseVoid(node) {
  node = unwrap(node);
  if (node?.type !== "TSTypeReference") return false;
  const name = node.typeName?.type === "Identifier" ? node.typeName.name : undefined;
  if (name !== "Promise") return false;
  const params = node.typeArguments?.params ?? node.typeParameters?.params ?? [];
  return params.length === 1 && isVoid(params[0]);
}

const rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      union:
        "An awaited callback typed as `void | Promise<void>` accepts a function that returns nothing, so the await finishes before the write. The completion control released its guard that way, and the drawer's save latch did too. Type the callback as Promise<void> and return the promise.",
    },
  },
  create(context) {
    return {
      TSUnionType(node) {
        const members = node.types.map(unwrap);
        if (isFireAndForget(node)) return;
        if (members.length === 2 && members.some(isVoid) && members.some(isPromiseVoid)) {
          context.report({ node, messageId: "union" });
        }
      },
    };
  },
};

const plugin = { rules: { "awaited-callback": rule } };

export default plugin;
