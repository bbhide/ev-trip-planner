/**
 * Sharing types and labels with no server imports, so client components can
 * import the runtime values here. Importing values from sharing.ts in a client
 * component would pull the database driver into the browser bundle.
 */

/** private: owner only. link: anyone with the URL. public: also listed in Explore. */
export type Visibility = "private" | "link" | "public";

export type CommentKind = "comment" | "charging" | "hotel" | "add_stop" | "remove_stop";

export const COMMENT_KINDS: Record<CommentKind, string> = {
  comment: "Comment",
  charging: "Charging stop",
  hotel: "Hotel",
  add_stop: "Add a stop",
  remove_stop: "Remove a stop",
};

export const COMMENT_MIN = 2;
export const COMMENT_MAX = 1000;
export const STOP_LABEL_MAX = 120;
