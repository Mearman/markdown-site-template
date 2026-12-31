/**
 * What the id of a heading's section is made of, before the heading's own id. A heading is pinned under the title while its section is read, and a pinned heading reports where it is pinned, so a fragment link to it can go nowhere or land late. Its section never moves, so a link to the section lands on the heading's own place. A heading slug holds no colon, so no section id can be a heading's.
 */
export const sectionAnchorPrefix = 'at:';
