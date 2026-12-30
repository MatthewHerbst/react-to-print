/**
 * Like `querySelectorAll`, but also includes `node` itself, first, when it matches.
 * `querySelectorAll` only searches descendants, so content whose root is, for example, an `<img>`
 * or a `<canvas>` would otherwise be missed. The result is in document order, so it lines up
 * index-for-index with the same query run on a copy of `node`.
 *
 * Returns an empty list when `node` is not an `Element`. Content may be a `Text` node, which has
 * no descendants to query. Other nodes that support `querySelectorAll` (`Document`,
 * `DocumentFragment`) are not valid content: the clone is appended to the print iframe's body,
 * which throws for a `Document`, and empties a `DocumentFragment` (its children are moved),
 * leaving later steps nothing to walk.
 */
export function querySelectorAllIncludingSelf<K extends keyof HTMLElementTagNameMap>(
    node: Node,
    selector: K,
): HTMLElementTagNameMap[K][] {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return [];
    }

    const element = node as Element;
    const descendants = Array.from(element.querySelectorAll(selector));

    // When `element` matches, its descendants rarely do as well, but they can: a `<canvas>`'s
    // fallback content may contain another `<canvas>`, for example
    return element.matches(selector)
        ? [element as HTMLElementTagNameMap[K], ...descendants]
        : descendants;
}
