/**
 * The node to print. `Document` and `DocumentFragment` are not supported: the content is cloned
 * and appended to the print iframe's body, which neither can be.
 */
export type ContentNode = Element | Text | null | undefined;
